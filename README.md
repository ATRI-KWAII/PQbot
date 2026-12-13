# PQbot

**Pi + QQ Bot** · A self-hosted personal agent for QQ. One persona joins group conversations and helps its owner operate a server in a separate private conversation.

[简体中文](README.zh-CN.md) · [First release spec](docs/spec.md) · [Roadmap](docs/roadmap.md) · [Contributing](CONTRIBUTING.md) · [MIT](LICENSE)

## Project status

Planning and development scaffold. The repository currently checks that the Tencent Node.js SDK loads and the Pi Agent Loop can complete a turn with an in-memory model. Live QQ, DeepSeek, server tools and the dashboard are planned work. **There is no production bot to run yet.**

## Verify the foundation

Use Node.js 22.19+ (24 recommended), npm and Git. No credentials are needed. Installation fetches dependencies. The checks run offline.

```sh
git clone https://github.com/ATRI-KWAII/PQbot.git
cd PQbot
npm ci --ignore-scripts
npm run check
```

Expect a successful TypeScript check and two passing dependency tests.

## How a conversation should work

A question about a thread pool lands between lunch plans and an earlier reply. PQbot uses the sender, mentions and reply chain to pick the right context. It may stay silent. Useful interrupted discussions can be summarized, and unrelated chatter expires.

| Where you speak | Mode | Planned capabilities |
| --- | --- | --- |
| Any group, including the owner's messages | Social | Public search and isolated processing of permitted images, TXT and Markdown |
| Another user's private conversation | Social | Restricted tools with a separate conversation |
| The bound owner's private conversation | Owner | Host operations within the operator's authorization |

Both modes reuse Pi's Agent Loop. Tool authority, conversations and memories stay separate. The web dashboard uses its own login. Read the [architecture](docs/architecture.md) and [security guidelines](SECURITY.md) before adding a tool.

## Start contributing

The [parent issue](https://github.com/ATRI-KWAII/PQbot/issues/1) tracks the first release. The initial independent slices are [offline QQ replay](https://github.com/ATRI-KWAII/PQbot/issues/2) and [dashboard sign-in](https://github.com/ATRI-KWAII/PQbot/issues/15). Check live blockers and assignments before starting.

PQbot is an independent community project. Source and synthetic examples are public. Keep your credentials, chat data and private workspace local.
