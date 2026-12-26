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

<h2 align="center">Der Coding-Agent, der sich dein Projekt merkt und weniger Tokens verbraucht.</h2>

<p align="center">
  Von Grund auf neu geschrieben, ohne Laufzeitabhängigkeiten. Nutze jedes Modell: Claude, GPT, Gemini, ein lokales oder dein Claude-Code- / ChatGPT-Konto. Talos liest, plant, bearbeitet und prüft; du entscheidest, wie viel es selbst erledigt.
</p>

<h3 align="center"><a href="#in-einer-minute-starten"><ins>Talos installieren</ins></a> &nbsp;·&nbsp; <a href="editors/vscode/README.md"><ins>VS-Code-Erweiterung →</ins></a></h3>

<p align="center">
  <img src="assets/video/session.de.svg" alt="Eine echte Talos-Sitzung: die Anfrage, der Plan, eine im Berechtigungsfeld freigegebene Änderung und die ausgeführten Tests" width="960" />
</p>

<p align="center">
  <b>~11 ms</b> bis zum ersten Frame &nbsp;·&nbsp; <b>2,8x</b> weniger Tokens als Claude Code &nbsp;·&nbsp; <b>0</b> Laufzeitabhängigkeiten &nbsp;·&nbsp; <b>12+</b> Modellanbieter
</p>

<p align="center"><sub>von <a href="https://gobidgroup.com">GobidGroup Internal Lab</a>, entwickelt und gepflegt von <a href="https://github.com/Lorenzo-Danilov">@Lorenzo-Danilov</a></sub></p>

## Funktionen

<p><sub>Jeder Clip unten ist eine echte Aufnahme des Talos-Terminals, neu erzeugt mit <code>node scripts/readme-video.mjs</code>.</sub></p>

<table>
<tr>
<td width="50%" valign="middle">

### Ein Plan, den du vorankommen siehst

Größere Aufgaben bekommen ein Live-Aufgabenboard. Die Seitenspalte zeigt die Sitzung, den genutzten Kontext und jeden Schritt, während er von <code>[ ]</code> über <code>[•]</code> zu <code>[✓]</code> wandert. Jede Arbeit bekommt ihre eigene Liste statt einer einzigen, die immer weiter wächst, und du kannst künftige Listen der Reihe nach vorbereiten: Jede startet, sobald die vorherige fertig ist.

</td>
<td width="50%">
  <img src="assets/video/board.de.svg" alt="Drei Aufgabenlisten in der Seitenspalte, jede startet, sobald die vorherige fertig ist" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Geheimnisse, die es nie sieht

Talos fragt das Token in einem privaten Feld ab, speichert es im verschlüsselten Vault und gibt es dem Skript als Umgebungsvariable. Das Skript gibt es aus; beim Modell und im Chat kommt <code>&lt;vault:redacted&gt;</code> an.

</td>
<td width="50%">
  <img src="assets/video/vault.de.svg" alt="Talos fragt ein Token in einem privaten Feld ab, deployt damit und das ausgegebene Token erscheint maskiert" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Nichts Riskantes ohne Nachfrage

Ein Force-Push hält am Berechtigungsfeld an: der genaue Befehl, die Optionen nebeneinander, <kbd>Esc</kbd> zum Ablehnen. Das Modell erhält die Ablehnung und schlägt einen anderen Weg ein.

