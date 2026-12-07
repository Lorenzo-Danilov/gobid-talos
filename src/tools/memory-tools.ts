import type { Tool, ToolContext, ToolHandlerOutput } from "../core/types.js";
import {
  MAX_BODY_CHARS, MEMORY_TYPES, MemoryError, deleteMemory, listMemories, readMemory, readMemoryIndex, reconcileIndex, saveMemory,
  type MemoryEntry,
} from "../core/project-memory.js";
import { MemoryBusyError } from "../core/memory-lock.js";
import { searchMemories } from "../core/memory-search.js";
import { untrustedPromptText } from "../core/host-markers.js";

type MemoryCode = "disabled" | "invalid" | "secret" | "not_found" | "busy" | "io";

function done(output: string, data: Record<string, unknown>): ToolHandlerOutput {
  return { output, structuredContent: { status: "ok", ...data } };
}

function fail(output: string, code: MemoryCode, data: Record<string, unknown> = {}): ToolHandlerOutput {
  return { output, isError: true, structuredContent: { status: "error", code, ...data } };
}

function failure(err: unknown, action: string): ToolHandlerOutput {
  if (err instanceof MemoryBusyError) return fail(`errore: ${err.message}`, "busy");
  if (err instanceof MemoryError) return fail(`errore: ${err.message}`, /segreto/.test(err.message) ? "secret" : "invalid");
  return fail(`errore ${action}: ${(err as Error).message}`, "io");
}

function provenance(entry: MemoryEntry): string {
  const parts = [
    entry.source ? `fonte: ${entry.source}` : "",
    entry.created ? `creata: ${entry.created}` : "",
    entry.updated ? `aggiornata: ${entry.updated}` : "",
    entry.supersedes?.length ? `sostituisce: ${entry.supersedes.join(", ")}` : "",
    entry.supersededBy ? `SOSTITUITA DA: ${entry.supersededBy} (non piu' valida)` : "",
  ].filter(Boolean);
  return parts.join(" | ");
}

function summaryOf(entry: MemoryEntry): Record<string, unknown> {
  return {
    name: entry.name, type: entry.type, description: entry.description,
    ...(entry.source ? { source: entry.source } : {}), ...(entry.created ? { created: entry.created } : {}),
    ...(entry.updated ? { updated: entry.updated } : {}), ...(entry.supersedes ? { supersedes: entry.supersedes } : {}),
    ...(entry.supersededBy ? { supersededBy: entry.supersededBy } : {}),
  };
}

function memoryDirOf(ctx: ToolContext): string | undefined {
  return ctx.memoryDir?.trim() || undefined;
}

const DISABLED = "memoria di progetto non disponibile in questo contesto (disattivata o sessione senza progetto)";

export const memorySaveTool: Tool = {
  name: "memory_save",
  execution: "serial",
  description:
    "Salva o aggiorna una memoria persistente del progetto (vale nelle sessioni future) e la sua riga in MEMORY.md. " +
    "Usala per preferenze e correzioni dell'utente, decisioni di progetto, riferimenti esterni. " +
    "Stesso name = aggiorna la memoria esistente. Non salvare cio' che e' nel repo, dettagli della sola conversazione o segreti.",
  schema: {
    type: "object",
    properties: {
      name: { type: "string", description: "slug kebab-case, diventa il file <name>.md (es. preferenza-test-reali)" },
      description: { type: "string", description: "una riga: di cosa parla e quando e' rilevante" },
      type: { type: "string", enum: [...MEMORY_TYPES], description: "user | feedback | project | reference" },
      body: {
        type: "string", maxLength: MAX_BODY_CHARS,
        description: "il fatto in Markdown. Per feedback/project aggiungi le righe **Why:** e **How to apply:**. Date assolute, link con [[nome]]",
      },
      title: { type: "string", description: "titolo breve per la riga dell'indice (default dal name)" },
      hook: { type: "string", description: "gancio breve dopo il trattino nell'indice (default la description)" },
      source: { type: "string", description: "da dove viene il fatto: utente, sessione, URL o documento" },
      supersedes: {
        type: "array", items: { type: "string" },
        description: "slug delle memorie che questa sostituisce: escono dall'indice e restano marcate come superate",
      },
    },
    required: ["name", "description", "type", "body"],
  },
  handler: async (input, ctx) => {
    const dir = memoryDirOf(ctx);
    if (!dir) return fail(DISABLED, "disabled");
    const supersedes = Array.isArray(input["supersedes"]) ? input["supersedes"].map(String)
      : typeof input["supersedes"] === "string" && input["supersedes"].trim() ? [input["supersedes"]] : [];
    try {
      const result = saveMemory(dir, {
        name: String(input["name"] ?? ""),
        description: String(input["description"] ?? ""),
        type: String(input["type"] ?? ""),
        body: String(input["body"] ?? ""),
        ...(typeof input["title"] === "string" ? { title: input["title"] } : {}),
        ...(typeof input["hook"] === "string" ? { hook: input["hook"] } : {}),
        ...(typeof input["source"] === "string" ? { source: input["source"] } : {}),
        ...(supersedes.length ? { supersedes } : {}),
      });
      const lines = [`${result.created ? "memoria creata" : "memoria aggiornata"}: ${result.file}`, `MEMORY.md: ${result.indexLine}`];
      if (result.superseded.length) lines.push(`sostituite (fuori dall'indice): ${result.superseded.join(", ")}`);
      if (result.warnings.length) lines.push("attenzione:", ...result.warnings.map((w) => `- ${w}`));
      return done(lines.join("\n"), {
        action: result.created ? "created" : "updated", name: String(input["name"] ?? "").trim().replace(/\.md$/i, ""),
        file: result.file, indexLine: result.indexLine, superseded: result.superseded, warnings: result.warnings,
      });
    } catch (err) {
      return failure(err, "di scrittura della memoria");
    }
  },
};

