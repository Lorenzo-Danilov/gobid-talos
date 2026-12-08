<p align="center">
  <a href="https://gobidgroup.com">
    <img src="assets/branding/talos-logo.svg" alt="GobidGroup Talos logo" width="120">
  </a>
</p>
<h1 align="center">GobidGroup Talos</h1>
<p align="center"><sub>by <a href="https://gobidgroup.com">GobidGroup Internal Lab</a>, created and maintained by <a href="https://github.com/Lorenzo-Danilov">@Lorenzo-Danilov</a></sub></p>
<p align="center">The coding agent for your terminal, built from scratch.</p>
<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-0.1.15-FEC426?style=flat-square" />
  <img alt="Node" src="https://img.shields.io/badge/node-%E2%89%A520-339933?style=flat-square&logo=node.js&logoColor=white" />
  <img alt="Runtime dependencies" src="https://img.shields.io/badge/runtime%20dependencies-0-blue?style=flat-square" />
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-lightgrey?style=flat-square" /></a>
</p>

[![GobidGroup Talos terminal interface](assets/branding/talos-screenshot.png)](https://gobidgroup.com)

---

### Meet Talos

Talos is the coding agent we build and use every day at the GobidGroup Internal Lab. You describe the work in plain language; Talos reads your code, plans the change, edits files, runs commands and checks the result, asking for your approval whenever you want it to.

Everything is written from scratch: the agent loop, the model providers, the tools, permissions and sandbox, the terminal UI, sessions and memory. It runs on Node.js with zero runtime dependencies and talks to the model you prefer, from Claude, GPT and Gemini to local models on Ollama and LM Studio.

- **Works where you work**: in the terminal, inside VS Code, Cursor and Grok Build, or from other programs through the SDK and RPC server.
- **Stays in control**: six permission modes, a sandbox with network filtering, a vault for secrets and a reviewer that can check every action.
- **Remembers the project**: persistent memory, resumable sessions, rewind and a live task plan you can follow and edit.
- **Scales up**: sub-agents, teams and isolated worktrees for larger jobs, plus MCP, plugins, skills and hooks to add what you need.

### Installation

```bash
git clone git@github.com:Lorenzo-Danilov/gobid-talos.git
cd gobid-talos
bun install
npm run install:cli   # builds dist/ and links the talos command
```

Talos runs on Node.js 20 or later. [Bun](https://bun.sh) is used for development and tests.

### Usage

```bash
talos                          # interactive terminal UI
talos -m <provider>/<model-id> # pick provider and model
talos -p "explain src/sdk.ts"  # one-shot prompt
talos -c                       # continue the last session
talos --resume                 # choose a session to resume
talos --doctor                 # check providers, model and sessions
```

Run `talos --help` for every option, including autonomous work queues (`--work`) and the JSONL protocol (`--rpc`).

### Models

Anthropic, OpenAI, Google, OpenRouter, xAI, DeepSeek, Mistral, Together, NVIDIA, MiniMax, Ollama, LM Studio and any OpenAI-compatible endpoint. You can also sign in with your Claude Code, Codex or ChatGPT account. Use `/login` to connect a provider and `/model` to switch, with per-model effort (`/effort`) and an optional advisor model (`/advisor`).

### Permission modes

Press `Shift+Tab` to switch how much Talos may do on its own.

- **normal** - asks before edits and commands
- **accept edits** - applies file edits, still asks before commands
- **plan** - read-only exploration and planning
- **auto review** - a reviewer model approves or blocks each action
- **don't ask** - denies anything that would need approval
- **bypass permissions** - runs everything without asking

Permission rules, a sandbox with network filtering, a vault for secrets (`/voult`) and secret scanning on commits apply in every mode.

### What's inside

- **Tools**: files, shell, search, web, browser and computer use, with background processes and monitors.
- **Multi-agent work**: sub-agents, teams with mailboxes, isolated worktrees, workflows and coordinated sessions in the same folder.
- **Context and memory**: automatic compaction, `/rewind`, session tree, persistent project memory and a live task plan (`/todo`).
- **Extensions**: MCP servers, plugins and marketplaces compatible with Claude Code and Codex, skills, hooks and custom commands.
- **Interfaces**: themed TUI in English, Italian, Spanish and German with 60+ slash commands, an SDK, an RPC server, an HTTP/WebSocket backend, `/remote`, and a [VS Code extension](editors/vscode/README.md) that also works in Cursor and Grok Build.

Type `/` in the prompt to browse all commands.

### Development

```bash
bun run src/index.ts            # run from source
npm run typecheck               # TypeScript without emitting
npm test                        # all unit tests, one file at a time
bun test ./test/<file>.test.ts  # a single test file
npm run build                   # compile to dist/
```

The source lives in `src/`: `core` (agent loop, sessions, permissions, sandbox), `providers`, `tools`, `tui`, `mcp`, `plugins`, `skills`, `hooks`, `extensions`, plus `backend`, `rpc`, `cowork` and `remote` for access from other processes and devices. Read [AGENTS.md](AGENTS.md) before contributing.

### License

Copyright (c) 2026 Lorenzo Daniel Danilov and GobidGroup. Personal and other noncommercial use is permitted under the [PolyForm Noncommercial License 1.0.0](LICENSE). Commercial use requires a separate written license from GobidGroup.

---

**GobidGroup** [gobidgroup.com](https://gobidgroup.com)
