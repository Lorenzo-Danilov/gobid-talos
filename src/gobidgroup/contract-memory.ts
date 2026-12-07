import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Message } from "../core/types.js";
import { sanitizeText } from "../core/text-sanitize.js";
import type { RoomRecord } from "./room-memory.js";



export interface ContractEvent {
  readonly type: "contract.changed";
  readonly domain: "contracts";
  readonly id: string;
  readonly symbol: string;
  readonly before: string;
  readonly after: string;
  readonly kind: ContractChangeKind;
  readonly callsites: readonly string[];
  readonly testsRequired: readonly string[];
  readonly docsToUpdate: readonly string[];
  readonly context: string;
  readonly task: string | null;
  readonly subject: string;
  readonly summary: string;
  readonly source: "user" | "assistant";
  readonly createdAt: number;
}

export type ContractChangeKind =
  | "signature"
  | "rename"
  | "remove"
  | "add"
  | "behavior";

export interface ContractMatch {
  readonly symbol: string;
  readonly before: string;
  readonly after: string;
  readonly kind: ContractChangeKind;
  readonly context: string;
  readonly source: "user" | "assistant";
}


interface ContractPattern {
  readonly re: RegExp;
  readonly kind: ContractChangeKind;
  readonly symbolGroup: number;
  readonly beforeGroup?: number;
  readonly afterGroup?: number;
}

const CONTRACT_PATTERNS: readonly ContractPattern[] = [
  { re: /\brinomin(?:at[oi]|o|iamo|are)\s+(?:la\s+|il\s+|lo\s+)?(?:funzione\s+|metodo\s+|tipo\s+|api\s+)?([A-Za-z_$][\w.$]*)\s+(?:in|->|=>|a)\s+([A-Za-z_$][\w.$]*)/i, kind: "rename", symbolGroup: 1, afterGroup: 2 },
  { re: /\brenam(?:ed|e|ing)\s+([A-Za-z_$][\w.$]*)\s+(?:to|into|->|=>)\s+([A-Za-z_$][\w.$]*)/i, kind: "rename", symbolGroup: 1, afterGroup: 2 },
  { re: /\brimoss[oi]\s+(?:il\s+|lo\s+)?(?:parametro|argomento|campo)\s+([A-Za-z_$][\w.$]*)\s+(?:da|di|dalla?)\s+([A-Za-z_$][\w.$]*)/i, kind: "remove", symbolGroup: 2, beforeGroup: 1 },
  { re: /\bremoved\s+(?:the\s+)?(?:param(?:eter)?|arg(?:ument)?|field)\s+([A-Za-z_$][\w.$]*)\s+from\s+([A-Za-z_$][\w.$]*)/i, kind: "remove", symbolGroup: 2, beforeGroup: 1 },
  { re: /\b(?:rimoss[oi]|removed|delet(?:ed|e))\s+(?:la\s+|il\s+|lo\s+|the\s+)?(?:funzione|metodo|tipo|api|function|method|type)\s+([A-Za-z_$][\w.$]*)/i, kind: "remove", symbolGroup: 1 },
  { re: /\baggiunt[oi]\s+(?:il\s+|lo\s+)?(?:parametro|argomento|campo)\s+([A-Za-z_$][\w.$]*)\s+(?:a|alla?|in)\s+([A-Za-z_$][\w.$]*)/i, kind: "add", symbolGroup: 2, afterGroup: 1 },
  { re: /\badded\s+(?:the\s+)?(?:param(?:eter)?|arg(?:ument)?|field)\s+([A-Za-z_$][\w.$]*)\s+to\s+([A-Za-z_$][\w.$]*)/i, kind: "add", symbolGroup: 2, afterGroup: 1 },
  { re: /\b(?:cambiat[oi]|modificat[oi])\s+(?:la\s+)?(?:firma|signature|interfaccia|api)\s+(?:di|del|della)\s+([A-Za-z_$][\w.$]*)(?:\s+da\s+(.+?)\s+a\s+(.+))?/i, kind: "signature", symbolGroup: 1, beforeGroup: 2, afterGroup: 3 },
  { re: /\b(?:changed|modified|updated)\s+(?:the\s+)?(?:signature|interface|api)\s+of\s+([A-Za-z_$][\w.$]*)(?:\s+from\s+(.+?)\s+to\s+(.+))?/i, kind: "signature", symbolGroup: 1, beforeGroup: 2, afterGroup: 3 },
  { re: /\b([A-Za-z_$][\w.$]*)\s+(?:ora|adesso)\s+(?:accetta|prende|restituisce|ritorna|richiede)\s+(.+)/i, kind: "signature", symbolGroup: 1, afterGroup: 2 },
  { re: /\b(?:cambiat[oi]|modificat[oi])\s+(?:il\s+)?comportamento\s+(?:di|del|della)\s+([A-Za-z_$][\w.$]*)/i, kind: "behavior", symbolGroup: 1 },
  { re: /\b([A-Za-z_$][\w.$]*)\s+now\s+(?:returns|takes|accepts|expects|behaves)\s+(.+)/i, kind: "behavior", symbolGroup: 1, afterGroup: 2 },
];

