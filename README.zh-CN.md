# PQbot

**Pi + QQ Bot**。在群里，它能接上被打断的话题，也知道什么时候该保持沉默。只有绑定的主人私聊它时，它才可以在授权范围内管理服务器。

[English](README.md) · [首版规格](docs/spec.md) · [路线图](docs/roadmap.md) · [架构](docs/architecture.md) · [MIT](LICENSE)

## 目前能验证什么

可以离线回放合成 QQ 消息，验证帮助指令、原会话回包和重复投递。测试还覆盖腾讯 SDK 在本地模拟网关上的收发与重连，以及 Pi 原生循环的内存模型问答。真实 QQ 收发待验证。DeepSeek 已通过本地模拟端点验证。群聊决策、服务器运维和管理面板待实现。

准备 Git、npm 和 Node.js 22.19 以上版本，推荐 Node.js 24。首次安装会联网，检查过程无需账号、密钥或外部模型。

```sh
git clone https://github.com/ATRI-KWAII/PQbot.git
cd PQbot
npm ci --ignore-scripts
npm run check
```

预期类型检查、依赖测试和回放测试全部通过。

## 离线回放 QQ 对话

安装依赖后，在仓库根目录运行以下命令。回放只读本地合成数据，不联网，也不需要模型或 QQ 账号。

```sh
npm run replay
```

[默认样本](examples/replay.jsonl)有 6 行。每行输出一条 JSON 记录，`line` 对应输入行号。`sent` 显示模拟发送的目标、原消息 ID 和回包正文，`silent` 说明为何没有发送。

| 行 | 输入 | 预期结果 |
| --- | --- | --- |
| 1、2 | 私聊和群 @ 均发送 `/help`，消息 ID 同为 `m1` | 分别回复 `user-a` 和 `group-a` |
| 3 | 群内发送 `/help`，未 @ 机器人 | `not-mentioned` |
| 4 | 重投第一行 | `duplicate` |
| 5、6 | 缺少私聊用户标识，随后收到有效私聊 | 先记录 `invalid-event`，再回复 `user-b` |

要试自己的合成数据，可将样本复制为 `demo.local.jsonl`，运行 `npm run replay -- demo.local.jsonl`。也可用 `npm run replay -- -` 从标准输入读取。只使用虚构标识，输出会显示会话和消息 ID。

- 输入为 UTF-8 JSONL，每行一个合成事件，空行跳过。损坏的 JSON 记为 `invalid-json`，字段无效记为 `invalid-event`，均继续处理下一行。
- 每条事件都需要非空字符串 `appId`、`messageId` 和 `text`。`scene` 为 `private` 时提供 `userId`，为 `group` 时提供 `groupId`、`memberId` 和布尔值 `mentionsBot`。身份标识使用非空字符串，两种场景的身份字段不能混用。
- `text` 只写正文，真实提及由合成字段 `mentionsBot` 模拟。私聊或明确 @ 机器人的群消息去除首尾空白后，完整的 `/help`、`/whoami` 和回放专用的 `/probe` 触发回复，其他正文记为 `not-help`。
- 每次回放独立去重。同一应用、同一场景、同一私聊用户或群内，相同消息 ID 只处理一次。无效事件不占用消息 ID。

## 用测试机器人验证 QQ 收发

在本机私密环境中设置 `QQBOT_APP_ID` 和 `QQBOT_APP_SECRET` 后运行 `npm run qq`。未配置模型时，仅私聊发送 `/help` 或群内明确 @ 机器人并发送 `/help` 时回复。默认忽略群全量事件。若已获授权，将相应群 OpenID 写入 `QQBOT_FULL_GROUPS`，多个用英文逗号分隔。详见[验收步骤](HANDOFF.md#复验-3)。

## 离线验证唯一主人

```sh
npm run replay -- examples/identity.jsonl examples/owner.json
```

第二个路径由启动者指定，指向单个 UTF-8 JSON 对象，格式见[合成绑定](examples/owner.json)。部署者在受信环境把文件放在仅管理员可写的目录（如已忽略的 `credentials/owner.json`），将 AppID 和私聊 user_openid 分别写入 `appId` 和 `userId`。使用字符串，保留大小写。换绑时原子替换整个文件，删除文件撤销绑定。每次查询和执行都重新读取，未指定、缺失或无效时一律按 Social 处理。

样本前三行用 `/whoami` 查询权限，依次得到 Owner、Social、Social。最后两行发送相同的 `/probe`，普通私聊被拒绝，主人私聊令进程内计数增加一次，输出一条 `probes` 记录。身份查询、测试动作和指定绑定文件的回放输出隐藏原始标识。

回放只用合成数据和合成绑定。输入者可以随意填写事件，不能用它认证真实用户或连接运维工具。线上身份必须来自经腾讯 SDK 验证的事件。

## 计划中的交互

同一群里有人聊线程池，也有人讨论午饭。群友引用“核心线程数怎么设”并追问“那最大值呢”，PQbot 应当根据引用、提及和发言人选中技术讨论。它只在有必要时构建本次上下文。值得保留的未决问题可以生成摘要，短暂闲聊会过期。

| 消息场景 | 模式 | 工具边界 |
| --- | --- | --- |
| 所有群聊，包括主人本人发言 | Social | 搜索公开资料，按需处理获准的图片、TXT 和 Markdown |
| 普通用户私聊 | Social | 受限工具，独立会话 |
| 已绑定的唯一主人私聊 | Owner | 在授权环境管理文件、命令和服务 |

所有场景共享核心人格。记忆按群和私聊隔离，取得相应授权后自动提取，不需要逐条确认。管理面板独立登录，部署者使用自己的域名和凭证。

## 如何参与

从 [首版父 Issue](https://github.com/ATRI-KWAII/PQbot/issues/1) 查看进度。开工前核对实时阻塞项与负责人。

请阅读[贡献说明](CONTRIBUTING.md)、[术语表](GLOSSARY.md)、[安全说明](SECURITY.md)和[平台调研](docs/research.md)。项目独立开发，与腾讯无隶属关系。

## DeepSeek 真机冒烟

1. 在测试机器人环境私下配置上述 QQ 凭证和 `DEEPSEEK_API_KEY`。模型为 Pi 内置的 `deepseek-flash`。可选 `QQBOT_OWNER_FILE` 指向受信绑定文件，两种模式都没有工具。只将获准向外部模型传输内容的测试群 OpenID 放入 `QQBOT_CHAT_GROUPS`，英文逗号分隔。全量接收授权不能代替外发授权。
2. 运行 `npm run qq`。测试私聊先发 `/help`，再发 `/ask 测试`，应只收到用途说明。发送 `/agree` 后发 `/ask 我给合成样本取名蓝莓`，等回复后再发 `/ask 样本叫什么`，检查能接上前文。授权群每条都真实 @ 机器人，另取样本名，检查回到原群且不串话。群内回答公开可见。
3. 发 `/stop` 后再次追问应只见用途说明。撤回取消在途生成并清空本地会话，无法收回已发给第三方的内容。按 Ctrl+C 退出。只记录成功与否，勿记录凭证、标识或正文。

仅外发共享人格、当前问题及同一身份最近两轮成功问答。群内按群和成员隔离。授权和历史只在内存中，闲置 15 分钟后失效，下次处理命令时清理。每次生成限时 60 秒。只接受明确的纯文本问题，跳过引用和附件。输入和答案各限 1500 个 UTF-16 单元，拒绝部分控制字符、提及和常见凭证标记。规则无法识别所有秘密，请勿提交敏感数据。失败或截断时提示重试。
