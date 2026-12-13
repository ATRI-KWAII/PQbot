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

- `npm run check` 通过类型检查和 最初的 7 项测试，其中 5 项为回放测试。
- `npm run replay` 读取 [6 条合成事件](examples/replay.jsonl)，第 1、2、6 行依次向模拟私聊、群、另一私聊回包。第 3 至 5 行依次显示未提及、重复、无效事件。自定义输入见[回放说明](README.zh-CN.md#离线回放-qq-对话)。
- 真实 QQ 未连接。DeepSeek 未调用。服务器未部署或验证。浏览器未验证。

## 复验 #4

基于 #2 的提交 22620d7 开发。运行 `npm run check`，类型检查和 10 项测试通过。运行 `npm run replay -- examples/identity.jsonl examples/owner.json`，前三条分别为 Owner、Social、Social，后两条只有主人私聊产生一次计数。测试覆盖重启、换绑、伪造来源和执行时撤权。配置见[身份说明](README.zh-CN.md#离线验证唯一主人)。

合入前复核 #2 和 main。#3 接入时只从受信 SDK 事件构建发送者，不能把回放入口接到运维环境。真实 QQ 未连接，DeepSeek 未调用，服务器未验证，浏览器未验证。

## 接手前

先核对 `git status -sb`、`git remote -v` 及 [GitHub Issues](https://github.com/ATRI-KWAII/PQbot/issues)。遵循 [AGENTS.md](AGENTS.md)。不把公开规格中的目标写成现有功能。

1. [#2](https://github.com/ATRI-KWAII/PQbot/issues/2) 合入并关闭后再核对 [#3 腾讯 SDK](https://github.com/ATRI-KWAII/PQbot/issues/3) 和 [#4 身份绑定](https://github.com/ATRI-KWAII/PQbot/issues/4) 的阻塞项。接入 SDK 时需要从可信事件提取身份和提及，另验断线重投。回放文件只能用于离线测试。
2. [#15 登录管理面板](https://github.com/ATRI-KWAII/PQbot/issues/15)可以同时开始，通过浏览器验证独立登录和匿名拒绝。
3. 后续优先验证交流对象识别、上下文压缩和遗忘。每个 Issue 的原生阻塞项关闭后再接手相应功能。

## 尚未实施

没有连接真实 QQ、DeepSeek 或运维目标。仅离线验证身份绑定。未实现模型聊天、运维工具、记忆、并发调度或面板，没有部署、DNS 或证书变更。上线所需的账号能力、视觉模型、授权及第三方处理条件仍需核实。实际域名和部署资料由部署者私下维护。
