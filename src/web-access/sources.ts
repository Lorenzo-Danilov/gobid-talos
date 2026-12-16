import type { ModelTurn } from "../core/types.js";
import { isRecord } from "../core/values.js";

export interface WebSource {
  readonly title: string;
  readonly url: string;
}

export interface WebSearchTrace {
  readonly queries: readonly string[];
  readonly cited: readonly WebSource[];
  readonly found: readonly WebSource[];
}

type Block = Readonly<Record<string, unknown>>;

const text = (value: unknown): string => typeof value === "string" ? value.trim() : "";

function webUrl(value: unknown): string {
  const url = text(value);
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    for (const key of [...parsed.searchParams.keys()]) if (key.startsWith("utm_")) parsed.searchParams.delete(key);
    return parsed.href;
  } catch {
    return "";
  }
}

export function titleFromUrl(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

class TraceBuilder {
  private readonly queries: string[] = [];
  private readonly cited: WebSource[] = [];
  private readonly found: WebSource[] = [];

  query(value: unknown): void {
    const query = text(value);
    if (query && !this.queries.includes(query)) this.queries.push(query);
  }

  source(kind: "cited" | "found", rawUrl: unknown, rawTitle: unknown): void {
    const url = webUrl(rawUrl);
    if (!url) return;
    const list = kind === "cited" ? this.cited : this.found;
    if (list.some(item => item.url === url)) return;
    list.push({ url, title: text(rawTitle) || titleFromUrl(url) });
  }

  build(): WebSearchTrace {
    return { queries: [...this.queries], cited: [...this.cited], found: this.found.filter(item => !this.cited.some(cited => cited.url === item.url)) };
  }
}

function anthropicTrace(blocks: readonly Block[], trace: TraceBuilder): void {
  for (const block of blocks) {
    if (block["type"] === "server_tool_use" && block["name"] === "web_search" && isRecord(block["input"])) trace.query(block["input"]["query"]);
    if (block["type"] === "web_search_tool_result" && Array.isArray(block["content"]))
      for (const result of block["content"]) if (isRecord(result)) trace.source("found", result["url"], result["title"]);
    if (block["type"] === "text" && Array.isArray(block["citations"]))
      for (const citation of block["citations"]) if (isRecord(citation)) trace.source("cited", citation["url"], citation["title"]);
  }
}

function responsesTrace(items: readonly Block[], trace: TraceBuilder): void {
  for (const item of items) {
    if (item["type"] === "web_search_call" && isRecord(item["action"])) {
      const action = item["action"];
      trace.query(action["query"]);
      if (Array.isArray(action["queries"])) for (const query of action["queries"]) trace.query(query);
      if (Array.isArray(action["sources"]))
        for (const source of action["sources"]) if (isRecord(source)) trace.source("found", source["url"], source["title"] ?? source["display_name"]);
    }
    if (item["type"] === "message" && Array.isArray(item["content"]))
      for (const part of item["content"]) {
        if (!isRecord(part) || !Array.isArray(part["annotations"])) continue;
        for (const annotation of part["annotations"]) {
          if (!isRecord(annotation) || annotation["type"] !== "url_citation") continue;
          const nested = isRecord(annotation["url_citation"]) ? annotation["url_citation"] : annotation;
          trace.source("cited", nested["url"], nested["title"]);
        }
      }
  }
}

function geminiTrace(grounding: Readonly<Record<string, unknown>>, trace: TraceBuilder): void {
  if (Array.isArray(grounding["webSearchQueries"])) for (const query of grounding["webSearchQueries"]) trace.query(query);
  const chunks = Array.isArray(grounding["groundingChunks"]) ? grounding["groundingChunks"] : [];
  const cited = new Set<number>();
  if (Array.isArray(grounding["groundingSupports"]))
    for (const support of grounding["groundingSupports"])
      if (isRecord(support) && Array.isArray(support["groundingChunkIndices"]))
        for (const index of support["groundingChunkIndices"]) if (Number.isInteger(index)) cited.add(Number(index));
  chunks.forEach((chunk, index) => {
    const web = isRecord(chunk) && isRecord(chunk["web"]) ? chunk["web"] : undefined;
    if (web) trace.source(cited.has(index) ? "cited" : "found", web["uri"], web["title"]);
  });
}

export function webSearchTrace(turn: Pick<ModelTurn, "nativeContent" | "webSearchRaw">): WebSearchTrace {
  const trace = new TraceBuilder(), native = turn.nativeContent, raw = turn.webSearchRaw;
  if (raw?.format === "responses") responsesTrace(raw.items, trace);
  else if (raw?.format === "gemini") geminiTrace(raw.grounding, trace);
  else if (native?.format === "anthropic") anthropicTrace(native.blocks, trace);
  else if (native?.format === "responses") responsesTrace(native.blocks, trace);
  return trace.build();
}

export function formatWebSearchAnswer(answer: string, trace: WebSearchTrace, model: string, maxSources = 10): string {
  const sources = [...trace.cited, ...trace.found].slice(0, maxSources);
  const lines = [answer.trim() || "Nessuna risposta dal modello."];
  if (sources.length) lines.push("", "Fonti:", ...sources.map((source, index) => `${index + 1}. ${source.title} - ${source.url}`));
  else lines.push("", "Fonti: il provider non ha restituito link; verifica con web_fetch prima di citarle.");
  if (trace.queries.length) lines.push("", `Ricerche: ${trace.queries.join(" · ")}`);
  lines.push(`Modello: ${model}`);
  return lines.join("\n");
}
