<p align="center">
  <a href="https://gobidgroup.com">
    <img src="assets/branding/talos-logo.svg" alt="GobidGroup Talos" width="120">
  </a>
</p>
<h1 align="center">GobidGroup Talos</h1>
<p align="center">Der Coding-Agent für dein Terminal, von Grund auf neu geschrieben.</p>
<p align="center"><sub>von <a href="https://gobidgroup.com">GobidGroup Internal Lab</a>, entwickelt und gepflegt von <a href="https://github.com/Lorenzo-Danilov">@Lorenzo-Danilov</a></sub></p>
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

Talos liest deinen Code, plant die Änderung, bearbeitet Dateien, führt Befehle aus und prüft das Ergebnis. Du entscheidest, wie viel es selbstständig tun darf. Alles ist von Grund auf neu geschrieben: Agentenschleife, Provider, Werkzeuge, Berechtigungen, Sandbox, Terminal-Oberfläche, Sitzungen und Gedächtnis, ohne Laufzeitabhängigkeiten.

### Installation

```bash
git clone git@github.com:Lorenzo-Danilov/gobid-talos.git
cd gobid-talos
bun install
npm run install:cli   # baut dist/ und verlinkt den Befehl talos
```

> [!NOTE]
> Talos läuft mit Node.js 20 oder neuer. [Bun](https://bun.sh) wird zum Bauen und für die Tests benötigt.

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
