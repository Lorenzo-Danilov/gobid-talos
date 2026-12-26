import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Message } from "./types.js";


export interface AnchoredNote {
  readonly index: number;
  readonly text: string;
  readonly mark: string;
}

const anchorable = (message: Message | undefined): boolean => message?.role === "user" || message?.role === "tool";
const closedReply = (message: Message | undefined): boolean => message?.role === "assistant" && message.content.length > 0
  && message.content.every(part => part.type === "text");
const CONTEXT_OPENING = "[TALOS_TURN_CONTEXT]";

function messageFingerprint(message: Message | undefined): string {
  if (!message) return "";
  const parts = message.content.map((part) => part.type === "text" ? `t:${part.text.length}:${part.text.slice(0, 80)}`
    : part.type === "tool_result" ? `r:${part.callId}` : part.type === "tool_call" ? `c:${part.id}` : part.type);
  return `${message.role}|${message.content.length}|${parts.join("|")}`;
}

export interface AnchorState {
  readonly notes: readonly AnchoredNote[];
  readonly sent: readonly string[];
  readonly length: number;
}

function validState(value: unknown): value is AnchorState {
  const state = value as AnchorState | null;
  return Boolean(state) && Array.isArray(state!.notes) && Array.isArray(state!.sent) && Number.isSafeInteger(state!.length)
    && state!.notes.every(note => Number.isSafeInteger(note?.index) && typeof note.text === "string" && typeof note.mark === "string")
    && state!.sent.every(block => typeof block === "string");
}

const lineKey = (line: string): string => /^(@[\w-]+\[[^\]]*\]):/.exec(line)?.[1] ?? line;
const lineFamily = (line: string): string => /^(@[\w-]+)\[[^\]]*\]:/.exec(line)?.[1] ?? "";

const SECTION = /^\[[A-Z_]+\]$/;

function sections(text: string): { readonly header: string; readonly lines: readonly string[] }[] | undefined {
  const lines = text.split("\n");
  if (!SECTION.test(lines[0] ?? "")) return undefined;
  const result: { header: string; lines: string[] }[] = [];
  for (const line of lines) {
    if (SECTION.test(line)) result.push({ header: line, lines: [] });
    else if (!/^\[\/[A-Z_]+\]$/.test(line) && line.trim()) result.at(-1)!.lines.push(line);
  }
  return result;
}

export function blockDelta(previous: string, next: string): string | undefined {
  const before = sections(previous), after = sections(next);
  if (!before || !after || before.length !== after.length || before.some((section, index) => section.header !== after[index]!.header)) return undefined;
  const parts: string[] = [];
  for (const [index, section] of after.entries()) {
    const old = before[index]!.lines;
    const keys = new Set(section.lines.map(lineKey));
    const families = new Set(section.lines.map(lineFamily).filter(Boolean));
    if (old.some(line => !keys.has(lineKey(line)) && !families.has(lineFamily(line)))) return undefined;
    const known = new Set(old);
    const changed = section.lines.filter(line => !known.has(line));
    if (changed.length) parts.push([section.header, ...changed].join("\n"));
  }
  return parts.join("\n");
}

const DELTA_NOTE = "Questi blocchi aggiornano quelli con lo stesso nome nelle note precedenti: una riga @chiave[...] sostituisce quella con la stessa chiave, le righe non ripetute restano valide.";

function compactUpdate(previous: readonly string[], fresh: readonly string[]): string[] {
  return fresh.map(block => {
    const header = block.split("\n")[0];
    const earlier = previous.find(candidate => candidate.split("\n")[0] === header);
    return earlier ? blockDelta(earlier, block) ?? block : block;
  });
}

export class TurnContextAnchors {
  private notes: AnchoredNote[] = [];
  private sent: readonly string[] = [];
  private length = 0;

