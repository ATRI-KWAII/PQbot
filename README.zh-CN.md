# PQbot

**Pi + QQ Bot**。在群里，它能接上被打断的话题，也知道什么时候该保持沉默。只有绑定的主人私聊它时，它才可以在授权范围内管理服务器。

[English](README.md) · [首版规格](docs/spec.md) · [路线图](docs/roadmap.md) · [架构](docs/architecture.md) · [MIT](LICENSE)

## 目前能验证什么

项目已立项。仓库已提供 Node.js / TypeScript 工程、依赖锁、测试和设计文档。现在可以验证腾讯 SDK 加载和 Pi 原生循环的离线问答。真实 QQ 收发、DeepSeek、群聊逻辑、服务器运维和管理面板均待实现。

准备 Git、npm 和 Node.js 22.19 以上版本，推荐 Node.js 24。首次安装会联网，检查过程无需账号、密钥或外部模型。

```sh
git clone https://github.com/ATRI-KWAII/PQbot.git
cd PQbot
npm ci --ignore-scripts
npm run check
```

预期结果为类型检查成功，两项依赖测试通过。测试采用 Pi 内存模型，不会向 QQ 发消息。

## 计划中的交互

同一群里有人聊线程池，也有人讨论午饭。群友引用“核心线程数怎么设”并追问“那最大值呢”，PQbot 应当根据引用、提及和发言人选中技术讨论。它只在有必要时构建本次上下文。值得保留的未决问题可以生成摘要，短暂闲聊会过期。

| 消息场景 | 模式 | 工具边界 |
| --- | --- | --- |
| 所有群聊，包括主人本人发言 | Social | 搜索公开资料，按需处理获准的图片、TXT 和 Markdown |
| 普通用户私聊 | Social | 受限工具，独立会话 |
| 已绑定的唯一主人私聊 | Owner | 在授权环境管理文件、命令和服务 |

所有场景共享核心人格。记忆按群和私聊隔离，取得相应授权后自动提取，不需要逐条确认。管理面板独立登录，部署者使用自己的域名和凭证。

## 如何参与

从 [首版父 Issue](https://github.com/ATRI-KWAII/PQbot/issues/1) 查看进度。初始可并行工作为 [离线回放](https://github.com/ATRI-KWAII/PQbot/issues/2) 和 [管理面板登录](https://github.com/ATRI-KWAII/PQbot/issues/15)。开工前核对实时阻塞项与负责人。

请阅读[贡献说明](CONTRIBUTING.md)、[术语表](GLOSSARY.md)、[安全说明](SECURITY.md)和[平台调研](docs/research.md)。项目独立开发，与腾讯无隶属关系。
