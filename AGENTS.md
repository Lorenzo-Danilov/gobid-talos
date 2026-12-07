# AGENTS.md - GobidGroup Talos

Istruzioni di progetto per gli agenti che lavorano in questo repository.
Talos le inietta nel system prompt quando opera in questa cartella.

## Progetto

GobidGroup Talos e' un harness CLI completo per agenti di coding, scritto da
zero da GobidGroup. Ha la stessa completezza di Claude Code e compete con
OpenCode: agente, provider, strumenti, permessi, sandbox, TUI, sessioni e
memoria sono implementazioni proprie, senza codice derivato da altri harness.

- Pacchetto `@gobidgroup/talos`, comando `talos` (`dist/index.js`).
- Gira su Node >= 20; in sviluppo si usa Bun (`bun run src/index.ts`).
- Brand: solo "GobidGroup" o "GobidGroup Talos", dominio `gobidgroup.com`.

## Cosa offre

- **Modelli e provider:** Anthropic, OpenAI, Google, OpenRouter, xAI,
  DeepSeek, Mistral, Together, NVIDIA, MiniMax, Ollama, LM Studio e modelli
  compatibili OpenAI; account Claude Code, Codex e ChatGPT; login OAuth,
  effort per modello, advisor, catalogo da models.dev.
- **Agente:** strumenti file, shell, ricerca, web, browser e computer use;
  protocollo compatto `resolve`/`execute` con programmi JavaScript;
  processi in background e monitor.
- **Lavoro multi-agente:** sub-agenti, team con mailbox, worktree isolati,
  workflow, sessioni coordinate sulla stessa cartella.
- **Sicurezza:** regole di permesso, revisione delle azioni, sandbox con
  filtro di rete, vault per i segreti, controllo dei segreti nei commit.
- **Contesto e memoria:** compattazione automatica, rewind, resume e albero
  delle sessioni, memoria persistente di progetto, piano attivita' (`/todo`).
- **Estendibilita':** MCP, plugin e marketplace (compatibili Claude Code e
  Codex), skill, hook, estensioni, comandi personalizzati.
- **Interfacce:** TUI con temi, lingue (it, en, es, de) e oltre 60 comandi
  slash; SDK (`src/sdk.ts`), server RPC, backend HTTP/WebSocket, `/remote`.

## Struttura

- `src/core`: ciclo dell'agente, sessioni, config, contesto, compattazione,
  permessi, sandbox, sub-agenti e team.
- `src/providers`: provider dei modelli, via `fetch`, e login OAuth.
- `src/tools`: strumenti, `ToolRegistry`, protocollo `resolve`/`execute`.
- `src/tui`: interfaccia da terminale e comandi slash.
- `src/mcp`, `src/plugins`, `src/skills`, `src/hooks`, `src/extensions`:
  capacita' aggiunte a runtime.
- `src/backend`, `src/rpc`, `src/cowork`, `src/remote`: accesso da altri
  processi e dispositivi.
- `test/`: test unitari (`bun test`).

## Comandi

- `npm run typecheck`: TypeScript senza emettere file.
- `npm test`: tutti i test unitari, un file per volta.
- `bun test ./test/<file>.test.ts`: un singolo file di test.
- `npm run build`: compila in `dist/`.

## Convenzioni di codice

- **Nessun commento nel codice**, in nessun file sorgente o di test: il
  codice si spiega con nomi chiari e test. Le motivazioni vanno nel messaggio
  di commit.
- TypeScript ESM (`NodeNext`), `strict` attivo.
- Zero dipendenze a runtime: solo API native di Node. Le dipendenze di
  sviluppo restano limitate a typescript, tipi e strumenti di test.
- Moduli nuovi piccoli e coesi; non ingrossare file gia' grandi come
  `src/tui/repl.ts` e `src/tui/bottom-input.ts`: estrai un modulo.
- Immutabilita': si creano nuovi oggetti, non si muta lo stato condiviso.
- Niente emoji nel codice.
- Ogni testo dell'interfaccia passa da `tr(it, en)` e ha la traduzione
  spagnola e tedesca nei cataloghi `src/tui/i18n-*-catalog.ts`
  (lo verifica `test/i18n.test.ts`).

## Come si lavora

- Ogni azione con effetti (scrittura, comandi, rete) passa dal gate dei
  permessi gia' presente negli strumenti: non aggirarlo.
- I nuovi strumenti si registrano nel `ToolRegistry`, mai cablati nell'agente.
- Ogni modifica ha un test; prima di consegnare: typecheck e test dei file
  toccati, confrontando i fallimenti con quelli gia' presenti.
- Nessun segreto nel codice, nei test o nei commit: si usano variabili
  d'ambiente o il vault.
