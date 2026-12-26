import { isVisual, visualKey, type VisualMode } from "./vim-visual.js";

export interface VimKey { readonly name?: string; readonly text?: string }
interface Snapshot { readonly text: string; readonly cursor: number }
interface Find { readonly kind: string; readonly char: string }
interface Change { readonly keys: string; readonly inserted?: string }
interface Insertion extends Snapshot { readonly keys: string; readonly undo: Snapshot }
export interface VimState {
  readonly mode: "insert" | "normal" | VisualMode;
  readonly anchor?: number;
  readonly pending: string;
  readonly register: string;
  readonly undo: readonly Snapshot[];
  readonly redo: readonly Snapshot[];
  readonly find?: Find;
  readonly insertion?: Insertion;
  readonly last?: Change;
}
export interface VimResult { readonly state: VimState; readonly text: string; readonly cursor: number; readonly history?: "up" | "down"; readonly passThrough?: boolean }
interface Motion { readonly to: number; readonly inclusive?: boolean }
interface Command { readonly count: number; readonly counted: boolean; readonly operator?: string; readonly key: string; readonly argument: string }

export const VIM_START: VimState = { mode: "insert", pending: "", register: "", undo: [], redo: [] };
const MAX_UNDO = 100, MAX_COUNT = 1000;
const PAIRS: Readonly<Record<string, readonly [string, string]>> = { "(": ["(", ")"], ")": ["(", ")"], b: ["(", ")"], "[": ["[", "]"], "]": ["[", "]"], "{": ["{", "}"], "}": ["{", "}"], B: ["{", "}"], "<": ["<", ">"], ">": ["<", ">"] };
const REVERSED: Readonly<Record<string, string>> = { f: "F", F: "f", t: "T", T: "t" };
const NEEDS_ARGUMENT = new Set(["f", "F", "t", "T", "r", "g"]);

const kindOf = (char: string | undefined, big: boolean): number => !char || /\s/.test(char) ? 0 : big || /[\p{L}\p{N}_]/u.test(char) ? 1 : 2;
const lastCursor = (text: string): number => Math.max(0, text.length - 1);
const times = <T>(count: number, start: T, step: (value: T) => T): T => { let value = start; for (let index = 0; index < count; index++) value = step(value); return value; };

function nextWord(text: string, at: number, big: boolean): number {
  const kind = kindOf(text[at], big);
  let index = at;
  while (index < text.length && kind && kindOf(text[index], big) === kind) index++;
  while (index < text.length && !kindOf(text[index], big)) index++;
  return index;
}
function previousWord(text: string, at: number, big: boolean): number {
  let index = at;
  while (index > 0 && !kindOf(text[index - 1], big)) index--;
  const kind = kindOf(text[index - 1], big);
  while (index > 0 && kindOf(text[index - 1], big) === kind) index--;
  return index;
}
function wordEnd(text: string, at: number, big: boolean): number {
  let index = at + 1;
  while (index < text.length && !kindOf(text[index], big)) index++;
  const kind = kindOf(text[index], big);
  while (index + 1 < text.length && kindOf(text[index + 1], big) === kind) index++;
  return Math.min(index, lastCursor(text));
}

function findChar(text: string, at: number, find: Find, count: number, repeated: boolean): Motion | undefined {
  const forward = find.kind === "f" || find.kind === "t", until = find.kind === "t" || find.kind === "T", step = forward ? 1 : -1;
  let index = at + (repeated && until ? step : 0);
  for (let found = 0; found < count; found++) {
    index = forward ? text.indexOf(find.char, index + 1) : index > 0 ? text.lastIndexOf(find.char, index - 1) : -1;
    if (index < 0) return undefined;
  }
  return { to: until ? index - step : index, inclusive: forward };
}

export function motion(state: VimState, text: string, cursor: number, command: Command): Motion | undefined {
  const { key, count, argument } = command, big = key !== key.toLowerCase();
  switch (key) {
    case "h": return { to: Math.max(0, cursor - count) };
    case "l": case " ": return { to: Math.min(text.length, cursor + count) };
    case "0": return { to: 0 };
    case "^": return { to: Math.max(0, text.search(/\S/)) };
    case "$": case "G": return { to: text.length };
    case "g": return argument === "g" ? { to: 0 } : undefined;
    case "w": case "W": return { to: times(count, cursor, at => nextWord(text, at, big)) };
    case "b": case "B": return { to: times(count, cursor, at => previousWord(text, at, big)) };
    case "e": case "E": return { to: times(count, cursor, at => wordEnd(text, at, big)), inclusive: true };
    case "f": case "F": case "t": case "T": return findChar(text, cursor, { kind: key, char: argument }, count, false);
    case ";": return state.find && findChar(text, cursor, state.find, count, true);
    case ",": return state.find && findChar(text, cursor, { ...state.find, kind: REVERSED[state.find.kind]! }, count, true);
    default: return undefined;
  }
}

