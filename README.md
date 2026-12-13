# PQbot

**Pi + QQ Bot** · A self-hosted personal agent for QQ. One persona joins group conversations and helps its owner operate a server in a separate private conversation.

[简体中文](README.zh-CN.md) · [First release spec](docs/spec.md) · [Roadmap](docs/roadmap.md) · [Contributing](CONTRIBUTING.md) · [MIT](LICENSE)

## Project status

You can replay synthetic QQ messages offline. Tests also check that the Tencent Node.js SDK loads and the Pi Agent Loop can complete a turn with an in-memory model. Live QQ, DeepSeek, server tools and the dashboard are planned work. **There is no production bot to run yet.**

## Verify the foundation

Use Node.js 22.19+ (24 recommended), npm and Git. No credentials are needed. Installation fetches dependencies. The checks run offline.

```sh
git clone https://github.com/ATRI-KWAII/PQbot.git
cd PQbot
npm ci --ignore-scripts
npm run check
```

Expect TypeScript, dependency and replay checks to pass.

## Replay QQ messages offline

```sh
npm run replay
```

The [six synthetic events](examples/replay.jsonl) produce three simulated replies. Lines 1 and 2 send `/help` to the bot in a private chat and a group mention. Both use message ID `m1` and get separate replies. Lines 3–5 show why the bot skips an ordinary group message, a duplicate and an invalid event. Line 6 gets a reply in another private chat. Each output record includes the input line number and either `sent` (target, original message ID and text) or `silent` (reason).

Copy the sample to `demo.local.jsonl` and run `npm run replay -- demo.local.jsonl`, or pipe UTF-8 JSONL into `npm run replay -- -`. Use invented IDs only, since the output includes them. Set `mentionsBot` to a boolean for groups and put just the command in `text`. Blank lines are skipped. Malformed records leave later lines unaffected. Deduplication lasts one run and is scoped to the application, scene and private user or group. Replay uses no network, model or credentials.

## Verify owner binding offline

Run `npm run replay -- examples/identity.jsonl examples/owner.json`. The second path supplies one trusted binding with string fields `appId` and `userId`. Only an exact private match gets Owner. The file is read on each check. Replace it to rebind or remove it to revoke access. Missing or invalid configuration grants no privileges.

The three `/whoami` replies show Owner, Social and Social. Only the owner's `/probe` increments the in-memory counter. Use synthetic data only. Replay inputs are unauthenticated and must never control real tools.

## How a conversation should work

A question about a thread pool lands between lunch plans and an earlier reply. PQbot uses the sender, mentions and reply chain to pick the right context. It may stay silent. Useful interrupted discussions can be summarized, and unrelated chatter expires.

| Where you speak | Mode | Planned capabilities |
| --- | --- | --- |
| Any group, including the owner's messages | Social | Public search and isolated processing of permitted images, TXT and Markdown |
| Another user's private conversation | Social | Restricted tools with a separate conversation |
| The bound owner's private conversation | Owner | Host operations within the operator's authorization |

Both modes reuse Pi's Agent Loop. Tool authority, conversations and memories stay separate. The web dashboard uses its own login. Read the [architecture](docs/architecture.md) and [security guidelines](SECURITY.md) before adding a tool.

## Start contributing

The [parent issue](https://github.com/ATRI-KWAII/PQbot/issues/1) tracks the first release. Check live blockers and assignments before starting.

PQbot is an independent community project. Source and synthetic examples are public. Keep your credentials, chat data and private workspace local.
