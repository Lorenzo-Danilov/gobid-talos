<p align="center">
  <a href="https://gobidgroup.com">
    <img src="assets/branding/talos-logo.svg" alt="GobidGroup Talos" width="120">
  </a>
</p>
<h1 align="center">GobidGroup Talos</h1>
<p align="center">L'agente di coding per il tuo terminale, scritto da zero.</p>
<p align="center"><sub>di <a href="https://gobidgroup.com">GobidGroup Internal Lab</a>, creato e gestito da <a href="https://github.com/Lorenzo-Danilov">@Lorenzo-Danilov</a></sub></p>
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

Talos legge il tuo codice, pianifica la modifica, cambia i file, esegue i comandi e controlla il risultato. Sei tu a decidere quanto può fare da solo. È tutto scritto da zero: ciclo dell'agente, provider, strumenti, permessi, sandbox, interfaccia da terminale, sessioni e memoria, senza dipendenze a runtime.

### Installazione

```bash
git clone git@github.com:Lorenzo-Danilov/gobid-talos.git
cd gobid-talos
bun install
npm run install:cli   # compila dist/ e collega il comando talos
```

> [!NOTE]
> Talos gira su Node.js 20 o successivo. [Bun](https://bun.sh) serve per compilarlo e lanciare i test.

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