const CALLSITE_PATTERNS: readonly RegExp[] = [
  /\b(?:chiamat[oi]\s+(?:da|in)|usat[oi]\s+(?:da|in)|impatta(?:no|ti)?)\s+(.+)/i,
  /\b(?:callsite[s]?|call\s*site[s]?|caller[s]?)[^:=\n]*[:=]\s*(.+)/i,
];
const TESTS_PATTERNS: readonly RegExp[] = [
  /\b(?:rieseguire\s+(?:i\s+)?test)\s+(.+)/i,
  /\b(?:test[s]?|tests?\s+required)[^:=\n]*[:=]\s*(.+)/i,
];
const DOCS_PATTERNS: readonly RegExp[] = [
  /\b(?:doc[s]?|documentazione|docs?\s+to\s+update)[^:=\n]*[:=]\s*(.+)/i,
];


export function detectContractChanges(text: string, source: "user" | "assistant"): readonly ContractMatch[] {
  const out: ContractMatch[] = [];
  const seen = new Set<string>();
  for (const sentence of splitSentences(text)) {
    const match = matchSentence(sentence, source);
    if (!match) continue;
    const key = normalizeKey(`${match.symbol} ${match.kind}`);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(match);
  }
  return out;
}

function matchSentence(sentence: string, source: "user" | "assistant"): ContractMatch | null {
  const s = sentence.trim();
  if (!s || s.length < 6) return null;

  for (const p of CONTRACT_PATTERNS) {
    const m = p.re.exec(s);
    if (!m) continue;
    const symbol = cleanSymbol(m[p.symbolGroup] ?? "");
    if (!symbol) continue;
    const before = p.beforeGroup ? cleanClause(m[p.beforeGroup] ?? "") : "";
    const after = p.afterGroup ? cleanClause(m[p.afterGroup] ?? "") : "";
    return {
      symbol,
      before,
      after,
      kind: p.kind,
      context: oneLine(s).slice(0, 280),
      source,
    };
  }
  return null;
}

export function extractImpacts(text: string): { callsites: string[]; testsRequired: string[]; docsToUpdate: string[] } {
  return {
    callsites: extractList(text, CALLSITE_PATTERNS),
    testsRequired: extractList(text, TESTS_PATTERNS),
    docsToUpdate: extractList(text, DOCS_PATTERNS),
  };
}

function extractList(text: string, patterns: readonly RegExp[]): string[] {
  const out: string[] = [];
  for (const sentence of splitSentences(text)) {
    for (const re of patterns) {
      const m = re.exec(sentence.trim());
      if (m && m[1]) {
        for (const item of splitItems(m[1])) {
          const v = cleanClause(item);
          if (v && v.length >= 2 && !out.includes(v)) out.push(v);
        }
        break;
      }
    }
  }
  return out;
}


