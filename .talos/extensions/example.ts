import type { Extension } from "../../src/extensions/types.js";

// Estensione d'esempio. In GobidGroup Talos le feature non sono "incorporate":
// le costruisci componendo le primitive (tool, comandi, hook sul prompt).
//
// Per attivarla, questo file vive in .talos/extensions/ e viene caricato
// automaticamente all'avvio. Rimuovilo se non ti serve.
const ext: Extension = (api) => {
  // 1. Un tool custom esposto al modello.
  api.registerTool({
    name: "now",
    description: "Ritorna data e ora correnti in formato ISO.",
    schema: { type: "object", properties: {} },
    handler: async () => new Date().toISOString(),
  });

  // 2. Un comando slash che inietta un prompt (prompt template).
  api.registerCommand({
    name: "review",
    description: "Chiede una review delle modifiche git non committate",
    run: async () =>
      "Esegui `git diff` e fai una code review delle modifiche: bug, sicurezza, qualita'.",
  });

  // 3. Un hook che aggiunge contesto dinamico al system prompt.
  api.onSystemPrompt((base) => base + "\n\nNota: estensione d'esempio attiva.");

  api.log("estensione d'esempio caricata");
};

export default ext;
