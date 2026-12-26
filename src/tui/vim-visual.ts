import { changed, insertAt, motion, parseCommand, textObject, type VimKey, type VimResult, type VimState } from "./vim-keys.js";

export type VisualMode = "visual" | "visual-line";
export const isVisual = (mode: string | undefined): mode is VisualMode => mode === "visual" || mode === "visual-line";

const ARROWS: Readonly<Record<string, string>> = { left: "h", right: "l", up: "k", down: "j", home: "0", end: "$" };
const LINE_OPERATORS: Readonly<Record<string, string>> = { X: "d", D: "d", Y: "y", C: "c", S: "c", R: "c" };
const OPERATORS = new Set(["d", "x", "y", "c", "s", "~", "u", "U", "p", "P", "J"]);

export const visualArrow = (mode: string | undefined, name: string | undefined): string | undefined => isVisual(mode) && name ? ARROWS[name] : undefined;

export function visualSpan(state: Pick<VimState, "mode" | "anchor">, text: string, cursor: number, lines = state.mode === "visual-line"): readonly [number, number] {
  const last = Math.max(0, text.length - 1), anchor = Math.min(state.anchor ?? cursor, last), at = Math.min(cursor, last);
  const start = Math.min(anchor, at), end = Math.min(text.length, Math.max(anchor, at) + 1);
  if (!lines) return [start, end];
  const close = text.indexOf("\n", end - 1);
  return [text.lastIndexOf("\n", start - 1) + 1, close < 0 ? text.length : close + 1];
}

export function highlightVisual(row: string, start: number, span: readonly [number, number]): string {
  const from = Math.max(0, span[0] - start), to = Math.min(row.length, span[1] - start);
  if (!row) return span[0] <= start && start < span[1] ? "\x1b[7m \x1b[27m" : "";
  return to <= from ? row : row.slice(0, from) + "\x1b[7m" + row.slice(from, to) + "\x1b[27m" + row.slice(to);
}

function byLine(text: string, cursor: number, step: number): number {
  let start = text.lastIndexOf("\n", cursor - 1) + 1, at = cursor;
  const column = cursor - start;
  for (let moved = 0; moved < Math.abs(step); moved++) {
    const next = step > 0 ? text.indexOf("\n", at) + 1 : start ? text.lastIndexOf("\n", start - 2) + 1 : -1;
    if (step > 0 ? !next : next < 0) break;
    const end = text.indexOf("\n", next);
    start = next; at = Math.min(next + column, Math.max(next, (end < 0 ? text.length : end) - 1));
  }
  return at;
}

function apply(state: VimState, text: string, cursor: number, key: string, count: number, lines: boolean): VimResult {
  const [from, until] = visualSpan(state, text, cursor, lines), before = { text, cursor };
  const end = lines && key === "c" && text[until - 1] === "\n" ? until - 1 : until;
  const { anchor: _anchor, ...rest } = state, picked = text.slice(from, end);
  const normal: VimState = { ...rest, mode: "normal", pending: "", ...(["d", "c", "y"].includes(key) && picked ? { register: picked } : {}) };
  const settle = (after: string, at: number, keys: string | undefined, register?: string): VimResult => {
    const next = changed(normal, before, keys ?? ""), last = keys ? next : { ...next, last: state.last };
    return { state: register ? { ...last, register } : last, text: after, cursor: Math.max(0, Math.min(at, after.length - 1)) };
  };
  if (key === "y") return { state: normal, text, cursor: from };
  if (key === "d") return settle(text.slice(0, from) + text.slice(end), from, picked.length + "dl");
  if (key === "c") return insertAt(normal, before, text.slice(0, from) + text.slice(end), from, picked.length + "cl");
  if (key === "p" || key === "P") {
    if (!state.register) return { state: normal, text, cursor: from };
    const pasted = state.register.repeat(count);
    return settle(text.slice(0, from) + pasted + text.slice(end), from + pasted.length - 1, undefined, picked);
  }
  const changedText = key === "u" ? picked.toLowerCase() : key === "U" ? picked.toUpperCase()
    : key === "J" ? picked.replace(/\s*\n\s*(?=\S)/g, " ")
    : key.startsWith("r") ? picked.replace(/[^\n]/gu, key.slice(1))
    : [...picked].map(char => char === char.toLowerCase() ? char.toUpperCase() : char.toLowerCase()).join("");
  return settle(text.slice(0, from) + changedText + text.slice(end), from, key === "~" ? picked.length + "~" : key.startsWith("r") ? picked.length + key : undefined);
}

export function visualKey(state: VimState, text: string, cursor: number, key: VimKey): VimResult | undefined {
  const { anchor, ...rest } = state, last = Math.max(0, text.length - 1), at = Math.min(cursor, last);
  const leave: VimResult = { state: { ...rest, mode: "normal", pending: "" }, text, cursor: at };
  if (key.name === "escape" || !text) return leave;
  const typed = key.name === "backspace" ? "h" : key.text;
  if (!typed) return undefined;
  const keys = state.pending + typed, [, digits = "", first = "", argument = ""] = /^([1-9]\d*)?([^]?)([^]*)$/.exec(keys)!;
  const count = Math.min(1000, Number(digits || 1)), stay = (to: number, from = anchor): VimResult => ({ state: { ...state, pending: "", ...(from === undefined ? {} : { anchor: from }) }, text, cursor: Math.max(0, Math.min(to, last)) });
  const waiting: VimResult = { state: { ...state, pending: keys }, text, cursor: at };
  if (!first || (first === "i" || first === "a" || first === "r") && !argument) return waiting;
  if (first === "v" || first === "V") {
    const mode: VisualMode = first === "v" ? "visual" : "visual-line";
    return state.mode === mode ? leave : { ...stay(at), state: { ...state, mode, pending: "" } };
  }
  if (first === "o" || first === "O") return stay(anchor ?? at, at);
  if (first === "j" || first === "k") return stay(byLine(text, at, first === "j" ? count : -count));
  if (first === "i" || first === "a") {
    const span = textObject(text, at, first === "a", argument);
    return span && span[1] > span[0] ? stay(span[1] - 1, span[0]) : stay(at);
  }
  if (first === "r") return apply(state, text, at, "r" + argument, 1, state.mode === "visual-line");
  if (LINE_OPERATORS[first]) return apply(state, text, at, LINE_OPERATORS[first]!, count, true);
  if (OPERATORS.has(first)) return apply(state, text, at, first === "x" ? "d" : first === "s" ? "c" : first, count, state.mode === "visual-line");
  const command = parseCommand(keys);
  if (command === "incomplete") return waiting;
  const target = motion(state, text, at, command), found = "fFtT".includes(command.key) ? { find: { kind: command.key, char: command.argument } } : {};
  const moved = stay(target ? target.to : at);
  return { ...moved, state: { ...moved.state, ...found } };
}
