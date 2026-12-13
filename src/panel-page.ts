import type { Status } from "./panel.ts";
import { reasons, type InspectionStore } from "./inspection.ts";
import { personaLimit, preferencesLimit, type PanelManagement } from "./panel-management.ts";

const states = {
  online: ["在线", "QQ 网关已连接。"],
  offline: ["离线", "QQ 网关尚未连接，或连接已中断。"],
  unconfigured: ["未配置", "当前面板未接入 QQ 机器人。"],
};

function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function managementPage(view: ReturnType<PanelManagement["view"]>) {
  const groupPicker = view.groups.filter(group => group.memory).map(({ number }) =>
    `<option value="${number}" ${view.selected === number ? "selected" : ""}>群 ${number}</option>`).join("");
  return `
<section aria-labelledby="persona"><h3 id="persona">人格与表达偏好</h3>
<form action="/manage/persona" method="post">
<label for="core">核心人格</label>
<textarea id="core" name="core" rows="4" maxlength="${personaLimit}" required>${escape(view.core)}</textarea>
<label for="preferences">扩展偏好</label>
<textarea id="preferences" name="preferences" rows="3" maxlength="${preferencesLimit}">${escape(view.preferences)}</textarea>
<button>保存人格</button>
</form></section>
<section aria-labelledby="groups"><h3 id="groups">群消息设置</h3>
<p>权限取自部署配置。参与公开问答需要全量接收，主动开题还需要开启参与公开问答。</p>
${view.groups.length ? view.groups.map(({ number, options }) => `
<form action="/manage/group" method="post"><fieldset>
<legend>群 ${number}</legend><input type="hidden" name="group" value="${number}">
${options.map(option => `<label class="option"><input type="checkbox" name="feature" value="${option.feature}"
  ${option.enabled ? "checked" : ""} ${option.permitted ? "" : "disabled"}>${option.label}${option.permitted ? "" : "（未授权）"}</label>`).join("")}
<button>保存群 ${number} 设置</button>
</fieldset></form>`).join("") : "<p>部署配置中暂无群。</p>"}</section>
<section aria-labelledby="memory"><h3 id="memory">成员记忆</h3>
${groupPicker ? `<form action="/" method="get"><label for="memory-group">查看群记忆</label>
<select id="memory-group" name="group" required><option value="">选择群</option>${groupPicker}</select>
<button>查看记忆</button></form>` : "<p>暂无允许面板访问的群记忆。</p>"}
${view.rows ? `
<h4>群 ${view.selected} 的记忆</h4>
${view.rows.entries.length ? view.rows.entries.map((row, index) => `
<form action="/manage/memory" method="post"><fieldset>
<legend>${escape(row.kind)} · 成员 ${row.member.slice(0, 12)}</legend>
<input type="hidden" name="group" value="${view.selected}">
<input type="hidden" name="entry" value="${escape(row.entry)}">
<label for="entry-${index}">当前${escape(row.kind)}</label>
<select id="entry-${index}" name="value">${row.choices.map(choice =>
  `<option ${choice === row.value ? "selected" : ""}>${escape(choice)}</option>`).join("")}</select>
<div class="actions"><button name="action" value="correct">更正</button>
<button name="action" value="delete" class="secondary">删除</button></div>
</fieldset></form>`).join("") : "<p>本页暂无成员记忆。</p>"}
<nav aria-label="记忆分页">
${view.offset >= 40 ? `<a href="/?group=${view.selected}&amp;offset=${view.offset - 40}">上一页</a>` : ""}
${view.rows.more ? `<a href="/?group=${view.selected}&amp;offset=${view.offset + 40}">下一页</a>` : ""}
</nav>` : ""}
</section>`;
}

