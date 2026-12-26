<h1 align="center">
  <a href="https://gobidgroup.com"><img src="assets/branding/talos-logo.svg" alt="GobidGroup Talos" width="64" valign="middle" /></a> GobidGroup Talos
</h1>

<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-0.1.31-FEC426?style=flat-square" />
  <img alt="Node" src="https://img.shields.io/badge/node-%E2%89%A520-339933?style=flat-square&logo=node.js&logoColor=white" />
  <img alt="Runtime dependencies" src="https://img.shields.io/badge/runtime%20dependencies-0-blue?style=flat-square" />
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-PolyForm%20Internal%20Use-lightgrey?style=flat-square" /></a>
  <img alt="Platforms" src="https://img.shields.io/badge/Linux%20%7C%20macOS%20%7C%20Windows-4493F8?style=flat-square" />
</p>

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.it.md">Italiano</a> |
  <a href="README.es.md">Español</a> |
  <a href="README.de.md">Deutsch</a>
</p>

<h2 align="center">The coding agent that remembers your project and spends fewer tokens.</h2>

<p align="center">
  Written from scratch, with zero runtime dependencies. Bring any model: Claude, GPT, Gemini, a local one or your Claude Code / ChatGPT account. Talos reads, plans, edits and verifies; you decide how much it does on its own.
</p>

<h3 align="center"><a href="#get-started-in-one-minute"><ins>Install Talos</ins></a> &nbsp;·&nbsp; <a href="editors/vscode/README.md"><ins>VS Code extension →</ins></a></h3>

<p align="center">
  <img src="assets/video/session.en.svg" alt="A real Talos session: the request, the plan, an edit approved in the permission panel and the tests run" width="960" />
</p>

<p align="center">
  <b>~11 ms</b> to the first frame &nbsp;·&nbsp; <b>2.8x</b> fewer tokens than Claude Code &nbsp;·&nbsp; <b>0</b> runtime dependencies &nbsp;·&nbsp; <b>12+</b> model providers
</p>

<p align="center"><sub>by <a href="https://gobidgroup.com">GobidGroup Internal Lab</a>, created and maintained by <a href="https://github.com/Lorenzo-Danilov">@Lorenzo-Danilov</a></sub></p>

## Features

<p><sub>Every clip below is a real recording of the Talos terminal, regenerated with <code>node scripts/readme-video.mjs</code>.</sub></p>

<table>
<tr>
<td width="50%" valign="middle">

### A plan you watch move

Larger tasks get a live task board. The side column shows the session, context in use and each step as it goes from <code>[ ]</code> to <code>[•]</code> to <code>[✓]</code>. Every piece of work gets its own list instead of one list that keeps growing, and you can line up future lists in order: each one starts when the previous one is done.

</td>
<td width="50%">
  <img src="assets/video/board.en.svg" alt="Three task lists queued in order in the side column, each starting when the previous one is done" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Secrets it never sees

Talos asks for the token in a private field, saves it to the encrypted vault and passes it to the script as an environment variable. The script prints it; what reaches the model and the chat is <code>&lt;vault:redacted&gt;</code>.

</td>
<td width="50%">
  <img src="assets/video/vault.en.svg" alt="Talos asks for a token in a private field, deploys with it and the printed token appears masked" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Nothing risky without asking

A force push stops at the permission panel: the exact command, the choices side by side, <kbd>Esc</kbd> to refuse. The model hears the refusal and changes course.

