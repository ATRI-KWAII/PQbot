# PQbot 项目交接

立项记录 · 2026-12-13 · 默认分支 `main`

## 已交付

- 独立的 MIT [公开仓库](https://github.com/ATRI-KWAII/PQbot)，TypeScript / Node.js / npm 工程和锁文件。默认模型 DeepSeek，腾讯 Node.js SDK 与 Pi 通过 npm 引入。
- [首版规格](https://github.com/ATRI-KWAII/PQbot/issues/1)及[仓库副本](docs/spec.md)、[架构](docs/architecture.md)、[术语](GLOSSARY.md)、[决策](docs/adr/)和[路线图](docs/roadmap.md)。
- 立项时包含 18 个子 Issue、28 条原生依赖、4 个里程碑。主规格保持打开。接手时以 GitHub 实时状态为准。
- [依赖检查](tests/dependencies.test.ts)覆盖 SDK 入口加载和 Pi 内存模型一轮问答。Node.js 24.10.0、npm 11.6.1 下运行 `npm ci --ignore-scripts` 和 `npm run check`。预期类型检查成功，2 项通过。

## 接手前

先核对 `git status -sb`、`git remote -v` 及 [GitHub Issues](https://github.com/ATRI-KWAII/PQbot/issues)。遵循 [AGENTS.md](AGENTS.md)。不把公开规格中的目标写成现有功能。

1. [#2 离线回放 QQ 对话](https://github.com/ATRI-KWAII/PQbot/issues/2)可先做，建立可复用的合成事件到回包测试。SDK 和身份绑定可随后并行。
2. [#15 登录管理面板](https://github.com/ATRI-KWAII/PQbot/issues/15)可以同时开始，通过浏览器验证独立登录和匿名拒绝。
3. 后续优先验证交流对象识别、上下文压缩和遗忘。每个 Issue 的原生阻塞项关闭后再接手相应功能。

## 尚未实施

没有连接真实 QQ、DeepSeek 或运维目标。未实现聊天、身份、工具、记忆、并发调度或面板，没有部署、DNS 或证书变更。上线所需的账号能力、视觉模型、授权及第三方处理条件仍需核实。实际域名和部署资料由部署者私下维护。
