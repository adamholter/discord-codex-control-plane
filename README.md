# Discord Codex Control Plane

Run Codex from a Discord channel, keep each task in its own thread, and stream useful progress back without dumping raw terminal noise into chat.

This repo packages the one runtime that actually works today: `codex app-server` over JSON-RPC on stdio. It is intentionally narrow, so another operator can install it, point it at a repo, and adapt it without inheriting private server state or half-finished multi-agent routing.

![Black and white sketch of the Discord Codex Control Plane flow](docs/assets/discord-codex-control-plane-sketch.svg)

## What It Does

- A normal message in `#agents` starts a Codex task.
- The bot opens a Discord thread for that task automatically.
- Replying in the thread continues the same underlying Codex thread.
- Structured Codex events become readable Discord updates instead of raw app-server output.
- Slash commands stay lightweight: `/status`, `/runs`, `/machines`, `/stop`, `/logs`.

## Why This Shape Is Useful

Most "run agents from chat" prototypes collapse into one of two bad modes:

- everything is raw terminal spam
- everything is hidden until the run is over

This project takes the middle path. The thread stays readable for normal use, but the structured work log is still there when an operator wants to inspect tool activity or stop a run.

## Current Scope

Implemented:

- Discord bot transport
- automatic task threads
- Codex app-server JSON-RPC adapter
- local JSON run store
- run controls and readable log rendering

Not included:

- Claude runtime adapter
- Gemini / Antigravity runtime adapter
- remote worker orchestration
- auth, queueing, or approvals beyond what Codex already provides

## Quick Start

1. Create a Discord application and bot in the [Discord Developer Portal](https://discord.com/developers/applications).
2. Invite the bot to your server with these permissions:
   - Send Messages
   - Create Public Threads
   - Send Messages in Threads
   - Manage Messages
   - Manage Channels
   - Read Message History
   - Use Slash Commands
3. Copy `.env.example` to `.env` and set:
   - `DISCORD_TOKEN`
   - `DISCORD_CLIENT_ID`
   - `DISCORD_GUILD_ID`
   - `DISCORD_ALLOWED_USER_IDS` (required; comma-separated user IDs allowed to run agents)
4. Install and build:

```sh
bun install
bun run build
```

5. Start the bot:

```sh
bun run start
```

6. In the configured server, send a normal message in `#agents`, for example:

```text
Update the README in ./example-project and run tests
```

## Configuration Notes

- `DEFAULT_CWD` defaults to `.` so you can run the bot from the repo or wrapper directory you want to expose.
- `CODEX_BIN` defaults to `codex`.
- `CODEX_MODEL` defaults to `gpt-5.4` in this repo snapshot, but you should set it to whatever model your Codex install currently supports.
- `DATA_DIR` defaults to `./data` and stores run metadata only.

## Launch At Login On macOS

The repo includes a small LaunchAgent installer:

```sh
bash scripts/install-launchagent.sh
```

It resolves the repo root dynamically, uses `bun` from your current `PATH`, writes logs to `./logs`, and loads the agent under `~/Library/LaunchAgents/com.discord-codex-control-plane.plist`.

## Development

Check types:

```sh
bun run check
```

Build:

```sh
bun run build
```

Parser smoke test:

```sh
bun run smoke
```

Live Codex smoke test:

```sh
bun run smoke:codex
```

## Privacy And Security

- This public repo does not include `.env`, persisted run state, logs, or Discord server IDs.
- The bot stores run metadata in `DATA_DIR/state.json`; do not commit that file in real deployments.
- The included LaunchAgent script is genericized, but it still launches a local process with access to your configured Codex account and working directory.
- The bot is intentionally local-first. It does not add its own cloud backend.

## License

MIT. See [LICENSE](LICENSE).
