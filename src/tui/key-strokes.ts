import type { ShortcutKey } from "./palette-list.js";

export interface PressedKey { readonly name?: string; readonly ctrl?: boolean; readonly meta?: boolean; readonly shift?: boolean }
export type StrokeProblem = "unknown" | "reserved" | "ambiguous" | "long";

const CONTROL_NAMES: Readonly<Record<string, string>> = { "`": "space", "|": "\\", "}": "]", "~": "^", "\x7f": "_" };
const MODIFIERS: Readonly<Record<string, "ctrl" | "alt" | "shift">> = { ctrl: "ctrl", control: "ctrl", alt: "alt", option: "alt", meta: "alt", shift: "shift" };
const FUNCTION_KEY = /^f(?:[1-9]|1[0-2])$/;
const RESERVED = new Set(["ctrl+c", "escape", "esc", "ctrl+[", "ctrl+m", "ctrl+i", "ctrl+j", "ctrl+h", "enter", "return", "tab", "backspace", "delete"]);
const NAMED = new Set(["shift+tab", "ctrl+end", "ctrl+space"]);
const LABELS: Readonly<Record<string, string>> = { ctrl: "Ctrl", alt: "Alt", shift: "Shift", space: "Space", tab: "Tab", end: "End" };

export function strokeOf(key: PressedKey, text = ""): string | undefined {
  const raw = key.name || text, printable = [...raw].length === 1;
  if (!raw) return undefined;
  const name = key.ctrl && CONTROL_NAMES[raw] ? CONTROL_NAMES[raw]! : raw.toLowerCase();
  const shift = key.shift === true || printable && (key.meta === true || !key.ctrl) && /^\p{Lu}$/u.test(text);
  return (key.ctrl ? "ctrl+" : "") + (key.meta ? "alt+" : "") + (shift ? "shift+" : "") + name;
}

function parseStroke(text: string, first: boolean): string | StrokeProblem {
  const parts = text.toLowerCase().split("+"), name = parts.at(-1)!, held = new Set<string>();
  for (const part of parts.slice(0, -1)) {
    const modifier = MODIFIERS[part];
    if (!modifier) return "unknown";
    held.add(modifier);
  }
  if (!name) return "unknown";
  const stroke = ["ctrl", "alt", "shift"].filter(part => held.has(part)).map(part => part + "+").join("") + name;
  if (RESERVED.has(stroke) || /^alt\+[1-9]$/.test(stroke)) return "reserved";
  if (NAMED.has(stroke) || FUNCTION_KEY.test(stroke)) return stroke;
  if ([...name].length !== 1) return "unknown";
  if (held.has("ctrl")) {
    if (stroke === "ctrl+shift+z") return stroke;
    return held.size > 1 || !/^[a-z\]\\^_]$/.test(name) ? "ambiguous" : stroke;
  }
  if (held.has("alt")) return ["alt+[", "alt+]", "alt+shift+o"].includes(stroke) ? "ambiguous" : stroke;
  return first || held.size ? "reserved" : stroke;
}

export function parseStrokes(text: string): { readonly keys: string } | { readonly problem: StrokeProblem } {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { problem: "unknown" };
  if (parts.length > 2) return { problem: "long" };
  const strokes = parts.map((part, index) => parseStroke(part, index === 0));
  const problem = strokes.find((stroke): stroke is StrokeProblem => ["unknown", "reserved", "ambiguous", "long"].includes(stroke));
  return problem ? { problem } : { keys: strokes.join(" ") };
}

export function strokesLabel(keys: string): string {
  return keys.split(" ").map(stroke => stroke.split("+").map(part => LABELS[part] ?? part.toUpperCase()).join("+")).join(" ");
}

function eventOf(stroke: string): ShortcutKey {
  const parts = stroke.split("+"), name = parts.at(-1)!, ctrl = parts.includes("ctrl"), meta = parts.includes("alt"), shift = parts.includes("shift");
  const text = ctrl && /^[a-z]$/.test(name) ? String.fromCharCode(name.charCodeAt(0) - 96) : name.length === 1 && !ctrl ? name : "";
  return { text, name, ...(ctrl ? { ctrl } : {}), ...(meta ? { meta } : {}), ...(shift ? { shift } : {}) };
}

export const eventsOf = (keys: string): readonly ShortcutKey[] => keys.split(" ").map(eventOf);

export function functionKeyName(params: string, final: string): string | undefined {
  if (/^[PQRS]$/.test(final) && /^(?:1;1)?$/.test(params)) return "f" + (final.charCodeAt(0) - 79);
  const codes: Readonly<Record<string, string>> = { "11": "f1", "12": "f2", "13": "f3", "14": "f4", "15": "f5", "17": "f6", "18": "f7", "19": "f8", "20": "f9", "21": "f10", "23": "f11", "24": "f12" };
  return final === "~" ? codes[params] : undefined;
}