export function textObject(text: string, cursor: number, around: boolean, object: string): readonly [number, number] | undefined {
  if (object === "w" || object === "W") {
    const big = object === "W", kind = kindOf(text[cursor], big);
    let start = cursor, end = cursor;
    while (start > 0 && kindOf(text[start - 1], big) === kind) start--;
    while (end < text.length && kindOf(text[end], big) === kind) end++;
    if (!around) return [start, end];
    const after = end;
    while (end < text.length && !kindOf(text[end], big)) end++;
    if (end === after) while (start > 0 && !kindOf(text[start - 1], big)) start--;
    return [start, end];
  }
  if (["\"", "'", "`"].includes(object)) {
    const marks = [...text].length === text.length ? [...text.matchAll(new RegExp(object, "g"))].map(match => match.index) : [];
    for (let index = 0; index + 1 < marks.length; index += 2) if (marks[index + 1]! >= cursor) return around ? [marks[index]!, marks[index + 1]! + 1] : [marks[index]! + 1, marks[index + 1]!];
    return undefined;
  }
  const pair = PAIRS[object];
  if (!pair) return undefined;
  let start = cursor, depth = 0;
  for (; start >= 0; start--) { if (text[start] === pair[1] && start !== cursor) depth++; else if (text[start] === pair[0] && depth-- === 0) break; }
  if (start < 0) return undefined;
  let end = start + 1;
  for (depth = 0; end < text.length; end++) { if (text[end] === pair[0]) depth++; else if (text[end] === pair[1] && depth-- === 0) break; }
  if (end >= text.length) return undefined;
  return around ? [start, end + 1] : [start + 1, end];
}

export function parseCommand(keys: string): Command | "incomplete" {
  const [, first, operator, second, rest = ""] = /^([1-9]\d*)?(?:([dcy])([1-9]\d*)?)?([^]*)$/.exec(keys)!;
  const key = rest[0] ?? "", argument = rest.slice(1);
  if (!key || !argument && (NEEDS_ARGUMENT.has(key) && !(operator && key === "r") || operator && (key === "i" || key === "a"))) return "incomplete";
  return { count: Math.min(MAX_COUNT, Number(first ?? 1) * Number(second ?? 1)), counted: Boolean(first ?? second), ...(operator ? { operator } : {}), key, argument };
}

function range(state: VimState, text: string, cursor: number, command: Command): readonly [number, number] | undefined {
  if (command.key === command.operator) return [0, text.length];
  if (command.argument && (command.key === "i" || command.key === "a")) return textObject(text, cursor, command.key === "a", command.argument);
  const changesWord = command.operator === "c" && /^[wW]$/.test(command.key) && kindOf(text[cursor], false) > 0;
  const target = motion(state, text, cursor, changesWord ? { ...command, key: command.key === "w" ? "e" : "E" } : command);
  if (!target) return undefined;
  const from = changesWord && command.count === 1 && kindOf(text[cursor + 1], command.key === "W") !== kindOf(text[cursor], command.key === "W") ? { to: cursor, inclusive: true } : target;
  return [Math.min(cursor, from.to), Math.min(text.length, Math.max(cursor, from.to) + (from.inclusive && from.to >= cursor ? 1 : 0))];
}

export const changed = (state: VimState, before: Snapshot, keys: string): VimState => ({ ...state, undo: [...state.undo, before].slice(-MAX_UNDO), redo: [], last: { keys } });
export const insertAt = (state: VimState, before: Snapshot, text: string, cursor: number, keys: string): VimResult => ({ state: { ...state, mode: "insert", insertion: { text, cursor, keys, undo: before } }, text, cursor });

function operate(state: VimState, text: string, cursor: number, command: Command, keys: string): VimResult {
  const span = range(state, text, cursor, command), before = { text, cursor };
  if (!span) return { state, text, cursor };
  const [start, end] = span, next = { ...state, register: text.slice(start, end) || state.register };
  if (command.operator === "y") return { state: next, text, cursor: Math.min(start, lastCursor(text)) };
  const rest = text.slice(0, start) + text.slice(end);
  if (command.operator === "c") return insertAt(next, before, rest, start, keys);
  return rest === text ? { state, text, cursor } : { state: changed(next, before, keys), text: rest, cursor: Math.min(start, lastCursor(rest)) };
}

function restore(state: VimState, text: string, cursor: number, from: "undo" | "redo"): VimResult {
  const to = from === "undo" ? "redo" : "undo", target = state[from].at(-1);
  return target ? { state: { ...state, [from]: state[from].slice(0, -1), [to]: [...state[to], { text, cursor }] }, text: target.text, cursor: Math.min(target.cursor, lastCursor(target.text)) } : { state, text, cursor };
}

function repeat(state: VimState, text: string, cursor: number): VimResult {
  const { last } = state;
  if (!last) return { state, text, cursor };
  const result = run(state, text, cursor, last.keys);
  if (result.state.mode !== "insert") return result;
  const typed = result.text.slice(0, result.cursor) + (last.inserted ?? "") + result.text.slice(result.cursor);
  return leaveInsert(result.state, typed, result.cursor + (last.inserted ?? "").length);
}

