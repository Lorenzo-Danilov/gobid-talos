<p align="center">
  <a href="https://gobidgroup.com">
    <img src="assets/branding/talos-logo.svg" alt="GobidGroup Talos" width="120">
  </a>
</p>
<h1 align="center">GobidGroup Talos</h1>
<p align="center">L'agente di coding per il tuo terminale, scritto da zero.</p>
<p align="center"><sub>di <a href="https://gobidgroup.com">GobidGroup Internal Lab</a>, creato e gestito da <a href="https://github.com/Lorenzo-Danilov">@Lorenzo-Danilov</a></sub></p>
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

Talos legge il tuo codice, pianifica la modifica, cambia i file, esegue i comandi e controlla il risultato. Sei tu a decidere quanto può fare da solo. È tutto scritto da zero: ciclo dell'agente, provider, strumenti, permessi, sandbox, interfaccia da terminale, sessioni e memoria, senza dipendenze a runtime.

### Installazione

Apri la sezione del tuo sistema e copia il blocco cosi' com'e': non c'e' niente da sostituire. Se non sai quale scegliere, su Linux e Windows usa la prima, che si avvia piu' in fretta (vedi i [benchmark](#avvio-e-memoria)).

<details>
<summary><b>Linux (x64 e arm64) — binario nativo, consigliato</b></summary>

Un solo eseguibile, senza Node.js ne' Bun. Incolla tutto il blocco nel terminale: scarica l'ultima versione per il tuo processore, la installa in `/usr/local/bin` (ti chiede la password per `sudo`) e stampa la versione.

```bash
mkdir -p ~/talos-install && cd ~/talos-install
VERSION=$(curl -fsSLI -o /dev/null -w '%{url_effective}' https://github.com/Lorenzo-Danilov/gobid-talos/releases/latest | sed 's#.*/v##')
ARCH=$(uname -m | sed 's/x86_64/x64/;s/aarch64/arm64/')
curl -fLO "https://github.com/Lorenzo-Danilov/gobid-talos/releases/download/v$VERSION/talos-v$VERSION-linux-$ARCH.tar.gz"
tar -xzf "talos-v$VERSION-linux-$ARCH.tar.gz"
sudo install -m 755 talos /usr/local/bin/talos
talos --version
```

Per aggiornare rilancia lo stesso blocco. Se `talos --version` risponde `command not found`, chiudi e riapri il terminale.

</details>

<details>
<summary><b>Windows (x64) — binario nativo</b></summary>

Apri **PowerShell** (non serve come amministratore) e incolla tutto il blocco: scarica l'ultima versione in `%LOCALAPPDATA%\Talos`, la aggiunge al `PATH` del tuo utente e stampa la versione. Nella stessa cartella trovi anche l'estensione per VS Code (`.vsix`).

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

Poi chiudi e riapri il terminale e lancia `talos`. Per aggiornare rilancia lo stesso blocco.

</details>

<details>
<summary><b>macOS e qualsiasi sistema con Node.js — npm</b></summary>

Serve [Node.js](https://nodejs.org) 20 o piu' recente. Funziona su macOS, Linux e Windows.

```bash
npm install -g gobidgroup-talos
talos --version
```

Talos installato con npm si aggiorna da solo; puoi anche lanciare `talos update`.

</details>

<details>
<summary><b>Dal sorgente — per sviluppare</b></summary>

Serve [Bun](https://bun.sh). Il clone usa HTTPS e non richiede una chiave SSH.

```bash
git clone https://github.com/Lorenzo-Danilov/gobid-talos.git
cd gobid-talos
bun install
```

Per compilare il binario nativo sulla tua macchina:

```bash
npm run build:native   # crea output/native/v<versione>/<sistema>/talos
```

Oppure, per lavorare sul codice (Bun si avvia prima di Node.js, che resta supportato dalla versione 20):

```bash
npm run install:cli   # compila dist/ e collega il comando talos
bun run src/index.ts  # oppure lancia direttamente il sorgente con Bun
```

</details>

> [!TIP]
> Se tieni aperte molte sessioni insieme, avviale con `talos --thin`: ogni sessione e' un client leggero collegato a un unico processo agente condiviso, e la memoria per sessione in piu' scende di molto rispetto alla TUI completa (vedi [Memoria per sessione](#memoria-per-sessione)).

### Uso

```bash
talos                          # interfaccia interattiva da terminale
talos -m <provider>/<model-id> # sceglie provider e modello
talos -p "spiega src/sdk.ts"   # prompt singolo
talos -c                       # riprende l'ultima sessione
talos --resume                 # sceglie una sessione da riprendere
talos --doctor                 # controlla provider, modello e sessioni
```

Scrivi `/` nel prompt per sfogliare gli oltre 60 comandi, oppure lancia `talos --help` per tutte le opzioni.

### Modalità dei permessi

Talos ha sei modalità dei permessi. Passi dall'una all'altra con `Shift+Tab`.

- **normal** - Predefinita, chiede prima di modifiche e comandi
- **acceptEdits** - Applica le modifiche ai file, chiede ancora prima dei comandi
- **plan** - Agente in sola lettura per analisi e pianificazione
  - Nega le modifiche ai file
  - Ideale per esplorare codice sconosciuto prima di cambiarlo
- **auto** - Un modello revisore approva o blocca ogni azione
- **dontAsk** - Nega tutto ciò che richiederebbe un'approvazione
- **bypassPermissions** - Esegue tutto senza chiedere

In ogni modalità restano attivi le regole dei permessi, la sandbox con filtro di rete, il vault per i segreti e il controllo dei segreti nei commit.

### Modelli

Anthropic, OpenAI, Google, OpenRouter, xAI, DeepSeek, Mistral, Together, NVIDIA, MiniMax, Ollama, LM Studio e qualsiasi endpoint compatibile OpenAI. Puoi anche accedere con il tuo account Claude Code, Codex o ChatGPT.

Usa `/login` per collegare un provider, `/model` per cambiare modello e `/effort` per regolare il ragionamento.

### Agenti ed estensioni

- **Sotto-agenti e team** con mailbox, worktree isolati e workflow per i lavori più grandi
- **Memoria** che resta fra le sessioni, più `/rewind`, ripresa delle sessioni e piano attività in tempo reale (`/todo`)
- **MCP, plugin, skill e hook**, compatibili con i pacchetti di Claude Code e Codex
- **Interfacce**: TUI in italiano, inglese, spagnolo e tedesco, SDK, server RPC, backend HTTP/WebSocket e `/remote`

### Editor

L'[estensione per VS Code](editors/vscode/README.md) porta Talos in VS Code, Cursor e Grok Build. Si compila con `npm run package:vscode`.

<!-- talos-bench:start -->
### Benchmark

> **Stime indicative.** Misure fatte con gli script di questo repository su una sola macchina, con scenari simulati e campioni piccoli. Servono a farsi un'idea delle differenze; non sono risultati ufficiali.

#### In sintesi

I token effettivi sono la media geometrica dei 5 scenari qui sotto, rispetto a Talos (1,00x); piu' basso e' meglio. In grassetto il valore migliore. Dettagli e avvertenze nelle sezioni seguenti.

<p align="center">
  <img src="assets/bench/position.it.svg" alt="Dove si posiziona Talos" width="92%">
</p>

<p align="center">
  <img src="assets/bench/tokens.it.svg" alt="Token effettivi per scenario" width="100%">
</p>

<p align="center">
  <img src="assets/bench/startup.it.svg" alt="Primo frame" width="49%">
  <img src="assets/bench/memory.it.svg" alt="Ogni sessione in piu'" width="49%">
</p>

| Harness | Token effettivi rispetto a Talos | Primo frame | Ogni sessione in piu' |
|---|---:|---:|---:|
| Talos | **1,00x** | **10,6 ms** | 34,6 MB |
| Claude Code | 2,81x | 272,0 ms | - |
| OpenCode | 1,06x | 700,6 ms | - |
| jcode | - | 22,2 ms | 9,5 MB _(solo client, non confrontabile)_ |

#### Token e cache del prompt

**3 turni**

Stesso scenario per ogni harness: 3 turni con una chiamata alla shell ciascuno, API Anthropic simulata, modello claude-sonnet-4-6, mediana di 5 esecuzioni.

| Harness | Versione | Token in ingresso | Token effettivi | Letti dalla cache | Rotture della cache |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 46.869 | **12.958** | 84,7% | 0 |
| Claude Code | 2.1.332 | 132.057 | **38.769** | 83,2% | 0 |
| OpenCode | 1.19.6 | 47.029 | **14.317** | 81,9% | 0 |

**8 turni**

Stesso scenario per ogni harness: 8 turni con una chiamata alla shell ciascuno, API Anthropic simulata, modello claude-sonnet-4-6, mediana di 3 esecuzioni.

| Harness | Versione | Token in ingresso | Token effettivi | Letti dalla cache | Rotture della cache |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 123.747 | **21.672** | 93,5% | 0 |
| Claude Code | 2.1.332 | 359.840 | **62.689** | 93,6% | 0 |
| OpenCode | 1.19.6 | 128.914 | **23.156** | 93,0% | 0 |

**16 turni**

Stesso scenario per ogni harness: 16 turni con una chiamata alla shell ciascuno, API Anthropic simulata, modello claude-sonnet-4-6, mediana di 2 esecuzioni.

| Harness | Versione | Token in ingresso | Token effettivi | Letti dalla cache | Rotture della cache |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 261.784 | **36.788** | 96,5% | 0 |
| Claude Code | 2.1.332 | 744.994 | **103.107** | 96,7% | 0 |
| OpenCode | 1.19.6 | 271.731 | **38.485** | 96,3% | 0 |

**8 turni · richieste di lunghezza realistica (circa 60 parole)**

Stesso scenario per ogni harness: 8 turni con una chiamata alla shell ciascuno, API Anthropic simulata, modello claude-sonnet-4-6, mediana di 2 esecuzioni.

| Harness | Versione | Token in ingresso | Token effettivi | Letti dalla cache | Rotture della cache |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 130.936 | **23.231** | 93,3% | 0 |
| Claude Code | 2.1.332 | 365.504 | **63.977** | 93,5% | 0 |
| OpenCode | 1.19.6 | 134.659 | **24.524** | 92,8% | 0 |

**16 turni · richieste di lunghezza realistica (circa 60 parole)**

Stesso scenario per ogni harness: 16 turni con una chiamata alla shell ciascuno, API Anthropic simulata, modello claude-sonnet-4-6, mediana di 2 esecuzioni.

| Harness | Versione | Token in ingresso | Token effettivi | Letti dalla cache | Rotture della cache |
|---|---|---:|---:|---:|---:|
| Talos | 0.1.15 | 286.333 | **40.805** | 96,3% | 0 |
| Claude Code | 2.1.332 | 766.370 | **106.688** | 96,6% | 0 |
| OpenCode | 1.19.6 | 293.188 | **42.147** | 96,1% | 0 |

Token effettivi = non in cache + 1,25 x scritture in cache (2 x con TTL di 1 h) + 0,1 x letture dalla cache, i rapporti di prezzo di Anthropic. I token sono stimati come byte UTF-8 / 4, uguale per tutti gli harness.

#### Avvio e memoria

Avvii interattivi in uno pseudo-terminale 120x40: il primo frame e' il primo carattere visibile, il primo input e' quando il testo digitato viene disegnato dall'app.

| Harness | Versione | Primo frame | Primo input digitato | Memoria (PSS) | |
|---|---|---:|---:|---:|---|
| Talos | 0.1.15 (native) | 10,6 ms | 11,3 ms | 79,8 MB | n=10 |
| Talos (Node) | 0.1.15 | 28,3 ms | 29,1 ms | 59,4 MB | n=10 |
| Talos (Bun) | 0.1.15 | 20,4 ms | 21,8 ms | 45,3 MB | n=10 |
| Claude Code | 2.1.332 | 272,0 ms | _il testo digitato all'avvio non compare_ | _il testo digitato all'avvio non compare_ | n=10 |
| OpenCode | 1.19.6 | 700,6 ms | _il testo digitato all'avvio non compare_ | _il testo digitato all'avvio non compare_ | n=10 |
| jcode | 1.5.0 | 22,2 ms | _il testo digitato all'avvio non compare_ | _il testo digitato all'avvio non compare_ | n=10 |

Il primo frame di Talos e' un segnaposto disegnato prima di caricare l'app; i tasti digitati intanto vengono mostrati e passati alla TUI. Il tempo alla TUI completa non e' ancora misurato.

#### Qualita': Terminal-Bench 2.0 (stima indicativa)

Stima indicativa: 10 attivita' di Terminal-Bench 2.0 (le prime del dataset) eseguite con Harbor, 1 tentativo ciascuna, modello claude-opus-5-5 su abbonamento Claude. Un'attivita' conta come risolta solo se passa il suo verificatore; un tempo scaduto conta come non risolta. Con cosi' poche attivita' l'incertezza e' ampia: non e' confrontabile con la classifica ufficiale ne' con Artificial Analysis.

<p align="center">
  <img src="assets/bench/quality.it.svg" alt="Terminal-Bench 2.0: attivita' risolte" width="60%">
</p>

| Harness | Versione | Risolte | Tempo dell'agente |
|---|---|---:|---:|
| Talos | 0.1.15 | **7/10** | 3,7 min |

| Attivita' | Talos |
|---|---|
| adaptive-rejection-sampler | risolta |
| bn-fit-modify | non risolta |
| break-filter-js-from-html | risolta |
| build-cython-ext | risolta |
| build-pmars | risolta |
| build-pov-ray | non risolta |
| caffe-cifar-10 | errore |
| cancel-async-tasks | risolta |
| chess-best-move | risolta |
| circuit-fibsqrt | risolta |

#### Memoria per sessione

PSS sommato di tutti i processi avviati dalle sessioni, da 1 a 3 sessioni, mediana di 3. Per jcode conta solo il client (il suo server qui non parte), quindi non e' confrontabile: jcode.sh dichiara circa 10,4 MB per sessione in piu'.

| Harness | Prima sessione | Ogni sessione in piu' | Processi |
|---|---:|---:|---:|
| Talos (Node) | 103,5 MB | 93,3 MB | 1 |
| Talos (Bun) | 61,5 MB | 55,3 MB | 1 |
| Talos (nativo) | 87,9 MB | 34,6 MB | 1 |
| Talos (--thin) | 70,2 MB | 8,2 MB | 2 |
| jcode _(solo client, non confrontabile)_ | 66,8 MB | 9,5 MB | 2 |

#### Rendering Mermaid

Millisecondi per render nello stesso processo, media di 200 (node v24.19.0). I valori della libreria mmdr sono quelli Criterion pubblicati; il binario mmdr include l'avvio del processo. Talos copre 4 tipi di diagramma, mmdr 23.

| Diagramma | Talos SVG | Talos terminale | mmdr libreria (dichiarato) | mmdr binario |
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

#### Ricerca nel codice per agenti

Repository di 1615 file, media di 20, bun 1.4.2. Talos gira dentro il processo dell'agente dopo la costruzione dei vocabolari in background; agentgrep e rg sono processi esterni, quindi il loro tempo include l'avvio del processo.

| Operazione | Talos a caldo | Talos a freddo | agentgrep (processo) | rg (processo) |
|---|---:|---:|---:|---:|
| grep | 5,96 ms | 90,0 ms | 14,6 ms | 9,0 ms |
| find | 8,85 ms | 87,7 ms | 14,5 ms | - |
| outline | 0,09 ms | 0,5 ms | 1,7 ms | - |

Repository di 1615 file, media di 20, node v24.19.0. Talos gira dentro il processo dell'agente dopo la costruzione dei vocabolari in background; agentgrep e rg sono processi esterni, quindi il loro tempo include l'avvio del processo.

| Operazione | Talos a caldo | Talos a freddo | agentgrep (processo) | rg (processo) |
|---|---:|---:|---:|---:|
| grep | 11,68 ms | 64,2 ms | 18,5 ms | 12,6 ms |
| find | 20,71 ms | 122,3 ms | 17,6 ms | - |
| outline | 0,12 ms | 0,5 ms | 4,6 ms | - |

Macchina: AMD Ryzen 5 7530U with Radeon Graphics, linux 6.18.33.2-microsoft-standard-WSL2 · Misurato il 2026-12-09

Riprodurre:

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

### Contribuire

```bash
bun run src/index.ts            # avvia dai sorgenti
npm run typecheck               # TypeScript senza emettere file
npm test                        # tutti i test unitari
npm run build                   # compila in dist/
```

Prima di aprire una pull request leggi le convenzioni del progetto in [AGENTS.md](AGENTS.md).

### Licenza

Talos è disponibile con due licenze, a scelta ([LICENSE](LICENSE)):

- **[PolyForm Internal Use License 1.0.0](LICENSE)**: le aziende possono usare e modificare Talos per le proprie attività interne.
- **[PolyForm Noncommercial License 1.0.0](LICENSE)**: uso personale e non commerciale.

Vendere, distribuire od offrire a terzi Talos o una sua versione modificata, come prodotto o come servizio, richiede una licenza scritta separata di GobidGroup: [l.danilov@gobidgroup.com](mailto:l.danilov@gobidgroup.com).

---

**GobidGroup Internal Lab** [gobidgroup.com](https://gobidgroup.com) | [@Lorenzo-Danilov](https://github.com/Lorenzo-Danilov)
