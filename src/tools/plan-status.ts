import type { Tool } from "../core/types.js";
import { hasTaskEvidence, nextPlanTask, planBlockers } from "../gobidgroup/plan-progress.js";
import { GobidGroupPlanStore } from "../gobidgroup/plan-store.js";
import { clipDots } from "../core/text.js";

export const gobidgroupStatusTool: Tool = {
  name: "gobidgroup_status",
  execution: "parallel",
  description: "Legge il piano persistito: task aperti, dipendenze, prossimi passi, note e prove. "
    + "Usalo per riprendere il lavoro dopo resume/compattazione e prima della consegna. "
    + "Non modifica il piano e non certifica la correttezza delle prove. Per dettagli usa group e task.",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  schema: {
    type: "object",
    properties: {
      group: { type: "string", description: "Filtra un gruppo; default: intero piano della sessione" },
      task: { type: "string", description: "Id attivita (T01); richiede group, include anche le completate" },
      include_completed: { type: "boolean", description: "Mostra anche le attivita completate (default false)" },
      offset: { type: "integer", minimum: 0, description: "Offset delle attivita, default 0" },
      limit: { type: "integer", minimum: 1, maximum: 50, description: "Attivita per pagina, default 12, max 50" },
    },
  },
  handler: async (input, ctx) => {
    const scope = ctx.planStoreId ?? ctx.roomStoreId ?? ctx.sessionId;
    if (!ctx.sessionDir || !scope) return { output: "piano non disponibile in questo contesto", isError: true };
    try {
      const slug = String(input["group"] ?? input["castle"] ?? ctx.planCastle ?? "").trim();
      const taskId = String(input["task"] ?? "").trim().toUpperCase();
      if (taskId && !slug) throw new Error("task richiede group");
      const castles = GobidGroupPlanStore.open(ctx.sessionDir, scope, { strict: true }).castles();
      const selected = slug ? castles.filter((castle) => castle.slug === slug) : castles;
      if (slug && !selected.length) throw new Error(`gruppo non trovato: ${slug}`);
      const rows = selected.flatMap((castle) => castle.tasks.filter((task) => !ctx.planTasks?.length
        || castle.slug !== ctx.planCastle || ctx.planTasks.includes(task.id)).map((task) => ({ castle, task })));
      if (taskId && !rows.some(({ task }) => task.id === taskId)) throw new Error(`attivita non trovata: ${slug}/${taskId}`);
      const counts = { pending: 0, running: 0, completed: 0, failed: 0, suspended: 0 };
      for (const { task } of rows) counts[task.status] += 1;
      const withoutEvidence = rows.filter(({ task }) => task.status === "completed" && !hasTaskEvidence(task));
      const dependencies = new Map(selected.map((castle) => [castle.slug, planBlockers(castles, castle.slug)]));
      const next = selected.flatMap((castle) => {
        const task = nextPlanTask({ ...castle, tasks: rows.filter((row) => row.castle.slug === castle.slug).map((row) => row.task) });
        if (!task || dependencies.get(castle.slug)!.length) return [];
        return [{ ref: `${castle.slug}/${task.id}`, action: task.status === "running" ? "continue" : task.status === "failed" ? "retry" : "start" }];
      }).sort((a, b) => Number(b.action === "continue") - Number(a.action === "continue"));
      const matching = rows.filter(({ task }) => taskId ? task.id === taskId : input["include_completed"] === true || task.status !== "completed");
      const offset = integerOr(input["offset"], 0, 0, Number.MAX_SAFE_INTEGER);
      const limit = integerOr(input["limit"], 12, 1, 50);
      const candidates = matching.slice(offset, offset + limit).map(({ castle, task }) => ({
        ref: `${castle.slug}/${task.id}`, title: clipEvidence(task.title), status: task.status,
        after: castle.after ?? null, blocked_by: dependencies.get(castle.slug)!.slice(0, 8),
        evidence: (task.evidence ?? []).slice(-3).map(clipEvidence),
        notes: (task.notes ?? []).slice(-3).map(clipEvidence),
        group_notes: (castle.notes ?? []).slice(-2).map(clipEvidence),
        files: (task.files ?? []).slice(0, 6).map(clipEvidence),
        skills: [...new Set([...(castle.skills ?? []), ...(task.skills ?? [])])].slice(0, 6).map(clipEvidence),
        detail_truncated: (task.evidence?.length ?? 0) > 3 || (task.notes?.length ?? 0) > 3
          || (castle.notes?.length ?? 0) > 2 || (task.files?.length ?? 0) > 6
          || (castle.skills?.length ?? 0) + (task.skills?.length ?? 0) > 6 || dependencies.get(castle.slug)!.length > 8
          || [task.title, ...(task.evidence ?? []), ...(task.notes ?? []), ...(castle.notes ?? []),
            ...(task.files ?? []), ...(task.skills ?? []), ...(castle.skills ?? [])].some((text) => text.length > 320),
      }));
      const page: typeof candidates = [];
      let pageChars = 0;
      for (const row of candidates) {
        const chars = JSON.stringify(row).length;
        if (page.length && pageChars + chars > 12_000) break;
        page.push(row);
        pageChars += chars;
      }
      const data = {
        scope,
        summary: {
          groups: selected.length, total: rows.length, ...counts,
          completed_without_evidence: withoutEvidence.length,
          all_tasks_completed: rows.length > 0 && counts.completed === rows.length,
          ready_for_review: rows.length > 0 && counts.completed === rows.length && !withoutEvidence.length
            && [...dependencies.values()].every((blockers) => blockers.length === 0),
        },
        next_actions: next.slice(0, 5),
        more_next_actions: next.length > 5,
        tasks: page,
        matching_tasks: matching.length,
        next_offset: offset + page.length < matching.length ? offset + page.length : null,
        guidance: !rows.length ? "Nessun piano. Per lavori con piu' passi usa gobidgroup_plan; per richieste semplici procedi direttamente."
          : "Conserva il piano: una lista per lavoro; un nuovo lavoro va in una lista nuova (gobidgroup_plan con group nuovo, after per metterla in coda), "
            + "gobidgroup_addtasks solo per passi dello stesso lavoro aperto, gobidgroup_note salva decisioni. "
            + "Avvia/riprendi con gobidgroup_mark status=running, chiudi con completed e prove concrete. "
            + "Le prove sono registrazioni da verificare, non una certificazione. Per dettagli omessi usa recall.",
      };
      return { output: JSON.stringify(data), structuredContent: data };
    } catch (error) {
      return { output: `errore: ${(error as Error).message}`, isError: true };
    }
  },
};

function integerOr(value: unknown, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`paginazione non valida: richiesto un intero tra ${min} e ${max}`);
  }
  return value;
}

function clipEvidence(value: string): string {
  return clipDots(value, 320);
}