const ALIASES: Readonly<Record<string, string>> = { x: "dl", X: "dh", D: "d$", C: "c$", s: "cl", S: "cc", Y: "yy" };

function run(state: VimState, text: string, cursor: number, keys: string): VimResult {
  const parsed = parseCommand(keys);
  if (parsed === "incomplete") return { state: { ...state, pending: keys }, text, cursor };
  const idle = { ...state, pending: "" }, before = { text, cursor }, alias = parsed.operator ? undefined : ALIASES[parsed.key];
  if (alias) return operate(idle, text, cursor, { ...(parseCommand(alias) as Command), count: parsed.count }, keys);
  if (parsed.operator) return operate(idle, text, cursor, parsed, keys);
  switch (parsed.key) {
    case "i": return insertAt(idle, before, text, cursor, keys);
    case "a": return insertAt(idle, before, text, Math.min(text.length, cursor + 1), keys);
    case "I": return insertAt(idle, before, text, Math.max(0, text.search(/\S/)), keys);
    case "A": return insertAt(idle, before, text, text.length, keys);
    case "j": case "k": return { state: idle, text, cursor, history: parsed.key === "k" ? "up" : "down" };
    case "u": return restore(idle, text, cursor, "undo");
    case "U": return restore(idle, text, cursor, "redo");
    case ".": return repeat(idle, text, cursor);
    case "p": case "P": {
      if (!state.register) return { state: idle, text, cursor };
      const at = Math.min(text.length, cursor + (parsed.key === "p" && text ? 1 : 0)), pasted = state.register.repeat(parsed.count);
      return { state: changed(idle, before, keys), text: text.slice(0, at) + pasted + text.slice(at), cursor: at + pasted.length - 1 };
    }
    case "r": return cursor + parsed.count > text.length ? { state: idle, text, cursor }
      : { state: changed(idle, before, keys), text: text.slice(0, cursor) + parsed.argument.repeat(parsed.count) + text.slice(cursor + parsed.count), cursor: cursor + parsed.count - 1 };
    case "~": {
      const end = Math.min(text.length, cursor + parsed.count), swapped = [...text.slice(cursor, end)].map(char => char === char.toLowerCase() ? char.toUpperCase() : char.toLowerCase()).join("");
      const next = text.slice(0, cursor) + swapped + text.slice(end);
      return { state: changed(idle, before, keys), text: next, cursor: Math.min(cursor + swapped.length, lastCursor(next)) };
    }
    default: {
      const target = motion(idle, text, cursor, parsed), found = REVERSED[parsed.key] ? { find: { kind: parsed.key, char: parsed.argument } } : {};
      return { state: { ...idle, ...found }, text, cursor: target ? Math.min(target.to, lastCursor(text)) : cursor };
    }
  }
}

function leaveInsert(state: VimState, text: string, cursor: number): VimResult {
  const { insertion, ...rest } = state, back = Math.max(0, Math.min(cursor, text.length) - 1);
  const normal: VimState = { ...rest, mode: "normal", pending: "" };
  if (!insertion || text === insertion.undo.text) return { state: normal, text, cursor: back };
  const head = insertion.text.slice(0, insertion.cursor), tail = insertion.text.slice(insertion.cursor);
  const inserted = text.length >= insertion.text.length && text.startsWith(head) && text.endsWith(tail) ? text.slice(head.length, text.length - tail.length) : undefined;
  return { state: { ...changed(normal, insertion.undo, insertion.keys), last: { keys: insertion.keys, ...(inserted === undefined ? {} : { inserted }) } }, text, cursor: back };
}

export function vimKey(state: VimState, text: string, cursor: number, key: VimKey): VimResult | undefined {
  if (isVisual(state.mode)) return visualKey(state, text, cursor, key);
  if (state.mode === "insert") return key.name === "escape" ? leaveInsert(state, text, cursor) : undefined;
  if (key.name === "escape") return state.pending ? { state: { ...state, pending: "" }, text, cursor } : undefined;
  const typed = key.name === "backspace" ? "h" : key.text;
  if (!typed) return undefined;
  if (!text && !state.pending && (typed === "/" || typed === "!" || typed === "@")) return { state: { ...state, mode: "insert" }, text, cursor, passThrough: true };
  if (!state.pending && text && (typed === "v" || typed === "V")) return { state: { ...state, mode: typed === "v" ? "visual" : "visual-line", anchor: Math.min(cursor, text.length - 1) }, text, cursor: Math.min(cursor, text.length - 1) };
  return run(state, text, Math.min(cursor, text.length), state.pending + typed);
}

export function vimSubmitted(state: VimState): VimState {
  return { ...VIM_START, register: state.register, ...(state.last ? { last: state.last } : {}), ...(state.find ? { find: state.find } : {}) };
}
