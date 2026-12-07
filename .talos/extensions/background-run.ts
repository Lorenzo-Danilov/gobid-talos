import type { Extension } from "../../src/extensions/types.js";

// Compatibility entry point. The registered bash implementation owns shell
// selection, permissions, team restrictions and the background lifecycle.
const ext: Extension = (api) => {
  api.registerTool({
    name: "bash_bg",
    description: "Alias di compatibilita': preferisci bash con background=true. Usa bash_output per leggere o terminare il processo.",
    schema: {
      type: "object",
      properties: { command: { type: "string", description: "Comando da avviare in background" } },
      required: ["command"],
    },
    handler: async (input, ctx) => {
      if (ctx.signal.aborted) return { output: "comando annullato", isError: true };
      const bash = ctx.tools?.get("bash");
      if (!bash) return { output: "bash non disponibile in questo contesto", isError: true };
      return bash.handler({ command: input["command"], background: true }, ctx);
    },
  });

  api.registerTool({
    name: "reload_extensions",
    description:
      "Ricarica a CALDO le estensioni da .talos/extensions (parita' pi.dev): scarica " +
      "cio' che le estensioni avevano registrato (tool, comandi, hook) e rilegge i file " +
      "dal disco con cache-bust. Usalo dopo aver modificato un file di estensione per " +
      "applicare le modifiche senza riavviare la sessione. Ritorna il diff dei tool " +
      "(aggiunti/rimossi). Nota: questo stesso tool viene ricaricato, quindi resta disponibile.",
    schema: { type: "object", properties: {} },
    handler: async () => {
      const diff = await api.reloadExtensions();
      const lines = [`estensioni ricaricate · ${diff.after.length} tool attivi`];
      if (diff.added.length) lines.push(`aggiunti: ${diff.added.join(", ")}`);
      if (diff.removed.length) lines.push(`rimossi: ${diff.removed.join(", ")}`);
      if (!diff.added.length && !diff.removed.length) lines.push("nessuna variazione di tool");
      return lines.join("\n");
    },
  });

  api.log("estensione background-run caricata (tool bash_bg, reload_extensions)");
};

export default ext;
