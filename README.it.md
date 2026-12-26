<h1 align="center">
  <a href="https://gobidgroup.com"><img src="assets/branding/talos-logo.svg" alt="GobidGroup Talos" width="64" valign="middle" /></a> GobidGroup Talos
</h1>

<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-0.1.30-FEC426?style=flat-square" />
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

<h2 align="center">L'agente di coding che ricorda il tuo progetto e spende meno token.</h2>

<p align="center">
  Scritto da zero, senza dipendenze a runtime. Usa qualsiasi modello: Claude, GPT, Gemini, uno locale o il tuo account Claude Code / ChatGPT. Talos legge, pianifica, modifica e verifica; sei tu a decidere quanto fa da solo.
</p>

<h3 align="center"><a href="#inizia-in-un-minuto"><ins>Installa Talos</ins></a> &nbsp;·&nbsp; <a href="editors/vscode/README.md"><ins>Estensione per VS Code →</ins></a></h3>

<p align="center">
  <img src="assets/video/session.it.svg" alt="Una sessione reale di Talos: la richiesta, il piano, una modifica approvata nel pannello dei permessi e i test eseguiti" width="960" />
</p>

<p align="center">
  <b>~11 ms</b> al primo frame &nbsp;·&nbsp; <b>2,8x</b> meno token di Claude Code &nbsp;·&nbsp; <b>0</b> dipendenze a runtime &nbsp;·&nbsp; <b>12+</b> provider di modelli
</p>

<p align="center"><sub>di <a href="https://gobidgroup.com">GobidGroup Internal Lab</a>, creato e gestito da <a href="https://github.com/Lorenzo-Danilov">@Lorenzo-Danilov</a></sub></p>

## Funzionalità

<p><sub>Ogni clip qui sotto è una registrazione reale del terminale di Talos, rigenerata con <code>node scripts/readme-video.mjs</code>.</sub></p>

<table>
<tr>
<td width="50%" valign="middle">

### Un piano che vedi avanzare

I compiti più grandi hanno un piano attività in tempo reale. La colonna laterale mostra la sessione, il contesto in uso e ogni passo mentre va da <code>[ ]</code> a <code>[•]</code> a <code>[✓]</code>. Ogni lavoro ha la sua lista, invece di una sola che continua ad allungarsi, e puoi preparare in anticipo più liste future in ordine: ognuna parte quando la precedente è finita.

</td>
<td width="50%">
  <img src="assets/video/board.it.svg" alt="Tre liste di attività in coda nella colonna laterale, ognuna parte quando la precedente è finita" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Segreti che non vede mai

Talos chiede il token in un campo privato, lo salva nel vault cifrato e lo passa allo script come variabile d'ambiente. Lo script lo stampa; al modello e alla chat arriva <code>&lt;vault:redacted&gt;</code>.

</td>
<td width="50%">
  <img src="assets/video/vault.it.svg" alt="Talos chiede un token in un campo privato, pubblica con quel token e il token stampato appare mascherato" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Niente di rischioso senza chiedere

Un push forzato si ferma al pannello dei permessi: il comando esatto, le scelte affiancate, <kbd>Esc</kbd> per rifiutare. Il modello riceve il rifiuto e cambia strada.

