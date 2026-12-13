import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { parseMessage } from "./help.ts";

type Request = NonNullable<ReturnType<typeof parseMessage>>;

function digest(parts: unknown[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

// 只保存本人的明确陈述。自由文本、关系、权限和模型猜测均不在可写范围内。
const choices = new Map([
  ["饮品", ["绿茶", "红茶", "乌龙茶", "咖啡", "拿铁", "奶茶", "白开水"]],
  ["示例语言", ["Java", "TypeScript", "JavaScript", "Python", "Go", "Rust", "C", "C++", "C#", "Kotlin"]],
  ["回复语言", ["中文", "英文", "日文"]],
  ["回答长度", ["简短", "详细"]],
]);

const usage = "仅管理自己在本会话的偏好，群内回包公开可见。/memory on 开启长期保存并在 /ask 时交给 DeepSeek，" +
  "/memory show 查看，/memory set 饮品 红茶 更正，/memory off 停用并保留记录，" +
  "/memory delete 饮品 删除单项，/memory delete 全部删除并停用。" +
  [...choices].map(([kind, values]) => kind + "可选" + values.join("、")).join("。");

function known(kind: string, text: string) {
  const value = choices.get(kind)?.find(v => v.toLowerCase() === text.toLowerCase());
  if (value) return { kind, value };
}

function preference(question: string) {
  const match = /^我(?:现在|以后)?(?:更|最)?(?:喜欢|偏好|习惯)\s*(.+?)[。！!]?$/u.exec(question);
  if (!match) return;
  const text = match[1]!;
  return known("饮品", text.replace(/^喝\s*/, "")) ??
    known("示例语言", text.replace(/^用\s*/, "").replace(/\s*(?:举例|写示例|写代码)$/, "")) ??
    known("回复语言", text.replace(/^用\s*/, "").replace(/\s*(?:回答|回复|交流)$/, "")) ??
    known("回答长度", text.replace(/的?(?:回答|回复)$/, "").replace(/^简洁$/, "简短"));
}

function relevant(kind: string, text: string) {
  if (/我(?:的|有什么|有哪些)(?:偏好|喜好)|我喜欢什么[?？。]*$/u.test(text)) return true;
  if (kind === "饮品") return /喝|饮品|饮料|茶|咖啡|拿铁|口味|一杯|^(?:有什么推荐|推荐什么)[?？。]*$/u.test(text);
  if (kind === "示例语言") return /举例|例子|示例|代码|编程|开发语言|实现|算法|程序/u.test(text);
  return true;
}

export function openMemberMemory(path: string, groups: ReadonlySet<string>) {
  const db = new DatabaseSync(path);
  try {
    return initialize(db, groups);
  } catch (error) {
    db.close();
    throw error;
  }
}

function initialize(db: DatabaseSync, groups: ReadonlySet<string>) {
  db.exec(`
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS memory_enabled (member TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS member_preferences (
      member TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, source TEXT NOT NULL,
      updated_at INTEGER NOT NULL, PRIMARY KEY(member, kind)
    );
    CREATE TABLE IF NOT EXISTS memory_applied (source TEXT PRIMARY KEY) WITHOUT ROWID;
  `);
  if (!db.prepare("PRAGMA table_info(member_preferences)").all().some(column => column.name === "group_scope")) {
    db.exec("ALTER TABLE member_preferences ADD COLUMN group_scope TEXT");
  }
  db.exec("CREATE INDEX IF NOT EXISTS member_preferences_group ON member_preferences(group_scope, member, kind)");
  const onChange = new Set<(member: string) => void>();
  const enabled = db.prepare("SELECT 1 FROM memory_enabled WHERE member = ?");
  const enable = db.prepare("INSERT OR IGNORE INTO memory_enabled VALUES (?)");
  const disable = db.prepare("DELETE FROM memory_enabled WHERE member = ?");
  const list = db.prepare("SELECT kind, value FROM member_preferences WHERE member = ? ORDER BY kind");
  const save = db.prepare("INSERT OR REPLACE INTO member_preferences VALUES (?, ?, ?, ?, ?, ?)");
  const remove = db.prepare("DELETE FROM member_preferences WHERE member = ? AND kind = ?");
  const clear = db.prepare("DELETE FROM member_preferences WHERE member = ?");
  const applied = db.prepare("SELECT 1 FROM memory_applied WHERE source = ?");
  const record = db.prepare("INSERT INTO memory_applied VALUES (?)");
  const associate = db.prepare("UPDATE member_preferences SET group_scope = ? WHERE member = ? AND group_scope IS NULL");
  const scoped = db.prepare(`SELECT member, kind, value, source, updated_at FROM member_preferences
    WHERE group_scope = ? AND member IN (SELECT member FROM memory_enabled) ORDER BY member, kind LIMIT ? OFFSET ?`);
  const byMember = db.prepare(`SELECT member, kind, value, source, updated_at FROM member_preferences
    WHERE group_scope = ? AND member = ? AND kind = ?`);
  const correct = db.prepare("UPDATE member_preferences SET value = ?, updated_at = ? WHERE member = ? AND kind = ?");

  const revision = (row: Record<string, unknown>) => digest([row.member, row.kind, row.value, row.source, row.updated_at]);
  const pageSize = 40;
  function panelRows(app: string, group: string, offset: number) {
    if (!groups.has(group)) return;
    const rows = scoped.all(digest([app, "group", group]), pageSize + 1, offset);
    return {
      more: rows.length > pageSize,
      entries: rows.slice(0, pageSize).flatMap(row => {
        const { member, kind, value } = row;
        if (typeof member !== "string" || typeof kind !== "string" ||
            typeof value !== "string" || !known(kind, value)) return [];
        return [{ entry: member + ":" + kind + ":" + revision(row), member, kind, value, choices: choices.get(kind)! }];
      }),
    };
  }

  function panelEdit(app: string, group: string, entry: string, action: string | null, text: string) {
    if (!groups.has(group)) return false;
    const [member, kind, expected] = entry.split(":");
    if (!member || !kind || !expected || !/^[a-f0-9]{64}$/.test(member) || !choices.has(kind)) return false;
    const item = known(kind, text);
    if (action !== "delete" && (action !== "correct" || !item)) return false;
    db.exec("BEGIN IMMEDIATE");
    try {
      const row = byMember.get(digest([app, "group", group]), member, kind);
      if (!row || !enabled.get(member) || expected !== revision(row)) {
        db.exec("ROLLBACK");
        return false;
      }
      if (action === "delete") remove.run(member, kind);
      else correct.run(item!.value, Date.now(), member, kind);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    for (const listener of onChange) listener(member);
    return true;
  }

  function forMessage({ target, memberId, messageId, refMsgIdx }: Request, owner: boolean) {
    if (target.scene === "group" && (!memberId || !groups.has(target.groupId))) return;
    const peer = target.scene === "group" ? target.groupId : target.userId;
    const scope = [target.appId, target.scene, peer];
    const member = digest([...scope, memberId, owner]);
    const groupScope = target.scene === "group" && !owner ? digest(scope) : null;
    if (groupScope) associate.run(groupScope, member);
    const source = digest([...scope, messageId]);
    function describe(questions?: { text: string }[]) {
      return list.all(member).flatMap(({ kind, value }) => {
        if (typeof kind !== "string" || typeof value !== "string" || !known(kind, value)) return [];
        if (questions && !questions.some(q => relevant(kind, q.text))) return [];
        return [kind + "为" + value];
      }).join("，");
    }

    // 去重摘要和变更同一事务提交。删除后只保留事件摘要，不留成员关联、原文或偏好。
    function apply(change: () => void, sources = [source]) {
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const id of sources) record.run(id);
        change();
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
    function update(items: { kind: string; value: string; source: string }[]) {
      apply(() => {
        for (const item of items) save.run(member, item.kind, item.value, item.source, Date.now(), groupScope);
      }, items.map(item => item.source));
    }

    return {
      member,
      isReplay: () => !!applied.get(source),
      command(text: string): { text: string; reset?: boolean } {
        const active = enabled.get(member);
        if (text === "/memory show") {
          return { text: (active ? "已开启。" : "已停用。") + (describe() || "暂无偏好。") };
        }
        if (text === "/memory on") {
          apply(() => enable.run(member));
          return {
            text: "已开启本会话的长期记忆。使用 /ask 时会自动记录明确偏好并将相关偏好交给 DeepSeek。" +
              "群内回复公开可见。/memory off 停用，/memory delete 删除，/memory 查看用法。",
            reset: true,
          };
        }
        if (text === "/memory off") {
          apply(() => disable.run(member));
          return { text: "已停用，不再使用或记录偏好。", reset: true };
        }
        if (text === "/memory delete") {
          apply(() => {
            disable.run(member);
            clear.run(member);
          });
          return { text: "已删除本人在本会话的全部偏好并停用记忆。", reset: true };
        }
        const kind = /^\/memory delete (\S+)$/.exec(text)?.[1];
        if (kind && choices.has(kind)) {
          apply(() => remove.run(member, kind));
          return { text: "已删除本人的" + kind + "偏好。", reset: true };
        }
        const set = /^\/memory set (\S+) (\S+)$/.exec(text);
        if (set) {
          if (!active) return { text: "记忆未开启。" };
          const item = known(set[1]!, set[2]!);
          if (!item) return { text: "不支持这项偏好。发送 /memory 查看可选值。" };
          update([{ ...item, source }]);
          return { text: "已更新本人的" + item.kind + "偏好。", reset: true };
        }
        return { text: text === "/memory" ? usage : "只能管理本会话中自己的偏好。发送 /memory 查看用法。" };
      },
      recall(questions: { messageId: string; text: string }[]) {
        if (!enabled.get(member)) return;
        const items = refMsgIdx ? [] : questions.flatMap(q => {
          const item = preference(q.text);
          return item ? [{ ...item, source: digest([...scope, q.messageId]) }] : [];
        });
        if (items.length) update(items);
        return { preferences: describe(questions), changed: items.length > 0 };
      },
    };
  }
  return { forMessage, panelRows, panelEdit, onChange, close: () => db.close() };
}

export type MemberMemory = ReturnType<typeof openMemberMemory>;
