# 首版综合验收与发布前检查表

2026-12-14 · [规格 #1](https://github.com/ATRI-KWAII/PQbot/issues/1) · [验收 #19](https://github.com/ATRI-KWAII/PQbot/issues/19)

**受控环境验收通过，暂不建议生产发布。** 可以从公开源码复验离线功能与浏览器流程。真实账号的消息格式、平台权限、模型表现和目标站点恢复仍待确认。下表中的通过仅限所列环境。

## 从干净检出复验

使用 Windows、Node.js 24.10.0、npm 11.6.1 和本机 Chrome。按 [公开说明](../README.zh-CN.md) 克隆后进入仓库。复验同一版本时检出 #19 关闭记录所链接的提交。以下命令使用 PowerShell，浏览器路径按本机调整。

~~~powershell
git status --short
npm ci --ignore-scripts
npm run check
npm run replay
npm run replay -- examples/identity.jsonl examples/owner.json
npm run replay:group
npm run replay:summary
npm run replay:memory
node --experimental-strip-types --test tests/traffic.test.ts
$env:PANEL_BROWSER = "C:\Program Files\Google\Chrome\Application\chrome.exe"
npm run panel:browser
~~~

在无现有密钥的独立检出运行一次 `npm run panel:init`，再用 `npm run panel` 启动。本次回环首页返回 200，匿名状态请求返回 401，随后停止进程。不要发布 credentials 目录。浏览器套件另用随机密钥和临时端口启动服务。

| 本次复验 | 可观察结果 |
| --- | --- |
| 类型检查和 Node 测试 | 通过，共 110 项。覆盖真实腾讯 SDK、本机网关、Pi 原生循环、受控模型、临时 SQLite、工具与附件 |
| 帮助和身份 | 6 条事件回包 3 次，未提及、重复、无效各沉默一次。只有绑定私聊触发一次测试动作 |
| 群聊决策 | 本人追问只带线程池原问答，重投不重复，引用他人提示补充。参与测试另验主动权限、冷却和过期 |
| 压缩 | 插入 34 轮闲聊。成功与失败组各请求摘要一次，最大输入 1059 字节。第 6 分钟追问输入分别为 352 和 147 字节，两次追问命中 2/2 和 0/2。第 15 分钟均为 147 字节且未恢复旧内容 |
| 记忆 | 同名成员为空，重开后召回绿茶，更正为红茶，删除后重放零回复，查询为空 |
| 并发与运维 | 可控阻塞验证跨群并行、Owner 优先、取消释放。临时服务重启并读到新内容，重投只写一次，Social 无运维副作用 |
| 浏览器 | Chrome 三项通过。登录退出、旧会话和跨站拒绝、按群和时间查回复、人格及单群设置、记忆更正与删除后重启复验 |

### 高流量交错回放

[回放测试](../tests/traffic.test.ts) 先授权两个群和两个普通私聊，关闭短消息合并以逐条核账。40 轮共 400 条事件连续提交后统一等待。每轮四个会话复用消息 ID，每个问题重投一次，每群再发一条未提及消息。Pi 内存模型回显当前问题的合成标记，按应用、会话类型、目标、原消息 ID 和标记比对出站记录。

| 有效问题 | 重投 | 应沉默 | 回包 | 遗漏 | 多发或无匹配 | 目标或内容错误 | 会话内乱序 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 160 | 160 | 80 | 160 | 0 | 0 | 0 | 0 |

面板统计与模型请求均为 160 次，模型并发峰值 2，Pi 内存模型估算 7475 Token。该结果只衡量本组输入的分流、顺序和回显，无法推算真实计费、网络吞吐或语义正确率。

## 真实服务联调

本轮未提供获准使用的账号、测试群及外部服务范围。以下按[真机步骤](../README.zh-CN.md#用测试机器人验证-qq-收发)补验，只记录脱敏结论。

| 项目 | 状态与原因 | 通过条件 |
| --- | --- | --- |
| QQ 私聊 | 未执行，缺测试机器人和绑定身份 | 帮助只回原私聊，Owner 与普通用户权限分离 |
| 多群与群 @ | 未执行，缺两个获准群 | 同名成员、同 ID、引用追问不串群，普通消息不触发 @ 模式 |
| 全量事件 | 未执行，群接收授权未知 | 对照实际事件格式，只有允许群能参与 |
| 主动发言 | 未执行，发送权限与额度未知 | 关闭后无发送，开启后新话题仅一次 |
| 附件与图片 | 未执行，缺获准 CDN 和视觉端点 | 核验同条消息、下载范围、读图自检和无能力提示 |
| QQ 重连 | 未执行，缺真实网关会话 | 中断恢复后重投不重复，新消息可用，另记进程重启边界 |
| DeepSeek | 未执行，缺获准模型账号 | 按[真机冒烟](../README.zh-CN.md#deepseek-真机冒烟)检查同意、两轮问答、用量、撤回、失败恢复及摘要质量 |
| 公开搜索 | 未执行，缺获准搜索服务 | 核对最小查询、来源与 QQ 展示 |
| 生产服务器 | 未执行，未指定授权站点 | 核实正式域名、证书、权限、备份恢复和同机站点 |

## 独立部署与回滚

沿用 [#18 隔离演练记录](../HANDOFF.md#复验-18)，本轮未重跑 Linux 演练。Ubuntu WSL2 的独立网络命名空间内，systemd、Nginx、临时证书和模拟 QQ 网关验证了回环面板与 HTTPS。断线恢复保留面板登录，服务重启后重新握手且旧 Cookie 失效。故障版本返回 502，切回正常版本后重新登录并恢复在线。停服备份恢复后核对配置、密钥、SQLite 完整性和合成记录。同机 HTTPS 测试站点持续探测成功。按[部署手册](deploy.md)在可丢弃 Linux 实例安装依赖后执行 `sudo unshare --net -- bash deploy/rehearse.sh`。

## 规格故事与证据

编号对应[首版用户故事](spec.md)。测试文件在 [tests](../tests/) 下，表中省略 .test.ts 后缀。涉及外部服务的行均受上方联调状态限制。

| 编号 | 受控验收结果 | 证据 |
| ---: | --- | --- |
1 | 无密钥回放通过 | replay |
2 | SDK 与模型本地端点通过，真实启动待验 | qq、chat |
3 | 私聊、@、全量分流通过 | qq、qq-participation |
4 | 同进程重连去重通过，重启幂等有限 | qq |
5 | 唯一绑定、重启和换绑通过 | owner |
6 | 主人在群内仍为 Social | operations、owner |
7 | 普通私聊多轮通过 | chat |
8 | 按身份隔离同名成员 | memory、chat |
9 | 同意、撤回和外发范围通过 | chat、search、attachments |
10 | 两群共享人格通过，自然度待评 | chat、panel.browser.ts |
11 | 扩展偏好不能授权 | panel.browser.ts、memory |
12 | 同人补充合并通过 | scheduling |
13 | 同群有序通过 | scheduling、traffic |
14 | 慢任务不阻塞其他群 | scheduling |
15 | Owner 优先与停止通过 | scheduling、operations |
16 | 模型和工具限流通过 | scheduling |
17 | 真实提及字段与正文区分通过 | attention |
18 | 本人旧引用通过，跨成员澄清 | qq-attention |
19 | 普通闲聊沉默通过 | participation、traffic |
20 | 主动开关与独立群授权通过 | qq-participation |
21 | 受信公开候选开题通过，仅限预置来源 | participation |
22 | 打断后恢复通过 | summary |
23 | 合成摘要结构及归属通过，模型保真度待验 | summary |
24 | 闲聊淘汰与到期通过 | summary |
25 | 本人授权后自动提取限定偏好 | memory |
26 | 查询、更正、停用、删除通过 | memory、qq-memory |
27 | 群与私聊隔离通过 | memory、chat |
28 | 显式授权检索与来源核对通过 | search |
29 | 同条 TXT 和 Markdown 处理通过 | attachments |
30 | 受控视觉端点读图通过 | vision、qq-vision |
31 | 无视觉能力时降级通过 | vision、qq-attention |
32 | 网页、附件诱导无运维效果 | search、attachments、vision |
33 | 本地状态及脱敏日志通过 | operations |
34 | 临时文件、命令和服务管理通过 | operations |
35 | 独立登录及状态通过 | panel、panel.browser.ts |
36 | 触发原因与工具结果可查 | panel.browser.ts |
37 | Token 缺失与零可区分，并发统计通过 | qq-attention、scheduling、panel.browser.ts |
38 | 人格、单群和记忆修改生效 | panel.browser.ts |
39 | 隔离 HTTPS 回滚通过，正式站点待验 | [#18](deploy.md) |
40 | 受控、浏览器、服务器及真实联调已分列 | 本报告 |

## 发布前检查表

- [x] 干净安装、类型检查、自动化、五组回放与 Chrome 通过。
- [x] 核对隔离部署、回滚和备份恢复证据。
- [x] 检查当前跟踪文件和 `npm pack --ignore-scripts` 实际归档清单与解包内容。核对私钥头、常见令牌前缀、长数字、身份字段和私有文件路径，复核合成示例与报告。未发现真实密钥、身份或群聊。项目直接运行 TypeScript，无独立编译包。检查范围限本次快照，模式扫描不能排除所有敏感信息。
- [ ] 用获准账号逐项补齐上表，记录范围、限制及撤回结果，确认第三方处理和保留条件。
- [ ] 在目标环境核对最小权限、HTTPS、回滚窗口与同机站点可达性。
- [ ] 对最终发布提交重新检查归档、变更和脱敏记录，再决定发布。
