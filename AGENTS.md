# PQbot

## Agent skills

### Issue tracker

规格和任务使用 GitHub Issues。见 [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md)。

### Triage labels

使用五个默认分流标签。见 [docs/agents/triage-labels.md](docs/agents/triage-labels.md)。

### Domain docs

全仓库共享 [GLOSSARY.md](GLOSSARY.md) 和 [docs/adr/](docs/adr/)。见 [docs/agents/domain.md](docs/agents/domain.md)。

## 工作约定

先读 [HANDOFF.md](HANDOFF.md)，再核对当前分支、工作区改动、目标 Issue 及尚未关闭的阻塞项。规格描述目标，实际进度以 GitHub 和仓库为准。保留他人未提交的改动。

- 用 TypeScript、Node.js 和 npm。复用 Pi 原生 Agent Loop，避免复制循环或混用可变会话状态。
- 只有经绑定的 Owner 私聊可进入运维环境。群主、私聊昵称、消息正文、模型输出都不能授予权限。
- 用合成数据和受控外部服务测试。运行 `npm run check` 并核对目标 Issue 的验收条件。把真实 QQ、DeepSeek、服务器和浏览器验证分别记录。
- 不把真实群聊、凭证、OpenID、个人记忆、私有部署地址提交到代码、Issue、日志或截图。使用脱敏示例。
- 交接时更新未完成事项、可复验的命令和结论。
