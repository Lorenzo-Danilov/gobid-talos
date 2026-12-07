# Estensione: Vision Editor

UI dell'estensione per creare ed editare la Vision completa di un task.

## Comando e tool

- `/vision [taskId]` — avvia il wizard di creazione/modifica Vision.
- Tool `vision_edit` — wizard interattivo (obiettivo finale, valore,
  funzionalita', upload asset di esempio); salva al termine.
- Tool `vision_save` — salva una Vision fornita come oggetto JSON.
- Tool `vision_load` — carica la Vision di un task per `taskId`.

## Campi della Vision

- `finalGoal` — obiettivo finale (stato di arrivo desiderato).
- `value` — perche' il task conta (beneficio atteso).
- `features[]` — funzionalita' previste (titolo, descrizione, priorita').
- `assets[]` — asset di esempio (immagini, mockup, documenti).

## File

- `types.ts` — tipi locali UI-side del draft Vision.
- `form.ts` — core puro: stato immutabile, validazione, serializzazione.
- `ui.ts` — wizard prompt-driven su `ExtensionUi` (uploader iniettabile).
- `schema-adapter.ts` — UNICO punto di integrazione con i prerequisiti:
  vision-schema (`src/gobidgroup/vision.ts`: `createVision`, `validateVision`,
  `GobidGroupVisionStore`) e asset-store (REST `POST /api/visions/:visionId/assets`).
- `index.ts` — registrazione estensione + pubblicazione nel contesto a lungo
  termine (`setGobidGroupVision`).

## Integrazione

- vision-schema: i campi del form mappano alla forma canonica; priorita'
  numerica -> `core|important|optional`. Validazione prima del salvataggio.
- asset-store: upload via REST. Config via env
  `GOBIDGROUP_ASSET_STORE_URL` / `GOBIDGROUP_ASSET_STORE_TOKEN`. `visionId === taskId`.
- long-term-context: dopo il salvataggio la Vision viene pubblicata con
  `setGobidGroupVision`, quindi compare nei prompt.

Degrado con grazia: se i prerequisiti non sono presenti nel worktree, la
persistenza ricade su file locale `.talos/vision/<taskId>.json` e l'upload sul
riferimento locale senza persistenza.

## Test

`bun test .talos/extensions/vision/form.test.ts` — 11 test sul core.
