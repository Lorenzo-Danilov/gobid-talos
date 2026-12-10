<p align="center">
  <a href="https://gobidgroup.com">
    <img src="assets/branding/talos-logo.svg" alt="GobidGroup Talos" width="120">
  </a>
</p>
<h1 align="center">GobidGroup Talos</h1>
<p align="center">Der Coding-Agent für dein Terminal, von Grund auf neu geschrieben.</p>
<p align="center"><sub>von <a href="https://gobidgroup.com">GobidGroup Internal Lab</a>, entwickelt und gepflegt von <a href="https://github.com/Lorenzo-Danilov">@Lorenzo-Danilov</a></sub></p>
<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-0.1.18-FEC426?style=flat-square" />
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

Talos liest deinen Code, plant die Änderung, bearbeitet Dateien, führt Befehle aus und prüft das Ergebnis. Du entscheidest, wie viel es selbstständig tun darf. Alles ist von Grund auf neu geschrieben: Agentenschleife, Provider, Werkzeuge, Berechtigungen, Sandbox, Terminal-Oberfläche, Sitzungen und Gedächtnis, ohne Laufzeitabhängigkeiten.

### Installation

Öffne den Abschnitt für dein System und kopiere den Block unverändert: Es gibt nichts zu ersetzen. Wenn du unsicher bist, nimm unter Linux und Windows den ersten, er startet am schnellsten (siehe [Benchmarks](#start-und-speicher)).

<details>
<summary><b>Linux (x64 und arm64) — natives Binary, empfohlen</b></summary>

Eine einzige ausführbare Datei, ohne Node.js oder Bun. Füge den ganzen Block ins Terminal ein: Er lädt die neueste Version für deinen Prozessor herunter, installiert sie in `/usr/local/bin` (fragt nach deinem Passwort für `sudo`) und zeigt die Version an.

```bash
mkdir -p ~/talos-install && cd ~/talos-install
VERSION=$(curl -fsSLI -o /dev/null -w '%{url_effective}' https://github.com/Lorenzo-Danilov/gobid-talos/releases/latest | sed 's#.*/v##')
ARCH=$(uname -m | sed 's/x86_64/x64/;s/aarch64/arm64/')
curl -fLO "https://github.com/Lorenzo-Danilov/gobid-talos/releases/download/v$VERSION/talos-v$VERSION-linux-$ARCH.tar.gz"
tar -xzf "talos-v$VERSION-linux-$ARCH.tar.gz"
sudo install -m 755 talos /usr/local/bin/talos
talos --version
```

Zum Aktualisieren führst du denselben Block erneut aus. Meldet `talos --version` `command not found`, schließe das Terminal und öffne es neu.

</details>

<details>
<summary><b>Windows (x64) — natives Binary</b></summary>

Öffne **PowerShell** (keine Administratorrechte nötig) und füge den ganzen Block ein: Er lädt die neueste Version nach `%LOCALAPPDATA%\Talos`, nimmt sie in den `PATH` deines Benutzers auf und zeigt die Version an. Im selben Ordner liegt auch die VS-Code-Erweiterung (`.vsix`).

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

Schließe danach das Terminal, öffne es neu und starte `talos`. Zum Aktualisieren führst du denselben Block erneut aus.

</details>

<details>
<summary><b>macOS und jedes System mit Node.js — npm</b></summary>

Benötigt [Node.js](https://nodejs.org) 20 oder neuer. Funktioniert unter macOS, Linux und Windows.

```bash
npm install -g gobidgroup-talos
talos --version
```

Mit npm installiertes Talos aktualisiert sich selbst; du kannst auch `talos update` ausführen.

</details>

<details>
<summary><b>Aus dem Quellcode — für die Entwicklung</b></summary>

Benötigt [Bun](https://bun.sh). Der Clone nutzt HTTPS und braucht keinen SSH-Schlüssel.

```bash
git clone https://github.com/Lorenzo-Danilov/gobid-talos.git
cd gobid-talos
bun install
```

Um das native Binary auf deinem Rechner zu bauen:

```bash
npm run build:native   # erzeugt output/native/v<Version>/<System>/talos
```

Oder, um am Code zu arbeiten (Bun startet schneller als Node.js, das ab Version 20 unterstützt bleibt):

```bash
npm run install:cli   # baut dist/ und verlinkt den Befehl talos
bun run src/index.ts  # oder starte den Quellcode direkt mit Bun
```

</details>

> [!TIP]
> Wenn du viele Sitzungen gleichzeitig offen hast, starte sie mit `talos --thin`: Jede Sitzung ist ein leichter Client an einem gemeinsamen Agentenprozess, und jede weitere Sitzung braucht deutlich weniger Speicher als die vollständige TUI (siehe [Speicher pro Sitzung](#speicher-pro-sitzung)).

### Verwendung

```bash
talos                          # interaktive Terminal-Oberfläche
talos -m <provider>/<model-id> # Provider und Modell wählen
talos -p "erkläre src/sdk.ts"  # einzelner Prompt
talos -c                       # letzte Sitzung fortsetzen
talos --resume                 # Sitzung zum Fortsetzen wählen
talos --doctor                 # Provider, Modell und Sitzungen prüfen
```

Tippe `/` im Prompt, um die über 60 Befehle zu durchsuchen, oder starte `talos --help` für alle Optionen.

### Berechtigungsmodi

Talos hat sechs Berechtigungsmodi. Mit `Shift+Tab` wechselst du zwischen ihnen.

- **normal** - Standard, fragt vor Änderungen und Befehlen
- **acceptEdits** - Übernimmt Dateiänderungen, fragt weiterhin vor Befehlen
- **plan** - Nur-Lese-Agent für Analyse und Planung
  - Lehnt Dateiänderungen ab
  - Ideal, um unbekannten Code zu erkunden, bevor du ihn änderst
- **auto** - Ein Prüfmodell genehmigt oder blockiert jede Aktion
- **dontAsk** - Lehnt alles ab, was eine Freigabe bräuchte
- **bypassPermissions** - Führt alles ohne Nachfrage aus

In jedem Modus bleiben Berechtigungsregeln, die Sandbox mit Netzwerkfilter, der Tresor für Geheimnisse und die Geheimnisprüfung bei Commits aktiv.

### Modelle

Anthropic, OpenAI, Google, OpenRouter, xAI, DeepSeek, Mistral, Together, NVIDIA, MiniMax, Ollama, LM Studio und jeder OpenAI-kompatible Endpunkt. Du kannst dich auch mit deinem Claude-Code-, Codex- oder ChatGPT-Konto anmelden.

Mit `/login` verbindest du einen Provider, mit `/model` wechselst du das Modell und mit `/effort` stellst du den Denkaufwand ein.

### Agenten und Erweiterungen

- **Sub-Agenten und Teams** mit Postfächern, isolierten Worktrees und Workflows für größere Aufgaben
- **Gedächtnis**, das über Sitzungen hinweg bleibt, dazu `/rewind`, Fortsetzen von Sitzungen und ein Live-Aufgabenplan (`/todo`)
- **MCP, Plugins, Skills und Hooks**, kompatibel mit Paketen für Claude Code und Codex
- **Oberflächen**: TUI auf Deutsch, Englisch, Italienisch und Spanisch, SDK, RPC-Server, HTTP/WebSocket-Backend und `/remote`

### Editoren

Die [VS-Code-Erweiterung](editors/vscode/README.md) bringt Talos in VS Code, Cursor und Grok Build. Gebaut wird sie mit `npm run package:vscode`.

<!-- talos-bench:start -->
### Benchmarks

> **Richtwerte.** Gemessen mit den Skripten dieses Repositorys auf einer einzigen Maschine, mit simulierten Szenarien und kleinen Stichproben. Sie geben eine Vorstellung von den Unterschieden; es sind keine offiziellen Ergebnisse.

#### Auf einen Blick

Effektive Tokens sind das geometrische Mittel der 5 Szenarien unten, relativ zu Talos (1,00x); weniger ist besser. Bester Wert fett. Details und Einschraenkungen in den folgenden Abschnitten.

<p align="center">
  <img src="assets/bench/position.de.svg" alt="Wo Talos steht" width="92%">
</p>

<p align="center">
  <img src="assets/bench/tokens.de.svg" alt="Effektive Tokens pro Szenario" width="100%">
</p>

<p align="center">
  <img src="assets/bench/startup.de.svg" alt="Erster Frame" width="49%">
  <img src="assets/bench/memory.de.svg" alt="Jede weitere Sitzung" width="49%">
</p>

| Harness | Effektive Tokens relativ zu Talos | Erster Frame | Jede weitere Sitzung |
|---|---:|---:|---:|
| Talos | **1,00x** | **10,6 ms** | 34,6 MB |
| Claude Code | 2,81x | 272,0 ms | - |
| OpenCode | 1,06x | 700,6 ms | - |
| jcode | - | 22,2 ms | 9,5 MB _(nur Client, nicht vergleichbar)_ |

#### Tokens und Prompt-Cache

**3 Runden**

Gleiches Szenario fuer jedes Harness: 3 Runden mit je einem Shell-Aufruf, simulierte Anthropic-API, Modell claude-sonnet-4-6, Median aus 5 Laeufen.

| Harness | Version | Eingabe-Tokens | Effektive Tokens | Aus dem Cache | Cache-Brueche |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 46.869 | **12.958** | 84,7% | 0 |
| Claude Code | 2.1.332 | 132.057 | **38.769** | 83,2% | 0 |
| OpenCode | 1.19.6 | 47.029 | **14.317** | 81,9% | 0 |

**8 Runden**

Gleiches Szenario fuer jedes Harness: 8 Runden mit je einem Shell-Aufruf, simulierte Anthropic-API, Modell claude-sonnet-4-6, Median aus 3 Laeufen.

| Harness | Version | Eingabe-Tokens | Effektive Tokens | Aus dem Cache | Cache-Brueche |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 123.747 | **21.672** | 93,5% | 0 |
| Claude Code | 2.1.332 | 359.840 | **62.689** | 93,6% | 0 |
| OpenCode | 1.19.6 | 128.914 | **23.156** | 93,0% | 0 |

**16 Runden**

Gleiches Szenario fuer jedes Harness: 16 Runden mit je einem Shell-Aufruf, simulierte Anthropic-API, Modell claude-sonnet-4-6, Median aus 2 Laeufen.

| Harness | Version | Eingabe-Tokens | Effektive Tokens | Aus dem Cache | Cache-Brueche |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 261.784 | **36.788** | 96,5% | 0 |
| Claude Code | 2.1.332 | 744.994 | **103.107** | 96,7% | 0 |
| OpenCode | 1.19.6 | 271.731 | **38.485** | 96,3% | 0 |

**8 Runden · Anfragen realistischer Laenge (etwa 60 Woerter)**

Gleiches Szenario fuer jedes Harness: 8 Runden mit je einem Shell-Aufruf, simulierte Anthropic-API, Modell claude-sonnet-4-6, Median aus 2 Laeufen.

| Harness | Version | Eingabe-Tokens | Effektive Tokens | Aus dem Cache | Cache-Brueche |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 130.936 | **23.231** | 93,3% | 0 |
| Claude Code | 2.1.332 | 365.504 | **63.977** | 93,5% | 0 |
| OpenCode | 1.19.6 | 134.659 | **24.524** | 92,8% | 0 |

**16 Runden · Anfragen realistischer Laenge (etwa 60 Woerter)**

Gleiches Szenario fuer jedes Harness: 16 Runden mit je einem Shell-Aufruf, simulierte Anthropic-API, Modell claude-sonnet-4-6, Median aus 2 Laeufen.

| Harness | Version | Eingabe-Tokens | Effektive Tokens | Aus dem Cache | Cache-Brueche |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 286.333 | **40.805** | 96,3% | 0 |
| Claude Code | 2.1.332 | 766.370 | **106.688** | 96,6% | 0 |
| OpenCode | 1.19.6 | 293.188 | **42.147** | 96,1% | 0 |

Effektive Tokens = ungecacht + 1,25 x Cache-Schreibvorgaenge (2 x bei 1 h TTL) + 0,1 x Cache-Lesevorgaenge, die Preisverhaeltnisse von Anthropic. Tokens werden als UTF-8-Bytes / 4 geschaetzt, gleich fuer alle.

#### Start und Speicher

Interaktive Starts in einem 120x40-Pseudoterminal: erster Frame ist das erste sichtbare Zeichen, erste Eingabe ist der Moment, in dem die App getippten Text zeichnet.

| Harness | Version | Erster Frame | Erste Eingabe | Speicher (PSS) | |
|---|---|---:|---:|---:|---|
| Talos | 0.1.15 (native) | 10,6 ms | 11,3 ms | 79,8 MB | n=10 |
| Talos (Node) | 0.1.15 | 28,3 ms | 29,1 ms | 59,4 MB | n=10 |
| Talos (Bun) | 0.1.15 | 20,4 ms | 21,8 ms | 45,3 MB | n=10 |
| Claude Code | 2.1.332 | 272,0 ms | _beim Start getippter Text erscheint nicht_ | _beim Start getippter Text erscheint nicht_ | n=10 |
| OpenCode | 1.19.6 | 700,6 ms | _beim Start getippter Text erscheint nicht_ | _beim Start getippter Text erscheint nicht_ | n=10 |
| jcode | 1.5.0 | 22,2 ms | _beim Start getippter Text erscheint nicht_ | _beim Start getippter Text erscheint nicht_ | n=10 |

Der erste Frame von Talos ist ein Platzhalter, der vor dem Laden der App gezeichnet wird; inzwischen getippte Tasten werden angezeigt und an die TUI weitergegeben. Die Zeit bis zur vollstaendigen TUI ist noch nicht gemessen.

#### Qualitaet: Terminal-Bench 2.0 (Richtwert)

Richtwert: 10 Aufgaben aus Terminal-Bench 2.0 (die ersten des Datensatzes) mit Harbor ausgefuehrt, 1 Versuch je Aufgabe, Modell claude-opus-5-5 mit Claude-Abonnement. Eine Aufgabe gilt nur als geloest, wenn ihr Verifier besteht; eine Zeitueberschreitung gilt als nicht geloest. Bei so wenigen Aufgaben ist die Unsicherheit gross: nicht vergleichbar mit der offiziellen Rangliste oder mit Artificial Analysis.

<p align="center">
  <img src="assets/bench/quality.de.svg" alt="Terminal-Bench 2.0: geloeste Aufgaben" width="60%">
</p>

| Harness | Version | Geloest | Agentenzeit |
|---|---|---:|---:|
| Talos | 0.1.15 | **7/10** | 3,7 min |

| Aufgabe | Talos |
|---|---|
| adaptive-rejection-sampler | geloest |
| bn-fit-modify | nicht geloest |
| break-filter-js-from-html | geloest |
| build-cython-ext | geloest |
| build-pmars | geloest |
| build-pov-ray | nicht geloest |
| caffe-cifar-10 | Fehler |
| cancel-async-tasks | geloest |
| chess-best-move | geloest |
| circuit-fibsqrt | geloest |

#### Speicher pro Sitzung

Summe des PSS aller von den Sitzungen gestarteten Prozesse, 1 bis 3 Sitzungen, Median aus 3. Bei jcode zaehlt nur der Client (sein Server startet hier nicht), daher nicht vergleichbar: jcode.sh nennt etwa 10,4 MB pro weiterer Sitzung.

| Harness | Erste Sitzung | Jede weitere Sitzung | Prozesse |
|---|---:|---:|---:|
| Talos (Node) | 103,5 MB | 93,3 MB | 1 |
| Talos (Bun) | 61,5 MB | 55,3 MB | 1 |
| Talos (nativ) | 87,9 MB | 34,6 MB | 1 |
| Talos (--thin) | 70,2 MB | 8,2 MB | 2 |
| jcode _(nur Client, nicht vergleichbar)_ | 66,8 MB | 9,5 MB | 2 |

#### Mermaid-Rendering

Millisekunden pro Rendering im selben Prozess, Mittel aus 200 (node v24.19.0). Die Werte der mmdr-Bibliothek sind ihre veroeffentlichten Criterion-Zahlen; das mmdr-Binary enthaelt den Prozessstart. Talos deckt 4 Diagrammtypen ab, mmdr 23.

| Diagramm | Talos SVG | Talos Terminal | mmdr Bibliothek (angegeben) | mmdr Binary |
|---|---:|---:|---:|---:|
| class | 0,101 ms | 0,117 ms | 2,51 ms | 4,9 ms |
| class_medium | 0,174 ms | 0,239 ms | - | 9,0 ms |
| class_tiny | 0,023 ms | 0,019 ms | - | 4,6 ms |
| flowchart | 0,143 ms | 0,155 ms | 1,49 ms | 87,2 ms |
| flowchart_asymmetric_components | 0,119 ms | 0,124 ms | - | 113,6 ms |
| flowchart_backedges_subgraphs | 0,127 ms | 0,159 ms | - | 178,9 ms |
| flowchart_component_packing | 0,136 ms | 0,220 ms | - | 213,0 ms |
| flowchart_direction_conflict | 0,169 ms | 0,222 ms | - | 217,2 ms |
| flowchart_fanout_returns | 0,145 ms | 0,163 ms | - | 277,2 ms |
| flowchart_flow_direction_backtrack | 0,115 ms | 0,136 ms | - | 183,7 ms |
| flowchart_grid_feedback | 0,139 ms | 0,203 ms | - | 322,8 ms |
| flowchart_label_collision | 0,099 ms | 0,187 ms | - | 217,5 ms |
| flowchart_lanes_crossfeed | 0,096 ms | 0,122 ms | - | 247,5 ms |
| flowchart_large | 1,474 ms | 1,011 ms | - | 430,4 ms |
| flowchart_long_edge_labels | 0,132 ms | 0,210 ms | - | 433,7 ms |
| flowchart_medium | 0,300 ms | 0,324 ms | - | 150,2 ms |
| flowchart_mega_braid_feedback | 0,151 ms | 0,181 ms | - | 502,8 ms |
| flowchart_mega_crosslane_subgraphs | 0,233 ms | 0,297 ms | - | 360,2 ms |
| flowchart_mega_event_mesh | 0,309 ms | 0,439 ms | - | 569,4 ms |
| flowchart_mega_multihub_control | 0,232 ms | 0,317 ms | - | 565,0 ms |
| flowchart_mega_nested_regions | 0,188 ms | 0,203 ms | - | 694,5 ms |
| flowchart_nested_clusters | 0,091 ms | 0,109 ms | - | 190,6 ms |
| flowchart_parallel_edges_bundle | 0,084 ms | 0,090 ms | - | 227,3 ms |
| flowchart_parallel_label_stack | 0,086 ms | 0,111 ms | - | 187,3 ms |
| flowchart_parallel_merges | 0,103 ms | 0,150 ms | - | 149,7 ms |
| flowchart_path_occlusion_maze | 0,354 ms | 0,495 ms | - | 1.013,2 ms |
| flowchart_port_alignment_matrix | 0,230 ms | 0,321 ms | - | 300,5 ms |
| flowchart_ports_heavy | 0,169 ms | 0,239 ms | - | 633,2 ms |
| flowchart_selfloop_bidi | 0,168 ms | 0,207 ms | - | 464,5 ms |
| flowchart_small | 0,081 ms | 0,089 ms | - | 34,5 ms |
| flowchart_sparse_components | 0,074 ms | 0,095 ms | - | 118,2 ms |
| flowchart_subgraph_boundary_intrusion | 0,113 ms | 0,139 ms | - | 693,4 ms |
| flowchart_tiny | 0,021 ms | 0,023 ms | - | 6,3 ms |
| flowchart_weave | 0,124 ms | 0,132 ms | - | 760,4 ms |
| sequence | 0,034 ms | 0,067 ms | 0,07 ms | 5,4 ms |
| sequence_medium | 0,058 ms | 0,141 ms | - | 6,7 ms |
| sequence_tiny | 0,010 ms | 0,013 ms | - | 4,7 ms |
| state | 0,055 ms | 0,069 ms | 2,04 ms | 6,4 ms |
| state_forkjoin | 0,040 ms | 0,048 ms | - | 5,8 ms |
| state_medium | 0,083 ms | 0,099 ms | - | 8,3 ms |
| state_tiny | 0,013 ms | 0,013 ms | - | 4,7 ms |

#### Codesuche fuer Agenten

Repository mit 1615 Dateien, Mittel aus 20, bun 1.4.2. Talos laeuft im Agentenprozess nach dem Aufbau der Vokabulare im Hintergrund; agentgrep und rg sind externe Prozesse, ihre Zeit enthaelt also den Prozessstart.

| Operation | Talos warm | Talos kalt | agentgrep (Prozess) | rg (Prozess) |
|---|---:|---:|---:|---:|
| grep | 5,96 ms | 90,0 ms | 14,6 ms | 9,0 ms |
| find | 8,85 ms | 87,7 ms | 14,5 ms | - |
| outline | 0,09 ms | 0,5 ms | 1,7 ms | - |

Repository mit 1615 Dateien, Mittel aus 20, node v24.19.0. Talos laeuft im Agentenprozess nach dem Aufbau der Vokabulare im Hintergrund; agentgrep und rg sind externe Prozesse, ihre Zeit enthaelt also den Prozessstart.

| Operation | Talos warm | Talos kalt | agentgrep (Prozess) | rg (Prozess) |
|---|---:|---:|---:|---:|
| grep | 11,68 ms | 64,2 ms | 18,5 ms | 12,6 ms |
| find | 20,71 ms | 122,3 ms | 17,6 ms | - |
| outline | 0,12 ms | 0,5 ms | 4,6 ms | - |

Rechner: AMD Ryzen 5 7530U with Radeon Graphics, linux 6.18.33.2-microsoft-standard-WSL2 · Gemessen am 2026-12-09

Reproduzieren:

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

### Mitwirken

```bash
bun run src/index.ts            # aus dem Quellcode starten
npm run typecheck               # TypeScript ohne Ausgabe prüfen
npm test                        # alle Unit-Tests
npm run build                   # nach dist/ kompilieren
```

Lies vor einem Pull Request die Projektkonventionen in [AGENTS.md](AGENTS.md).

### Lizenz

Talos ist unter zwei Lizenzen nach Wahl verfügbar ([LICENSE](LICENSE)):

- **[PolyForm Internal Use License 1.0.0](LICENSE)**: Unternehmen dürfen Talos für ihre eigenen internen Geschäftsabläufe nutzen und ändern.
- **[PolyForm Noncommercial License 1.0.0](LICENSE)**: persönliche und andere nicht kommerzielle Nutzung.

Der Verkauf, die Weitergabe oder das Anbieten von Talos oder einer geänderten Version an Dritte, als Produkt oder als Dienst, erfordert eine separate schriftliche Lizenz von GobidGroup: [l.danilov@gobidgroup.com](mailto:l.danilov@gobidgroup.com).

---

**GobidGroup Internal Lab** [gobidgroup.com](https://gobidgroup.com) | [@Lorenzo-Danilov](https://github.com/Lorenzo-Danilov)
