<p align="center">
  <a href="https://gobidgroup.com">
    <img src="assets/branding/talos-logo.svg" alt="GobidGroup Talos" width="120">
  </a>
</p>
<h1 align="center">GobidGroup Talos</h1>
<p align="center">The coding agent for your terminal, built from scratch.</p>
<p align="center"><sub>by <a href="https://gobidgroup.com">GobidGroup Internal Lab</a>, created and maintained by <a href="https://github.com/Lorenzo-Danilov">@Lorenzo-Danilov</a></sub></p>
<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-0.1.15-FEC426?style=flat-square" />
  <img alt="Node" src="https://img.shields.io/badge/node-%E2%89%A520-339933?style=flat-square&logo=node.js&logoColor=white" />
  <img alt="Runtime dependencies" src="https://img.shields.io/badge/runtime%20dependencies-0-blue?style=flat-square" />
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-PolyForm%20Internal%20Use%20%7C%20Noncommercial-lightgrey?style=flat-square" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.it.md">Italiano</a> |
  <a href="README.es.md">Español</a> |
  <a href="README.de.md">Deutsch</a>
</p>

[![GobidGroup Talos](assets/branding/talos-screenshot.png)](https://gobidgroup.com)

---

Talos reads your code, plans the change, edits files, runs commands and checks the result. You decide how much it may do on its own. Everything is written from scratch: agent loop, providers, tools, permissions, sandbox, terminal UI, sessions and memory, with zero runtime dependencies.

### Installation

```bash
git clone git@github.com:Lorenzo-Danilov/gobid-talos.git
cd gobid-talos
bun install
npm run install:cli   # builds dist/ and links the talos command
```

> [!NOTE]
> Talos runs on Node.js 20 or later. [Bun](https://bun.sh) is needed to build it and run the tests.

### Usage

```bash
talos                          # interactive terminal UI
talos -m <provider>/<model-id> # pick provider and model
talos -p "explain src/sdk.ts"  # one-shot prompt
talos -c                       # continue the last session
talos --resume                 # choose a session to resume
talos --doctor                 # check providers, model and sessions
```

Type `/` in the prompt to browse the 60+ slash commands, or run `talos --help` for every option.

### Permission modes

Talos has six permission modes. Switch between them with `Shift+Tab`.

- **normal** - Default, asks before edits and commands
- **acceptEdits** - Applies file edits, still asks before commands
- **plan** - Read-only agent for analysis and planning
  - Denies file edits
  - Ideal for exploring unfamiliar codebases before changing them
- **auto** - A reviewer model approves or blocks each action
- **dontAsk** - Denies anything that would need approval
- **bypassPermissions** - Runs everything without asking

In every mode Talos keeps permission rules, a sandbox with network filtering, a vault for secrets and secret scanning on commits.

### Models

Anthropic, OpenAI, Google, OpenRouter, xAI, DeepSeek, Mistral, Together, NVIDIA, MiniMax, Ollama, LM Studio and any OpenAI-compatible endpoint. You can also sign in with your Claude Code, Codex or ChatGPT account.

Use `/login` to connect a provider, `/model` to switch model and `/effort` to set the reasoning effort.

### Agents and extensions

- **Sub-agents and teams** with mailboxes, isolated worktrees and workflows for larger jobs
- **Memory** that persists across sessions, plus `/rewind`, resume and a live task plan (`/todo`)
- **MCP, plugins, skills and hooks**, compatible with Claude Code and Codex packages
- **Interfaces**: TUI in English, Italian, Spanish and German, SDK, RPC server, HTTP/WebSocket backend and `/remote`

### Editors

The [VS Code extension](editors/vscode/README.md) brings Talos into VS Code, Cursor and Grok Build. Build it with `npm run package:vscode`.

### Contributing

```bash
bun run src/index.ts            # run from source
npm run typecheck               # TypeScript without emitting
npm test                        # all unit tests
npm run build                   # compile to dist/
```

Read [AGENTS.md](AGENTS.md) for the project conventions before opening a pull request.

### License

Talos is available under two licenses, at your choice ([LICENSE](LICENSE)):

- **[PolyForm Internal Use License 1.0.0](LICENSE)**: companies may use and modify Talos for their own internal business operations.
- **[PolyForm Noncommercial License 1.0.0](LICENSE)**: personal and other noncommercial use.

Selling, distributing or offering Talos or a modified version to third parties, as a product or as a service, requires a separate written license from GobidGroup: [l.danilov@gobidgroup.com](mailto:l.danilov@gobidgroup.com).

---

**GobidGroup Internal Lab** [gobidgroup.com](https://gobidgroup.com) | [@Lorenzo-Danilov](https://github.com/Lorenzo-Danilov)