export function promoteContractChanges(
  messages: readonly Message[],
  opts: { task?: string | null; ns?: string; now: number; startNum?: number },
): readonly ContractEvent[] {
  const events: ContractEvent[] = [];
  let num = opts.startNum ?? 1;
  const ns = opts.ns ? `${opts.ns}-` : "";
  const seen = new Set<string>();
  for (const m of messages) {
    if (m.role !== "user" && m.role !== "assistant") continue;
    const source: "user" | "assistant" = m.role === "user" ? "user" : "assistant";
    const text = plainText(m);
    if (!text.trim()) continue;
    const impacts = extractImpacts(text);
    for (const match of detectContractChanges(text, source)) {
      const key = normalizeKey(`${match.symbol} ${match.kind}`);
      if (seen.has(key)) continue;
      seen.add(key);
      events.push(toEvent(match, impacts, `${ns}CT${num}`, opts.task ?? null, opts.now));
      num += 1;
    }
  }
  return events;
}

function toEvent(
  match: ContractMatch,
  impacts: { callsites: string[]; testsRequired: string[]; docsToUpdate: string[] },
  id: string,
  task: string | null,
  now: number,
): ContractEvent {
  const symbol = oneLine(match.symbol).slice(0, 120);
  const before = oneLine(match.before).slice(0, 200);
  const after = oneLine(match.after).slice(0, 200);
  const summary = buildSummary(symbol, match.kind, before, after, impacts.callsites.length);
  return {
    type: "contract.changed",
    domain: "contracts",
    id,
    symbol,
    before,
    after,
    kind: match.kind,
    callsites: impacts.callsites.slice(0, 24),
    testsRequired: impacts.testsRequired.slice(0, 24),
    docsToUpdate: impacts.docsToUpdate.slice(0, 24),
    context: oneLine(match.context).slice(0, 280),
    task,
    subject: symbol,
    summary,
    source: match.source,
    createdAt: now,
  };
}

function buildSummary(symbol: string, kind: ContractChangeKind, before: string, after: string, nCallsites: number): string {
  const label: Record<ContractChangeKind, string> = {
    signature: "firma",
    rename: "rinomina",
    remove: "rimozione",
    add: "aggiunta",
    behavior: "comportamento",
  };
  const change = before && after ? `${before} -> ${after}` : after || before;
  const head = `${symbol} [${label[kind]}]${change ? `: ${change}` : ""}`;
  const tail = nCallsites ? ` · ${nCallsites} callsite da rivedere` : "";
  return oneLine(`${head}${tail}`).slice(0, 280);
}


export function contractToRoomRecord(ev: ContractEvent): RoomRecord {
  const terms = contractTerms(ev);
  const callsites = ev.callsites.length ? ev.callsites.map((c) => esc(c)).join(", ") : "(nessuno indicato)";
  const tests = ev.testsRequired.length ? ev.testsRequired.map((t) => esc(t)).join(", ") : "(nessuno indicato)";
  const docs = ev.docsToUpdate.length ? ev.docsToUpdate.map((d) => esc(d)).join(", ") : "(nessuna indicata)";
  const body = `INDICE
1 = symbol
2 = before
3 = after
4 = callsite_impattati
5 = test_richiesti
6 = docs_da_aggiornare

DEFINIZIONI
@contract.changed[${ev.id}]: domain=contracts, kind=${ev.kind}
@symbol[${ev.id}]: "${esc(ev.symbol)}"
@before[${ev.id}]: "${esc(ev.before) || "(non espresso)"}"
@after[${ev.id}]: "${esc(ev.after) || "(non espresso)"}"
@callsites[${ev.id}]: ${callsites}
@testsRequired[${ev.id}]: ${tests}
@docsToUpdate[${ev.id}]: ${docs}
@context[${ev.id}]: "${esc(ev.context)}"
@task[${ev.id}]: ${ev.task ? esc(ev.task) : "(nessuno)"}
@source[${ev.id}]: ${ev.source}

RELAZIONI
@R1: ${ev.id} -> contract.changed [ dominio contracts, ${ev.kind}${ev.task ? `, task ${esc(ev.task)}` : ""} ]
${ev.callsites.map((c, i) => `@R2.${i + 1}: ${ev.id} -> ${esc(c)} [ callsite da rivedere ]`).join("\n") || `@R2: ${ev.id} -> nessun_callsite [ verificare manualmente i chiamanti ]`}

OUTPUT: ${esc(ev.summary)}`;
  return {
    room: ev.id,
    level: 0,
    title: ev.summary,
    terms,
    body,
    children: [],
    parent: null,
    createdAt: ev.createdAt,
  };
}

