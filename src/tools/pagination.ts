import { randomUUID } from "node:crypto";
import { ToolOutputStore } from "../core/tool-result-store.js";
import type { ToolContext } from "../core/types.js";
import { keepEnds } from "./head-tail.js";

const PAGE_CHARS = 8_000;
const MAX_STORED = 5_000_000;
const MAX_ENTRIES = 24;

interface Entry {
  readonly text: string;
  readonly label: string;
  readonly pageChars: number;
}

class PageStore {
  private readonly map = new Map<string, Entry>();
  private readonly order: string[] = [];
  private seq = 0;

  store(text: string, label: string, pageChars = PAGE_CHARS): string {
    const id = `pg${(this.seq += 1)}`;
    const capped = text.length > MAX_STORED ? text.slice(0, MAX_STORED)
      + "\n[archivio temporaneo parziale: limite 5 milioni di caratteri; abilita una sessione persistente per il testo integrale]" : text;
    this.map.set(id, { text: capped, label, pageChars });
    this.order.push(id);
    while (this.order.length > MAX_ENTRIES) {
      const old = this.order.shift();
      if (old) this.map.delete(old);
    }
    return id;
  }

  totalPages(id: string): number {
    const e = this.map.get(id);
    return e ? Math.max(1, Math.ceil(e.text.length / e.pageChars)) : 0;
  }

  page(id: string, page: number): string | null {
    const e = this.map.get(id);
    if (!e) return null;
    return pageOf(e.text, e.label, page, id, e.pageChars);
  }
}

const TRAILING_MARKERS = /(?:\n\[[^\]\n]*·\s*pagina\s+\d+\/\d+[^\]\n]*\])+\s*$/;

export function stripPageMarkers(text: string): string {
  let out = String(text ?? "");
  for (let i = 0; i < 8; i += 1) {
    const next = out.replace(TRAILING_MARKERS, "");
    if (next === out) break;
    out = next;
  }
  return out;
}

export function pageOf(text: string, label: string, page: number, id: string, pageChars = PAGE_CHARS): string {
  const clean = stripPageMarkers(text);
  const total = Math.max(1, Math.ceil(clean.length / pageChars));
  const p = Math.min(Math.max(1, Math.floor(page)), total);
  const slice = clean.slice((p - 1) * pageChars, p * pageChars);
  const more = p < total
    ? ` · prossima: output_page id="${id}" page=${p + 1}`
    : " · completo, niente altro da recuperare";
  return `${slice}\n[${label} · pagina ${p}/${total}${more}]`;
}

export const pageStore = new PageStore();

export const WEB_PAGE_CHARS = 20_000;

export function paginateWeb(text: string, url: string, ctx?: ToolContext): string {
  if (text.length <= WEB_PAGE_CHARS) return text;
  const entry = ctx?.sessionDir && ctx.sessionId
    ? ToolOutputStore.open(ctx.sessionDir, ctx.roomStoreId ?? ctx.sessionId).put("page-" + randomUUID(), url, text, undefined, WEB_PAGE_CHARS) : null;
  if (!entry) return pageStore.page(pageStore.store(text, url, WEB_PAGE_CHARS), 1)!;
  return pageOf(text, url, 1, entry.id, WEB_PAGE_CHARS)
    + `\n[testo intero: ${text.length} caratteri · cerca una parola con output_page id="${entry.id}" query="parola"]`;
}

export function paginate(text: string, label = "output", ctx?: ToolContext): string {
  if (text.length <= PAGE_CHARS) return text;
  if (ctx?.sessionDir && ctx.sessionId) {
    const store = ToolOutputStore.open(ctx.sessionDir, ctx.roomStoreId ?? ctx.sessionId);
    const entry = store.put("page-" + randomUUID(), label, text);
    if (entry) return pageOf(text, label, 1, entry.id);
    return text;
  }
  const id = pageStore.store(text, label);
  const total = pageStore.totalPages(id);
  const head = text.slice(0, PAGE_CHARS);
  const partial = text.length > MAX_STORED ? "\n[archivio temporaneo parziale: il testo oltre 5 milioni di caratteri non e' conservato]" : "";
  return partial + `${head}\n[${label} lungo: ${text.length} char, pagina 1/${total} · altro con output_page id="${id}" page=2]`;
}

export function paginateEnds(text: string, label = "output", ctx?: ToolContext): string {
  if (text.length <= PAGE_CHARS) return text;
  const entry = ctx?.sessionDir && ctx.sessionId
    ? ToolOutputStore.open(ctx.sessionDir, ctx.roomStoreId ?? ctx.sessionId).put("page-" + randomUUID(), label, text) : undefined;
  const id = entry?.id ?? pageStore.store(text, label);
  const total = Math.ceil(text.length / PAGE_CHARS);
  return `${keepEnds(text, PAGE_CHARS)}\n[${label} lungo: ${text.length} char, mostrati inizio e fine · parte centrale con output_page id="${id}" page=1..${total}]`;
}

export function isPaginated(output: string): boolean {
  return /output_page id="(?:pg|tr)\d+"/.test(output);
}
