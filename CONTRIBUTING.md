# 参与 PQbot

从[路线图](docs/roadmap.md)选择子 Issue，核对 GitHub 上的前置项、现有评论和负责人。阅读[术语表](GLOSSARY.md)及相关 [ADR](docs/adr/)。已认领的工作先协调，变更范围可先在原 Issue 说明。

## 本地验证

使用 Node.js 22.19+ 和 npm，推荐 Node.js 24。第一次运行 `npm ci --ignore-scripts`，再运行 `npm run check`。锁文件应与依赖变更一起提交。无需填写任何个人凭证。

用 `npm run replay` [离线回放合成 QQ 事件](README.zh-CN.md#离线回放-qq-对话)。[回放测试](tests/replay.test.ts)检查实际出站记录、次数和顺序。后续业务测试还要观察持久状态与工具副作用。用可控时钟和模型代替线上等待。权限相关改动同时提供允许与拒绝的例子。面板改动另附浏览器验证。

## 提交改动

- 聚焦一个可验证行为，在 PR 中关联子 Issue。请勿使用自动关闭父规格的措辞。
- 列出测试、未验证项和行为变化。若有新术语或架构变化，同步更新文档。
- 只使用合成消息和假标识。提交前检查暂存差异，尤其注意模型请求、附件、截屏和日志。发现安全问题请先阅读 [SECURITY.md](SECURITY.md)。
- 提交贡献表示同意按本项目 [MIT 许可证](LICENSE) 发布相应贡献。
