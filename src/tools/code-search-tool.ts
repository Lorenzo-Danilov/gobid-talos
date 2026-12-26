import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { Tool, ToolContext } from "../core/types.js";
import { paginate } from "./pagination.js";
import { extensionOf, findFilesAsync, grepProjectAsync, outlineSource, readSourceText, type OutlineSymbol } from "./code-search.js";
import { toolError } from "./tool-result.js";
import { agentVisible } from "../core/credential-files.js";
import { readBanned } from "../core/permission-rules.js";

export type CodeSearchPathGate = (ctx: ToolContext, raw: string, mode?: "read" | "write") => Promise<string>;

const ACTIONS = ["grep", "find", "outline"] as const;

function globPattern(glob: unknown): RegExp | null {
  if (typeof glob !== "string" || !glob.trim()) return null;
  const source = glob.trim().replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*\*\/?/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]").replace(/\u0000/g, ".*");
  return new RegExp(`(?:^|/)${source}$`);
}

function symbolLine(symbol: OutlineSymbol): string {
  return `${"  ".repeat(symbol.depth)}${symbol.line}  ${symbol.kind} ${symbol.name}`;
}

function boundedInt(value: unknown, fallback: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.min(max, Math.floor(value)) : fallback;
}

export function createCodeSearchTool(safeToolPath: CodeSearchPathGate): Tool {
  return {
    name: "code_search",
    execution: "parallel",
    description:
      "Ricerca nel codice pensata per agenti: un solo comando al posto di una raffica di grep, elenchi e letture. " +
      "action=grep cerca una stringa (regex=true per una regex) e raggruppa i risultati per file con la funzione o classe che li contiene; " +
      "action=find trova i file piu' pertinenti per alcune parole (nome, percorso, contenuto, simboli) e mostra perche'; " +
      "action=outline mostra la struttura di un file (classi, funzioni, metodi, tipi, titoli Markdown) con i numeri di riga. " +
      "Rispetta .gitignore e salta node_modules, dist, file binari e oltre 1 MB.",
    schema: {
      type: "object",
      properties: {
        action: { type: "string", enum: [...ACTIONS], description: ACTIONS.join(" | ") },
        query: { type: "string", description: "grep: testo o regex; find: parole separate da spazi o virgole" },
        path: { type: "string", description: "cartella radice (grep/find, default cwd) o file (outline)" },
        regex: { type: "boolean", description: "grep: interpreta query come regex" },
        ignore_case: { type: "boolean", description: "grep: senza distinzione maiuscole/minuscole" },
        glob: { type: "string", description: "filtro sui file, es. *.ts o src/**/*.rs" },
        limit: { type: "number", description: "grep: righe mostrate (default 60); find: file (default 10)" },
      },
      required: ["action"],
    },
    handler: async (input, ctx) => {
      const action = String(input["action"] ?? "");
      if (!(ACTIONS as readonly string[]).includes(action)) return toolError(`action non valida: ${action || "(vuota)"}; usa ${ACTIONS.join(" | ")}`, "invalid");
      let target: string;
      try { target = await safeToolPath(ctx, typeof input["path"] === "string" && input["path"].trim() ? input["path"] : "."); }
      catch (error) { return toolError(`errore percorso: ${(error as Error).message}`, "path"); }
      const visible = agentVisible(ctx.env, ctx.filePolicy?.visible);
      if (action === "outline") {
        try { if (!(await stat(target)).isFile()) return toolError(`outline richiede un file: ${target}`, "not_file"); }
        catch { return toolError(`file inesistente: ${target}`, "not_found"); }
        ctx.filePolicy?.access?.(target, "read");
        const text = readSourceText(target);
        if (text === null) return toolError(`file binario o oltre 1 MB: ${target}`, "unreadable");
        const symbols = outlineSource(text, extensionOf(target));
        const body = symbols.length ? symbols.map(symbolLine).join("\n") : "(nessun simbolo riconosciuto)";
        return { output: paginate(`${target} · ${symbols.length} simboli · ${text.split("\n").length} righe\n${body}`, `outline ${target}`, ctx), structuredContent: { status: "ok", symbols } };
      }
      const query = typeof input["query"] === "string" ? input["query"] : "";
      if (!query.trim()) return toolError("query vuota", "invalid");
      const glob = globPattern(input["glob"]), readable = (file: { readonly rel: string }): boolean => !readBanned(ctx.permissionDecision, resolve(target, file.rel));
      if (action === "grep") {
        let report;
        try {
          report = await grepProjectAsync(target, { query, regex: input["regex"] === true, ignoreCase: input["ignore_case"] === true, glob,
            limit: boundedInt(input["limit"], 60, 500), visible, ...(ctx.signal ? { signal: ctx.signal } : {}) });
        } catch (error) { return toolError(`errore regex: ${(error as Error).message}`, "regex"); }
        const files = report.files.filter(readable), matches = report.matches - report.files.filter(file => !files.includes(file)).reduce((sum, file) => sum + file.total, 0);
        const lines = [`grep ${JSON.stringify(query)}: ${matches} occorrenze in ${files.length} file (letti ${report.scanned})`];
        for (const file of files) {
          lines.push(`${file.rel} (${file.total})`);
          for (const hit of file.hits) lines.push(`  ${hit.line}${hit.scope ? ` [${hit.scope}]` : ""}  ${hit.text}`);
          if (file.total > file.hits.length) lines.push(`  …${file.total - file.hits.length} altre`);
        }
        return { output: paginate(lines.join("\n"), `code_search grep ${query}`, ctx), structuredContent: { status: "ok", matches, files: files.length, truncated: report.truncated } };
      }
      const report = await findFilesAsync(target, { terms: [query], limit: boundedInt(input["limit"], 10, 100), glob, visible });
      const results = report.results.filter(readable), lines = [`find ${JSON.stringify(query)}: ${results.length} file pertinenti (letti ${report.scanned})`];
      for (const result of results) {
        lines.push(`${result.rel}  score ${result.score}  ${result.reasons.join(" ")}`);
        for (const symbol of result.symbols) lines.push(`  ${symbol.line}  ${symbol.kind} ${symbol.name}`);
      }
      return { output: paginate(lines.join("\n"), `code_search find ${query}`, ctx), structuredContent: { status: "ok", results: results.map(result => result.rel) } };
    },
  };
}

