import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { stripVTControlCharacters } from "node:util";
import { jsonSpans, type JsonSpan } from "../core/json-spans.js";
import { recordOrEmpty, stringOrEmpty } from "../core/values.js";
import { keepEnds } from "./head-tail.js";

type Fields = Readonly<Record<string, unknown>>;
export interface NotebookEdit { readonly result: string; readonly via: "exact" | "eol" | "whitespace"; readonly note?: string }
export type MatchText = (current: string, old: string, next: string) => NotebookEdit | string;
interface Layout {
  readonly text: string; readonly cells: readonly Fields[]; readonly list: JsonSpan;
  readonly pretty: boolean; readonly unit: string; readonly eol: string; readonly ascii: boolean; readonly withIds: boolean;
}

const MAX_NOTEBOOK_BYTES = 64 * 1024 * 1024, MAX_OUTPUT_CHARS = 4_000;
const CELL_NAMES: Readonly<Record<string, string>> = { code: "codice", markdown: "markdown", raw: "testo grezzo" };
const WHOLE_CELL: ReadonlySet<unknown> = new Set(["replace", "insert", "delete"]);
const REPEATED = /presente \d+ volte/;

export const CELL_SCHEMA = {
  cell: { type: "string", description: "Solo notebook .ipynb: numero (da 1) o id della cella. Con insert la nuova cella va dopo questa (0 = all'inizio, assente = in fondo)" },
  cell_action: { type: "string", enum: ["replace", "insert", "delete"], description: "Solo notebook: agisce sulla cella intera, senza old_string; new_string e' il nuovo contenuto" },
  cell_type: { type: "string", enum: ["code", "markdown", "raw"], description: "Solo con insert, default code" },
} as const;

export const isNotebook = (path: string): boolean => /\.ipynb$/i.test(path);
export const completeCellEdit = (edit: Fields): boolean => WHOLE_CELL.has(edit["cell_action"]) && (edit["cell_action"] === "delete" || edit["new_string"] != null);
const joined = (value: unknown): string => Array.isArray(value) ? value.map(stringOrEmpty).join("") : stringOrEmpty(value);

function parsed(text: string): Fields | undefined {
  try { return recordOrEmpty(JSON.parse(text.replace(/^\uFEFF/, ""))); } catch { return undefined; }
}

function cellsOf(document: Fields | undefined): readonly Fields[] | undefined {
  return document?.["nbformat"] === 4 && Array.isArray(document["cells"]) ? document["cells"].map(recordOrEmpty) : undefined;
}

function outputText(raw: unknown): string {
  const output = recordOrEmpty(raw), data = recordOrEmpty(output["data"]), kinds = Object.keys(data);
  if (output["output_type"] === "stream") return joined(output["text"]);
  if (output["output_type"] === "error") {
    const trace = Array.isArray(output["traceback"]) ? output["traceback"].map(stringOrEmpty).join("\n") : "";
    return trace || `${stringOrEmpty(output["ename"])}: ${stringOrEmpty(output["evalue"])}`;
  }
  const images = kinds.filter(kind => kind.startsWith("image/")).map(kind => `[immagine ${kind}, ${Math.ceil(joined(data[kind]).length / 1024)} KB]`);
  const words = joined(data["text/plain"] ?? data["text/markdown"] ?? data["text/latex"]);
  return [...images, words].filter(Boolean).join("\n") || `[${kinds.join(", ") || "vuoto"}]`;
}

function cellText(cell: Fields, index: number): string {
  const type = stringOrEmpty(cell["cell_type"]), id = stringOrEmpty(cell["id"]), run = cell["execution_count"];
  const outputs = Array.isArray(cell["outputs"]) ? cell["outputs"].map(output => keepEnds(stripVTControlCharacters(outputText(output)).trimEnd(), MAX_OUTPUT_CHARS)) : [];
  const title = [`cella ${index + 1}`, CELL_NAMES[type] ?? type, id && `id ${id}`, typeof run === "number" && `eseguita [${run}]`].filter(Boolean).join(" · ");
  return [`── ${title}`, joined(cell["source"]), ...(outputs.length ? [`── risultato della cella ${index + 1}`, ...outputs] : [])].join("\n");
}