[Berechtigungsmodi →](#wie-es-funktioniert)

</td>
<td width="50%">
  <img src="assets/video/safety.de.svg" alt="Ein git push --force, vom Berechtigungsfeld gestoppt und mit Esc abgelehnt" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Es merkt sich dein Projekt

Sag ihm eine Regel einmal. Sie landet im Projektgedächtnis und eine ganz neue Sitzung kennt sie schon, ohne dass du sie wiederholst.

[In .talosmem →](#im-inneren-von-talosmem)

</td>
<td width="50%">
  <img src="assets/video/memory.de.svg" alt="Eine Regel, im Projektgedächtnis gespeichert und in einer neuen Sitzung genutzt" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Alles nur ein <code>/</code> entfernt

Mehr als 60 Slash-Befehle für Modelle, Sitzungen, Rewind, Gedächtnis, Plugins und Themes, gefiltert während du tippst. Auf Deutsch, Englisch, Italienisch und Spanisch, im Terminal oder in VS Code und Cursor.

[VS-Code-Erweiterung →](editors/vscode/README.md)

</td>
<td width="50%">
  <img src="assets/video/commands.de.svg" alt="Das /-Menü filtert Befehle während des Tippens" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Lange Sitzungen, die günstig bleiben

Der Anfang jeder Anfrage bleibt Byte für Byte gleich, deshalb rechnen die Anbieter ihn aus dem Prompt-Cache ab, und große Werkzeugausgaben landen auf der Festplatte. Etwa 2,8-mal weniger effektive Tokens als Claude Code in unseren Tests.

[Benchmarks →](#benchmarks)

</td>
<td width="50%">
  <img src="assets/architecture/turn.de.svg" alt="Eine Runde, gebaut für den Prompt-Cache" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Hundert Werkzeuge, null zusätzliche Tokens

Statt aller Werkzeugschemata bekommt das Modell zwei: <code>resolve</code> und <code>execute</code>. Es sucht, was es braucht, und führt es aus, auch in einem kurzen JavaScript-Programm. MCP-Server blähen den Prompt nicht mehr auf.

[Wie es funktioniert →](#wie-es-funktioniert)

</td>
<td width="50%">
  <img src="assets/architecture/tools.de.svg" alt="Werkzeuge auf Abruf" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Ein Team, nicht nur ein Agent

Bitte um mehrere Agenten und jeder Arbeitsstrang bekommt einen eigenen Mitarbeiter mit eigenem Kontext, Modell und auf Wunsch eigenem Git-Worktree. Sie teilen das Aufgabenboard, schreiben sich über Postfächer und berichten dir.

</td>
<td width="50%">
  <img src="assets/architecture/team.de.svg" alt="Agenten, die parallel arbeiten" width="100%" />
</td>
</tr>
</table>

**Außerdem dabei:**

- **Jedes Modell**: über 12 Anbieter, jeder OpenAI-kompatible Endpunkt oder deine Konten bei Claude Code, Codex und ChatGPT, mit Effort pro Modell und einem Berater-Modell.
- **Pakete von Claude Code und Codex**: MCP-Server, Plugins, Marktplätze, Skills und Hooks lassen sich unverändert installieren.
- **Rewind und Sitzungsbaum**: zu jeder Runde zurückgehen, dort weitermachen, wo du aufgehört hast, eine Sitzung verzweigen.
- **Code-Map**: ein Graph aus Dateien, Symbolen und Imports mit Wiki-Notizen, aktualisiert, wenn sich Dateien ändern.
- **Browser und Computer Use**: Talos bedient Webseiten und Desktop-Apps, wenn es keine CLI oder API gibt.
- **Hintergrundprozesse**: lange Builds laufen weiter und wecken den Agenten, wenn sie fertig sind.
- **Schlanker Client**: <code>talos --thin</code>: jede weitere Sitzung braucht etwa 8 MB statt 35-90 MB.
- **SDK, RPC, HTTP/WebSocket und <code>/remote</code>**: Talos aus anderen Prozessen und von anderen Geräten steuern.
- **Updates nach deinem Wunsch**: aus, nur Hinweis oder automatisch.

---

## Unterstützte Modelle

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

Jeder OpenAI-kompatible Endpunkt funktioniert ebenfalls. Oder melde dich mit dem Konto an, das du schon hast:

<p>
  <a href="https://www.anthropic.com/claude-code"><kbd><img src="assets/provider-icons/anthropic.svg" alt="" width="16" valign="middle" /> Claude Code</kbd></a> &nbsp;
  <a href="https://github.com/openai/codex"><kbd><img src="assets/provider-icons/openai.svg" alt="" width="16" valign="middle" /> Codex</kbd></a> &nbsp;
  <a href="https://chatgpt.com"><kbd><img src="assets/provider-icons/openai.svg" alt="" width="16" valign="middle" /> ChatGPT</kbd></a>
</p>

## In einer Minute starten

**1. Installieren**

<details open>
<summary><b>Mit npm (jedes System)</b></summary>

Benötigt [Node.js](https://nodejs.org) 20 oder neuer.

```bash
npm install -g gobidgroup-talos
```

Mit npm installiertes Talos aktualisiert sich selbst.

</details>

<details>
<summary><b>Linux, ohne Node.js</b></summary>

Eine native Datei für x64 und arm64, installiert in `~/.local/bin` ohne `sudo`.

```bash
curl -fsSL https://raw.githubusercontent.com/Lorenzo-Danilov/gobid-talos/Production/install.sh | sh
```

Zum Aktualisieren erneut ausführen.

</details>

<details>
<summary><b>Windows, ohne Node.js</b></summary>

In **PowerShell**, ohne Administratorrechte. Installiert nach `%LOCALAPPDATA%\Talos`, nimmt es in den `PATH` auf und enthält die VS-Code-Erweiterung.

```powershell
irm https://raw.githubusercontent.com/Lorenzo-Danilov/gobid-talos/Production/install.ps1 | iex
```

Öffne danach ein neues Terminal. Zum Aktualisieren erneut ausführen.

</details>

<details>
<summary><b>Aus dem Quellcode</b></summary>

Benötigt [Bun](https://bun.sh).

```bash
git clone https://github.com/Lorenzo-Danilov/gobid-talos.git
cd gobid-talos
bun install
npm run install:cli
```

Für das native Binary nimm `npm run build:native` statt der letzten Zeile.

</details>

<details>
<summary><b>Was jede Installation prüft</b></summary>

- **npm**: Vor einem Update prüft Talos die Signatur der npm-Registry mit einem in Talos enthaltenen Schlüssel und danach den SHA-512 des Archivs. Schlägt eine Prüfung fehl, wird nichts installiert. Die Signatur stammt von der Registry, nicht von GobidGroup als Herausgeber.
- **Installer für Linux und Windows**: Der Download wird mit der Datei `SHA256SUMS` desselben GitHub-Release verglichen. Das erkennt einen beschädigten Download; die Echtheit hängt von HTTPS ab. Eine Herausgeber-Signatur gibt es noch nicht.
- **Aus dem Quellcode**: `talos update` holt den Release-Tag aus dem offiziellen GitHub-Repository und verlangt, dass er auf dem Branch `Production` liegt. Die Echtheit hängt von HTTPS oder SSH zu GitHub ab; Tag-Signaturen werden nicht geprüft.

Hinter einem Proxy, der TLS aufbricht, behält nur das npm-Update eine Prüfung, die nicht von der Verbindung abhängt.

</details>

**2. In deinem Projekt öffnen**

```bash
cd my-project
talos
```

Beim ersten Mal verbindet `/login` einen Provider (API-Schlüssel oder Anmeldung mit deinem Konto), und `/model` wählt das Modell.

**3. Fragen**

Schreib mit eigenen Worten, was du brauchst, zum Beispiel *„füge der Einstellungsseite einen Dunkelmodus hinzu und teste ihn“*. Talos erkundet den Code, zeigt bei größeren Aufgaben einen Plan, ändert und prüft. Tippe `/`, um alle Befehle zu sehen.

<details>
<summary><b>Weitere Startvarianten</b></summary>

```bash
talos -c                       # letzte Sitzung fortsetzen
talos --resume                 # Sitzung zum Fortsetzen wählen
talos -p "erkläre src/sdk.ts"  # einzelne Antwort, ohne Oberfläche
talos -m <provider>/<model-id> # mit einem bestimmten Modell starten
talos --thin                   # leichter Client für viele Sitzungen
talos --doctor                 # Provider, Modell und Sitzungen prüfen
talos completion               # Befehle mit Tab in deiner Shell vervollständigen
talos -p "..." --max-cost 1    # stoppt bei den angegebenen Kosten
```

`talos --help` zeigt alle Optionen.

</details>

<details>
<summary><b>Unternehmen und Automatisierung</b></summary>

- [Unternehmensregeln](docs/regole-aziendali.md): Eine Datei legt für alle Berechtigungsmodi, Modelle, MCP-Server, Hooks, Sandbox und Ausgabengrenzen fest.
- [GitHub-Action](docs/azione-github.md): Talos in einem Workflow ausführen, mit Ausgabengrenze.
- [Umgebungsvariablen](docs/variabili-ambiente.md): interne Zertifikate, Proxy, OpenTelemetry-Traces, Claude auf Amazon Bedrock und Google Vertex, OpenAI auf Azure.
- `/pr`: Pull Request auf GitHub oder Merge Request auf GitLab für den Branch, mit Prüfungen und Review. Benötigt `gh` oder `glab`.

Diese Anleitungen sind auf Italienisch.

</details>

## Wie es funktioniert

Talos ist von Grund auf in TypeScript geschrieben, ohne Laufzeitabhängigkeiten. Eine einzige Agentenschleife bedient jede Oberfläche, spricht mit jedem Modell und erreicht ihre Werkzeuge über ein einziges, kleines Protokoll. Alles, was sie über ein Projekt lernt, liegt auf der Platte, deshalb bleibt das Modellfenster klein.

<p align="center">
  <img src="assets/architecture/overview.de.svg" alt="Wie es funktioniert" width="100%">
</p>

### Wie Talos sich erinnert

<p align="center">
  <img src="assets/memory/memory.de.svg" alt="Wie Talos sich erinnert: Modellfenster und Platte" width="100%">
</p>

In der Fußzeile siehst du zwei Zahlen. **Aktiv** ist, was das Modell in jeder Runde liest und was du bezahlst. **Archiv** ist alles, was Talos außerhalb des Fensters auf der Platte behält: alte Runden, große Werkzeugausgaben und ihr voller Text. Das Archiv darf größer als das Modellfenster werden, ohne Tokens zu kosten: Talos holt nur das Stück zurück, das es braucht, per ID oder Suche.

- **Lange Sitzungen bleiben günstig**: alte große Ausgaben werden durch einen kurzen Verweis ersetzt, und wenn das Fenster voll wird, wird der Verlauf zusammengefasst. Nichts geht verloren: `/rewind` und `output_page` erreichen die Originale.
- **Projektgedächtnis**: Entscheidungen, Vorlieben und Verweise liegen in `~/.talos/projects/<projekt>/memory/`, je eine Markdown-Datei. Immer geladen ist nur der kurze Index `MEMORY.md`.
- **Code-Map**: ein Graph aus Dateien, Symbolen und Imports mit Wiki-Notizen, der sich bei Änderungen selbst aktualisiert.
- **Tresor**: Passwörter und API-Schlüssel werden verschlüsselt (AES-256-GCM). Das Modell sieht nur ihre Namen; Befehle erhalten die Werte als Umgebungsvariablen, und jedes Echo wird maskiert.

### Im Inneren von `.talosmem`

Recall und die Code-Map-Suche durchsuchen keine Textdateien: sie fragen einen Graphen ab, der in `.talosmem`-Dateien liegt, eine pro Sitzungsbereich und eine pro Code-Map. Die Datei wird nur angehängt und übersteht Abstürze; eine Frage ordnet alle Einträge mit ihren Wörtern und gibt die Punkte dann über die Verbindungen weiter, auch an Einträge ohne ein gemeinsames Wort. Verbunden sind auch Einträge, die dieselbe Datei berührt haben, und die Code-Map lernt aus der Git-Historie: die Wörter früherer Commits führen zu den Dateien, die sie geändert haben.

<p align="center">
  <img src="assets/memory/talosmem.de.svg" alt="Im Inneren einer .talosmem-Datei" width="100%">
</p>

<p align="center">
  <img src="assets/architecture/safety.de.svg" alt="Sicherheit in Schichten" width="100%">
</p>

<details>
<summary><b>Berechtigungsmodi</b></summary>

Wechsel mit `Shift+Tab`.

| | |
|---|---|
| `normal` | Standard: fragt vor Änderungen und Befehlen |
| `acceptEdits` | übernimmt Änderungen, fragt weiter vor Befehlen |
| `plan` | nur lesen, zum Erkunden und Planen |
| `auto` | ein Prüfmodell genehmigt oder blockiert jede Aktion |
| `dontAsk` | lehnt alles ab, was eine Freigabe bräuchte |
| `bypassPermissions` | führt alles ohne Nachfrage aus |

Berechtigungsregeln, Sandbox, Tresor und Geheimnisprüfung bleiben in jedem Modus aktiv.

</details>

### Wo Talos steht

<p align="center">
  <img src="assets/bench/position.de.svg" alt="Wo Talos steht" width="100%">
</p>

<!-- talos-bench:start -->
## Benchmarks

> **Richtwerte.** Gemessen mit den Skripten dieses Repositorys auf einer einzigen Maschine, mit simulierten Szenarien und kleinen Stichproben. Sie geben eine Vorstellung von den Unterschieden; es sind keine offiziellen Ergebnisse.

### Auf einen Blick

<p align="center">
  <img src="assets/bench/summary.de.svg" alt="Auf einen Blick" width="100%">
</p>

<details>
<summary><b>Tokens und Prompt-Cache</b> · Claude Code 2,81x · OpenCode 1,06x</summary>

<p align="center">
  <img src="assets/bench/tokens.de.svg" alt="Effektive Tokens pro Szenario" width="100%">
</p>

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

</details>

<details>
<summary><b>Start und Speicher</b> · Talos 10,6 ms · Claude Code 272,0 ms</summary>

<p align="center">
  <img src="assets/bench/startup.de.svg" alt="Erster Frame" width="70%">
</p>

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

</details>

<details>
<summary><b>Qualitaet: Terminal-Bench 2.0 (Richtwert)</b> · Talos 7/10</summary>

<p align="center">
  <img src="assets/bench/quality.de.svg" alt="Terminal-Bench 2.0: geloeste Aufgaben" width="70%">
</p>

Richtwert: 10 Aufgaben aus Terminal-Bench 2.0 (die ersten des Datensatzes) mit Harbor ausgefuehrt, 1 Versuch je Aufgabe, Modell claude-opus-5-5 mit Claude-Abonnement. Eine Aufgabe gilt nur als geloest, wenn ihr Verifier besteht; eine Zeitueberschreitung gilt als nicht geloest. Bei so wenigen Aufgaben ist die Unsicherheit gross: nicht vergleichbar mit der offiziellen Rangliste oder mit Artificial Analysis.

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

</details>

<details>
<summary><b>Speicher pro Sitzung</b> · Talos --thin 8,2 MB</summary>

<p align="center">
  <img src="assets/bench/memory.de.svg" alt="Jede weitere Sitzung" width="70%">
</p>

Summe des PSS aller von den Sitzungen gestarteten Prozesse, 1 bis 3 Sitzungen, Median aus 3. Bei jcode zaehlt nur der Client (sein Server startet hier nicht), daher nicht vergleichbar: jcode.sh nennt etwa 10,4 MB pro weiterer Sitzung.

| Harness | Erste Sitzung | Jede weitere Sitzung | Prozesse |
|---|---:|---:|---:|
| Talos (Node) | 103,5 MB | 93,3 MB | 1 |
| Talos (Bun) | 61,5 MB | 55,3 MB | 1 |
| Talos (nativ) | 87,9 MB | 34,6 MB | 1 |
| Talos (--thin) | 70,2 MB | 8,2 MB | 2 |
| jcode _(nur Client, nicht vergleichbar)_ | 66,8 MB | 9,5 MB | 2 |

</details>

<details>
<summary><b>Mermaid-Rendering</b> · Talos SVG 0,14 ms · mmdr Binary 87,2 ms</summary>

<p align="center">
  <img src="assets/bench/mermaid.de.svg" alt="Mermaid-Rendering" width="100%">
</p>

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

</details>

<details>
<summary><b>Codesuche fuer Agenten</b> · grep 6,0 ms</summary>

<p align="center">
  <img src="assets/bench/search.de.svg" alt="Codesuche fuer Agenten" width="100%">
</p>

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

</details>

<details>
<summary><b>Zusammenfassung, Rechner und Reproduktion</b></summary>

Effektive Tokens sind das geometrische Mittel der 5 Szenarien unten, relativ zu Talos (1,00x); weniger ist besser. Bester Wert fett. Details und Einschraenkungen in den folgenden Abschnitten.

| Harness | Effektive Tokens relativ zu Talos | Erster Frame | Jede weitere Sitzung |
|---|---:|---:|---:|
| Talos | **1,00x** | **10,6 ms** | 34,6 MB |
| Claude Code | 2,81x | 272,0 ms | - |
| OpenCode | 1,06x | 700,6 ms | - |
| jcode | - | 22,2 ms | 9,5 MB _(nur Client, nicht vergleichbar)_ |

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

</details>
<!-- talos-bench:end -->

## Mitwirken

```bash
bun run src/index.ts            # aus dem Quellcode starten
npm run typecheck               # TypeScript ohne Ausgabe prüfen
npm test                        # alle Unit-Tests
npm run build                   # nach dist/ kompilieren
```

Lies vor einem Pull Request die Projektkonventionen in [AGENTS.md](AGENTS.md).

## Lizenz

Talos steht unter der **[PolyForm Internal Use License 1.0.0](LICENSE)**: Unternehmen dürfen Talos für ihre eigenen internen Geschäftsabläufe nutzen und ändern.

Der Verkauf, die Weitergabe oder das Anbieten von Talos oder einer geänderten Version an Dritte, als Produkt oder als Dienst, erfordert eine separate schriftliche Lizenz von GobidGroup: [l.danilov@gobidgroup.com](mailto:l.danilov@gobidgroup.com).

---

**GobidGroup Internal Lab** [gobidgroup.com](https://gobidgroup.com) | [@Lorenzo-Danilov](https://github.com/Lorenzo-Danilov)