export function page(status?: Status, failed = false, view?: ReturnType<PanelManagement["view"]>, error?: string, saved = false) {
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PQbot · 管理面板</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f4f6f5;color:#142b2a;font:16px/1.6 system-ui,sans-serif;display:grid;min-height:100svh;place-items:center;padding:20px}
main{width:min(100%,420px);padding:clamp(24px,6vw,40px);background:white;border:1px solid #d8e1df;border-radius:12px;box-shadow:0 8px 30px #17332b08}
main.manage{width:min(100%,720px)}
header,footer,h2{display:flex;align-items:center;gap:12px}
header{font-weight:750;font-size:21px;letter-spacing:-.6px}
svg{background:#095e51;border-radius:8px}
h1{font-size:26px;margin:32px 0 18px}
label,footer,p{color:#526463;font-size:14px}
input,button{font:inherit;border-radius:6px;width:100%;padding:11px 14px}
input{border:1px solid #adbfba;margin:6px 0 18px}
textarea,select{display:block;width:100%;font:inherit;border:1px solid #adbfba;border-radius:6px;padding:10px;margin:4px 0 14px}
textarea{resize:vertical}
section{border-top:1px solid #e2e9e6;margin-top:24px;padding-top:8px}
fieldset{min-width:0;border:1px solid #d8e1df;border-radius:6px;margin:12px 0;padding:14px}
.option{display:flex;align-items:center;gap:8px;margin-bottom:8px}
.option input{width:auto;margin:0;accent-color:#095e51}
.actions,nav{display:flex;gap:8px}
.secondary{background:white;color:#095e51;border:1px solid #adbfba}
.secondary:hover{background:#edf6f4}
button,a{cursor:pointer;background:#095e51;border:0;color:white;font-weight:600}
a{display:block;border-radius:6px;padding:11px;text-align:center;text-decoration:none}
button:hover,a:hover{background:#06493e}
:focus-visible{outline:3px solid #36a68e;outline-offset:3px}
footer{border-top:1px solid #e2e9e6;margin-top:28px;padding-top:18px;justify-content:space-between}
footer button{background:white;color:#095e51;padding:4px}
footer button:hover{background:#edf6f4}
.actions{display:grid;grid-template-columns:1fr 1fr;gap:8px}
h2{font-size:20px;margin:0}
h2:before{content:"";width:10px;height:10px;background:#798687;border-radius:50%}
.online:before{background:#148459}.offline:before{background:#cb611e}
[role=alert]{color:#a32b22}
</style></head>
<body><main${view ? ' class="manage"' : ""}>
<header><svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
<path d="M8 24V14Q8 11 11 11H25Q28 11 28 14V22Q28 25 25 25H14L8 29Z M18 11V6 M14 16V20 M22 16V20" stroke="white" stroke-width="2" fill="none" stroke-linejoin="round"/></svg>PQbot</header>
${status ? `
<h1>QQ 连接状态</h1>
<h2 class="${status}">${states[status][0]}</h2>
<p>${states[status][1]}</p>
<nav class="actions"><a href="/">刷新状态</a><a href="/inspection">检查回复</a></nav>
${error ? `<p role="alert">${escape(error)}</p>` : saved ? '<p role="status">已保存。</p>' : ""}
${view ? managementPage(view) : ""}
<footer>本地管理员<form action="/logout" method="post"><button>退出登录</button></form></footer>
` : `
<h1>登录管理面板</h1>
<form method="post" action="/login">
<label for="key">管理密钥</label>
<input id="key" type="password" name="key" autocomplete="current-password" required>
${failed ? '<p role="alert">密钥无效，请重新输入。</p>' : ''}
<button>登录</button>
</form>
<footer>仅限本地管理员使用</footer>
`}
</main></body></html>`;
}

export function inspectionQuery(store: InspectionStore, params: URLSearchParams) {
  const group = params.get("group") ?? "";
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  function parseTime(value: string, fallback: number) {
    if (!value) return fallback;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return NaN;
    const time = Date.parse(value + "Z");
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 16) === value ? time : NaN;
  }
  const start = parseTime(from, -Infinity);
  const end = parseTime(to, Infinity) + 60_000;
  if ((group && group !== "private" && !/^[a-f0-9]{12}$/.test(group)) || !(start < end)) return;
  const { concurrency, entries } = store.read();
  const groups = [...new Set(entries.map(entry => entry.group).filter(alias => alias !== null))].sort();
  return { group, from, to, groups, concurrency, entries: entries.filter(entry =>
    entry.at >= start && entry.at < end && (!group || (entry.group ?? "private") === group)) };
}

type InspectionView = NonNullable<ReturnType<typeof inspectionQuery>>;
const outcomes = { skipped: "已跳过", replied: "已回复", notice: "已发送提示", sendFailed: "发送失败" };
const toolKinds = { search: "公开搜索", attachment: "读取附件", other: "其他工具" };
const toolStates = { ok: "完成", failed: "无可用结果", cancelled: "已取消或超时" };

export function inspectionPage({ group, from, to, groups, concurrency, entries }: InspectionView) {
  const showSlots = (slots: InspectionView["concurrency"]["model"]) => slots
    ? `${slots.active} 运行中 · ${slots.waiting} 等待 · 峰值 ${slots.peak} / 上限 ${slots.limit}`
    : "未配置";
  const options = [["", "所有会话"], ["private", "私聊"], ...groups.map(id => [id, "群 " + id])];
  if (group && !options.some(([value]) => value === group)) options.push([group, "群 " + group]);
  const rows = entries.map(entry => {
    const { selected } = entry;
    const time = new Date(entry.at).toISOString();
    const sources = selected ? [
      selected.quote && "引用", selected.summary && "短期摘要", selected.memory && "成员记忆",
    ].filter(Boolean).join("、") : "";
    return `<details id="event-${entry.id}">
  <summary><time datetime="${time}">${time.slice(11, 23)}</time><span>${entry.group ? "群 " + entry.group : "私聊"}</span>
  <strong>${outcomes[entry.outcome]}</strong><span>${reasons[entry.reason]}</span></summary>
  <dl>
    <dt>事件</dt><dd>${entry.id} · ${time}</dd>
    <dt>触发</dt><dd>${reasons[entry.trigger]}</dd>
    <dt>消息选择</dt><dd>${selected ? `当前消息 ${selected.current} 条，历史消息 ${selected.history} 条` : "未提交模型上下文"}</dd>
    <dt>上下文来源</dt><dd>${sources || "无引用、摘要或记忆"}${entry.trigger === "referenced" && !selected?.quote ? "（引用未进入模型）" : ""}</dd>
    <dt>模型</dt><dd>${entry.modelCalls} 次 · Token ${entry.tokens ?? "不可用"}</dd>
    <dt>工具</dt><dd>${entry.tools.map(tool => `${toolKinds[tool.kind]} · ${toolStates[tool.state]} · ${tool.ms} ms`).join("<br>") || "未调用"}</dd>
    <dt>总时延</dt><dd>${entry.ms} ms</dd>
  </dl>
</details>`;
  });
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>检查回复 · PQbot</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f4f6f5;color:#142b2a;font:16px/1.5 system-ui,sans-serif;padding:clamp(16px,5vw,48px)}
main{max-width:960px;margin:auto}a{color:#095e51}h1{font-size:30px;margin:12px 0 22px}
.metrics,form{display:grid;gap:12px;margin-bottom:20px}
.metrics{grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr))}
.metrics p,form,details{background:#fff;border:1px solid #d8e1df;border-radius:8px}
.metrics p{margin:0;padding:14px 16px}.metrics strong,label{display:block;font-size:14px}
form{grid-template-columns:repeat(3,minmax(0,1fr)) auto;padding:14px 16px;align-items:end}
input,select,button{width:100%;min-width:0;margin-top:4px;padding:8px;border:1px solid #adbfba;border-radius:5px;background:#fff;color:inherit;font:inherit}
button{background:#095e51;color:#fff;border:0;cursor:pointer;padding-inline:16px}
:focus-visible{outline:3px solid #36a68e;outline-offset:3px}
details{margin:8px 0;overflow-wrap:anywhere}
summary{padding:12px 16px;cursor:pointer}summary>*{margin-right:10px}time{font-variant-numeric:tabular-nums}
dl{display:grid;grid-template-columns:minmax(90px,auto) 1fr;gap:5px 15px;margin:0 16px 16px;padding-top:10px;border-top:1px solid #d8e1df}
dt{color:#526463}dd{margin:0}
@media(max-width:660px){form{grid-template-columns:1fr}summary span,summary strong{display:inline-block}}
</style></head>
<body><main>
<a href="/">返回管理面板</a>
<h1>检查回复</h1>
<div class="metrics">
<p><strong>模型并发</strong>${showSlots(concurrency.model)}</p>
<p><strong>工具并发</strong>${showSlots(concurrency.tool)}</p>
</div>
<form action="/inspection" method="get">
<label>会话<select name="group">${options.map(([value, label]) =>
    `<option value="${value}"${value === group ? " selected" : ""}>${label}</option>`).join("")}</select></label>
<label>开始时间（UTC）<input name="from" type="datetime-local" value="${from}"></label>
<label>结束时间（UTC）<input name="to" type="datetime-local" value="${to}"></label>
<button>筛选</button>
</form>
<p>${entries.length} 个事件 · 最近 15 分钟 · 时间以 UTC 显示</p>
${rows.join("") || "<p>当前筛选范围没有事件。</p>"}
</main></body></html>`;
}
