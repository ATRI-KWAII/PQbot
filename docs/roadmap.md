# PQbot 首版路线图

[首版规格](https://github.com/ATRI-KWAII/PQbot/issues/1) · [所有里程碑](https://github.com/ATRI-KWAII/PQbot/milestones) · [用户故事](spec.md#user-stories)

按 GitHub 的原生阻塞关系安排开发。里程碑用于归类，不要求串行。立项时 [#2](https://github.com/ATRI-KWAII/PQbot/issues/2) 和 [#15](https://github.com/ATRI-KWAII/PQbot/issues/15) 可立即开工。以下是拆分时的依赖快照，当前状态以 Issue 为准。

## [M1 · QQ 接入与身份](https://github.com/ATRI-KWAII/PQbot/milestone/1)

从离线回放到腾讯 SDK 接入，验证唯一主人、Social 边界与 Pi 多轮对话。

| 任务 | 前置 Issue | 故事 | 本项验收目标 |
| --- | --- | --- | --- |
| [#2 离线回放 QQ 对话](https://github.com/ATRI-KWAII/PQbot/issues/2) | 无 | 1, 4 | 让贡献者在干净检出中输入合成的 QQ 事件，看到发往正确会话的确定性回复。首个例子用帮助指令即可，不需要模型或平台账号。 |
| [#3 接通腾讯 SDK](https://github.com/ATRI-KWAII/PQbot/issues/3) | [#2](https://github.com/ATRI-KWAII/PQbot/issues/2) | 2–4 | 在自行配置的测试机器人上，用与离线回放一致的帮助指令验证从 QQ 连接、事件接收一直到原会话回复的路径。 |
| [#4 绑定唯一主人](https://github.com/ATRI-KWAII/PQbot/issues/4) | [#2](https://github.com/ATRI-KWAII/PQbot/issues/2) | 5–8 | 让部署者在受信环境配置唯一私聊身份，用查询当前身份的命令看见模式和权限差异，不公开原始标识。 |
| [#5 用 Pi 和 DeepSeek 对话](https://github.com/ATRI-KWAII/PQbot/issues/5) | [#4](https://github.com/ATRI-KWAII/PQbot/issues/4) | 2, 7, 9–11 | 让一名用户在私聊或群 @ 发出问题并追问。两种模式复用 Pi Agent Loop，按作用域和授权独立构建上下文。 |

## [M2 · 群聊与记忆](https://github.com/ATRI-KWAII/PQbot/milestone/2)

在并发群聊里找准对象、决定何时回应，限制上下文并维护成员记忆。

| 任务 | 前置 Issue | 故事 | 本项验收目标 |
| --- | --- | --- | --- |
| [#6 并发与中断](https://github.com/ATRI-KWAII/PQbot/issues/6) | [#5](https://github.com/ATRI-KWAII/PQbot/issues/5) | 12–16, 37 | 当一个群等待慢工具时，其他群仍能获得回复。主人可优先提交并停止自己的任务，连续补充不会导致机器人逐条抢答。 |
| [#7 找准回复对象](https://github.com/ATRI-KWAII/PQbot/issues/7) | [#5](https://github.com/ATRI-KWAII/PQbot/issues/5) | 17–18 | 在群内同时讨论午饭和线程池时，让发言人引用旧问题追问“你觉得呢”，机器人能接对话题并回复正确的人。 |
| [#8 选择何时参与群聊](https://github.com/ATRI-KWAII/PQbot/issues/8) | [#7](https://github.com/ATRI-KWAII/PQbot/issues/7) | 19–21 | 群聊可以从仅 @ 切换到有选择地参与。机器人在有可靠新信息且获准时也能主动开启话题。 |
| [#9 压缩与遗忘](https://github.com/ATRI-KWAII/PQbot/issues/9) | [#7](https://github.com/ATRI-KWAII/PQbot/issues/7) | 22–24 | 群成员隔一段时间再追问旧问题时能接续重点，短暂闲聊自然消失。无需给每段对话分配永久会话。 |
| [#10 自动维护成员记忆](https://github.com/ATRI-KWAII/PQbot/issues/10) | [#5](https://github.com/ATRI-KWAII/PQbot/issues/5) | 25–27 | 允许 PQbot 在授权范围内自行提取值得记住的偏好，用户可查看、更正、停用或删除自己的记录，无需每条记忆都确认。 |

## [M3 · 工具与运维](https://github.com/ATRI-KWAII/PQbot/milestone/3)

在授权范围内搜索、处理附件和图片，仅在主人私聊中执行运维。

| 任务 | 前置 Issue | 故事 | 本项验收目标 |
| --- | --- | --- | --- |
| [#11 搜索公开网页](https://github.com/ATRI-KWAII/PQbot/issues/11) | [#5](https://github.com/ATRI-KWAII/PQbot/issues/5) | 28, 32 | 用户提到需要核实的公开资料时，PQbot 可在授权范围自行决定检索并给出可核对的来源。 |
| [#12 阅读群附件](https://github.com/ATRI-KWAII/PQbot/issues/12) | [#5](https://github.com/ATRI-KWAII/PQbot/issues/5) | 29, 32 | 群成员发送 TXT、Markdown 或图片并提出请求时，Social 只获取当前授权消息中的受支持附件，解释文本或告知图像处理能力。 |
| [#13 看图回答](https://github.com/ATRI-KWAII/PQbot/issues/13) | [#12](https://github.com/ATRI-KWAII/PQbot/issues/12) | 30–31 | 群成员提问一张图片时，只有获得许可且模型具备视觉能力才进行解读。 |
| [#14 主人私聊运维](https://github.com/ATRI-KWAII/PQbot/issues/14) | [#5](https://github.com/ATRI-KWAII/PQbot/issues/5) | 32–34 | 主人在私聊中查看测试服务、编辑文件、执行命令和管理服务。保留完整的已授权运维能力，同时隔离 Social。 |

## [M4 · 面板与交付](https://github.com/ATRI-KWAII/PQbot/milestone/4)

通过面板管理和检验行为，在隔离环境复验部署与回滚。面板登录可以与 M1 并行。

| 任务 | 前置 Issue | 故事 | 本项验收目标 |
| --- | --- | --- | --- |
| [#15 登录管理面板](https://github.com/ATRI-KWAII/PQbot/issues/15) | 无 | 35 | 部署者可在本地启动面板并通过独立身份认证查看服务在线状态。此入口可脱离真实机器人单独验收。 |
| [#16 在面板检查回复](https://github.com/ATRI-KWAII/PQbot/issues/16) | [#15](https://github.com/ATRI-KWAII/PQbot/issues/15)、[#7](https://github.com/ATRI-KWAII/PQbot/issues/7) | 36–37 | 主人选取一次回复或跳过事件，能解释 PQbot 为什么参与、选中了哪些信息、用了什么工具及多少 Token。 |
| [#17 在面板管理人格和记忆](https://github.com/ATRI-KWAII/PQbot/issues/17) | [#15](https://github.com/ATRI-KWAII/PQbot/issues/15)、[#10](https://github.com/ATRI-KWAII/PQbot/issues/10) | 11, 26, 38 | 主人在面板编辑核心人格、扩展偏好、群消息选项及可管理的记忆，在下一轮真实应用流程看到生效范围。 |
| [#18 独立部署与回滚](https://github.com/ATRI-KWAII/PQbot/issues/18) | [#3](https://github.com/ATRI-KWAII/PQbot/issues/3)、[#15](https://github.com/ATRI-KWAII/PQbot/issues/15) | 39 | 在隔离 Linux 环境使用自己的测试域名启动机器人和面板，验证与同机网站共存，升级失败时可恢复。 |
| [#19 首版综合验收](https://github.com/ATRI-KWAII/PQbot/issues/19) | [#6](https://github.com/ATRI-KWAII/PQbot/issues/6)、[#8](https://github.com/ATRI-KWAII/PQbot/issues/8)、[#9](https://github.com/ATRI-KWAII/PQbot/issues/9)、[#10](https://github.com/ATRI-KWAII/PQbot/issues/10)、[#11](https://github.com/ATRI-KWAII/PQbot/issues/11)、[#13](https://github.com/ATRI-KWAII/PQbot/issues/13)、[#14](https://github.com/ATRI-KWAII/PQbot/issues/14)、[#16](https://github.com/ATRI-KWAII/PQbot/issues/16)、[#17](https://github.com/ATRI-KWAII/PQbot/issues/17)、[#18](https://github.com/ATRI-KWAII/PQbot/issues/18) | 40 | 从一份干净的开源检出复现首版，按实际运行范围交付可审阅的验收报告和发布前检查表。 |

## 验收证据

每项附可复验步骤、可观察结果、仍未覆盖的条件。自动化测试须使用合成数据。涉及真实账号、测试群、模型、浏览器或部署环境时，单列实际环境及其验证状态，避免用模拟结果证明线上可用。