function contractTerms(ev: ContractEvent): readonly string[] {
  const base = ["contract", "contracts", "contract.changed", "callsite", "firma", "signature", ev.kind];
  const fromText = tokenize(`${ev.symbol} ${ev.before} ${ev.after} ${ev.callsites.join(" ")}`).slice(0, 12);
  return [...new Set([...base, ...fromText])].slice(0, 18);
}


export interface ContractSearchHit {
  readonly event: ContractEvent;
  readonly score: number;
}

export class ContractStore {
  private events: ContractEvent[] = [];

  private constructor(private readonly file: string) {}

  static open(sessionDir: string, storeId: string): ContractStore {
    const file = join(sessionDir, `${storeId}.contracts.jsonl`);
    const store = new ContractStore(file);
    if (existsSync(file)) {
      const raw = readFileSync(file, "utf8");
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        try {
          store.events.push(normalizeEvent(JSON.parse(line) as Partial<ContractEvent>));
        } catch {
        }
      }
    }
    return store;
  }

  count(): number {
    return this.events.length;
  }

  all(): readonly ContractEvent[] {
    return this.events;
  }

  nextNum(ns?: string): number {
    const prefix = `${ns ? `${ns}-` : ""}CT`;
    return this.events.filter((e) => e.id.startsWith(prefix)).length + 1;
  }

  append(event: ContractEvent): boolean {
    if (this.events.some((e) => e.id === event.id)) return false;
    this.events.push(event);
    mkdirSync(dirname(this.file), { recursive: true });
    appendFileSync(this.file, JSON.stringify(event) + "\n", "utf8");
    return true;
  }

  appendAll(events: readonly ContractEvent[]): readonly ContractEvent[] {
    const written: ContractEvent[] = [];
    for (const e of events) if (this.append(e)) written.push(e);
    return written;
  }

  byTask(task: string): readonly ContractEvent[] {
    return this.events.filter((e) => e.task === task);
  }

  bySymbol(symbol: string): readonly ContractEvent[] {
    const want = symbol.toLowerCase();
    return this.events.filter((e) => e.symbol.toLowerCase() === want);
  }

  search(query: string, limit = 5): readonly ContractSearchHit[] {
    const qTokens = unique(tokenize(query));
    if (!qTokens.length) {
      return this.events.slice(-limit).reverse().map((event) => ({ event, score: 0 }));
    }
    const n = this.events.length || 1;
    const df = new Map<string, number>();
    const docTokens = this.events.map((e) => {
      const toks = tokenize(`${e.symbol} ${e.before} ${e.after} ${e.callsites.join(" ")} ${e.testsRequired.join(" ")} ${e.docsToUpdate.join(" ")} ${e.context} ${e.kind}`);
      for (const t of new Set(toks)) df.set(t, (df.get(t) ?? 0) + 1);
      return toks;
    });
    const hits: ContractSearchHit[] = this.events.map((event, i) => {
      const toks = docTokens[i] ?? [];
      const tf = new Map<string, number>();
      for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
      let score = 0;
      for (const q of qTokens) {
        const f = tf.get(q) ?? 0;
        if (!f) continue;
        score += (f / (f + 1.2)) * Math.log(1 + n / (df.get(q) ?? 1));
      }
      return { event, score };
    });
    return hits.filter((h) => h.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
  }

  indexBlock(): string {
    if (!this.events.length) return "";
    const rows = this.events
      .map((e) => {
        const cs = e.callsites.length ? ` · callsite=${e.callsites.length}` : "";
        return `@contract[${e.id}]: "${esc(e.summary)}"${e.task ? ` · task=${esc(e.task)}` : ""}${cs}`;
      })
      .join("\n");
    return `INDICE_CONTRATTI (dominio contracts, piano di lavoro)
Cambi di API/firma promossi automaticamente. Richiamabili col tool "recall"
(per query o per id CT<n>) per non dimenticare callsite, test e docs.

${rows}

OUTPUT: indice contratti; dettaglio (callsite/test/docs) via recall.`;
  }
}