export const memoryReadTool: Tool = {
  name: "memory_read",
  execution: "parallel",
  description:
    "Legge la memoria persistente del progetto. Con name: il corpo della memoria, paginato per le note lunghe (next_offset per continuare). " +
    "Con query: le memorie piu' pertinenti (anche quelle oltre il taglio dell'indice nel prompt). " +
    "Senza argomenti: MEMORY.md e l'elenco delle memorie con type e description.",
  schema: {
    type: "object",
    properties: {
      name: { type: "string", description: "slug della memoria da aprire" },
      offset: {type: "integer", minimum: 0, description: "offset in caratteri del corpo, usa next_offset della pagina precedente (default 0)"},
      max_chars: {type: "integer", minimum: 1, maximum: 50000, description: "massimo caratteri per pagina del corpo (default 20000)"},
      query: { type: "string", description: "parole da cercare in nome, descrizione e corpo delle memorie" },
      limit: { type: "number", description: "massimo di risultati della ricerca (default 8)" },
    },
  },
  handler: async (input, ctx) => {
    const dir = memoryDirOf(ctx);
    if (!dir) return fail(DISABLED, "disabled");
    const name = String(input["name"] ?? "").trim();
    if (name) {
      const offset = input["offset"] ?? 0, maxChars = input["max_chars"] ?? 20000;
      if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0 || typeof maxChars !== "number" || !Number.isInteger(maxChars) || maxChars < 1 || maxChars > 50000)
        return fail("offset deve essere un intero >= 0; max_chars un intero tra 1 e 50000", "invalid");
      const entry = readMemory(dir, name);
      if (!entry) return fail(`memoria non trovata: ${name} (usa memory_read con query per cercarla)`, "not_found", { name });
      if (offset > entry.body.length) return fail("offset oltre la fine della memoria", "invalid");
      if (offset > 0 && /[\uDC00-\uDFFF]/.test(entry.body[offset] ?? "") && /[\uD800-\uDBFF]/.test(entry.body[offset - 1] ?? ""))
        return fail("offset dentro un carattere Unicode: usa next_offset restituito dallo strumento", "invalid");
      let end = Math.min(entry.body.length, offset + maxChars);
      if (end < entry.body.length && /[\uD800-\uDBFF]/.test(entry.body[end - 1] ?? "") && /[\uDC00-\uDFFF]/.test(entry.body[end] ?? "")) end += end === offset + 1 ? 1 : -1;
      const nextOffset = end < entry.body.length ? end : null;
      const meta = provenance(entry), page = entry.body.slice(offset, end);
      const continuation = nextOffset === null ? "" : `\n\nPagina ${offset}–${end} di ${entry.body.length} caratteri. Continua con memory_read name=${entry.name} offset=${nextOffset}.`;
      return done(`# ${entry.file} (type: ${entry.type || "?"})\ndescription: ${untrustedPromptText(entry.description)}${meta ? `\n${meta}` : ""}\n\n${untrustedPromptText(page)}${continuation}`,
        { action: "read", ...summaryOf(entry), file: entry.file, offset, returned_chars: page.length, total_chars: entry.body.length, next_offset: nextOffset });
    }
    const query = String(input["query"] ?? "").trim();
    if (query) {
      const limit = Math.min(50, Math.max(1, Math.floor(Number(input["limit"]) || 8)));
      const hits = searchMemories(dir, query, limit);
      if (!hits.length) return done(`nessuna memoria pertinente per: ${query}`, { action: "search", query, results: [] });
      const rows = hits.map(({ entry }) => {
        const meta = provenance(entry);
        return `- ${entry.name} [${entry.type || "?"}]: ${untrustedPromptText(entry.description)}${meta ? ` (${meta})` : ""}`;
      });
      return done([`memorie pertinenti per "${query}" (aprile con memory_read name):`, ...rows].join("\n"), {
        action: "search", query, results: hits.map(({ entry, score }) => ({ ...summaryOf(entry), score: Number(score.toFixed(3)) })),
      });
    }
    const entries = listMemories(dir);
    const index = reconcileIndex(dir, readMemoryIndex(dir)).trim();
    if (!entries.length && !index) return done(`nessuna memoria salvata (cartella: ${dir})`, { action: "list", dir, memories: [] });
    const rows = entries.map((e) => `- ${e.name} [${e.type || "?"}]: ${e.description}${e.supersededBy ? ` (sostituita da ${e.supersededBy})` : ""}`);
    return done([`cartella: ${dir}`, "", "## MEMORY.md", index || "(vuoto)", "", "## File", ...rows].join("\n"),
      { action: "list", dir, memories: entries.map(summaryOf) });
  },
};

export const memoryDeleteTool: Tool = {
  name: "memory_delete",
  execution: "serial",
  description:
    "Cancella una memoria del progetto e la sua riga in MEMORY.md. Usala per memorie rivelatesi sbagliate " +
    "o quando l'utente chiede di dimenticare qualcosa.",
  schema: {
    type: "object",
    properties: { name: { type: "string", description: "slug della memoria da cancellare" } },
    required: ["name"],
  },
  handler: async (input, ctx) => {
    const dir = memoryDirOf(ctx);
    if (!dir) return fail(DISABLED, "disabled");
    const name = String(input["name"] ?? "").trim();
    try {
      return deleteMemory(dir, name)
        ? done(`memoria cancellata: ${name}`, { action: "deleted", name })
        : fail(`memoria non trovata: ${name}`, "not_found", { name });
    } catch (err) {
      return failure(err, "nella cancellazione");
    }
  },
};

export const memoryTools: readonly Tool[] = [memorySaveTool, memoryReadTool, memoryDeleteTool];
