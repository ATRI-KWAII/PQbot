# PQbot

**Pi + QQ Bot** · A self-hosted personal agent for QQ. One persona joins group conversations and helps its owner operate a server in a separate private conversation.

[简体中文](README.zh-CN.md) · [First release spec](docs/spec.md) · [Acceptance report (中文)](docs/acceptance.md) · [Roadmap](docs/roadmap.md) · [Contributing](CONTRIBUTING.md) · [MIT](LICENSE)

## Project status

You can replay synthetic QQ messages offline. Tests run the Tencent Node.js SDK against a local gateway and the Pi Agent Loop with an in-memory model. Live QQ delivery still needs verification. Optional DeepSeek chat requires DEEPSEEK_API_KEY and per-user consent. Group chat also requires QQBOT_CHAT_GROUPS. Send `/help`, `/agree`, then `/ask ping`. Use `/stop` to revoke consent. See the [smoke test](README.zh-CN.md#deepseek-真机冒烟). Opt-in [Owner operations](README.zh-CN.md#主人私聊运维) have been tested with a disposable local service. Run `npm run panel:init` once, then `npm run panel`. Open http://127.0.0.1:8787 and sign in with the key from `credentials/panel.key`. See [local status and browser tests](README.zh-CN.md#本地管理面板). **There is no production bot to run yet.**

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

## Replay an interrupted group discussion

Run `npm run replay:group` to inspect the final model input and two replies in a [synthetic example](examples/group.ts). The Pi loop uses an in-memory model. The quoted question about thread pools survives intervening lunch plans. The reply targets the current follow-up, and quoting another member results in a local clarification.

In an authorized group, explicitly mention only the bot with `/agree`, then with each `/ask`. You can quote your own question or its reply. Each member's buffer holds up to 32 successful turns for 15 minutes. Without a quote, the bot looks for matching words in recent questions or a single recent topic for a short follow-up. It asks for clarification when ambiguous. The initial text input is capped at 10 KiB, including the persona, current question and up to two related turns. See the [selection rules](README.zh-CN.md#离线回放群内追问).

## Test QQ delivery

Set `QQBOT_APP_ID` and `QQBOT_APP_SECRET` privately and run `npm run qq` with a test bot. Send `/help` in a private chat or explicitly mention the bot with `/help` in a group. To process full group events, list only authorized group OpenIDs in `QQBOT_FULL_GROUPS`, separated by commas. Leave it unset to ignore full group events. See the [verification steps](HANDOFF.md#复验-3).

## Verify owner binding offline

Run `npm run replay -- examples/identity.jsonl examples/owner.json`. The second path supplies one trusted binding with string fields `appId` and `userId`. Only an exact private match gets Owner. The file is read on each check. Replace it to rebind or remove it to revoke access. Missing or invalid configuration grants no privileges.

The three `/whoami` replies show Owner, Social and Social. Only the owner's `/probe` increments the in-memory counter. Use synthetic data only. Replay inputs are unauthenticated and must never control real tools.

## Optional member memory

Run `npm run replay:memory` for a [synthetic demonstration](examples/memory.ts) of scoped recall across restarts, correction, deletion and redelivery. It uses a temporary SQLite file and an in-memory model.

With DeepSeek chat configured, set `QQBOT_MEMORY_DB` to a private SQLite file in an existing restricted directory. In groups, allow both `QQBOT_CHAT_GROUPS` and `QQBOT_MEMORY_GROUPS`. Use `/memory on` for lasting preferences and `/agree` separately for model processing. Group replies, including `/memory show`, are visible to the group.

For example, send `/ask 我喜欢用 Java 举例。` and then `/ask 举例说明栈`. PQbot recognizes explicit first-person preferences for example languages, reply languages, answer length and drinks. Use `/memory` for supported values, `/memory set 示例语言 Python` to correct an entry, `/memory off` to suspend recall and writes, or `/memory delete` to erase your entries in that scope and disable memory. `/stop` only withdraws chat consent and clears short-term history. See the [commands and offline checks](README.zh-CN.md#成员记忆).

## Group image questions

Image processing is off by default. Enable [group attachments](README.zh-CN.md#阅读群附件) first. Set `QQBOT_VISION_GROUPS`, `QQBOT_VISION_MODEL` (a Pi catalog provider/model ID) and `QQBOT_VISION_API_KEY` separately. Only groups also listed in `QQBOT_CHAT_GROUPS` and `QQBOT_ATTACHMENT_GROUPS` qualify. Startup checks the model's declared inputs and sends a single synthetic color chart to the selected model. This check may be billed. A failed check keeps group images local to QQ.

Mention only the bot with `/help` to check the recipient, then with `/agree`. Attach a single PNG, JPEG or WebP to the same group message as `/vision What color is on the left?`. This authorizes one request with the image and question. The answer is visible to the group. The run has no tools, history or member preferences. Neither `/ask` nor `/read` sends images. See [limits and live checks](README.zh-CN.md#群内看图回答). Only controlled endpoints have been tested.

## How a conversation should work

Group consent includes on-demand summarization of your own discussions by DeepSeek. Up to eight in-memory summaries per member and group can restore an interrupted topic within the same 10 KiB input budget. They expire with their earliest source, within 15 minutes. Run `npm run replay:summary` to compare successful and failed compression. See the [retention rules](README.zh-CN.md#话题压缩与遗忘).

[Selective group participation](README.zh-CN.md#选择何时参与群聊) is off by default. List a group in both `QQBOT_FULL_GROUPS` and `QQBOT_PARTICIPATE_GROUPS` to match open questions against a trusted local `QQBOT_UPDATES_FILE`. Ordinary messages stay local. Proactive posts also require `QQBOT_PROACTIVE_GROUPS` and a fresh, sourced update explicitly marked for announcement after startup.

| Where you speak | Mode | Planned capabilities |
| --- | --- | --- |
| Any group, including the owner's messages | Social | Public search and isolated processing of permitted images, TXT and Markdown |
| Another user's private conversation | Social | Restricted tools with a separate conversation |
| The bound owner's private conversation | Owner | Host operations within the operator's authorization |

Both modes reuse Pi's Agent Loop. Tool authority, conversations and memories stay separate. The web dashboard uses its own login. Read the [architecture](docs/architecture.md) and [security guidelines](SECURITY.md) before adding a tool.

## Start contributing

The [parent issue](https://github.com/ATRI-KWAII/PQbot/issues/1) tracks the first release. Check live blockers and assignments before starting.

PQbot is an independent community project. Source and synthetic examples are public. Keep your credentials, chat data and private workspace local.

## Public web search

Search is off by default. Configure an approved HTTPS JSON endpoint with `QQBOT_SEARCH_URL`. Groups need both `QQBOT_CHAT_GROUPS` and `QQBOT_SEARCH_GROUPS`. After `/agree`, use `/search Node versions | Compare release dates` to authorize one lookup. Only the keywords before the separator go to the search service. DeepSeek receives the current request and any page excerpts. Ordinary `/ask` turns cannot search. See the [endpoint contract and privacy limits](README.zh-CN.md#搜索公开网页).
