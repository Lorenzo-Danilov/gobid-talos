import type { Tool, ToolHandlerOutput } from "../core/types.js";
import { MemoryBusyError } from "../core/memory-lock.js";
import { MAX_AXES, MAX_NOTE_CHARS, ToolSpaceError, updateToolSpace } from "../core/tool-space.js";
import { DEFAULT_AXES, composeToolSpace } from "../core/tool-space-defaults.js";
import { catalogFacts, toolSpaceFile } from "./tool-space-query.js";

type SpaceCode = "invalid" | "busy" | "io";

function done(output: string, data: Record<string, unknown>): ToolHandlerOutput {
  return { output, structuredContent: { status: "ok", ...data } };
}

function fail(output: string, code: SpaceCode): ToolHandlerOutput {
  return { output, isError: true, structuredContent: { status: "error", code } };
}

function failure(err: unknown): ToolHandlerOutput {
  if (err instanceof MemoryBusyError) return fail("errore: la mappa e' in scrittura da un'altra sessione, riprova", "busy");
  if (err instanceof ToolSpaceError) return fail(`errore: ${err.message}`, "invalid");
  return fail(`errore sulla mappa degli strumenti: ${(err as Error).message}`, "io");
}

function strings(input: unknown): string[] {
  return Array.isArray(input) ? input.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean) : [];
}

export const toolSpaceSetTool: Tool = {
  name: "tool_space_set",
  execution: "serial",
  description:
    "Corregge la mappa vettoriale degli strumenti di questo progetto, quella che resolve interroga con radar. Ogni strumento ha gia' una posizione " +
    "(predefinita per quelli di Talos, automatica per estensioni, plugin e MCP): qui la riscrivi con coordinate scelte da te fra -1 e 1, " +
    `o aggiungi assi del progetto. Stesso tool = aggiorna il punto; remove lo riporta alla posizione di partenza. Assi predefiniti: ${DEFAULT_AXES.join(", ")}.`,
  schema: {
    type: "object",
    properties: {
      axes: { type: "array", items: { type: "string" }, maxItems: MAX_AXES, description: "assi del progetto da aggiungere a quelli predefiniti: minuscole, cifre, _ o -" },
      remove_axes: { type: "array", items: { type: "string" }, description: "assi del progetto da togliere (quelli predefiniti restano); i punti senza piu' coordinate tornano alla posizione di partenza" },
      points: {
        type: "array", maxItems: 64,
        items: {
          type: "object",
          properties: {
            tool: { type: "string", description: "nome esatto dello strumento" },
            coords: {
              type: "object", additionalProperties: { type: "number", minimum: -1, maximum: 1 },
              description: "vettore sparso asse -> valore fra -1 e 1; gli assi omessi valgono 0",
            },
            note: { type: "string", maxLength: MAX_NOTE_CHARS, description: "quando conviene usarlo in questo progetto" },
          },
          required: ["tool", "coords"],
        },
      },
      remove: { type: "array", items: { type: "string" }, description: "correzioni da togliere: lo strumento torna alla posizione di partenza" },
    },
  },
  handler: async (input, ctx) => {
    const rawPoints = input["points"] ?? [];
    if (!Array.isArray(rawPoints) || rawPoints.some((point) => typeof point !== "object" || point === null || typeof (point as { tool?: unknown }).tool !== "string")) {
      return fail("errore: points e' un elenco di { tool, coords, note? }", "invalid");
    }
    const points = (rawPoints as { tool: string; coords?: unknown; note?: unknown }[]).map((point) => ({
      tool: point.tool.trim(), coords: point.coords, ...(typeof point.note === "string" ? { note: point.note } : {}),
    }));
    const axes = strings(input["axes"]), removeAxes = strings(input["remove_axes"]), remove = strings(input["remove"]);
    if (!axes.length && !removeAxes.length && !points.length && !remove.length) {
      return fail("errore: niente da modificare (axes, points, remove o remove_axes)", "invalid");
    }
    try {
      const change = updateToolSpace(toolSpaceFile(ctx), { axes: [...DEFAULT_AXES, ...axes], removeAxes, points, remove });
      const facts = catalogFacts(ctx);
      const known = facts ? new Set(facts.map((fact) => fact.name)) : undefined;
      const unknown = known ? change.placed.filter((name) => !known.has(name)) : [];
      const { space } = composeToolSpace(change.space, facts);
      const project = Object.keys(change.space.points);
      const lines = [`mappa aggiornata: ${space.axes.length} assi, ${Object.keys(space.points).length} strumenti, ${project.length} corretti dal progetto`];
      if (change.placed.length) lines.push(`posizionati: ${change.placed.join(", ")}`);
      if (change.removed.length) lines.push(`tornati alla posizione di partenza: ${change.removed.join(", ")}`);
      if (change.dropped.length) lines.push(`tornati alla posizione di partenza perche' senza coordinate: ${change.dropped.join(", ")}`);
      if (unknown.length) lines.push(`attenzione, non presenti nel catalogo attuale: ${unknown.join(", ")}`);
      return done(lines.join("\n"), {
        axes: space.axes, total: Object.keys(space.points).length, project,
        placed: change.placed, removed: change.removed, dropped: change.dropped, unknown,
      });
    } catch (err) {
      return failure(err);
    }
  },
};

export const toolSpaceTools: readonly Tool[] = [toolSpaceSetTool];
