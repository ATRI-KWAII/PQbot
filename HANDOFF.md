# PQbot 项目交接

立项记录 · 2026-12-13 · 默认分支 `main`

## 已交付

- 独立的 MIT [公开仓库](https://github.com/ATRI-KWAII/PQbot)，TypeScript / Node.js / npm 工程和锁文件。默认模型 DeepSeek，腾讯 Node.js SDK 与 Pi 通过 npm 引入。
- [首版规格](https://github.com/ATRI-KWAII/PQbot/issues/1)及[仓库副本](docs/spec.md)、[架构](docs/architecture.md)、[术语](GLOSSARY.md)、[决策](docs/adr/)和[路线图](docs/roadmap.md)。
- 立项时包含 18 个子 Issue、28 条原生依赖、4 个里程碑。主规格保持打开。接手时以 GitHub 实时状态为准。
- [依赖检查](tests/dependencies.test.ts)覆盖 SDK 入口加载和 Pi 内存模型一轮问答。
- [#2 离线回放 QQ 对话](https://github.com/ATRI-KWAII/PQbot/issues/2)已在本分支实现。[回放入口](src/replay.ts)逐行处理合成事件，[帮助指令](src/help.ts)按应用、场景、会话和消息 ID 去重。状态仅在一次回放内保留。[测试](tests/replay.test.ts)检查出站目标、内容、次数、顺序和沉默原因。

## 复验 #2

使用 Node.js 24.10.0、npm 11.6.1。干净检出先运行 `npm ci --ignore-scripts`。

- #2 合入时运行 `npm run check`，类型检查和 7 项测试通过，其中 5 项为回放测试。
- `npm run replay` 读取 [6 条合成事件](examples/replay.jsonl)，第 1、2、6 行依次向模拟私聊、群、另一私聊回包。第 3 至 5 行依次显示未提及、重复、无效事件。自定义输入见[回放说明](README.zh-CN.md#离线回放-qq-对话)。
- 真实 QQ 未连接。DeepSeek 未调用。服务器未部署或验证。浏览器未验证。

## 复验 #3

[#3 腾讯 SDK](https://github.com/ATRI-KWAII/PQbot/issues/3) 使用 [SDK 入口](src/qq.ts) 和 [模拟网关测试](tests/qq.test.ts)。合并 #4 后执行 `npm ci --ignore-scripts` 和 `npm run check`，类型检查及 12 项测试通过。单独运行 `node --experimental-strip-types --test tests/qq.test.ts` 可复验本地 HTTP 与 WebSocket 网关。真实 SDK 先收到 401，再成功连接、断线重连并收到重投。预期私聊一次、群 @ 一次、授权群全量中的新提及一次。检查目标路径、原消息 ID、正文及次数。未启用模型或运维工具。

### 真实 QQ 测试步骤（本次未执行）

1. 准备测试机器人、测试私聊和测试群，在平台确认收发权限。用本机私密环境注入 `QQBOT_APP_ID` 和 `QQBOT_APP_SECRET`。只有已获全量授权的测试群才将群 OpenID 加入 `QQBOT_FULL_GROUPS`，多个用英文逗号分隔。留空时丢弃全量事件，独立的群 @ 事件仍可响应。
2. 执行 `npm run qq`，等待“QQ 已连接”。私聊发送 /help、在群内用客户端真正 @ 机器人并发送 /help，各核对原会话仅一条帮助。全量群另验普通 /help 沉默、明确提及只答一次。引用、附件、普通聊天均应沉默。
3. 短暂断网再恢复，保持进程运行。确认旧请求未重复回复，新请求仍可收到回复。按 Ctrl+C 结束。仅记录脱敏结论，不提交配置或聊天。
4. 幂等记录保存在本进程内，随有效请求增长，重启即清空。发送失败不自动补发。本次真实 QQ、DeepSeek、服务器和浏览器均未验证。

## 复验 #4

[#4 身份绑定](https://github.com/ATRI-KWAII/PQbot/issues/4) 已随提交 `0b9aeee` 合入 `main`。运行 `npm run check`，类型检查和 10 项测试通过。运行 `npm run replay -- examples/identity.jsonl examples/owner.json`，前三条分别为 Owner、Social、Social，后两条只有主人私聊产生一次计数。测试覆盖重启、换绑、伪造来源和执行时撤权。配置见[身份说明](README.zh-CN.md#离线验证唯一主人)。

真实 QQ 未连接，DeepSeek 未调用，服务器未验证，浏览器未验证。

## 接手前

先核对 `git status -sb`、`git remote -v` 及 [GitHub Issues](https://github.com/ATRI-KWAII/PQbot/issues)。遵循 [AGENTS.md](AGENTS.md)。不把公开规格中的目标写成现有功能。

1. [#2](https://github.com/ATRI-KWAII/PQbot/issues/2) 已合入并关闭。未配置模型、运维和群聊参与时腾讯 SDK 入口响应明确的 `/help`，群内明确的 `/vision` 只回限制提示，尚待真实账号联调。身份查询和 `/probe` 目前仅用于离线回放。
2. [#15 登录管理面板](https://github.com/ATRI-KWAII/PQbot/issues/15)已完成本地登录和状态验收，见下文。
3. [#7 群内追问](https://github.com/ATRI-KWAII/PQbot/issues/7)已覆盖本人引用和本地澄清。[#8 群聊参与](https://github.com/ATRI-KWAII/PQbot/issues/8)已覆盖可选接话与主动开题。[#9 压缩与遗忘](https://github.com/ATRI-KWAII/PQbot/issues/9)已有受控回放，见下文。

## 尚未实施

真实 QQ、DeepSeek 和运维目标待联调。身份绑定、模型聊天、并发调度和成员记忆已通过受控验证。面板已在隔离 Linux 环境验证 HTTPS 代理与版本回滚。正式站点、生产 DNS 和正式证书由部署者另行配置。上线所需的账号能力、视觉模型、授权及第三方处理条件仍需核实。实际域名和部署资料由部署者私下维护。

## 复验 #5

[#5 Pi 与 DeepSeek 对话](https://github.com/ATRI-KWAII/PQbot/issues/5) 已接入 QQ。干净工作树运行 `npm ci --ignore-scripts` 和 `npm run check`。单独运行 `node --experimental-strip-types --test tests/chat.test.ts` 检查六个交错身份的问答、拒绝、撤回、失败恢复和 DeepSeek 适配器的本地 HTTP 请求。默认未开启模型，配置及[真机冒烟](README.zh-CN.md#deepseek-真机冒烟)另列。真实 QQ 未连接，真实 DeepSeek 未调用，服务器未部署或验证，浏览器未验证。待核对真实群提及格式和模型账号可用性。

## 复验 #6

[#6 并发与中断](https://github.com/ATRI-KWAII/PQbot/issues/6) 在 QQ 聊天入口启用会话排队、短消息合并、Owner 私聊优先、模型与工具独立限流，以及 `/cancel`、`/stop` 和 Owner 私聊 `/stats`。用 `npm ci --ignore-scripts`、`npm run check` 复验。单独运行 `node --experimental-strip-types --test tests/scheduling.test.ts`，以可控时钟、合成 QQ 事件、真实 Pi 循环和挂起的替身模型及工具验证顺序、优先级、限流统计、释放名额和迟到结果抑制。

真实 QQ 未连接。真实 DeepSeek 未调用。服务器未部署或验证。浏览器未验证。后续运维指令的中止和授权检查见 #14。

## 复验 #7

[#7 找准回复对象](https://github.com/ATRI-KWAII/PQbot/issues/7)使用[群内追问规则](README.zh-CN.md#离线回放群内追问)，只关联同一成员本人在本群的成功问答。引用他人时在本地提示补充。普通群聊和面向他人的消息不触发命令。

- 干净检出运行 `npm ci --ignore-scripts`、`npm run check`。单独运行 `node --experimental-strip-types --test tests/attention.test.ts tests/qq-attention.test.ts` 复验指向、预算、过期、撤回、重复投递、连续补充和本地网关。
- `npm run replay:group` 的最后一次模型请求仅含共享人格、线程池原问答和当前追问。当前群收到一次 `follow-up` 回答，`other-quote` 只收到补充提示。用 `npm run replay` 复验 #2 的 6 行帮助指令样本。
- [网关测试](tests/qq-attention.test.ts)通过本机 HTTP 和 WebSocket 检查真实腾讯 SDK、Pi 循环和 DeepSeek 适配器。核对被动回包与展示引用都指向当前追问，引用预览、群和成员标识不进模型。

真实 QQ 未连接，待在获准测试群核对引用索引及客户端展示。真实 DeepSeek 未调用。服务器未部署或验证。浏览器未验证。

## 复验 #10

[#10 自动维护成员记忆](https://github.com/ATRI-KWAII/PQbot/issues/10) 已接入 QQ 聊天和 Pi 原生循环。[配置和指令](README.zh-CN.md#成员记忆)区分群接收、模型外发、群记忆授权和本人选择。默认不打开 SQLite。开启后仅保存本人在当前作用域明确表达的四类限定偏好。模型猜测、关系和权限不参与提取。

- 在干净检出中依次运行 `npm ci --ignore-scripts`、`npm run check`。合入 #6、#7 的版本在 Node.js 22.19.0 和 24.10.0 均通过类型检查和 51 项测试。`npm run replay` 复验 #2 的三条回包和三条沉默记录，`npm run replay:group` 复验 #7 的本人追问和引用他人的澄清。
- `npm run replay:memory` 以合成消息验证同名成员无偏好，重开数据库后回复绿茶，更正后仅有红茶，删除后重投授权和原消息没有出站回复，查询为空。
- `node --experimental-strip-types --test tests/memory.test.ts tests/qq-memory.test.ts` 的 15 项专项测试使用临时 SQLite、合成事件、Pi 原生循环、腾讯 SDK、本地网关与 DeepSeek 本地模拟端点。检查重启召回、同名成员与换绑隔离、更正、停用、删除、重投、合并和在途取消，核对出站目标、模型输入、10 KiB 预算及旧引用失效。Node 可能提示 SQLite 处于实验阶段。
- 另用三个独立 Node 进程依次写入合成偏好、重新授权后召回并删除、重放原消息，旧值没有恢复。删除防重依赖原消息 ID 的摘要，需随数据库保留。若后续新增摘要、索引或面板编辑路径，需同步处理更正与删除失效。

真实 QQ 未连接。真实 DeepSeek 未调用。服务器未部署或验证。浏览器未验证。待在获准的测试群核验实际提及、公开回包提示及长期记忆授权。

## 复验 #9

[#9 压缩与遗忘](https://github.com/ATRI-KWAII/PQbot/issues/9) 的[短期摘要](README.zh-CN.md#话题压缩与遗忘)沿用 #7 的身份范围和 15 分钟期限，#10 更正、删除时同步失效。未新增持久化。

- Node.js 24.10.0 干净检出运行 `npm ci --ignore-scripts`、`npm run check`。单独运行 `node --experimental-strip-types --test tests/summary.test.ts` 可检查容量淘汰、到期、引用冲突、隔离、撤回、删除及失败降级。
- `npm run replay:summary` 用同一组消息打断讨论并插入 34 轮闲聊。两组各请求摘要 1 次，最大输入均为 1059 字节。第 6 分钟按话题追问时成功组输入 352 字节，失败组 147 字节。连同引用追问，分别命中 2/2、0/2。第 15 分钟两组输入均为 147 字节，旧内容均未命中。命中由受控模型读取实际输入判定，不能推断真实摘要质量。
- 真实 QQ 未连接，真实 DeepSeek 未调用，服务器未验证，浏览器未验证。待在授权环境验证摘要结构、关键词误判及同群排队延迟。未接入 QQ 单条消息撤回事件。

## 复验 #8

[#8 选择何时参与群聊](https://github.com/ATRI-KWAII/PQbot/issues/8) 默认关闭。[配置与示例](README.zh-CN.md#选择何时参与群聊)区分全量接收、接话和主动消息。只使用受信文件内经部署者核实的公开信息。首版按字面匹配公开问题，不判断复杂语义，不自动采集来源。

- Node.js 24.10.0、npm 11.6.1 下运行 `npm ci --ignore-scripts`、`npm run check`。单独复验用 `node --experimental-strip-types --test tests/participation.test.ts tests/qq-participation.test.ts`。
- [合成回放](tests/participation.test.ts)使用可控时间，检查撤销主动权限、独立群配置、机器人、刷屏、过期、去重、冷却和脱敏日志。[本地网关](tests/qq-participation.test.ts)使用真实腾讯 SDK，核对一条无引用主动消息、一条指向当前提问的接话、同群两条明确命令回包。普通聊天没有发往模型。
- 真实 QQ 未连接。待在获准测试群核对时间戳、机器人标识、被动回复条件、主动消息额度和展示。真实 DeepSeek 未调用。服务器未部署或验证。浏览器未验证。

## 复验 #11

[#11 搜索公开网页](https://github.com/ATRI-KWAII/PQbot/issues/11) 已接入聊天入口。[配置与授权](README.zh-CN.md#搜索公开网页)默认关闭。搜索轮次只提供无参数的 Pi 搜索工具，Owner 私聊也不携带其他工具。普通对话不自动外发搜索词。

- Node.js 24.10.0 干净安装 `npm ci --ignore-scripts` 后运行 `npm run check`，类型检查和 68 项测试通过。
- `node --experimental-strip-types --test tests/search.test.ts` 复验 6 项。合成 QQ 事件经过真实 Pi 循环，替换模型、DNS 和 HTTPS 传输。覆盖双来源及最终地址、关键词隔离、跳过检索、伪造引用、空结果、超时、撤回、受限地址、跳转和网页诱导。未使用真实运维目标。
- 真实 QQ 未连接，真实 DeepSeek 未调用，服务器未部署或验证，浏览器未验证。实际搜索端点、DNS、TLS 和公网网页未联调。待在获准环境按配置示例核对端点返回格式、引用质量及 QQ 链接展示。

## 复验 #12

[#12 阅读群附件](https://github.com/ATRI-KWAII/PQbot/issues/12) 已接入 QQ 和 Pi。[配置及真机核对步骤](README.zh-CN.md#阅读群附件)列出独立群授权、下载主机和单次 `/read`。默认关闭，图片仅告知限制。每次独立使用有界内存，不创建临时文件。

- Node.js 24.10.0 下运行 `npm ci --ignore-scripts` 和 `npm run check`。专项命令为 `node --experimental-strip-types --test tests/attachments.test.ts tests/qq-attention.test.ts`。
- 合成群事件、受控响应流和 Pi 回放覆盖同名文件跨群隔离、带操作指令的 Markdown、无工具执行、拒绝跳转与伪装、超限、异常、超时、取消及撤回。腾讯 SDK 本机网关验证图片重投仅回一次限制提示。
- 真实 QQ 及附件 CDN 未连接。真实 DeepSeek 未调用。服务器未部署或验证。浏览器未验证。待确认真实同条消息格式、授权主机、响应类型及模型解释质量。

## 复验 #13

[#13 看图回答](https://github.com/ATRI-KWAII/PQbot/issues/13) 默认关闭。按[配置说明](README.zh-CN.md#群内看图回答)授权群和视觉提供方。启动先核验 Pi 输入类型，再发一张随机合成图自检。本人在群内同意聊天后，用 `/vision` 单次授权当前图片和问题。`/read` 仍不下载图片。

- 干净检出执行 `npm ci --ignore-scripts`、`npm run check`。Node.js 22.19.0 和 24.10.0 通过类型检查和 107 项测试。执行 `node --experimental-strip-types --test tests/vision.test.ts tests/qq-vision.test.ts` 单独复验 25 项。加上 `tests/attachments.test.ts tests/qq-attention.test.ts` 可同时复验 #12。
- 腾讯 SDK 使用本机 HTTP 和 WebSocket 网关。Pi 视觉适配器向受控端点发起独立自检和一次图片问答，端点解码请求中的像素。核对原群、消息 ID、引用、重投、两群同名图片交错和既有偏好隔离。图中指令与模型工具请求均无执行效果。
- 纯文本、忽略图片的端点、未授权或缺配置时不下载。损坏、超限、服务拒绝和超时都有明确提示，撤回和停机中止在途工作。另将临时目录指向独立空目录重跑两组视觉测试，结束时均无残留。令本机自检端点保持响应流打开，约 10 秒后连接关闭，看图未启用。
- 真实 QQ 和附件 CDN 未连接。真实 DeepSeek 和其他真实视觉模型未调用。服务器只测本机可丢弃服务，未部署。浏览器用本机 Chrome 执行 `npm run panel:browser` 通过 #15 登录、状态和退出回归。待按[真实视觉能力核验](README.zh-CN.md#真实视觉能力核验)检查账号、同条消息格式、模型读图与实际群内展示。

## 复验 #14

[#14 主人私聊运维](https://github.com/ATRI-KWAII/PQbot/issues/14) 仅接受已绑定私聊的原始 `/ops` 指令。[配置与限制](README.zh-CN.md#主人私聊运维)列出文件、命令、服务和脱敏日志的授权方法。

- Node.js 24.10.0 运行 `npm ci --ignore-scripts`、`npm run check`，合并 #11 和 #12 后类型检查及 80 项测试通过。单独运行 `node --experimental-strip-types --test tests/operations.test.ts` 复验 5 项。
- 真实腾讯 SDK 连接本机模拟网关。临时 HTTP 服务重启一次后返回新文件内容，重复命令只写一次标记。核对私聊路径和消息 ID、固定回执、日志脱敏、拒绝伪造来源、取消和超时后命令进程退出、失效绑定和目标变更拦截。
- 真实 QQ 未连接，待核对原始私聊字段与转发标识。真实 DeepSeek 未调用。服务器仅本机可丢弃服务，未验证生产主机、Linux 权限和进程组。浏览器未验证。

## 复验 #15

[#15 登录管理面板](https://github.com/ATRI-KWAII/PQbot/issues/15) 的[初始化和使用](README.zh-CN.md#本地管理面板)独立于 QQ Owner。仅在显式启用 QQ 时读取同进程 SDK 的连接状态。

- Node.js 24.10.0 干净安装 `npm ci --ignore-scripts`，执行 `npm run check`。专项命令 `node --experimental-strip-types --test tests/panel.test.ts tests/qq.test.ts` 验证初始化、拒绝未授权访问、退出撤销及本地模拟网关的认证失败、上线、断线、恢复和停止。
- 本机 Chrome 设置 `PANEL_BROWSER` 后运行 `npm run panel:browser`。匿名页面无状态，匿名接口 401，写入 403。错误密钥被拒，正确登录后刷新可见三种合成状态，退出重放旧 Cookie 仍被拒。
- 真实 QQ 未连接。真实 DeepSeek 未调用。服务器仅本机回环，未部署，HTTPS 反向代理待后续验证。浏览器已通过本机 Chrome 验证。

## 复验 #16

[#16 检查回复](https://github.com/ATRI-KWAII/PQbot/issues/16)接入原有独立登录面板、QQ 收发路径和 Pi 原生循环。[面板使用说明](README.zh-CN.md#检查回复)包含同进程运行方式、群别名、时间筛选和 Token 可用性语义。

- Node.js 24.10.0、npm 11.6.1 下运行 `npm ci --ignore-scripts`、`npm run check`。本机腾讯 SDK 网关与 DeepSeek 模拟端点复验群引用、跳过、已报告和缺失的 Token。合成测试核对实际模型输入及摘要和成员记忆标记、并发等待和释放。
- 设置 `PANEL_BROWSER` 指向本机 Chrome，运行 `npm run panel:browser`。覆盖两个群和一个私聊交错回放、按群和 UTC 时间定位、工具状态、匿名及过期拒绝、旧 Cookie 撤销和脱敏。
- 真实 QQ 未连接。真实 DeepSeek 未调用。浏览器已在本机 Chrome 验收。部署验收见 #18。

## 复验 #17

[#17 面板管理人格和记忆](https://github.com/ATRI-KWAII/PQbot/issues/17) 使用[本地管理设置](README.zh-CN.md#编辑人格群设置和成员记忆)。群设置受部署列表约束。群记忆需另设面板展示范围，有效记录只现场读取已同意的限定偏好。旧库在成员下次进入可用的群记忆路径时补齐群索引。

- 干净检出运行 `npm ci --ignore-scripts`、`npm run check`。设置 `PANEL_BROWSER` 指向本机 Chrome 后运行 `npm run panel:browser`。
- 浏览器验收使用本地 HTTP 和 WebSocket 网关、腾讯 SDK、Pi 原生循环、DeepSeek 本地模拟端点和临时 SQLite。编辑人格后检查两群下一次请求，暂停一群后检查另一群照常回复。更正和删除后检查下一轮、旧引用、重启及重投。覆盖无效输入、未授权群、跨站请求、匿名写入和人格提权文本。
- 真实 QQ 未连接。真实 DeepSeek 未调用。服务器仅本机回环，未部署或验证 HTTPS 反向代理。浏览器使用本机 Chrome 验收。

## 复验 #18

[#18 独立部署与回滚](https://github.com/ATRI-KWAII/PQbot/issues/18) 的 [Linux 运维手册](docs/deploy.md) 包含 systemd 最小权限服务、私有配置、状态目录和 Nginx HTTPS 虚拟主机模板。面板仍监听回环。设置 PANEL_PUBLIC_ORIGIN 后按该来源核对 Host 和登录 Origin，并设置 Secure Cookie。

- Windows 与 Ubuntu 26.04.1 LTS（WSL2）上用 Node.js 24.10.0、npm 11.6.1 执行 `npm run check`，均通过类型检查和 109 项测试。
- 服务器演练使用真实 systemd、Nginx 1.28.3、腾讯 SDK 和仅回环的 Linux 网络命名空间。复验命令为 `sudo unshare --net -- bash deploy/rehearse.sh`。两个 .test 域名使用临时证书，由 curl 校验 HTTPS。检查匿名接口、跨来源 POST、错误密钥、Secure 会话及退出撤销。QQ 在线、离线、恢复过程复用面板会话，重启后 SDK 重新握手且旧 Cookie 失效。
- 故障版本使面板返回 502，切回正常版本后重新登录并恢复在线。从停服备份恢复私有配置、面板密钥和合成 SQLite 数据，数据库完整性及记录通过核对。同机 HTTPS 测试站点在重启、回滚和恢复期间的持续探测均成功。演练退出清理临时进程、单元、账号及文件。
- 浏览器使用本机 Chrome 执行 `npm run panel:browser`，登录、状态、退出、回复检查和管理设置共三项回归通过。HTTPS 代理链路由 curl 验证，匿名请求访问回复记录返回 401、写入设置返回 403，登录后可读取记录并保存设置。真实 QQ、真实 DeepSeek、正式服务器、生产 DNS 和正式证书待真实环境联调。

## 复验 #19

[#19 首版综合验收](https://github.com/ATRI-KWAII/PQbot/issues/19) 的[报告与发布前检查表](docs/acceptance.md)逐项对应 #1 的 40 个用户故事。受控验收通过，生产发布仍待真实服务核验。

- Windows、Node.js 24.10.0、npm 11.6.1。干净检出执行 `npm ci --ignore-scripts`、`npm run check`，类型检查和 110 项测试通过。五组回放命令见报告。用 `node --experimental-strip-types --test tests/traffic.test.ts` 复验 400 条交错事件，160 条有效问题均只答一次，无误答和乱序。
- 浏览器使用本机 Chrome 执行 `npm run panel:browser`，三项通过。服务器沿用 #18 的隔离 Linux 部署和回滚记录。真实 QQ、DeepSeek、生产站点均未验证。下一步按报告联调并复查最终发布包。
