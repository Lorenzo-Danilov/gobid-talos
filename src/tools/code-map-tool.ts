import { basename } from "node:path";
import type { Tool, ToolContext, ToolHandlerOutput } from "../core/types.js";
import { containsSecret } from "../core/secrets.js";
import { MemoryBusyError } from "../core/memory-lock.js";
import { paginate } from "./pagination.js";
import {
  applyBuild, buildCodeMap, CodeWikiError, emptyState, orphanNotes, rebaseState, removeNote, removeRoot, stampsOf, upsertNote, type CodeWikiState,
} from "../gobidgroup/code-wiki-model.js";
import { refreshLine, refreshState, withHistory } from "../gobidgroup/code-wiki-refresh.js";
import { renderNeighborhood, renderNote, renderWikiStatus } from "../gobidgroup/code-wiki-graph.js";
import { CodeWikiCatalog, commonAncestor, mapName, relativeInside, scanSources, searchGraph } from "../gobidgroup/code-wiki-store.js";
import { patchReadConfig, planFor, READ_CONFIG_HELP, rebaseReadConfig, renderReadConfig } from "../gobidgroup/code-wiki-read.js";
import { LanguageSpecError } from "../gobidgroup/code-wiki-generic.js";
import { toolError } from "./tool-result.js";

const ACTIONS = ["build", "list", "config", "search", "node", "note", "unnote", "notes", "status", "remove"] as const;

function skippedLine(skipped: ReadonlyMap<string, number>): string | undefined {
  const top = [...skipped].sort((a, b) => b[1] - a[1]).slice(0, 8);
  if (!top.length) return undefined;
  return `estensioni non lette: ${top.map(([ext, n]) => `${ext} (${n})`).join(", ")} — se sono codice aggiungile con action=config read={include:[...]} o un linguaggio in read.languages`;
}

function ok(output: string, data: Record<string, unknown>, ctx: ToolContext, label: string): ToolHandlerOutput {
  return { output: paginate(output, label, ctx), structuredContent: { status: "ok", ...data } };
}

const listOrCsv = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(String) : typeof value === "string" && value.trim() ? value.split(",").map((item) => item.trim()) : [];

function emptyHint(state: CodeWikiState): string | undefined {
  return state.nodes.length || state.notes.length ? undefined : `code map "${state.name}" vuota: costruiscila con action=build`;
}

function listLine(state: CodeWikiState): string {
  const files = state.nodes.filter((node) => node.kind === "file").length;
  const symbols = state.nodes.filter((node) => node.kind === "symbol").length;
  return `- ${state.name}: ${state.base} · cartelle ${state.roots.map((root) => root || ".").join(", ") || "-"} · ${files} file, ${symbols} simboli, ${state.notes.length} note`;
}

export type ToolPathGate = (ctx: ToolContext, raw: string, mode?: "read" | "write") => Promise<string>;

