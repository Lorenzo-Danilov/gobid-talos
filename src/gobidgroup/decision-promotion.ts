import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Message } from "../core/types.js";
import { sanitizeText } from "../core/text-sanitize.js";
import { withLockSync } from "./file-lock.js";
import type { RoomRecord } from "./room-memory.js";
import { distinctNonEmpty } from "../core/values.js";
import { sanitizedLine, sanitizedQuote, splitSentences, normalizeKey } from "../core/text.js";
import { asciiTerms } from "./ascii-terms.js";
import { joinedTextParts } from "../core/message-text.js";



export interface DecisionEvent {
  readonly type: "decision.made";
  readonly domain: "decisions";
  readonly id: string;
  readonly decision: string;
  readonly reason: string;
  readonly context: string;
  readonly task: string | null;
  readonly subject: string;
  readonly summary: string;
  readonly source: "user" | "assistant";
  readonly createdAt: number;
}

export interface DecisionMatch {
  readonly decision: string;
  readonly reason: string;
  readonly context: string;
  readonly source: "user" | "assistant";
}


interface DecisionPattern {
  readonly re: RegExp;
  readonly kind: "decided" | "fromNow" | "causal" | "willUse" | "chosen";
}

const DECISION_PATTERNS: readonly DecisionPattern[] = [
  { re: /\b(?:abbiamo|ho|si\s*(?:e'|è)|si\s+e)\s+decis[oi]\s+(?:di\s+|che\s+)?(.+)/i, kind: "decided" },
  { re: /\b(?:decid(?:iamo|o)|si\s+decide)\s+(?:di|che)\s+(.+)/i, kind: "decided" },
  { re: /\b(?:da\s+ora(?:\s+in\s+poi)?|d['’]?\s*ora\s+in\s+(?:poi|avanti))[,:]?\s+(.+)/i, kind: "fromNow" },
  { re: /\b(?:useremo|adotteremo|adottiamo|passiamo\s+a|optiamo\s+per)\s+(.+)/i, kind: "willUse" },
  { re: /\b(?:scegliamo|abbiamo\s+scelto|la\s+scelta\s+(?:e'|è)|opt(?:iamo|o))\s+(?:di\s+|per\s+)?(.+)/i, kind: "chosen" },
  { re: /\b(?:we|i|it\s+was)\s+decided\s+(?:to\s+|that\s+)?(.+)/i, kind: "decided" },
  { re: /\b(?:from\s+now\s+on|going\s+forward|henceforth)[,:]?\s+(.+)/i, kind: "fromNow" },
  { re: /\b(?:we['’]?ll|we\s+will|we['’]?re\s+going\s+to|let['’]?s)\s+(?:use|adopt|go\s+with)\s+(.+)/i, kind: "willUse" },
  { re: /\b(?:we\s+chose|the\s+choice\s+is|we['’]?ll\s+go\s+with|we\s+go\s+with)\s+(.+)/i, kind: "chosen" },
];

const CAUSAL_PATTERNS: readonly RegExp[] = [
  /\b(?:la\s+causa\s+(?:era|e'|è)|il\s+problema\s+(?:era|e'|è)|il\s+motivo\s+(?:era|e'|è))\s+(.+?)\s+(?:quindi|perci(?:o'|ò)|dunque|allora|cos(?:i'|ì))\s+(.+)/i,
  /\b(?:the\s+(?:cause|issue|problem|reason)\s+was)\s+(.+?)\s+(?:so|therefore|thus|hence)\s+(.+)/i,
];

const REASON_PATTERNS: readonly RegExp[] = [
  /\b(?:perch(?:e'|é)|poich(?:e'|é)|dato\s+che|visto\s+che|siccome|in\s+quanto)\s+(.+)/i,
  /\b(?:because|since|as|given\s+that)\s+(.+)/i,
];


export function detectDecisions(text: string, source: "user" | "assistant"): readonly DecisionMatch[] {
  const out: DecisionMatch[] = [];
  const seen = new Set<string>();
  for (const sentence of splitSentences(text)) {
    const match = matchDecisionSentence(sentence, source);
    if (!match) continue;
    const key = normalizeKey(match.decision);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(match);
  }
  return out;
}

export function isRecognizedDecision(event: Pick<DecisionEvent, "context" | "source">): boolean {
  return !event.context.trim() || detectDecisions(event.context, event.source).length > 0;
}

function matchDecisionSentence(sentence: string, source: "user" | "assistant"): DecisionMatch | null {
  const s = sentence.trim();
  if (!s || s.length < 6) return null;

  for (const re of CAUSAL_PATTERNS) {
    const m = re.exec(s);
    if (m && m[2]) {
      return {
        decision: cleanDecisionClause(m[2]),
        reason: cleanDecisionClause(m[1] ?? ""),
        context: sanitizedLine(s).slice(0, 280),
        source,
      };
    }
  }

  for (const { re } of DECISION_PATTERNS) {
    const m = re.exec(s);
    if (m && m[1]) {
      const rest = m[1];
      const { decision, reason } = splitReason(rest);
      const d = cleanDecisionClause(decision);
      if (!d || d.length < 2) continue;
      return { decision: d, reason: cleanDecisionClause(reason), context: sanitizedLine(s).slice(0, 280), source };
    }
  }
  return null;
}

function splitReason(clause: string): { decision: string; reason: string } {
  for (const re of REASON_PATTERNS) {
    const m = re.exec(clause);
    if (m && m.index >= 0 && m[1]) {
      return { decision: clause.slice(0, m.index), reason: m[1] };
    }
  }
  return { decision: clause, reason: "" };
}


export function promoteDecisions(
  messages: readonly Message[],
  opts: { task?: string | null; ns?: string; now: number; startNum?: number },
): readonly DecisionEvent[] {
  const events: DecisionEvent[] = [];
  let num = opts.startNum ?? 1;
  const ns = opts.ns ? `${opts.ns}-` : "";
  const seen = new Set<string>();
  for (const m of messages) {
    if (m.role !== "user" && m.role !== "assistant") continue;
    const source: "user" | "assistant" = m.role === "user" ? "user" : "assistant";
    const text = joinedTextParts(m);
    if (!text.trim()) continue;
    for (const match of detectDecisions(text, source)) {
      const key = normalizeKey(match.decision);
      if (seen.has(key)) continue;
      seen.add(key);
      events.push(toDecisionEvent(match, `${ns}D${num}`, opts.task ?? null, opts.now));
      num += 1;
    }
  }
  return events;
}

function toDecisionEvent(match: DecisionMatch, id: string, task: string | null, now: number): DecisionEvent {
  const decision = sanitizedLine(match.decision).slice(0, 240);
  const reason = sanitizedLine(match.reason).slice(0, 240);
  const summary = reason ? `${decision} (perche': ${reason})` : decision;
  return {
    type: "decision.made",
    domain: "decisions",
    id,
    decision,
    reason,
    context: sanitizedLine(match.context).slice(0, 280),
    task,
    subject: decision,
    summary: sanitizedLine(summary).slice(0, 280),
    source: match.source,
    createdAt: now,
  };
}


export function decisionToRoomRecord(ev: DecisionEvent): RoomRecord {
  const terms = decisionTerms(ev);
  const body = `INDICE
1 = decisione
2 = motivazione
3 = contesto
4 = task

DEFINIZIONI
@decision.made[${ev.id}]: domain=decisions
@decision[${ev.id}]: "${sanitizedQuote(ev.decision)}"
@reason[${ev.id}]: "${sanitizedQuote(ev.reason) || "(non espressa)"}"
@context[${ev.id}]: "${sanitizedQuote(ev.context)}"
@task[${ev.id}]: ${ev.task ? sanitizedQuote(ev.task) : "(nessuno)"}
@source[${ev.id}]: ${ev.source}

RELAZIONI
@R: ${ev.id} -> decision.made [ dominio decisions${ev.task ? `, task ${sanitizedQuote(ev.task)}` : ""} ]

OUTPUT: ${sanitizedQuote(ev.summary)}`;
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

function decisionTerms(ev: DecisionEvent): readonly string[] {
  const base = ["decision", "decisione", "decision.made", "decisions"];
  const fromText = decisionTokens(`${ev.decision} ${ev.reason}`).slice(0, 10);
  return [...new Set([...base, ...fromText])].slice(0, 16);
}


export interface DecisionSearchHit {
  readonly event: DecisionEvent;
  readonly score: number;
}

export class DecisionStore {
  private events: DecisionEvent[] = [];

  private constructor(private readonly file: string) {}

  static open(sessionDir: string, storeId: string): DecisionStore {
    const file = join(sessionDir, `${storeId}.decisions.jsonl`);
    const store = new DecisionStore(file);
    store.reloadFromDisk();
    return store;
  }

  count(): number {
    return this.events.length;
  }

  all(): readonly DecisionEvent[] {
    return this.events;
  }

  nextNum(ns?: string): number {
    return withLockSync(this.file, () => {
      this.reloadFromDisk();
      const prefix = `${ns ? `${ns}-` : ""}D`;
      let max = 0;
      for (const event of this.events) {
        if (!event.id.startsWith(prefix)) continue;
        const suffix = event.id.slice(prefix.length);
        if (!/^\d+$/.test(suffix)) continue;
        const value = Number(suffix);
        if (Number.isSafeInteger(value) && value > max) max = value;
      }
      return max + 1;
    });
  }

  append(event: DecisionEvent): boolean {
    return this.appendAll([event]).length === 1;
  }

  appendAll(events: readonly DecisionEvent[]): readonly DecisionEvent[] {
    if (!events.length) return [];
    return withLockSync(this.file, () => {
      this.reloadFromDisk();
      const byId = new Map(this.events.map((event) => [event.id, event]));
      const maxByPrefix = new Map<string, number>();
      for (const event of this.events) updateDecisionMax(maxByPrefix, event.id);
      const written: DecisionEvent[] = [];
      for (const incoming of events) {
        if ([...byId.values()].some((event) => sameDecisionPayload(event, incoming))) continue;
        let event = incoming;
        if (byId.has(event.id)) {
          const parts = decisionIdParts(event.id);
          const prefix = parts?.prefix ?? "";
          let next = (maxByPrefix.get(prefix) ?? 0) + 1;
          while (byId.has(`${prefix}D${next}`)) next += 1;
          event = { ...event, id: `${prefix}D${next}` };
        }
        byId.set(event.id, event);
        updateDecisionMax(maxByPrefix, event.id);
        written.push(event);
      }
      if (!written.length) return written;
      mkdirSync(dirname(this.file), { recursive: true });
      appendFileSync(this.file, written.map((event) => JSON.stringify(event)).join("\n") + "\n", "utf8");
      this.events.push(...written);
      return written;
    });
  }

  private reloadFromDisk(): void {
    this.events = [];
    if (!existsSync(this.file)) return;
    const raw = readFileSync(this.file, "utf8");
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        this.events.push(normalizeDecisionEvent(JSON.parse(line) as Partial<DecisionEvent>));
      } catch {
      }
    }
  }

  byTask(task: string): readonly DecisionEvent[] {
    return this.events.filter((e) => e.task === task);
  }

  search(query: string, limit = 5): readonly DecisionSearchHit[] {
    const qTokens = distinctNonEmpty(decisionTokens(query));
    if (!qTokens.length) {
      return this.events.slice(-limit).reverse().map((event) => ({ event, score: 0 }));
    }
    const n = this.events.length || 1;
    const df = new Map<string, number>();
    const docTokens = this.events.map((e) => {
      const toks = decisionTokens(`${e.decision} ${e.reason} ${e.context}`);
      for (const t of new Set(toks)) df.set(t, (df.get(t) ?? 0) + 1);
      return toks;
    });
    const hits: DecisionSearchHit[] = this.events.map((event, i) => {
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
      .map((e) => `@decision[${e.id}]: "${sanitizedQuote(e.summary)}"${e.task ? ` · task=${sanitizedQuote(e.task)}` : ""}`)
      .join("\n");
    return `INDICE_DECISIONI (dominio decisions, piano di lavoro)
Decisioni promosse automaticamente dalle conversazioni. Richiamabili col tool
"recall" (per query o per id D<n>).

${rows}

OUTPUT: indice decisioni; dettaglio via recall.`;
  }
}

function decisionIdParts(id: string): { prefix: string; value: number } | null {
  const match = /^(.*?)(?:D)(\d+)$/.exec(id);
  if (!match) return null;
  const value = Number(match[2]);
  return Number.isSafeInteger(value) ? { prefix: match[1] ?? "", value } : null;
}

function updateDecisionMax(maxByPrefix: Map<string, number>, id: string): void {
  const parts = decisionIdParts(id);
  if (!parts) return;
  maxByPrefix.set(parts.prefix, Math.max(maxByPrefix.get(parts.prefix) ?? 0, parts.value));
}

function sameDecisionPayload(a: DecisionEvent, b: DecisionEvent): boolean {
  return a.type === b.type && a.domain === b.domain && a.decision === b.decision &&
    a.reason === b.reason && a.context === b.context && a.task === b.task &&
    a.subject === b.subject && a.summary === b.summary && a.source === b.source &&
    a.createdAt === b.createdAt;
}

function normalizeDecisionEvent(raw: Partial<DecisionEvent>): DecisionEvent {
  return {
    type: "decision.made",
    domain: "decisions",
    id: raw.id ?? "D?",
    decision: raw.decision ?? "",
    reason: raw.reason ?? "",
    context: raw.context ?? "",
    task: raw.task ?? null,
    subject: raw.subject ?? raw.decision ?? "",
    summary: raw.summary ?? raw.decision ?? "",
    source: raw.source === "assistant" ? "assistant" : "user",
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : 0,
  };
}

function cleanDecisionClause(s: string): string {
  return sanitizedLine(s)
    .replace(/^[\s,;:]+/, "")
    .replace(/[\s.,;:]+$/, "")
    .replace(/^(?:di|che|to|that)\s+/i, "")
    .trim();
}

const STOP = new Set([
  "the", "and", "for", "this", "that", "with", "from", "into", "you", "are", "use",
  "il", "lo", "la", "le", "gli", "un", "uno", "una", "di", "da", "in", "su",
  "che", "con", "per", "non", "ed", "tra", "fra", "come", "piu", "quindi",
  "abbiamo", "deciso", "decidiamo", "ora", "poi", "usiamo", "useremo",
]);

function decisionTokens(text: string): string[] {
  return asciiTerms(text, STOP);
}