export function renderNotebook(text: string): string | undefined {
  const document = parsed(text), cells = cellsOf(document);
  if (!document || !cells) return undefined;
  const metadata = recordOrEmpty(document["metadata"]);
  const kernel = stringOrEmpty(recordOrEmpty(metadata["kernelspec"])["display_name"]) || stringOrEmpty(recordOrEmpty(metadata["language_info"])["name"]);
  const title = [`notebook: ${cells.length} ${cells.length === 1 ? "cella" : "celle"}`, kernel, "per modificarne una usa edit_file con cell"].filter(Boolean).join(" · ");
  return [title, ...cells.map(cellText)].join("\n\n");
}

export async function notebookText(path: string, size: number): Promise<string | undefined> {
  return isNotebook(path) && size <= MAX_NOTEBOOK_BYTES ? renderNotebook(await readFile(path, "utf8")) : undefined;
}

function lineLead(text: string, at: number): string {
  return /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", at - 1) + 1, at))![0];
}

function layoutOf(text: string, document: Fields): Layout | undefined {
  const cells = cellsOf(document), root = jsonSpans(text), list = root.fields.get("cells"), first = [...root.fields.values()][0];
  if (!cells || !list || !first) return undefined;
  return {
    text, cells, list, pretty: text.slice(root.start, first.start).includes("\n"), unit: lineLead(text, first.start) || " ", eol: text.includes("\r\n") ? "\r\n" : "\n",
    ascii: !/[\u0080-\uffff]/.test(text.replace(/^\uFEFF/, "")) && /\\u[0-9a-f]{4}/i.test(text), withIds: Number(document["nbformat_minor"]) >= 5,
  };
}