[Modalità dei permessi →](#come-funziona)

</td>
<td width="50%">
  <img src="assets/video/safety.it.svg" alt="Un git push --force fermato dal pannello dei permessi e rifiutato con Esc" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Ricorda il tuo progetto

Dici una regola una volta. Finisce nella memoria del progetto e una sessione nuova la conosce già, senza che tu la ripeta.

[Dentro .talosmem →](#dentro-talosmem)

</td>
<td width="50%">
  <img src="assets/video/memory.it.svg" alt="Una regola salvata nella memoria del progetto e usata in una sessione nuova" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Tutto a un <code>/</code> di distanza

Oltre 60 comandi slash per modelli, sessioni, rewind, memoria, plugin e temi, filtrati mentre scrivi. In italiano, inglese, spagnolo e tedesco, nel terminale o in VS Code e Cursor.

[Estensione per VS Code →](editors/vscode/README.md)

</td>
<td width="50%">
  <img src="assets/video/commands.it.svg" alt="Il menu / che filtra i comandi mentre scrivi" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Sessioni lunghe che restano economiche

L'inizio di ogni richiesta resta identico byte per byte, così i provider lo addebitano dalla cache del prompt, e gli output grandi degli strumenti finiscono su disco. Circa 2,8 volte meno token effettivi di Claude Code nei nostri test.

[Benchmark →](#benchmark)

</td>
<td width="50%">
  <img src="assets/architecture/turn.it.svg" alt="Un turno costruito per la cache del prompt" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Cento strumenti, zero token in più

Invece di tutti gli schemi degli strumenti, il modello ne riceve due: <code>resolve</code> ed <code>execute</code>. Cerca ciò che gli serve e lo esegue, anche dentro un breve programma JavaScript. I server MCP non gonfiano più il prompt.

[Come funziona →](#come-funziona)

</td>
<td width="50%">
  <img src="assets/architecture/tools.it.svg" alt="Strumenti su richiesta" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Un team, non solo un agente

Chiedi più agenti e ogni filone di lavoro ha il suo collaboratore, con contesto, modello e, se vuoi, worktree git propri. Condividono il piano attività, si scrivono nelle mailbox e ti riferiscono.

</td>
<td width="50%">
  <img src="assets/architecture/team.it.svg" alt="Agenti al lavoro in parallelo" width="100%" />
</td>
</tr>
</table>

**E non finisce qui:**

- **Qualsiasi modello**: oltre 12 provider, qualsiasi endpoint compatibile OpenAI o i tuoi account Claude Code, Codex e ChatGPT, con effort per modello e un modello advisor.
- **Pacchetti di Claude Code e Codex**: server MCP, plugin, marketplace, skill e hook si installano così come sono.
- **Rewind e albero delle sessioni**: torna a qualsiasi turno, riprendi da dove eri rimasto, dirama una sessione.
- **Code map**: un grafo di file, simboli e import con note wiki, aggiornato quando i file cambiano.
- **Browser e computer use**: Talos usa pagine web e app desktop quando non c'è una CLI o un'API.
- **Processi in background**: le build lunghe continuano a girare e risvegliano l'agente quando finiscono.
- **Client leggero**: <code>talos --thin</code>: ogni sessione in più occupa circa 8 MB invece di 35-90 MB.
- **SDK, RPC, HTTP/WebSocket e <code>/remote</code>**: usa Talos da altri processi e dispositivi.
- **Aggiornamenti come vuoi tu**: disattivati, solo avviso o automatici.

---

## Modelli supportati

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

Funziona anche qualsiasi endpoint compatibile OpenAI. Oppure accedi con l'account che hai già:

<p>
  <a href="https://www.anthropic.com/claude-code"><kbd><img src="assets/provider-icons/anthropic.svg" alt="" width="16" valign="middle" /> Claude Code</kbd></a> &nbsp;
  <a href="https://github.com/openai/codex"><kbd><img src="assets/provider-icons/openai.svg" alt="" width="16" valign="middle" /> Codex</kbd></a> &nbsp;
  <a href="https://chatgpt.com"><kbd><img src="assets/provider-icons/openai.svg" alt="" width="16" valign="middle" /> ChatGPT</kbd></a>
</p>

## Inizia in un minuto

**1. Installa**

<details open>
<summary><b>Con npm (qualsiasi sistema)</b></summary>

Serve [Node.js](https://nodejs.org) 20 o più recente.

```bash
npm install -g gobidgroup-talos
```

Talos installato con npm si aggiorna da solo.

</details>

<details>
<summary><b>Linux, senza Node.js</b></summary>

Un solo eseguibile nativo per x64 e arm64, installato in `~/.local/bin` senza `sudo`.

```bash
curl -fsSL https://raw.githubusercontent.com/Lorenzo-Danilov/gobid-talos/Production/install.sh | sh
```

Rilancialo per aggiornare.

</details>

<details>
<summary><b>Windows, senza Node.js</b></summary>

In **PowerShell**, senza diritti di amministratore. Installa in `%LOCALAPPDATA%\Talos`, lo aggiunge al `PATH` e include l'estensione per VS Code.

```powershell
irm https://raw.githubusercontent.com/Lorenzo-Danilov/gobid-talos/Production/install.ps1 | iex
```

Poi apri un nuovo terminale. Rilancialo per aggiornare.

</details>

<details>
<summary><b>Dal sorgente</b></summary>

Serve [Bun](https://bun.sh).

```bash
git clone https://github.com/Lorenzo-Danilov/gobid-talos.git
cd gobid-talos
bun install
npm run install:cli
```

Per il binario nativo usa `npm run build:native` al posto dell'ultima riga.

</details>

<details>
<summary><b>Cosa verifica ogni installazione</b></summary>

- **npm**: prima di installare un aggiornamento, Talos controlla la firma del registry npm con una chiave inclusa in Talos, poi lo SHA-512 dell'archivio. Se uno dei due controlli fallisce, non installa nulla. La firma è del registry, non una firma di GobidGroup come editore.
- **Installer per Linux e Windows**: il file scaricato viene confrontato con `SHA256SUMS` della stessa release GitHub. Rileva un download danneggiato; l'autenticità dipende da HTTPS. Non c'è ancora una firma dell'editore.
- **Dal sorgente**: `talos update` prende il tag di release dal repository GitHub ufficiale e richiede che sia sul ramo `Production`. L'autenticità dipende da HTTPS o SSH verso GitHub; le firme dei tag non vengono controllate.

Dietro un proxy che ispeziona TLS, solo l'aggiornamento npm mantiene un controllo che non dipende dalla connessione.

</details>

**2. Aprilo nel tuo progetto**

```bash
cd my-project
talos
```

La prima volta `/login` collega un provider (chiave API o accesso con il tuo account) e `/model` sceglie il modello.

**3. Chiedi**

Scrivi cosa ti serve a parole tue, per esempio *“aggiungi il tema scuro alla pagina delle impostazioni e provalo”*. Talos esplora il codice, per i lavori grandi ti mostra un piano, modifica e verifica. Scrivi `/` per vedere tutti i comandi.

<details>
<summary><b>Altri modi di avviarlo</b></summary>

```bash
talos -c                       # riprende l'ultima sessione
talos --resume                 # sceglie una sessione da riprendere
talos -p "spiega src/sdk.ts"   # risposta singola, senza interfaccia
talos -m <provider>/<model-id> # parte con un modello preciso
talos --thin                   # client leggero per molte sessioni insieme
talos --doctor                 # controlla provider, modello e sessioni
talos completion               # completa i comandi con Tab nella tua shell
talos -p "..." --max-cost 1    # si ferma alla spesa indicata
```

`talos --help` elenca tutte le opzioni.

</details>

<details>
<summary><b>Aziende e automazione</b></summary>

- [Regole aziendali](docs/regole-aziendali.md): un file decide per tutti modalità dei permessi, modelli, server MCP, hook, sandbox e tetti di spesa.
- [Azione per GitHub](docs/azione-github.md): esegui Talos in un workflow, con un tetto di spesa.
- [Variabili d'ambiente](docs/variabili-ambiente.md): certificati interni, proxy, tracce OpenTelemetry, Claude su Amazon Bedrock e Google Vertex, OpenAI su Azure.
- `/pr`: pull request di GitHub o merge request di GitLab del ramo, con controlli e revisione. Servono `gh` o `glab`.

Le tracce sono spente finché non le accendi.

</details>

## Come funziona

Talos è scritto da zero in TypeScript, senza dipendenze a runtime. Un solo ciclo dell'agente serve tutte le interfacce, parla con qualsiasi modello e raggiunge i suoi strumenti con un unico protocollo, piccolo. Tutto ciò che impara su un progetto sta su disco, così la finestra del modello resta piccola.

<p align="center">
  <img src="assets/architecture/overview.it.svg" alt="Come funziona" width="100%">
</p>

### Come ricorda Talos

<p align="center">
  <img src="assets/memory/memory.it.svg" alt="Come ricorda Talos: finestra del modello e disco" width="100%">
</p>

Nel footer vedi due numeri. **Attivo** è ciò che il modello legge a ogni turno ed è quello che paghi. **Archivio** è tutto ciò che Talos conserva su disco fuori dalla finestra: turni vecchi, output grandi degli strumenti e il loro testo intero. L'archivio può superare la finestra del modello senza costare token: Talos riprende solo il pezzo che serve, per id o con una ricerca.

- **Le sessioni lunghe restano economiche**: gli output vecchi e grandi diventano un riferimento breve e, quando la finestra si riempie, la cronologia viene riassunta. Non si perde niente: `/rewind` e `output_page` arrivano agli originali.
- **Memoria del progetto**: decisioni, preferenze e riferimenti stanno in `~/.talos/projects/<progetto>/memory/`, un file Markdown ciascuno. Resta sempre caricato solo il breve indice `MEMORY.md`.
- **Code map**: un grafo di file, simboli e import con note di wiki, che si aggiorna da solo quando i file cambiano.
- **Vault**: password e chiavi API sono cifrate (AES-256-GCM). Il modello ne vede solo i nomi; i comandi ricevono i valori come variabili d'ambiente e ogni eco viene mascherato.

### Dentro `.talosmem`

Recall e la ricerca nella code map non scorrono file di testo: interrogano un grafo salvato nei file `.talosmem`, uno per ambito di sessione e uno per code map. Il file cresce solo in aggiunta e resiste ai crash; una domanda ordina tutti gli elementi con le sue parole, poi passa il punteggio lungo i collegamenti anche a elementi che non hanno nessuna parola in comune. Sono collegati anche gli elementi che hanno toccato lo stesso file, e la code map impara dalla storia git: le parole dei commit passati portano ai file che hanno cambiato.

<p align="center">
  <img src="assets/memory/talosmem.it.svg" alt="Dentro un file .talosmem" width="100%">
</p>

<p align="center">
  <img src="assets/architecture/safety.it.svg" alt="Sicurezza a strati" width="100%">
</p>

<details>
<summary><b>Modalità dei permessi</b></summary>

Si cambiano con `Shift+Tab`.

| | |
|---|---|
| `normal` | predefinita: chiede prima di modifiche e comandi |
| `acceptEdits` | applica le modifiche, chiede ancora prima dei comandi |
| `plan` | sola lettura, per esplorare e pianificare |
| `auto` | un modello revisore approva o blocca ogni azione |
| `dontAsk` | nega tutto ciò che richiederebbe un'approvazione |
| `bypassPermissions` | esegue tutto senza chiedere |

Regole dei permessi, sandbox, vault e controllo dei segreti restano attivi in ogni modalità.

</details>

### Dove si posiziona Talos

<p align="center">
  <img src="assets/bench/position.it.svg" alt="Dove si posiziona Talos" width="100%">
</p>

<!-- talos-bench:start -->
## Benchmark

> **Stime indicative.** Misure fatte con gli script di questo repository su una sola macchina, con scenari simulati e campioni piccoli. Servono a farsi un'idea delle differenze; non sono risultati ufficiali.

### In sintesi

<p align="center">
  <img src="assets/bench/summary.it.svg" alt="In sintesi" width="100%">
</p>

<details>
<summary><b>Token e cache del prompt</b> · Claude Code 2,81x · OpenCode 1,06x</summary>

<p align="center">
  <img src="assets/bench/tokens.it.svg" alt="Token effettivi per scenario" width="100%">
</p>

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

</details>

<details>
<summary><b>Avvio e memoria</b> · Talos 10,6 ms · Claude Code 272,0 ms</summary>

<p align="center">
  <img src="assets/bench/startup.it.svg" alt="Primo frame" width="70%">
</p>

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

</details>

<details>
<summary><b>Qualita': Terminal-Bench 2.0 (stima indicativa)</b> · Talos 7/10</summary>

<p align="center">
  <img src="assets/bench/quality.it.svg" alt="Terminal-Bench 2.0: attivita' risolte" width="70%">
</p>

Stima indicativa: 10 attivita' di Terminal-Bench 2.0 (le prime del dataset) eseguite con Harbor, 1 tentativo ciascuna, modello claude-opus-5-5 su abbonamento Claude. Un'attivita' conta come risolta solo se passa il suo verificatore; un tempo scaduto conta come non risolta. Con cosi' poche attivita' l'incertezza e' ampia: non e' confrontabile con la classifica ufficiale ne' con Artificial Analysis.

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

</details>

<details>
<summary><b>Memoria per sessione</b> · Talos --thin 8,2 MB</summary>

<p align="center">
  <img src="assets/bench/memory.it.svg" alt="Ogni sessione in piu'" width="70%">
</p>

PSS sommato di tutti i processi avviati dalle sessioni, da 1 a 3 sessioni, mediana di 3. Per jcode conta solo il client (il suo server qui non parte), quindi non e' confrontabile: jcode.sh dichiara circa 10,4 MB per sessione in piu'.

| Harness | Prima sessione | Ogni sessione in piu' | Processi |
|---|---:|---:|---:|
| Talos (Node) | 103,5 MB | 93,3 MB | 1 |
| Talos (Bun) | 61,5 MB | 55,3 MB | 1 |
| Talos (nativo) | 87,9 MB | 34,6 MB | 1 |
| Talos (--thin) | 70,2 MB | 8,2 MB | 2 |
| jcode _(solo client, non confrontabile)_ | 66,8 MB | 9,5 MB | 2 |

</details>

<details>
<summary><b>Rendering Mermaid</b> · Talos SVG 0,14 ms · mmdr binario 87,2 ms</summary>

<p align="center">
  <img src="assets/bench/mermaid.it.svg" alt="Rendering Mermaid" width="100%">
</p>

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

</details>

<details>
<summary><b>Ricerca nel codice per agenti</b> · grep 6,0 ms</summary>

<p align="center">
  <img src="assets/bench/search.it.svg" alt="Ricerca nel codice per agenti" width="100%">
</p>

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

</details>

<details>
<summary><b>Tabella riassuntiva, macchina e come riprodurre</b></summary>

I token effettivi sono la media geometrica dei 5 scenari qui sotto, rispetto a Talos (1,00x); piu' basso e' meglio. In grassetto il valore migliore. Dettagli e avvertenze nelle sezioni seguenti.

| Harness | Token effettivi rispetto a Talos | Primo frame | Ogni sessione in piu' |
|---|---:|---:|---:|
| Talos | **1,00x** | **10,6 ms** | 34,6 MB |
| Claude Code | 2,81x | 272,0 ms | - |
| OpenCode | 1,06x | 700,6 ms | - |
| jcode | - | 22,2 ms | 9,5 MB _(solo client, non confrontabile)_ |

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

</details>
<!-- talos-bench:end -->

## Contribuire

```bash
bun run src/index.ts            # avvia dai sorgenti
npm run typecheck               # TypeScript senza emettere file
npm test                        # tutti i test unitari
npm run build                   # compila in dist/
```

Prima di aprire una pull request leggi le convenzioni del progetto in [AGENTS.md](AGENTS.md).

## Licenza

Talos è disponibile con la **[PolyForm Internal Use License 1.0.0](LICENSE)**: le aziende possono usare e modificare Talos per le proprie attività interne.

Vendere, distribuire od offrire a terzi Talos o una sua versione modificata, come prodotto o come servizio, richiede una licenza scritta separata di GobidGroup: [l.danilov@gobidgroup.com](mailto:l.danilov@gobidgroup.com).

---

**GobidGroup Internal Lab** [gobidgroup.com](https://gobidgroup.com) | [@Lorenzo-Danilov](https://github.com/Lorenzo-Danilov)
