# TN-05 Architettura del codice

## 1. File del plugin

| File | Funzione |
|---|---|
| `plugin.json` | Nome, versione e descrizione del plugin |
| `.talos-plugin/plugin.json` | Manifest di Talos. Il campo `entry` indica `extension.mjs`. |
| `extension.mjs` | Entrata. Esporta la funzione di `src/extension.ts`. |
| `src/extension.ts` | Registra i gestori `lifecycle` e `tool_call` e il comando `/notifiche`. |
| `src/eventi.ts` | Riceve gli eventi e decide se mostrare il riquadro. |
| `src/riquadro.ts` | Prepara i dati del riquadro, scrive il registro, avvia la parte nativa. |
| `src/comando.ts` | Comando `/notifiche`: menu e comandi di testo. |
| `src/impostazioni.ts` | Percorsi, lettura e scrittura di `impostazioni.json`. |
| `src/suoni.ts` | Lista dei suoni, sintesi della marimba, ascolto. |
| `src/temi.ts` | Colori del riquadro per ogni tema. |
| `src/lingua.ts` | Funzione `tr(it, en)` e catalogo spagnolo e tedesco. |
| `src/talos-api.ts` | Tipi minimi dell'API delle estensioni di Talos. Il file non contiene codice eseguibile. |
| `scripts/popup.ps1` | Compila la dll, trova la finestra del terminale, apre il riquadro. |
| `scripts/riquadro.cs` | Finestra WinForms del riquadro: disegno, animazione, suono, clic. |
| `test/riquadro-windows.test.ts` | Prove con riquadri veri. Solo Windows. |

Le prove della logica sono nel file `test/plugin-notifiche.test.ts` della radice del repository.

## 2. Flusso di un evento

```text
Talos                 src/eventi.ts          src/riquadro.ts               scripts/popup.ps1          scripts/riquadro.cs
  |  lifecycle / tool_call  |                       |                              |                          |
  |------------------------>| filtro (spente,        |                              |                          |
  |                         | sotto-agente, bypass)  |                              |                          |
  |                         |---- mostraRiquadro --->| limite 4 ogni 10 s           |                          |
  |                         |                        | dati JSON in base64          |                          |
  |                         |                        |--- powershell -File -J ----->| compila dll (una volta)  |
  |  (Talos continua)       |                        |                              | trova finestra terminale |
  |                         |                        |                              |------ Mostra(...) ------>| animazione, suono, clic
```

Il gestore torna subito. Talos non aspetta il riquadro.
Ogni riquadro è un processo PowerShell separato.

## 3. Decisioni di progetto

Il codice non contiene commenti, secondo `AGENTS.md`. Questo paragrafo contiene le ragioni delle scelte.

| Scelta | Ragione |
|---|---|
| `spawn` senza `detached: true` | Con `DETACHED_PROCESS`, Windows PowerShell 5.1 esce subito senza errori e senza riquadro. |
| Dati in JSON base64 nell'argomento `-J` | Il testo degli eventi non passa mai dentro un comando PowerShell. Non c'è iniezione di comandi. |
| `WS_EX_NOACTIVATE` e `MA_NOACTIVATE` | Il riquadro non prende la tastiera, anche dopo un clic. |
| `WS_EX_TOOLWINDOW` | Il riquadro non appare nella barra delle applicazioni. |
| Compilazione di `riquadro.dll` con un mutex | Due riquadri nello stesso momento non compilano due volte. |
| Tempo dell'animazione dal primo fotogramma | Prima della correzione, l'utente non vedeva la prima parte dell'animazione. |
| Limite di 4 riquadri ogni 10 secondi | Una serie di eventi non riempie lo schermo. Gli eventi saltati vanno nel registro con il tipo `Saltato`. |
| Modo dei permessi da `config.json` | L'API delle estensioni non dà il modo dei permessi al plugin. |
| Id della sessione dall'ultimo evento `lifecycle` | L'evento `tool_call` non contiene l'id della sessione. |
| Clic con UI Automation | Windows Terminal non ha un'API per scegliere una scheda. Il plugin cerca la scheda con il nome della sessione. |
| Tasto Alt prima di `SetForegroundWindow` | Windows blocca il cambio di finestra in primo piano da un processo in secondo piano. Il tasto Alt toglie il blocco. |
| Lingua da `onboarding.json` | Talos salva la lingua dell'interfaccia in questo file. |
| `mode: "local"` nel comando | Senza questo valore, Talos manda il testo del comando al modello come un messaggio dell'utente. Il modello risponde a ogni `/notifiche`. |
| Risposta con `ctx.ui.notify` e handler che restituisce `undefined` | Un testo restituito da un comando `local` va nel contesto del turno successivo del modello. Con `notify`, il testo va solo nella chat. `/notifiche` resta un comando del menu, non un messaggio per il modello. |
| `suonoId` al posto di `suonoNome` | Il nome del suono cambia con la lingua. L'id non cambia. |

## 4. API di Talos usate

| API | Uso |
|---|---|
| `api.on("lifecycle", ...)` | Eventi `Stop` e `PermissionRequest` |
| `api.on("tool_call", ...)` | Chiamata di `ask_user` |
| `api.registerCommand("notifiche", { mode: "local", ... })` | Comando `/notifiche`. Il testo del comando va solo nella chat. |
| `ctx.ui.select(title, [{ label, value }])` | Menu. Talos restituisce `value`, oppure `null` con Esc. |
| `ctx.hasUI` | Il comando apre il menu solo se è `true`. |

**NOTA:** `ctx.ui.select` vuole oggetti `{ label, value }`. Con un array di testi, il menu di Talos 0.1.22 si chiude senza apparire.
