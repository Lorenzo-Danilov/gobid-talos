<p align="center">
  <a href="https://gobidgroup.com">
    <img src="assets/branding/talos-logo.svg" alt="GobidGroup Talos" width="120">
  </a>
</p>
<h1 align="center">GobidGroup Talos</h1>
<p align="center">The coding agent for your terminal, built from scratch.</p>
<p align="center"><sub>by <a href="https://gobidgroup.com">GobidGroup Internal Lab</a>, created and maintained by <a href="https://github.com/Lorenzo-Danilov">@Lorenzo-Danilov</a></sub></p>
<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-0.1.17-FEC426?style=flat-square" />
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

Open the section for your system and copy the block as it is: there is nothing to replace. If you are not sure, on Linux and Windows use the first one, which starts fastest (see the [benchmarks](#startup-and-memory)).

<details>
<summary><b>Linux (x64 and arm64) — native binary, recommended</b></summary>

A single executable, no Node.js or Bun needed. Paste the whole block into the terminal: it downloads the latest version for your processor, installs it in `/usr/local/bin` (asking for your password for `sudo`) and prints the version.

```bash
mkdir -p ~/talos-install && cd ~/talos-install
VERSION=$(curl -fsSLI -o /dev/null -w '%{url_effective}' https://github.com/Lorenzo-Danilov/gobid-talos/releases/latest | sed 's#.*/v##')
ARCH=$(uname -m | sed 's/x86_64/x64/;s/aarch64/arm64/')
curl -fLO "https://github.com/Lorenzo-Danilov/gobid-talos/releases/download/v$VERSION/talos-v$VERSION-linux-$ARCH.tar.gz"
tar -xzf "talos-v$VERSION-linux-$ARCH.tar.gz"
sudo install -m 755 talos /usr/local/bin/talos
talos --version
```

To update, run the same block again. If `talos --version` says `command not found`, close and reopen the terminal.

</details>

<details>
<summary><b>Windows (x64) — native binary</b></summary>

Open **PowerShell** (no administrator rights needed) and paste the whole block: it downloads the latest version into `%LOCALAPPDATA%\Talos`, adds it to your user `PATH` and prints the version. The same folder also contains the VS Code extension (`.vsix`).

```powershell
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
$v = (Invoke-RestMethod https://api.github.com/repos/Lorenzo-Danilov/gobid-talos/releases/latest).tag_name.TrimStart('v')
$dir = "$env:LOCALAPPDATA\Talos"
$tmp = Join-Path $env:TEMP "talos-$v"
New-Item -ItemType Directory -Force $tmp, $dir | Out-Null
Invoke-WebRequest "https://github.com/Lorenzo-Danilov/gobid-talos/releases/download/v$v/talos-$v-windows-x64.zip" -OutFile "$tmp\talos.zip"
Expand-Archive "$tmp\talos.zip" $tmp -Force
Copy-Item "$tmp\talos-$v-windows-x64\*" $dir -Recurse -Force
[IO.Directory]::Delete($tmp, $true)
$path = [Environment]::GetEnvironmentVariable('Path', 'User')
if (($path -split ';') -notcontains $dir) { [Environment]::SetEnvironmentVariable('Path', "$path;$dir", 'User') }
& "$dir\talos.exe" --version
```

Then close and reopen the terminal and run `talos`. To update, run the same block again.

</details>

<details>
<summary><b>macOS and any system with Node.js — npm</b></summary>

Requires [Node.js](https://nodejs.org) 20 or later. Works on macOS, Linux and Windows.

```bash
npm install -g gobidgroup-talos
talos --version
```

Talos installed with npm updates itself; you can also run `talos update`.

</details>

<details>
<summary><b>From source — for development</b></summary>

Requires [Bun](https://bun.sh). The clone uses HTTPS and does not need an SSH key.

```bash
git clone https://github.com/Lorenzo-Danilov/gobid-talos.git
cd gobid-talos
bun install
```

To build the native binary on your machine:

```bash
npm run build:native   # creates output/native/v<version>/<system>/talos
```

Or, to work on the code (Bun starts faster than Node.js, which stays supported from version 20):

```bash
npm run install:cli   # builds dist/ and links the talos command
bun run src/index.ts  # or run the source directly with Bun
```

</details>

> [!TIP]
> If you keep many sessions open at once, start them with `talos --thin`: each session is a light client attached to one shared agent process, so each extra session needs far less memory than the full TUI (see [Memory per session](#memory-per-session)).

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

<!-- talos-bench:start -->
### Benchmarks

> **Indicative estimates.** Measured with the scripts in this repository on a single machine, with simulated scenarios and small samples. Use them to get a feel for the differences; they are not official results.

#### At a glance

Effective tokens are the geometric mean over the 5 token scenarios below, relative to Talos (1.00x); lower is better. Best value in bold. Details and caveats in the sections below.

<p align="center">
  <img src="assets/bench/position.en.svg" alt="Where Talos stands" width="92%">
</p>

<p align="center">
  <img src="assets/bench/tokens.en.svg" alt="Effective tokens per scenario" width="100%">
</p>

<p align="center">
  <img src="assets/bench/startup.en.svg" alt="First frame" width="49%">
  <img src="assets/bench/memory.en.svg" alt="Each extra session" width="49%">
</p>

| Harness | Effective tokens vs Talos | First frame | Each extra session |
|---|---:|---:|---:|
| Talos | **1.00x** | **10.6 ms** | 34.6 MB |
| Claude Code | 2.81x | 272.0 ms | - |
| OpenCode | 1.06x | 700.6 ms | - |
| jcode | - | 22.2 ms | 9.5 MB _(client only, not comparable)_ |

#### Tokens and prompt cache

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

#### Startup and memory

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

#### Quality: Terminal-Bench 2.0 (indicative estimate)

Indicative estimate: 10 Terminal-Bench 2.0 tasks (the first ones in the dataset) run with Harbor, 1 attempt each, model claude-opus-5-5 on a Claude subscription. A task counts as solved only if its verifier passes; a timeout counts as not solved. With so few tasks the uncertainty is wide: this is not comparable with the official leaderboard or with Artificial Analysis.

<p align="center">
  <img src="assets/bench/quality.en.svg" alt="Terminal-Bench 2.0: tasks solved" width="60%">
</p>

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

#### Memory per session

Sum of the PSS of every process the sessions start, 1 to 3 sessions, median of 3. For jcode only the client is counted (its server does not start here), so it is not comparable: jcode.sh claims about 10.4 MB per extra session.

| Harness | First session | Each extra session | Processes |
|---|---:|---:|---:|
| Talos (Node) | 103.5 MB | 93.3 MB | 1 |
| Talos (Bun) | 61.5 MB | 55.3 MB | 1 |
| Talos (native) | 87.9 MB | 34.6 MB | 1 |
| Talos (--thin) | 70.2 MB | 8.2 MB | 2 |
| jcode _(client only, not comparable)_ | 66.8 MB | 9.5 MB | 2 |

#### Mermaid rendering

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

#### Code search for agents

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
<!-- talos-bench:end -->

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