[Permission modes →](#how-it-works)

</td>
<td width="50%">
  <img src="assets/video/safety.en.svg" alt="A git push --force stopped by the permission panel and refused with Esc" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### It remembers your project

Tell it a rule once. It is saved as project memory and a brand new session already knows it, without you repeating anything.

[Inside .talosmem →](#inside-talosmem)

</td>
<td width="50%">
  <img src="assets/video/memory.en.svg" alt="A rule saved to project memory and used in a new session" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Everything one <code>/</code> away

More than 60 slash commands for models, sessions, rewind, memory, plugins and themes, filtered as you type. In English, Italian, Spanish and German, in the terminal or in VS Code and Cursor.

[VS Code extension →](editors/vscode/README.md)

</td>
<td width="50%">
  <img src="assets/video/commands.en.svg" alt="The / menu filtering commands as you type" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Long sessions that stay cheap

The start of every request stays byte-for-byte identical, so providers bill it from the prompt cache, and large tool outputs move to disk. About 2.8x fewer effective tokens than Claude Code in our tests.

[Benchmarks →](#benchmarks)

</td>
<td width="50%">
  <img src="assets/architecture/turn.en.svg" alt="A turn built for the prompt cache" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### A hundred tools, zero extra tokens

Instead of every tool schema, the model gets two: <code>resolve</code> and <code>execute</code>. It looks up what it needs and runs it, even inside a short JavaScript program. MCP servers no longer bloat the prompt.

[How it works →](#how-it-works)

</td>
<td width="50%">
  <img src="assets/architecture/tools.en.svg" alt="Tools on demand" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### A team, not just an agent

Ask for several agents and each workstream gets its own collaborator, context, model and, if you like, git worktree. They share the task board, talk through mailboxes and report back to you.

</td>
<td width="50%">
  <img src="assets/architecture/team.en.svg" alt="Agents working in parallel" width="100%" />
</td>
</tr>
</table>

**Also in the box:**

- **Any model**: 20+ providers, any OpenAI-compatible endpoint or your Claude Code, Codex and ChatGPT accounts, with effort per model and an advisor model.
- **Claude Code and Codex packages**: MCP servers, plugins, marketplaces, skills and hooks install as they are.
- **Rewind and session tree**: go back to any turn, resume where you left off, branch a session.
- **Code map**: a graph of files, symbols and imports with wiki notes, refreshed when files change.
- **Browser and computer use**: Talos drives web pages and desktop apps when there is no CLI or API.
- **Background processes**: long builds keep running and wake the agent when they finish.
- **Thin client**: <code>talos --thin</code>: each extra session needs about 8 MB instead of 35-90 MB.
- **SDK, RPC, HTTP/WebSocket and <code>/remote</code>**: drive Talos from other processes and devices.
- **Updates your way**: off, notify only or automatic.

---

## Supported models

<p>
  <a href="https://www.anthropic.com"><kbd><img src="assets/provider-icons/anthropic.svg" alt="" width="16" valign="middle" /> Anthropic</kbd></a> &nbsp;
  <a href="https://openai.com"><kbd><img src="assets/provider-icons/openai.svg" alt="" width="16" valign="middle" /> OpenAI</kbd></a> &nbsp;
  <a href="https://ai.google.dev"><kbd><img src="https://www.google.com/s2/favicons?domain=ai.google.dev&sz=64" alt="" width="16" valign="middle" /> Google</kbd></a> &nbsp;
  <a href="https://openrouter.ai"><kbd><img src="https://www.google.com/s2/favicons?domain=openrouter.ai&sz=64" alt="" width="16" valign="middle" /> OpenRouter</kbd></a> &nbsp;
  <a href="https://x.ai"><kbd><img src="https://www.google.com/s2/favicons?domain=x.ai&sz=64" alt="" width="16" valign="middle" /> xAI</kbd></a> &nbsp;
  <a href="https://www.deepseek.com"><kbd><img src="https://www.google.com/s2/favicons?domain=deepseek.com&sz=64" alt="" width="16" valign="middle" /> DeepSeek</kbd></a> &nbsp;
  <a href="https://mistral.ai"><kbd><img src="https://www.google.com/s2/favicons?domain=mistral.ai&sz=64" alt="" width="16" valign="middle" /> Mistral</kbd></a> &nbsp;
  <a href="https://www.together.ai"><kbd><img src="https://www.google.com/s2/favicons?domain=together.ai&sz=64" alt="" width="16" valign="middle" /> Together</kbd></a> &nbsp;
  <a href="https://build.nvidia.com"><kbd><img src="https://www.google.com/s2/favicons?domain=nvidia.com&sz=64" alt="" width="16" valign="middle" /> NVIDIA</kbd></a> &nbsp;
  <a href="https://www.antgroup.com"><kbd><img src="https://www.google.com/s2/favicons?domain=antgroup.com&sz=64" alt="" width="16" valign="middle" /> Ant Ling</kbd></a> &nbsp;
  <a href="https://www.minimax.io"><kbd><img src="https://www.google.com/s2/favicons?domain=minimax.io&sz=64" alt="" width="16" valign="middle" /> MiniMax</kbd></a> &nbsp;
  <a href="https://ollama.com"><kbd><img src="https://www.google.com/s2/favicons?domain=ollama.com&sz=64" alt="" width="16" valign="middle" /> Ollama</kbd></a> &nbsp;
  <a href="https://lmstudio.ai"><kbd><img src="https://www.google.com/s2/favicons?domain=lmstudio.ai&sz=64" alt="" width="16" valign="middle" /> LM Studio</kbd></a>
</p>

Kimi, Groq, Cerebras, Fireworks AI, Baseten, Vercel AI Gateway, Hugging Face and Cloudflare Workers AI are ready with just their API key (Cloudflare also needs the account ID). Any OpenAI-compatible endpoint works too. Or sign in with the account you already have:

<p>
  <a href="https://www.anthropic.com/claude-code"><kbd><img src="assets/provider-icons/anthropic.svg" alt="" width="16" valign="middle" /> Claude Code</kbd></a> &nbsp;
  <a href="https://github.com/openai/codex"><kbd><img src="assets/provider-icons/openai.svg" alt="" width="16" valign="middle" /> Codex</kbd></a> &nbsp;
  <a href="https://chatgpt.com"><kbd><img src="assets/provider-icons/openai.svg" alt="" width="16" valign="middle" /> ChatGPT</kbd></a>
</p>

## Get started in one minute

**1. Install**

<details open>
<summary><b>With npm (any system)</b></summary>

Needs [Node.js](https://nodejs.org) 20 or later.

```bash
npm install -g gobidgroup-talos
```

Talos installed with npm updates itself.

</details>

<details>
<summary><b>Linux, without Node.js</b></summary>

Single native executable for x64 and arm64, installed in `~/.local/bin` without `sudo`.

```bash
curl -fsSL https://raw.githubusercontent.com/Lorenzo-Danilov/gobid-talos/Production/install.sh | sh
```

Run it again to update.

</details>

<details>
<summary><b>Windows, without Node.js</b></summary>

In **PowerShell**, no administrator rights needed. Installs in `%LOCALAPPDATA%\Talos`, adds it to `PATH` and includes the VS Code extension.

```powershell
irm https://raw.githubusercontent.com/Lorenzo-Danilov/gobid-talos/Production/install.ps1 | iex
```

Open a new terminal afterwards. Run it again to update.

</details>

<details>
<summary><b>From source</b></summary>

Needs [Bun](https://bun.sh).

```bash
git clone https://github.com/Lorenzo-Danilov/gobid-talos.git
cd gobid-talos
bun install
npm run install:cli
```

Use `npm run build:native` instead of the last line for a native binary.

</details>

<details>
<summary><b>What each install verifies</b></summary>

- **npm**: before installing an update, Talos checks the npm registry signature with a key built into Talos, then the SHA-512 of the archive. If either check fails, nothing is installed. The signature is the registry's, not a GobidGroup publisher signature.
- **Linux and Windows installers**: the download is compared with the `SHA256SUMS` file of the same GitHub release. This catches a damaged download; authenticity relies on HTTPS. There is no publisher signature yet.
- **From source**: `talos update` takes the release tag from the official GitHub repository and requires it to be on the `Production` branch. Authenticity relies on HTTPS or SSH to GitHub; tag signatures are not checked.

Behind a proxy that inspects TLS, only the npm update keeps a check that does not depend on the connection.

</details>

**2. Open it in your project**

```bash
cd my-project
talos
```

The first time, `/login` connects a provider (API key or account sign-in) and `/model` picks the model.

**3. Ask**

Write what you need in plain words, for example *“add a dark mode toggle to the settings page and test it”*. Talos explores the code, shows a plan when the task is large, edits and verifies. Type `/` to see every command.

<details>
<summary><b>More ways to start</b></summary>

```bash
talos -c                       # continue the last session
talos --resume                 # pick a session to resume
talos -p "explain src/sdk.ts"  # one-shot answer, no UI
talos -p "review @src/a.ts"    # attach files and images with @
talos -p "..." --tools read_file,grep  # allow only these tools
talos -m <provider>/<model-id> # start with a given model
talos --thin                   # light client for many parallel sessions
talos --doctor                 # check providers, model and sessions
talos completion               # complete commands with Tab in your shell
talos -p "..." --max-cost 1    # stop at a given spend
```

`talos --help` lists every option.

</details>

<details>
<summary><b>Companies and automation</b></summary>

- [Company rules](docs/regole-aziendali.md): one file decides permission modes, models, MCP servers, hooks, sandbox and spending limits for everyone.
- [GitHub action](docs/azione-github.md): run Talos in a workflow, with a spending limit.
- [Environment variables](docs/variabili-ambiente.md): internal certificates, proxy, OpenTelemetry traces, Claude on Amazon Bedrock and Google Vertex, OpenAI on Azure.
- `/pr`: the branch's GitHub pull request or GitLab merge request, with checks and review. It needs `gh` or `glab`.

These guides are in Italian.

</details>

## How it works

Talos is written from scratch in TypeScript with zero runtime dependencies. One agent loop serves every interface, speaks to any model and reaches its tools through a single, small protocol. Everything it learns about a project lives on disk, so the model's window stays small.

<p align="center">
  <img src="assets/architecture/overview.en.svg" alt="How it works" width="100%">
</p>

### How Talos remembers

<p align="center">
  <img src="assets/memory/memory.en.svg" alt="How Talos remembers: model window and disk" width="100%">
</p>

The footer shows two numbers. **Active** is what the model reads on every turn and what you pay for. **Archive** is everything Talos keeps on disk outside the window: old turns, large tool outputs and their full text. The archive can grow beyond the model's window without costing tokens; Talos brings back only the piece it needs, by id or by search.

- **Long sessions stay cheap**: big old tool outputs are swapped for a short reference, and when the window fills up the history is summarized. Nothing is lost: `/rewind` and `output_page` reach the originals.
- **Project memory**: decisions, preferences and references live in `~/.talos/projects/<project>/memory/`, one Markdown file each. Only the short `MEMORY.md` index is always loaded.
- **Code map**: a graph of files, symbols and imports with wiki notes, refreshed by itself when files change.
- **Vault**: passwords and API keys are encrypted (AES-256-GCM). The model only sees their names; commands receive the values as environment variables and any echo is masked.

### Inside `.talosmem`

Recall and code map search do not scan text files: they query a graph saved in `.talosmem` files, one per session scope and one per code map. The file is append-only and survives crashes; a question ranks every item with its words, then passes score along the links to items that do not share a single word with it. Items that touched the same file are linked too, and the code map also learns from git history: the words of past commits lead to the files they changed.

<p align="center">
  <img src="assets/memory/talosmem.en.svg" alt="Inside a .talosmem file" width="100%">
</p>

<p align="center">
  <img src="assets/architecture/safety.en.svg" alt="Safety in layers" width="100%">
</p>

<details>
<summary><b>Permission modes</b></summary>

Switch with `Shift+Tab`.

| | |
|---|---|
| `normal` | default: asks before edits and commands |
| `acceptEdits` | applies edits, still asks before commands |
| `plan` | read-only, for exploring and planning |
| `auto` | a reviewer model approves or blocks each action |
| `dontAsk` | denies anything that would need approval |
| `bypassPermissions` | runs everything without asking |

Permission rules, sandbox, vault and the secret scan stay active in every mode.

</details>

### Where Talos stands

<p align="center">
  <img src="assets/bench/position.en.svg" alt="Where Talos stands" width="100%">
</p>

<!-- talos-bench:start -->
## Benchmarks

> **Indicative estimates.** Measured with the scripts in this repository on a single machine, with simulated scenarios and small samples. Use them to get a feel for the differences; they are not official results.

### At a glance

<p align="center">
  <img src="assets/bench/summary.en.svg" alt="At a glance" width="100%">
</p>

<details>
<summary><b>Tokens and prompt cache</b> · Claude Code 2.81x · OpenCode 1.06x</summary>

<p align="center">
  <img src="assets/bench/tokens.en.svg" alt="Effective tokens per scenario" width="100%">
</p>

**3 turns**

Same scenario for every harness: 3 turns with one shell call each, mock Anthropic API, model claude-sonnet-4-6, median of 5 runs.

| Harness | Version | Input tokens | Effective tokens | Read from cache | Cache breaks |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 46,869 | **12,958** | 84.7% | 0 |
| Claude Code | 2.1.332 | 132,057 | **38,769** | 83.2% | 0 |
| OpenCode | 1.19.6 | 47,029 | **14,317** | 81.9% | 0 |

**8 turns**

Same scenario for every harness: 8 turns with one shell call each, mock Anthropic API, model claude-sonnet-4-6, median of 3 runs.

| Harness | Version | Input tokens | Effective tokens | Read from cache | Cache breaks |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 123,747 | **21,672** | 93.5% | 0 |
| Claude Code | 2.1.332 | 359,840 | **62,689** | 93.6% | 0 |
| OpenCode | 1.19.6 | 128,914 | **23,156** | 93.0% | 0 |

**16 turns**

Same scenario for every harness: 16 turns with one shell call each, mock Anthropic API, model claude-sonnet-4-6, median of 2 runs.

| Harness | Version | Input tokens | Effective tokens | Read from cache | Cache breaks |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 261,784 | **36,788** | 96.5% | 0 |
| Claude Code | 2.1.332 | 744,994 | **103,107** | 96.7% | 0 |
| OpenCode | 1.19.6 | 271,731 | **38,485** | 96.3% | 0 |

**8 turns · requests of realistic length (about 60 words)**

Same scenario for every harness: 8 turns with one shell call each, mock Anthropic API, model claude-sonnet-4-6, median of 2 runs.

| Harness | Version | Input tokens | Effective tokens | Read from cache | Cache breaks |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 130,936 | **23,231** | 93.3% | 0 |
| Claude Code | 2.1.332 | 365,504 | **63,977** | 93.5% | 0 |
| OpenCode | 1.19.6 | 134,659 | **24,524** | 92.8% | 0 |

**16 turns · requests of realistic length (about 60 words)**

Same scenario for every harness: 16 turns with one shell call each, mock Anthropic API, model claude-sonnet-4-6, median of 2 runs.

| Harness | Version | Input tokens | Effective tokens | Read from cache | Cache breaks |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 286,333 | **40,805** | 96.3% | 0 |
| Claude Code | 2.1.332 | 766,370 | **106,688** | 96.6% | 0 |
| OpenCode | 1.19.6 | 293,188 | **42,147** | 96.1% | 0 |

Effective tokens = uncached + 1.25 x cache writes (2 x with 1 h TTL) + 0.1 x cache reads, the Anthropic price ratios. Tokens are estimated as UTF-8 bytes / 4, identical for all harnesses.

</details>

<details>
<summary><b>Startup and memory</b> · Talos 10.6 ms · Claude Code 272.0 ms</summary>

<p align="center">
  <img src="assets/bench/startup.en.svg" alt="First frame" width="70%">
</p>

Interactive launches in a 120x40 pseudo-terminal: first frame is the first visible character, first typed input is when typed text is drawn by the app.

| Harness | Version | First frame | First typed input | Memory (PSS) | |
|---|---|---:|---:|---:|---|
| Talos | 0.1.15 (native) | 10.6 ms | 11.3 ms | 79.8 MB | n=10 |
| Talos (Node) | 0.1.15 | 28.3 ms | 29.1 ms | 59.4 MB | n=10 |
| Talos (Bun) | 0.1.15 | 20.4 ms | 21.8 ms | 45.3 MB | n=10 |
| Claude Code | 2.1.332 | 272.0 ms | _typed text not shown during startup_ | _typed text not shown during startup_ | n=10 |
| OpenCode | 1.19.6 | 700.6 ms | _typed text not shown during startup_ | _typed text not shown during startup_ | n=10 |
| jcode | 1.5.0 | 22.2 ms | _typed text not shown during startup_ | _typed text not shown during startup_ | n=10 |

Talos's first frame is a placeholder drawn before the app is loaded; keys typed meanwhile are shown and handed to the TUI. Time until the full TUI is ready is not measured yet.

</details>

<details>
<summary><b>Quality: Terminal-Bench 2.0 (indicative estimate)</b> · Talos 7/10</summary>

<p align="center">
  <img src="assets/bench/quality.en.svg" alt="Terminal-Bench 2.0: tasks solved" width="70%">
</p>

Indicative estimate: 10 Terminal-Bench 2.0 tasks (the first ones in the dataset) run with Harbor, 1 attempt each, model claude-opus-5-5 on a Claude subscription. A task counts as solved only if its verifier passes; a timeout counts as not solved. With so few tasks the uncertainty is wide: this is not comparable with the official leaderboard or with Artificial Analysis.

| Harness | Version | Solved | Agent time |
|---|---|---:|---:|
| Talos | 0.1.15 | **7/10** | 3.7 min |

| Task | Talos |
|---|---|
| adaptive-rejection-sampler | passed |
| bn-fit-modify | failed |
| break-filter-js-from-html | passed |
| build-cython-ext | passed |
| build-pmars | passed |
| build-pov-ray | failed |
| caffe-cifar-10 | error |
| cancel-async-tasks | passed |
| chess-best-move | passed |
| circuit-fibsqrt | passed |

</details>

<details>
<summary><b>Memory per session</b> · Talos --thin 8.2 MB</summary>

<p align="center">
  <img src="assets/bench/memory.en.svg" alt="Each extra session" width="70%">
</p>

Sum of the PSS of every process the sessions start, 1 to 3 sessions, median of 3. For jcode only the client is counted (its server does not start here), so it is not comparable: jcode.sh claims about 10.4 MB per extra session.

| Harness | First session | Each extra session | Processes |
|---|---:|---:|---:|
| Talos (Node) | 103.5 MB | 93.3 MB | 1 |
| Talos (Bun) | 61.5 MB | 55.3 MB | 1 |
| Talos (native) | 87.9 MB | 34.6 MB | 1 |
| Talos (--thin) | 70.2 MB | 8.2 MB | 2 |
| jcode _(client only, not comparable)_ | 66.8 MB | 9.5 MB | 2 |

</details>

<details>
<summary><b>Mermaid rendering</b> · Talos SVG 0.14 ms · mmdr binary 87.2 ms</summary>

<p align="center">
  <img src="assets/bench/mermaid.en.svg" alt="Mermaid rendering" width="100%">
</p>

Milliseconds per render inside the same process, mean of 200 (node v24.19.0). mmdr library values are its published Criterion numbers; the mmdr binary includes process startup. Talos covers 4 diagram types, mmdr 23.

| Diagram | Talos SVG | Talos terminal | mmdr library (claimed) | mmdr binary |
|---|---:|---:|---:|---:|
| class | 0.101 ms | 0.117 ms | 2.51 ms | 4.9 ms |
| class_medium | 0.174 ms | 0.239 ms | - | 9.0 ms |
| class_tiny | 0.023 ms | 0.019 ms | - | 4.6 ms |
| flowchart | 0.143 ms | 0.155 ms | 1.49 ms | 87.2 ms |
| flowchart_asymmetric_components | 0.119 ms | 0.124 ms | - | 113.6 ms |
| flowchart_backedges_subgraphs | 0.127 ms | 0.159 ms | - | 178.9 ms |
| flowchart_component_packing | 0.136 ms | 0.220 ms | - | 213.0 ms |
| flowchart_direction_conflict | 0.169 ms | 0.222 ms | - | 217.2 ms |
| flowchart_fanout_returns | 0.145 ms | 0.163 ms | - | 277.2 ms |
| flowchart_flow_direction_backtrack | 0.115 ms | 0.136 ms | - | 183.7 ms |
| flowchart_grid_feedback | 0.139 ms | 0.203 ms | - | 322.8 ms |
| flowchart_label_collision | 0.099 ms | 0.187 ms | - | 217.5 ms |
| flowchart_lanes_crossfeed | 0.096 ms | 0.122 ms | - | 247.5 ms |
| flowchart_large | 1.474 ms | 1.011 ms | - | 430.4 ms |
| flowchart_long_edge_labels | 0.132 ms | 0.210 ms | - | 433.7 ms |
| flowchart_medium | 0.300 ms | 0.324 ms | - | 150.2 ms |
| flowchart_mega_braid_feedback | 0.151 ms | 0.181 ms | - | 502.8 ms |
| flowchart_mega_crosslane_subgraphs | 0.233 ms | 0.297 ms | - | 360.2 ms |
| flowchart_mega_event_mesh | 0.309 ms | 0.439 ms | - | 569.4 ms |
| flowchart_mega_multihub_control | 0.232 ms | 0.317 ms | - | 565.0 ms |
| flowchart_mega_nested_regions | 0.188 ms | 0.203 ms | - | 694.5 ms |
| flowchart_nested_clusters | 0.091 ms | 0.109 ms | - | 190.6 ms |
| flowchart_parallel_edges_bundle | 0.084 ms | 0.090 ms | - | 227.3 ms |
| flowchart_parallel_label_stack | 0.086 ms | 0.111 ms | - | 187.3 ms |
| flowchart_parallel_merges | 0.103 ms | 0.150 ms | - | 149.7 ms |
| flowchart_path_occlusion_maze | 0.354 ms | 0.495 ms | - | 1,013.2 ms |
| flowchart_port_alignment_matrix | 0.230 ms | 0.321 ms | - | 300.5 ms |
| flowchart_ports_heavy | 0.169 ms | 0.239 ms | - | 633.2 ms |
| flowchart_selfloop_bidi | 0.168 ms | 0.207 ms | - | 464.5 ms |
| flowchart_small | 0.081 ms | 0.089 ms | - | 34.5 ms |
| flowchart_sparse_components | 0.074 ms | 0.095 ms | - | 118.2 ms |
| flowchart_subgraph_boundary_intrusion | 0.113 ms | 0.139 ms | - | 693.4 ms |
| flowchart_tiny | 0.021 ms | 0.023 ms | - | 6.3 ms |
| flowchart_weave | 0.124 ms | 0.132 ms | - | 760.4 ms |
| sequence | 0.034 ms | 0.067 ms | 0.07 ms | 5.4 ms |
| sequence_medium | 0.058 ms | 0.141 ms | - | 6.7 ms |
| sequence_tiny | 0.010 ms | 0.013 ms | - | 4.7 ms |
| state | 0.055 ms | 0.069 ms | 2.04 ms | 6.4 ms |
| state_forkjoin | 0.040 ms | 0.048 ms | - | 5.8 ms |
| state_medium | 0.083 ms | 0.099 ms | - | 8.3 ms |
| state_tiny | 0.013 ms | 0.013 ms | - | 4.7 ms |

</details>

<details>
<summary><b>Code search for agents</b> · grep 6.0 ms</summary>

<p align="center">
  <img src="assets/bench/search.en.svg" alt="Code search for agents" width="100%">
</p>

Repository of 1615 files, mean of 20, bun 1.4.2. Talos runs inside the agent process after the background vocabulary build; agentgrep and rg are external processes, so their time includes process startup.

| Operation | Talos warm | Talos cold | agentgrep (process) | rg (process) |
|---|---:|---:|---:|---:|
| grep | 5.96 ms | 90.0 ms | 14.6 ms | 9.0 ms |
| find | 8.85 ms | 87.7 ms | 14.5 ms | - |
| outline | 0.09 ms | 0.5 ms | 1.7 ms | - |

Repository of 1615 files, mean of 20, node v24.19.0. Talos runs inside the agent process after the background vocabulary build; agentgrep and rg are external processes, so their time includes process startup.

| Operation | Talos warm | Talos cold | agentgrep (process) | rg (process) |
|---|---:|---:|---:|---:|
| grep | 11.68 ms | 64.2 ms | 18.5 ms | 12.6 ms |
| find | 20.71 ms | 122.3 ms | 17.6 ms | - |
| outline | 0.12 ms | 0.5 ms | 4.6 ms | - |

</details>

<details>
<summary><b>Summary table, machine and how to reproduce</b></summary>

Effective tokens are the geometric mean over the 5 token scenarios below, relative to Talos (1.00x); lower is better. Best value in bold. Details and caveats in the sections below.

| Harness | Effective tokens vs Talos | First frame | Each extra session |
|---|---:|---:|---:|
| Talos | **1.00x** | **10.6 ms** | 34.6 MB |
| Claude Code | 2.81x | 272.0 ms | - |
| OpenCode | 1.06x | 700.6 ms | - |
| jcode | - | 22.2 ms | 9.5 MB _(client only, not comparable)_ |

Machine: AMD Ryzen 5 7530U with Radeon Graphics, linux 6.18.33.2-microsoft-standard-WSL2 · Measured 2026-12-09

Reproduce:

```sh
node scripts/bench-tokens.mjs --runs 5 --turns 3 --save-results bench/results.json
node scripts/bench-tokens.mjs --runs 3 --turns 8 --save-results bench/results.json
node scripts/bench-tokens.mjs --runs 2 --turns 16 --save-results bench/results.json
node scripts/bench-tokens.mjs --runs 2 --turns 8 --realistic --save-results bench/results.json
node scripts/bench-tokens.mjs --runs 2 --turns 16 --realistic --save-results bench/results.json
node scripts/bench-jcode.mjs --runs 10 --warm --jcode <bin> --cmd claude=<bin> --cmd opencode=<bin> --save-results bench/results.json
node scripts/bench-memory.mjs --sessions 3 --rounds 3 --settle 4
node scripts/bench-mermaid.mjs --fixtures <mmdr>/benches/fixtures --mmdr <bin>
bun scripts/bench-code-search.mjs --runs 20 --agentgrep <bin>
node scripts/bench-harbor.mjs --job talos=<jobs> --job claude=<jobs> --save-results bench/results.json
node scripts/bench-readme.mjs
```

</details>
<!-- talos-bench:end -->

## Contributing

```bash
bun run src/index.ts            # run from source
npm run typecheck               # TypeScript without emitting
npm test                        # all unit tests
npm run build                   # compile to dist/
```

Read [AGENTS.md](AGENTS.md) for the project conventions before opening a pull request.

## License

Talos is available under the **[PolyForm Internal Use License 1.0.0](LICENSE)**: companies may use and modify Talos for their own internal business operations.

Selling, distributing or offering Talos or a modified version to third parties, as a product or as a service, requires a separate written license from GobidGroup: [l.danilov@gobidgroup.com](mailto:l.danilov@gobidgroup.com).

---

**GobidGroup Internal Lab** [gobidgroup.com](https://gobidgroup.com) | [@Lorenzo-Danilov](https://github.com/Lorenzo-Danilov)
