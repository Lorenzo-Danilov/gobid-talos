<p align="center">
  <img src="assets/branding/talos-tui.png" alt="GobidGroup Talos terminal interface" width="100%">
</p>

<h1 align="center">GobidGroup Talos</h1>

<p align="center">
  An extensible coding agent for your terminal, built from scratch by <a href="https://gobidgroup.com">GobidGroup</a>.
</p>

---

Talos is a complete CLI harness for coding agents. The agent loop, providers, tools, permissions, sandbox, terminal UI, sessions and memory are all original implementations, with zero runtime dependencies beyond Node.

## Features

- **Models and providers**: Anthropic, OpenAI, Google, OpenRouter, xAI, DeepSeek, Mistral, Together, NVIDIA, MiniMax, Ollama, LM Studio and any OpenAI-compatible endpoint. Sign in with Claude Code, Codex and ChatGPT accounts via OAuth, per-model effort, advisor model, catalog from models.dev.
- **Agent**: file, shell, search, web, browser and computer-use tools; a compact `resolve`/`execute` protocol with JavaScript programs; background processes and monitors.
- **Multi-agent work**: sub-agents, teams with mailboxes, isolated worktrees, workflows, coordinated sessions on the same folder.
- **Safety**: permission rules, action review, sandbox with network filtering, a vault for secrets, secret scanning on commits.
- **Context and memory**: automatic compaction, rewind, resume and session tree, persistent project memory, task plan (`/todo`).
- **Extensibility**: MCP, plugins and marketplaces (Claude Code and Codex compatible), skills, hooks, extensions, custom commands.
- **Interfaces**: themed TUI in Italian, English, Spanish and German with 60+ slash commands; SDK, RPC server, HTTP/WebSocket backend, `/remote`, and a [VS Code extension](editors/vscode/README.md).

## Requirements

- Node.js 20 or later
- [Bun](https://bun.sh) for development and tests

## Install from source

```sh
git clone git@github.com:Lorenzo-Danilov/gobid-talos.git
cd gobid-talos
bun install
npm run install:cli
```

`install:cli` builds `dist/` and links the `talos` command globally.

## Usage

```sh
talos                                # interactive TUI
talos -m <provider>/<model-id>      # choose provider and model
talos -p "explain src/sdk.ts"        # one-shot prompt
talos -c                             # continue the last session
talos --resume                       # pick a session to resume
talos --rpc                          # JSONL protocol on stdin/stdout
talos --doctor                       # check providers, model and sessions
```

Run `talos --help` for the full list of options, including autonomous work queues (`--work`) and session and safety flags.

## SDK

The package exports an SDK from `src/sdk.ts` (`dist/sdk.js` once built) to embed the Talos agent in other programs.

## Project layout

| Path | Contents |
|---|---|
| `src/core` | Agent loop, sessions, config, context, compaction, permissions, sandbox, sub-agents and teams |
| `src/providers` | Model providers over `fetch`, OAuth sign-in |
| `src/tools` | Tools, `ToolRegistry`, `resolve`/`execute` protocol |
| `src/tui` | Terminal interface and slash commands |
| `src/mcp`, `src/plugins`, `src/skills`, `src/hooks`, `src/extensions` | Runtime capabilities |
| `src/backend`, `src/rpc`, `src/cowork`, `src/remote` | Access from other processes and devices |
| `editors/vscode` | VS Code, Cursor and Grok Build extension |
| `test` | Unit tests |

## Development

```sh
bun run src/index.ts   # run from source
npm run typecheck      # TypeScript without emitting
npm test               # all unit tests, one file at a time
bun test ./test/<file>.test.ts
npm run build          # compile to dist/
```

Contributor conventions live in [AGENTS.md](AGENTS.md).

## License

Copyright (c) 2026 Lorenzo Daniel Danilov and GobidGroup.

Personal and other noncommercial use is permitted under the [PolyForm Noncommercial License 1.0.0](LICENSE). Commercial use requires a separate written license from GobidGroup: contact us at [gobidgroup.com](https://gobidgroup.com).