function normalizeEvent(raw: Partial<ContractEvent>): ContractEvent {
  const kind = isKind(raw.kind) ? raw.kind : "signature";
  return {
    type: "contract.changed",
    domain: "contracts",
    id: raw.id ?? "CT?",
    symbol: raw.symbol ?? "",
    before: raw.before ?? "",
    after: raw.after ?? "",
    kind,
    callsites: Array.isArray(raw.callsites) ? raw.callsites.map(String) : [],
    testsRequired: Array.isArray(raw.testsRequired) ? raw.testsRequired.map(String) : [],
    docsToUpdate: Array.isArray(raw.docsToUpdate) ? raw.docsToUpdate.map(String) : [],
    context: raw.context ?? "",
    task: raw.task ?? null,
    subject: raw.subject ?? raw.symbol ?? "",
    summary: raw.summary ?? raw.symbol ?? "",
    source: raw.source === "assistant" ? "assistant" : "user",
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : 0,
  };
}

function isKind(v: unknown): v is ContractChangeKind {
  return v === "signature" || v === "rename" || v === "remove" || v === "add" || v === "behavior";
}


function plainText(message: Message): string {
  return message.content
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join("\n");
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?\n])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function splitItems(s: string): string[] {
  return oneLine(s)
    .replace(/[.;]+$/, "")
    .split(/\s*,\s*|\s+e\s+|\s+and\s+|\s*;\s*/i)
    .map((x) => x.trim())
    .filter(Boolean);
}

function cleanSymbol(s: string): string {
  return oneLine(s)
    .replace(/[`'"()]/g, "")
    .replace(/^[^A-Za-z_$]+/, "")
    .replace(/[^A-Za-z0-9_$]+$/, "")
    .trim();
}

function cleanClause(s: string): string {
  return oneLine(s)
    .replace(/^[\s,;:]+/, "")
    .replace(/[\s.,;:]+$/, "")
    .replace(/[`]/g, "")
    .trim();
}

function normalizeKey(s: string): string {
  return oneLine(s).toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
}

function tokenize(s: string): string[] {
  return (s.toLowerCase().match(/[a-z0-9_./-]{2,}/g) ?? []).filter((t) => !STOP.has(t));
}

const STOP = new Set([
  "the", "and", "for", "this", "that", "with", "from", "into", "you", "are", "use", "now", "to",
  "il", "lo", "la", "le", "gli", "un", "uno", "una", "di", "da", "in", "su",
  "che", "con", "per", "non", "ed", "tra", "fra", "come", "piu", "ora", "adesso",
  "cambiato", "modificato", "rinominato", "rimosso", "aggiunto",
]);

function unique(values: readonly string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function oneLine(value: string): string {
  return sanitizeText(value).replace(/\s+/g, " ").trim();
}

function esc(value: string): string {
  return oneLine(value).replace(/"/g, "'");
}