  constructor(initial?: AnchorState, private readonly persist?: (state: AnchorState) => void) {
    if (initial && validState(initial)) {
      this.notes = initial.notes.map(note => ({ ...note }));
      this.sent = [...initial.sent];
      this.length = initial.length;
    }
  }

  state(): AnchorState {
    return { notes: this.notes.map(note => ({ ...note })), sent: [...this.sent], length: this.length };
  }

  reset(): void {
    this.notes = [];
    this.sent = [];
    this.length = 0;
  }

  place(messages: readonly Message[], blocks: readonly string[], notice = ""): readonly Message[] | null {
    const last = messages.length - 1;
    const tail = messages[last];
    const wanted = blocks.filter(Boolean);
    if (messages.length < this.length || this.notes.some((note) => messageFingerprint(messages[note.index]) !== note.mark)) this.reset();
    const opened = this.notes.some(note => note.text.startsWith(CONTEXT_OPENING));
    const fresh = opened ? wanted.filter((block) => !this.sent.includes(block)) : wanted;
    const texts: string[] = [];
    if (fresh.length) texts.push(opened
      ? `[TALOS_CONTEXT_UPDATE]\n${this.notes.some(note => note.text.includes(DELTA_NOTE)) ? "" : `${DELTA_NOTE}\n\n`}`
        + `${compactUpdate(this.sent, fresh).join("\n\n")}\n[/TALOS_CONTEXT_UPDATE]`
      : `${CONTEXT_OPENING}\n${wanted.join("\n\n")}\n[/TALOS_TURN_CONTEXT]`);
    if (notice.trim()) {
      const text = `[TALOS_NOTICE]\n${notice.trim()}\n[/TALOS_NOTICE]`;
      const previous = this.notes.at(-1);
      if (previous?.text !== text || (previous.index !== last && !anchorable(tail))) texts.push(text);
    }
    if (texts.length && !anchorable(tail) && !closedReply(tail)) return null;
    this.notes.push(...texts.map(text => ({ index: last, mark: messageFingerprint(tail), text })));
    this.sent = wanted;
    this.length = messages.length;
    if (this.notes.length) this.persist?.(this.state());
    const placed = new Map<number, { readonly type: "text"; readonly text: string }[]>();
    for (const { index, text } of this.notes) {
      const row = placed.get(index) ?? [];
      row.push({ type: "text", text });
      placed.set(index, row);
    }
    return messages.flatMap((message, index): readonly Message[] => {
      const extra = placed.get(index);
      if (!extra) return [message];
      return anchorable(message) ? [{ ...message, content: [...message.content, ...extra] }] : [message, { role: "user" as const, content: extra }];
    });
  }
}

export function anchorStatePath(session: object): string | undefined {
  const stored = session as { readonly id?: unknown; readonly directory?: unknown };
  return typeof stored.id === "string" && typeof stored.directory === "string" && /^[\w.-]+$/.test(stored.id)
    ? join(stored.directory, `${stored.id}.anchors.json`) : undefined;
}

function readAnchorState(path: string): AnchorState | undefined {
  try {
    if (!existsSync(path)) return undefined;
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return validState(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function writeAnchorState(path: string, state: AnchorState): void {
  try {
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(state), "utf8");
    renameSync(temporary, path);
  } catch {
  }
}

const bySession = new WeakMap<object, TurnContextAnchors>();
export function turnContextAnchorsFor(session: object): TurnContextAnchors {
  let anchors = bySession.get(session);
  if (!anchors) {
    const path = anchorStatePath(session);
    anchors = path ? new TurnContextAnchors(readAnchorState(path), state => writeAnchorState(path, state)) : new TurnContextAnchors();
    bySession.set(session, anchors);
  }
  return anchors;
}

export function anchoredTurnContext(providerId: string, env: NodeJS.ProcessEnv): boolean {
  if (/^(0|off|false)$/i.test(env["TALOS_TURN_CONTEXT_ANCHORED"] ?? "")) return false;
  return providerId === "anthropic" || providerId === "claude-code";
}