function quoted(layout: Layout, value: string): string {
  const text = JSON.stringify(value);
  return layout.ascii ? text.replace(/[\u0080-\uffff]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`) : text;
}

function block(layout: Layout, [open, close]: readonly [string, string], parts: readonly string[], lead: string): string {
  if (!layout.pretty) return open + parts.join(", ") + close;
  const line = layout.eol + lead;
  return open + line + layout.unit + parts.join("," + line + layout.unit) + line + close;
}

function sourceText(layout: Layout, source: string, lead: string): string {
  const lines = source.match(/[^\n]*\n|[^\n]+/g) ?? [];
  return lines.length ? block(layout, ["[", "]"], lines.map(line => quoted(layout, line)), lead) : "[]";
}

function freshId(cells: readonly Fields[]): string {
  const taken = new Set(cells.map(cell => cell["id"]));
  let id = "";
  do id = randomUUID().slice(0, 8); while (taken.has(id));
  return id;
}

function newCell(layout: Layout, type: string, source: string, lead: string): string {
  const code = type === "code", field = (name: string, value: string): string => `"${name}": ${value}`;
  return block(layout, ["{", "}"], [
    field("cell_type", quoted(layout, type)), ...(code ? [field("execution_count", "null")] : []), ...(layout.withIds ? [field("id", quoted(layout, freshId(layout.cells)))] : []),
    field("metadata", "{}"), ...(code ? [field("outputs", "[]")] : []), field("source", sourceText(layout, source, lead + layout.unit)),
  ], lead);
}

function spliced({ text }: Layout, start: number, end: number, next: string, note: string, via: NotebookEdit["via"] = "exact"): NotebookEdit {
  return { result: text.slice(0, start) + next + text.slice(end), via, note };
}

function withSource(layout: Layout, index: number, source: string, via?: NotebookEdit["via"]): NotebookEdit | string {
  const cell = layout.cells[index]!, span = layout.list.items[index]!.fields.get("source");
  if (!span) return `errore: la cella ${index + 1} non ha un contenuto`;
  const next = typeof cell["source"] === "string" ? quoted(layout, source) : sourceText(layout, source, lineLead(layout.text, span.start));
  const stale = Array.isArray(cell["outputs"]) && cell["outputs"].length > 0;
  return spliced(layout, span.start, span.end, next, `cella ${index + 1}${stale ? ", i risultati salvati sono di prima della modifica" : ""}`, via);
}

function withInserted(layout: Layout, after: number, type: string, source: string): NotebookEdit {
  const { items } = layout.list, note = `nuova cella ${after + 1}`;
  const lead = items[0] ? lineLead(layout.text, items[0].start) : lineLead(layout.text, layout.list.start) + layout.unit;
  const cell = newCell(layout, type, source, lead), gap = layout.pretty ? layout.eol + lead : " ";
  if (!items.length) return spliced(layout, layout.list.start, layout.list.end, block(layout, ["[", "]"], [cell], lineLead(layout.text, layout.list.start)), note);
  const at = after ? items[after - 1]!.end : items[0]!.start;
  return spliced(layout, at, at, after ? `,${gap}${cell}` : `${cell},${gap}`, note);
}

function withoutCell(layout: Layout, index: number): NotebookEdit {
  const { items, start, end } = layout.list, cell = items[index]!, note = `eliminata la cella ${index + 1}`;
  if (items.length === 1) return spliced(layout, start, end, "[]", note);
  return items[index + 1] ? spliced(layout, cell.start, items[index + 1]!.start, "", note) : spliced(layout, items[index - 1]!.end, cell.end, "", note);
}

function cellIndex(cells: readonly Fields[], wanted: string): number {
  const named = cells.findIndex(cell => cell["id"] === wanted), position = Number(wanted);
  return named >= 0 ? named : Number.isInteger(position) && position >= 1 && position <= cells.length ? position - 1 : -1;
}

function matchAnywhere(layout: Layout, old: string, next: string, match: MatchText): NotebookEdit | string {
  const present = layout.cells.map((cell, index) => ({ index, outcome: match(joined(cell["source"]), old, next) }))
    .filter(({ outcome }) => typeof outcome !== "string" || REPEATED.test(outcome));
  if (present.length > 1) return `errore: old_string presente nelle celle ${present.map(({ index }) => index + 1).join(", ")}: indica quale con cell`;
  if (!present.length) return match(layout.text, old, next);
  const { index, outcome } = present[0]!;
  return typeof outcome === "string" ? `cella ${index + 1}: ${outcome}` : withSource(layout, index, outcome.result, outcome.via);
}

function editCells(layout: Layout, edit: Fields, match: MatchText): NotebookEdit | string {
  const wanted = String(edit["cell"] ?? "").trim(), action = edit["cell_action"], old = stringOrEmpty(edit["old_string"]), next = stringOrEmpty(edit["new_string"]);
  const index = cellIndex(layout.cells, wanted), count = layout.cells.length;
  if (wanted && index < 0 && !(action === "insert" && wanted === "0")) return `errore: cella ${wanted} non trovata, il notebook ne ha ${count}`;
  if (action === "insert") {
    const type = String(edit["cell_type"] ?? "code");
    return Object.hasOwn(CELL_NAMES, type) ? withInserted(layout, wanted ? index + 1 : count, type, next) : `errore: tipo di cella sconosciuto: ${type}`;
  }
  if (!wanted) return WHOLE_CELL.has(action) ? "errore: indica la cella con cell" : matchAnywhere(layout, old, next, match);
  if (action === "delete") return withoutCell(layout, index);
  if (action === "replace") return withSource(layout, index, next);
  const outcome = match(joined(layout.cells[index]!["source"]), old, next);
  return typeof outcome === "string" ? `cella ${index + 1}: ${outcome}` : withSource(layout, index, outcome.result, outcome.via);
}

export function editNotebook(text: string, edit: Fields, match: MatchText): NotebookEdit | string {
  const document = parsed(text), layout = document && layoutOf(text, document);
  if (!layout && (edit["cell"] != null || WHOLE_CELL.has(edit["cell_action"]))) return document ? "errore: le celle si modificano solo nei notebook in formato 4" : "errore: il notebook non e' JSON valido: correggilo prima come testo, senza cell";
  const outcome = layout ? editCells(layout, edit, match) : match(text, stringOrEmpty(edit["old_string"]), stringOrEmpty(edit["new_string"]));
  if (typeof outcome === "string" || !document || parsed(outcome.result)) return outcome;
  return "errore: la modifica renderebbe il notebook illeggibile. Per cambiare una cella usa il suo testo come lo mostra read_file, con cell";
}