export function createMermaidRenderTool(safeToolPath: CodeSearchPathGate): Tool {
  return {
    name: "mermaid_render",
    execution: "parallel",
    description:
      "Disegna un diagramma Mermaid (flowchart/graph, sequenceDiagram, classDiagram, stateDiagram, pie) senza browser, in meno di 2 ms. " +
      "format=text restituisce il disegno a caratteri per il terminale, format=svg il codice SVG da salvare con write_file. " +
      "Passa `source` oppure `path` di un file .mmd.",
    schema: {
      type: "object",
      properties: {
        source: { type: "string", description: "testo Mermaid" },
        path: { type: "string", description: "file .mmd da leggere al posto di source" },
        format: { type: "string", enum: ["text", "svg"], description: "text (default) o svg" },
        width: { type: "number", description: "text: larghezza massima in colonne (default 120)" },
      },
    },
    handler: async (input, ctx) => {
      let source = typeof input["source"] === "string" ? input["source"] : "";
      if (!source.trim() && typeof input["path"] === "string" && input["path"].trim()) {
        let file: string;
        try { file = await safeToolPath(ctx, input["path"]); } catch (error) { return toolError(`errore percorso: ${(error as Error).message}`, "path"); }
        ctx.filePolicy?.access?.(file, "read");
        source = readSourceText(file) ?? "";
      }
      if (!source.trim()) return toolError("diagramma vuoto: passa source o path", "invalid");
      const format = input["format"] === "svg" ? "svg" : "text";
      const { renderMermaidSvg, renderMermaidTerminal, MermaidSyntaxError } = await import("../mermaid/index.js");
      try {
        if (format === "svg") {
          const svg = renderMermaidSvg(source);
          return { output: paginate(svg, "mermaid svg", ctx), structuredContent: { status: "ok", format, bytes: svg.length } };
        }
        const width = boundedInt(input["width"], 120, 1000);
        const lines = renderMermaidTerminal(source, width);
        if (!lines) return toolError(`il diagramma non entra in ${width} colonne o il tipo non e' supportato: prova format=svg o width maggiore`, "too_wide");
        return { output: paginate(lines.join("\n"), "mermaid text", ctx), structuredContent: { status: "ok", format, rows: lines.length } };
      } catch (error) {
        if (error instanceof MermaidSyntaxError) return toolError(error.message, "unsupported");
        throw error;
      }
    },
  };
}
