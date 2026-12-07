import { requestAnswer } from "../../../src/core/user-input.js";
// Estensione: editor della Vision di un task.
//
// Registra:
//   - comando slash /vision : avvia il wizard di creazione/modifica Vision
//   - tool vision_edit       : wizard interattivo (usa la UI dell'host)
//   - tool vision_save       : salva una Vision data in JSON
//   - tool vision_load       : carica la Vision di un task
//
// CONFINE (vassallo vision-editor-ui): qui si compone solo l'interfaccia.
// La forma canonica (vision-schema) e la persistenza asset (asset-store)
// sono dietro gli adapter in schema-adapter.ts: unico punto di allineamento.

import type { Extension } from "../../../src/extensions/types.js";
import type { ExtensionUi } from "../../../src/extensions/types.js";
import type { ToolContext } from "../../../src/core/types.js";
import { editVisionInteractive } from "./ui.js";
import { makeAssetUploader, makeVisionPersistence } from "./schema-adapter.js";
import {
  deserializeVision,
  serializeVision,
  validateVision,
  summarizeVision,
} from "./form.js";
import type { VisionDraft } from "./types.js";

// Costruisce un ExtensionUi best-effort dal ToolContext, cosi' il wizard puo'
// girare anche dentro l'handler di un tool (che dispone di ask/confirm).
function uiFromToolCtx(ctx: ToolContext): ExtensionUi {
  const log = (m: string) => process.stderr.write(`[vision] ${m}\n`);
  return {
    confirm: (title, message) =>
      ctx.confirm ? ctx.confirm(title, message) : Promise.resolve(false),
    async select<T>(title: string, items: readonly { label: string; value: T }[]): Promise<T | null> {
      if (!ctx.ask) return null;
      const reply = await requestAnswer(ctx.ask, title, items.map((i) => i.label), ctx.signal);
      const ans = reply.status === "answered" ? reply.answer : null;
      const found = items.find((i) => i.label === ans);
      return found ? found.value : null;
    },
    async input(title: string): Promise<string | null> {
      if (!ctx.ask) return null;
      const reply = await requestAnswer(ctx.ask, title, undefined, ctx.signal);
      return reply.status === "answered" ? reply.answer : null;
    },
    notify: (message) => log(message),
    setStatus: () => {},
    setWidget: () => {},
  };
}

// Pubblica la Vision nel contesto a lungo termine (vassallo long-term-context):
// la fonte di verita' e' ora GobidGroupVisionStore; il Memory Packet la legge a
// ogni turno. Non chiamiamo setGobidGroupVision qui: richiede uno stato runtime e
// ritorna un nuovo stato, quindi una chiamata statica sarebbe sbagliata.
async function publishVisionToContext(draft: VisionDraft): Promise<void> {
  void draft;
}

function persistenceFromCtx(ctx: ToolContext) {
  return makeVisionPersistence({ sessionDir: ctx.sessionDir, sessionId: ctx.roomStoreId ?? ctx.sessionId });
}

const ext: Extension = (api) => {
  // --- comando slash: inietta l'istruzione a usare il wizard -----------------
  api.registerCommand({
    name: "vision",
    description: "Crea o modifica la Vision di un task (obiettivo, valore, funzionalita', asset)",
    run: async (args) => {
      const taskId = args.trim();
      const hint = taskId ? ` per il task "${taskId}"` : "";
      return (
        `Avvia l'editor della Vision${hint} chiamando il tool vision_edit` +
        (taskId ? ` con taskId="${taskId}".` : ".") +
        " Guida l'utente attraverso obiettivo finale, valore, funzionalita' e asset di esempio."
      );
    },
  });

  // --- tool: wizard interattivo ---------------------------------------------
  api.registerTool({
    name: "vision_edit",
    description:
      "Apre il wizard interattivo per creare o modificare la Vision di un task: " +
      "obiettivo finale, valore, funzionalita' e asset di esempio. Salva al termine.",
    schema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "ID del task a cui associare la Vision" },
      },
    },
    handler: async (input, ctx) => {
      if (!ctx.ask) return { output: "Editor Vision non disponibile: manca il canale delle domande. Nessuna scelta e' stata assunta.", isError: true };
      const taskId = typeof input.taskId === "string" ? input.taskId : undefined;
      const ui = uiFromToolCtx(ctx);
      const [uploader, persistence] = await Promise.all([
        makeAssetUploader(),
        persistenceFromCtx(ctx),
      ]);
      const initial = taskId ? await persistence.load(taskId) : null;
      const draft = await editVisionInteractive({
        ui,
        uploader,
        taskId,
        initial: initial ?? undefined,
      });
      if (!draft) return "Vision annullata dall'utente.";
      const res = await persistence.save(draft);
      if (!res.ok) {
        return `Salvataggio fallito: ${(res.errors ?? ["errore sconosciuto"]).join("; ")}`;
      }
      await publishVisionToContext(draft);
      return [
        `Vision salvata (id=${res.id ?? draft.taskId}).`,
        ...summarizeVision(draft),
      ].join("\n");
    },
  });

  // --- tool: salva una Vision data in JSON ----------------------------------
  api.registerTool({
    name: "vision_save",
    description:
      "Salva una Vision fornita come oggetto JSON (taskId, title, finalGoal, value, features, assets).",
    schema: {
      type: "object",
      properties: {
        vision: {
          type: "object",
          description:
            "Oggetto Vision: { taskId, title, finalGoal, value, features[], assets[] }",
        },
      },
      required: ["vision"],
    },
    handler: async (input, ctx) => {
      const obj = input.vision;
      if (!obj || typeof obj !== "object") return "Errore: campo 'vision' mancante o non valido.";
      let draft: VisionDraft;
      try {
        draft = deserializeVision(JSON.stringify(obj));
      } catch (err) {
        return `Errore di parsing della Vision: ${(err as Error).message}`;
      }
      const issues = validateVision(draft);
      const persistence = await persistenceFromCtx(ctx);
      const res = await persistence.save(draft);
      if (res.ok) await publishVisionToContext(draft);
      const lines = [`Vision salvata (id=${res.id ?? draft.taskId}, ok=${res.ok}).`];
      if (issues.length) {
        lines.push("Avvisi di validazione:");
        for (const it of issues) lines.push(`  - ${it.field}: ${it.message}`);
      }
      return lines.join("\n");
    },
  });

  // --- tool: carica la Vision di un task ------------------------------------
  api.registerTool({
    name: "vision_load",
    description: "Carica la Vision di un task per taskId e ne restituisce il JSON e il riepilogo.",
    schema: {
      type: "object",
      properties: { taskId: { type: "string", description: "ID del task" } },
      required: ["taskId"],
    },
    handler: async (input, ctx) => {
      const taskId = typeof input.taskId === "string" ? input.taskId : "";
      if (!taskId) return "Errore: taskId mancante.";
      const persistence = await persistenceFromCtx(ctx);
      const draft = await persistence.load(taskId);
      if (!draft) return `Nessuna Vision trovata per il task "${taskId}".`;
      return [serializeVision(draft), "", ...summarizeVision(draft)].join("\n");
    },
  });

  api.log("estensione Vision editor caricata (/vision, vision_edit/save/load)");
};

export default ext;