export function createCodeMapTool(safeToolPath: ToolPathGate): Tool {
  return {
  name: "code_map",
  execution: "serial",
  description:
    "Code map + code wiki del progetto, consultabili come grafo (stessa memoria a grafo .talosmem). Legge di base TS/JS, Python, " +
    "Rust, Go, Java, Kotlin, Scala, C#, C/C++, Ruby, PHP e Swift; action=config adatta la mappa al progetto (read: estensioni in piu' " +
    "o solo alcune, cartelle escluse, alias, linguaggi nuovi con regex per simboli e import), poi si rilegge con build. " +
    "Puoi avere piu' mappe con nome: action=list le elenca, `map` sceglie quale usare (senza `map` vale quella che copre `path`). " +
    "action=build legge la cartella `path` nella mappa: moduli, file, simboli, archi import/test. Una cartella nuova si AGGIUNGE " +
    "(es. prima frontend, poi path=backend: stessa mappa, anche fuori dalla base); rileggere una cartella la aggiorna. Con `query` " +
    "legge solo i file pertinenti e i vicini; merge=true tiene anche gli altri file gia' letti di quella cartella. " +
    "action=note ancora una nota di wiki (spiegazione, invariante, flusso, dubbio) a uno o piu' nodi (`anchors`: id come " +
    "src/a.ts, src/a.ts#fn, mod:src, wiki:slug). action=search interroga mappa e note insieme, e usa anche le parole dei commit git passati per trovare i file; action=node mostra il vicinato " +
    "di un nodo con le note; notes/unnote/status gestiscono la wiki; remove toglie una cartella (`path`) o la mappa intera.",
  schema: {
    type: "object",
    properties: {
      action: { type: "string", enum: [...ACTIONS], description: ACTIONS.join(" | ") },
      map: { type: "string", description: "nome della mappa (vedi list); default: quella che copre path, o una nuova col nome della cartella" },
      path: { type: "string", description: "build/remove: cartella da leggere o togliere; altrimenti sceglie la mappa (default cwd)" },
      query: { type: "string", description: "build: parole per scegliere i file (nomi di file/simboli/moduli); search: cosa cercare" },
      merge: { type: "boolean", description: "build con query: tiene anche i file gia' letti della stessa cartella" },
      symbols: { type: "string", enum: ["exported", "all"], description: "build: solo API pubblica (default) o anche i simboli interni" },
      id: { type: "string", description: "node: id del nodo o della nota; note/unnote: id della nota (default dal titolo)" },
      depth: { type: "number", description: "node: passi di vicinato (1-3, default 1)" },
      limit: { type: "number", description: "search: risultati massimi (default 12)" },
      title: { type: "string", description: "note: titolo" },
      body: { type: "string", description: "note: contenuto in Markdown (cosa fa, perche', invarianti, insidie)" },
      anchors: { type: "array", items: { type: "string" }, description: "note: id dei nodi della mappa (o note) a cui si attacca" },
      links: { type: "array", items: { type: "string" }, description: "note: altri id correlati (nodi o note)" },
      tags: { type: "array", items: { type: "string" }, description: "note/notes: etichette (es. flusso, invariante, todo)" },
      read: {
        type: "object",
        description: "config: cosa legge la mappa. Campi: include, only, exclude (liste), aliases {\".ext\": \"linguaggio\"|\"text\"}, " +
          "languages [{id, extensions, lineComments, blockComments, quotes, blocks: braces|indent, exported, tests, symbols:[{pattern, kind, name, opens, scope}], imports:[{pattern, resolve: path|module|dir|rust-mod}]}], maxFiles, maxFileBytes. " +
          "I campi passati sostituiscono i salvati; un linguaggio con lo stesso id si corregge, {id, remove:true} lo toglie.",
      },
      reset: { type: "boolean", description: "config: torna alla lettura di base" },
    },
    required: ["action"],
  },
  handler: async (input, ctx) => {
    const action = String(input["action"] ?? "");
    if (!(ACTIONS as readonly string[]).includes(action)) return toolError(`action non valida: ${action || "(vuota)"}; usa ${ACTIONS.join(" | ")}`, "invalid");
    const catalog = CodeWikiCatalog.forProject(ctx.cwd, ctx.env ?? process.env);
    const now = Date.now();
    const explicitPath = typeof input["path"] === "string" && input["path"].trim() !== "";
    let abs: string;
    try { abs = await safeToolPath(ctx, explicitPath ? String(input["path"]) : "."); }
    catch (err) { return toolError(`errore percorso: ${(err as Error).message}`, "path"); }
    const requested = typeof input["map"] === "string" && input["map"].trim() ? mapName(input["map"]) : undefined;

    const pick = (): CodeWikiState | ToolHandlerOutput => {
      if (requested) {
        const state = catalog.load(requested);
        return state ?? toolError(`mappa "${requested}" inesistente. Mappe: ${catalog.names().join(", ") || "nessuna"} (crea con action=build).`, "not_found");
      }
      const found = catalog.find(abs);
      if (found) return found;
      const all = catalog.list();
      if (all.length === 1 && !explicitPath) return all[0]!;
      return toolError(all.length
        ? `nessuna mappa copre ${abs}. Scegline una con map=<nome>:\n${all.map(listLine).join("\n")}`
        : "nessuna code map nel progetto: creala con action=build (path = cartella del codice).", all.length ? "ambiguous" : "empty");
    };
    const isState = (value: CodeWikiState | ToolHandlerOutput): value is CodeWikiState => "nodes" in value;
    const fresh = (state: CodeWikiState): { state: CodeWikiState; line: string[] } => {
      if (!state.roots.length) return { state, line: [] };
      try {
        const done = catalog.update(state.name, (current) => {
          const result = current && refreshState(current, { now, ...(ctx.filePolicy?.visible ? { fileVisible: ctx.filePolicy.visible } : {}) });
          return result ? { state: result.state, value: result } : undefined;
        });
        return done ? { state: done.state, line: [refreshLine(done.summary)].filter((line): line is string => !!line) } : { state, line: [] };
      } catch {
        return { state, line: [] };
      }
    };
    const pickFresh = (): { state: CodeWikiState; line: string[] } | ToolHandlerOutput => {
      const picked = pick();
      return isState(picked) ? fresh(picked) : picked;
    };
    const isFresh = (value: { state: CodeWikiState; line: string[] } | ToolHandlerOutput): value is { state: CodeWikiState; line: string[] } => "line" in value;

    try {
      switch (action) {
        case "list": {
          const all = catalog.list();
          if (!all.length) return ok("nessuna code map nel progetto: creala con action=build (path = cartella del codice, map = nome).", { maps: [] }, ctx, "code_map list");
          return ok(`code map del progetto (${all.length}):\n${all.map(listLine).join("\n")}\nusa map=<nome> per sceglierne una.`,
            { maps: all.map((state) => ({ name: state.name, base: state.base, roots: state.roots, notes: state.notes.length })) }, ctx, "code_map list");
        }
        case "config": {
          const picked = requested ? catalog.load(requested) : catalog.find(abs);
          const name = picked?.name ?? requested ?? uniqueMapName(catalog, basename(abs));
          if (input["read"] === undefined && input["reset"] !== true) {
            return ok(`lettura della mappa "${name}"${picked ? "" : " (non ancora creata: valgono i default)"}:\n${renderReadConfig(picked?.read)}\n\n${READ_CONFIG_HELP}`,
              { map: name, read: picked?.read ?? {} }, ctx, "code_map config");
          }
          const saved = catalog.update(name, (current) => {
            const state = current ?? emptyState(name, abs, now);
            const read = input["reset"] === true ? (input["read"] === undefined ? undefined : patchReadConfig(undefined, input["read"])) : patchReadConfig(state.read, input["read"]);
            const { read: _old, ...rest } = state;
            const next: CodeWikiState = { ...rest, ...(read && Object.keys(read).length ? { read } : {}), revision: state.revision + 1 };
            return { state: next, value: next };
          })!;
          return ok(`lettura aggiornata per la mappa "${name}":\n${renderReadConfig(saved.read)}\nrileggi le cartelle con action=build (map=${name}) per applicarla: ${saved.roots.map((root) => root || ".").join(", ") || "nessuna ancora letta"}.`,
            { map: name, read: saved.read ?? {} }, ctx, "code_map config");
        }
        case "build": {
          const query = String(input["query"] ?? "").trim();
          const existing = requested ? catalog.load(requested) : catalog.find(abs);
          const name = existing?.name ?? requested ?? uniqueMapName(catalog, basename(abs));
          const base = !existing ? abs : relativeInside(existing.base, abs) !== undefined ? existing.base : commonAncestor(existing.base, abs);
          const read = existing ? rebaseReadConfig(existing.read, relativeInside(base, existing.base) ?? "") : undefined;
          const plan = planFor(read);
          const scan = scanSources(abs, { plan, prefix: relativeInside(base, abs) ?? "", ...(ctx.filePolicy?.visible ? { fileVisible: ctx.filePolicy.visible } : {}) });
          if (!scan.files.length) {
            return toolError([`nessun file da leggere sotto: ${abs}`, skippedLine(scan.skipped) ?? "(estensioni lette: " + plan.extensions().join(" ") + ")"].join("\n"), "empty");
          }
          const result = catalog.update(name, (current) => {
            let state = current ?? emptyState(name, abs, now);
            if (relativeInside(state.base, abs) === undefined) {
              const base = commonAncestor(state.base, abs);
              state = rebaseState(state, base, relativeInside(base, state.base) ?? "");
            }
            const root = relativeInside(state.base, abs) ?? "";
            const files = scan.files.map((file) => ({ ...file, path: root ? `${root}/${file.path}` : file.path }));
            const knownFiles = new Set(state.nodes.filter((node) => node.kind === "file").map((node) => node.id));
            const symbols = input["symbols"] === "all" ? "all" : "exported";
            const build = buildCodeMap(files, { query, knownFiles, plan: planFor(state.read), symbols });
            if (query && !build.matched) return undefined;
            const before = state.nodes.filter((node) => node.kind === "file").length;
            const next = withHistory(applyBuild(state, build, { root, merge: input["merge"] === true, query, truncated: scan.truncated, now, stamps: stampsOf(files), symbols }), ctx.filePolicy?.visible);
            const after = next.nodes.filter((node) => node.kind === "file").length;
            return { state: next, value: { state: next, build, root, added: after - before, rebased: current ? current.base !== next.base : false } };
          });
          if (!result) return toolError(`nessun file o simbolo corrisponde a "${query}" in ${abs}: prova altre parole o build senza query`, "no_match");
          const { state, build, root, added, rebased } = result;
          return ok([
            renderWikiStatus(state, orphanNotes(state)),
            `cartella letta: ${root || "."} · file ${query ? `corrispondenti ${build.matched} (+ vicini)` : `letti ${scan.files.length}`} · differenza file nella mappa: ${added >= 0 ? "+" : ""}${added}`,
            ...rebased ? [`base spostata a ${state.base}: gli id ora partono da li' (note aggiornate)`] : [],
            ...[skippedLine(scan.skipped)].filter((line): line is string => !!line),
            "prossimi passi: action=search per interrogare, action=node per navigare, action=note per annotare.",
          ].join("\n"), { map: state.name, base: state.base, root, nodes: state.nodes.length, edges: state.edges.length, notes: state.notes.length, matched: build.matched, added, revision: state.revision }, ctx, "code_map build");
        }
        case "remove": {
          const picked = pick();
          if (!isState(picked)) return picked;
          const root = explicitPath ? relativeInside(picked.base, abs) : undefined;
          if (root !== undefined && picked.roots.includes(root) && picked.roots.length > 1) {
            const next = catalog.update(picked.name, (current) => { const state = current && removeRoot(current, root); return state ? { state, value: state } : undefined; });
            return next ? ok(`cartella ${root || "."} tolta dalla mappa "${picked.name}"; le note restano.\n${renderWikiStatus(next, orphanNotes(next))}`, { map: picked.name, root }, ctx, "code_map remove")
              : toolError(`cartella non trovata nella mappa: ${root}`, "not_found");
          }
          if (explicitPath && root !== undefined && !picked.roots.includes(root) && !requested) {
            return toolError(`${root || "."} non e' una cartella della mappa "${picked.name}" (cartelle: ${picked.roots.map((item) => item || ".").join(", ")}). Per togliere la mappa intera passa solo map=${picked.name}.`, "not_found");
          }
          return catalog.remove(picked.name) ? ok(`mappa "${picked.name}" eliminata con le sue ${picked.notes.length} note.`, { map: picked.name }, ctx, "code_map remove") : toolError(`mappa non trovata: ${picked.name}`, "not_found");
        }
        case "search": {
          const query = String(input["query"] ?? "").trim();
          if (!query) return toolError("search richiede query", "invalid");
          const picked = pickFresh();
          if (!isFresh(picked)) return picked;
          const { state, line } = picked;
          const hint = emptyHint(state);
          if (hint) return toolError(hint, "empty");
          const limit = typeof input["limit"] === "number" && input["limit"] > 0 ? Math.min(50, Math.floor(input["limit"])) : 12;
          const found = searchGraph(catalog.capsulePath(state.name), state, query, limit);
          if (!found.results.length) return ok([...line, `nessun risultato per "${query}" nella mappa "${state.name}" (rev ${state.revision}). Aggiungi codice con action=build.`].join("\n"), { map: state.name, results: [] }, ctx, "code_map search");
          const lines = found.results.map((item) => {
            const c = item.candidate;
            const note = c.kind === "note" ? `\n    ${c.body.split("\n")[0]!.slice(0, 220)}` : "";
            return `- [${c.id}] ${c.summary}${item.viaLink ? " (via grafo)" : ""}${note}`;
          });
          return ok([...line, `ricerca "${query}" nella mappa "${state.name}" (${found.engine}, rev ${state.revision}):\n${lines.join("\n")}\napri un punto con action=node id=<id>.`].join("\n"),
            { map: state.name, engine: found.engine, results: found.results.map((item) => ({ id: item.candidate.id, viaLink: item.viaLink, score: item.retrievalScore })) }, ctx, "code_map search");
        }
        case "node": {
          const id = String(input["id"] ?? "").trim();
          if (!id) return toolError("node richiede id (es. src/a.ts, src/a.ts#fn, mod:src, wiki:slug)", "invalid");
          const picked = pickFresh();
          if (!isFresh(picked)) return picked;
          const { state, line } = picked;
          const depth = typeof input["depth"] === "number" ? Math.floor(input["depth"]) : 1;
          const view = renderNeighborhood(state, id, depth);
          if (!view) return toolError(`id non presente nella mappa "${state.name}": ${id}. Cercalo con action=search o aggiungi codice con action=build.`, "not_found");
          return ok([...line, view].join("\n"), { map: state.name, id }, ctx, `code_map ${id}`);
        }
        case "note": {
          const body = String(input["body"] ?? "");
          const title = String(input["title"] ?? "");
          if (containsSecret(`${title}\n${body}`)) return toolError("la nota sembra contenere un segreto: non viene salvata. Togli il valore e descrivi solo dove si trova.", "secret");
          const chosen = pickFresh();
          if (!isFresh(chosen)) return chosen;
          const picked = chosen.state;
          const result = catalog.update(picked.name, (current) => {
            const done = upsertNote(current ?? picked, {
              ...(typeof input["id"] === "string" && input["id"].trim() ? { id: input["id"] } : {}),
              ...(title ? { title } : {}), ...(body ? { body } : {}),
              ...(input["anchors"] !== undefined ? { anchors: listOrCsv(input["anchors"]) } : {}),
              ...(input["links"] !== undefined ? { links: listOrCsv(input["links"]) } : {}),
              ...(input["tags"] !== undefined ? { tags: listOrCsv(input["tags"]) } : {}),
            }, now);
            return { state: done.state, value: done };
          })!;
          return ok([...chosen.line, `${result.created ? "nota creata" : "nota aggiornata"} nella mappa "${picked.name}":\n${renderNote(result.note, false)}`].join("\n"), { map: picked.name, id: result.note.id, created: result.created }, ctx, "code_map note");
        }
        case "unnote": {
          const id = String(input["id"] ?? "").trim();
          if (!id) return toolError("unnote richiede id della nota", "invalid");
          const picked = pick();
          if (!isState(picked)) return picked;
          const removed = catalog.update(picked.name, (current) => { const next = current && removeNote(current, id); return next ? { state: next, value: true } : undefined; });
          return removed ? ok(`nota rimossa: ${id}`, { map: picked.name, id }, ctx, "code_map unnote") : toolError(`nota non trovata nella mappa "${picked.name}": ${id}`, "not_found");
        }
        case "notes": {
          const picked = pickFresh();
          if (!isFresh(picked)) return picked;
          const { state } = picked;
          const tags = listOrCsv(input["tags"]).map((tag) => tag.toLowerCase());
          const anchor = typeof input["id"] === "string" ? input["id"].trim() : "";
          const list = state.notes.filter((note) => (!tags.length || tags.some((tag) => note.tags.includes(tag))) && (!anchor || note.anchors.includes(anchor) || note.links.includes(anchor)));
          if (!list.length) return ok(`nessuna nota nella mappa "${state.name}" con questi filtri.`, { map: state.name, notes: [] }, ctx, "code_map notes");
          return ok(list.map((note) => renderNote(note, false)).join("\n"), { map: state.name, notes: list.map((note) => note.id) }, ctx, "code_map notes");
        }
        default: {
          const picked = pickFresh();
          if (!isFresh(picked)) return picked;
          const { state, line } = picked;
          return ok(emptyHint(state) ?? [...line, renderWikiStatus(state, orphanNotes(state)), renderReadConfig(state.read)].join("\n"), { map: state.name, revision: state.revision, nodes: state.nodes.length, notes: state.notes.length }, ctx, "code_map status");
        }
      }
    } catch (err) {
      if (err instanceof CodeWikiError) return toolError(`errore: ${err.message}`, "invalid");
      if (err instanceof LanguageSpecError) return toolError(`configurazione non valida: ${err.message}\nnon salvata. Vedi action=config senza read per la guida.`, "invalid_config");
      if (err instanceof MemoryBusyError) return toolError(`errore: ${err.message}`, "busy");
      return toolError(`errore code_map: ${(err as Error).message}`, "io");
    }
  },
  };
}

function uniqueMapName(catalog: CodeWikiCatalog, folder: string): string {
  const base = mapName(folder);
  const taken = new Set(catalog.names());
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
  return name;
}
