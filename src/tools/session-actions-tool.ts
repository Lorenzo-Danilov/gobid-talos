import type { Tool } from "../core/types.js";
import { redactSecrets } from "../core/secrets.js";
import { findSessionActions, readSessionAction, sessionActionStats, type SessionAction } from "../core/session-actions.js";

function flatPreview(value: unknown, max: number): string {
  const text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}...` : flat;
}

function isoWhen(at: number): string {
  return at ? new Date(at).toISOString().replace("T", " ").slice(0, 19) : "?";
}

function status(action: SessionAction): string {
  return action.pending ? "senza esito" : action.isError ? "errore" : "ok";
}

function actionLine(action: SessionAction): string {
  const tool = action.via ? `${action.tool} (via ${action.via})` : action.tool;
  return `${action.ref} · ${isoWhen(action.at)} · ${tool} · ${status(action)}\n  in: ${flatPreview(action.input, 220)}\n  out: ${flatPreview(action.output, 220)}`;
}

function detail(action: SessionAction): string {
  const tool = action.via ? `${action.tool} (via ${action.via})` : action.tool;
  return `${action.ref}\nquando: ${isoWhen(action.at)}\nstrumento: ${tool}\nesito: ${status(action)}\n\ninput:\n${JSON.stringify(action.input, null, 2)}\n\noutput:\n${action.output}`;
}

export const sessionActionsTool: Tool = {
  name: "session_actions",
  description:
    "Telemetria locale delle azioni degli agenti in questo progetto: ogni chiamata a uno strumento accoppiata al suo risultato, " +
    "anche dentro execute e nelle sessioni dei sub agent. Senza argomenti elenca le azioni piu' recenti. " +
    "Filtra con `tool`, `search` (testo in nome e argomenti; `search_output` cerca anche nei risultati), `session`, `errors_only`. " +
    "`ref` apre un'azione con input e output completi. `stats=true` conta chiamate ed errori per strumento: serve a capire dove gli agenti si bloccano " +
    "e quali passaggi ripetuti trasformare in uno strumento o in un workflow. Sola lettura.",
  schema: {
    type: "object",
    properties: {
      tool: { type: "string", description: "nome dello strumento (anche quello chiamato via execute, o 'program')" },
      search: { type: "string", description: "testo da cercare nel nome e negli argomenti" },
      search_output: { type: "boolean", description: "cerca il testo anche nei risultati" },
      session: { type: "string", description: "id o prefisso della sessione" },
      errors_only: { type: "boolean", description: "solo le azioni finite in errore" },
      ref: { type: "string", description: "riferimento <sessione>#<id chiamata> restituito dall'elenco" },
      stats: { type: "boolean", description: "conteggi per strumento invece dell'elenco" },
      limit: { type: "number", description: "azioni massime (default 20, max 200)" },
      sessions: { type: "number", description: "sessioni piu' recenti da esaminare (default 20, max 500)" },
    },
  },
  handler: async (input, ctx) => {
    if (!ctx.sessionDir) return { isError: true, output: "telemetria delle azioni non disponibile in questo contesto" };
    const query = {
      tool: typeof input["tool"] === "string" ? input["tool"] : undefined,
      search: typeof input["search"] === "string" ? input["search"] : undefined,
      searchOutput: input["search_output"] === true,
      session: typeof input["session"] === "string" ? input["session"] : undefined,
      errorsOnly: input["errors_only"] === true,
      limit: typeof input["limit"] === "number" ? input["limit"] : undefined,
      maxSessions: typeof input["sessions"] === "number" ? input["sessions"] : undefined,
    };
    if (typeof input["ref"] === "string") {
      const action = readSessionAction(ctx.sessionDir, input["ref"]);
      return action ? redactSecrets(detail(action)) : { isError: true, output: `azione non trovata: ${input["ref"]}` };
    }
    if (input["stats"] === true) {
      const stats = sessionActionStats(ctx.sessionDir, query);
      if (!stats.tools.length) return `nessuna azione in ${stats.scannedSessions} sessioni su ${stats.totalSessions}`;
      const rows = stats.tools.map((row) => `${row.tool}: ${row.calls} chiamate, ${row.errors} errori (${Math.round((row.errors / row.calls) * 100)}%)${row.pending ? `, ${row.pending} senza esito` : ""}`);
      return redactSecrets(`${stats.scannedSessions} sessioni esaminate su ${stats.totalSessions}\n${rows.join("\n")}`);
    }
    const list = findSessionActions(ctx.sessionDir, query);
    if (!list.actions.length) return `nessuna azione trovata in ${list.scannedSessions} sessioni su ${list.totalSessions}`;
    const more = list.truncated ? "\naltre sessioni non esaminate: alza `sessions` o restringi con `session`" : "";
    return redactSecrets(`${list.actions.length} azioni (${list.scannedSessions} sessioni su ${list.totalSessions}), dalla piu' recente\n${list.actions.map(actionLine).join("\n")}${more}`);
  },
};
