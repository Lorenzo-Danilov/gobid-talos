import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { talosConfigDir } from "../core/env-paths.js";
import { isRecord } from "../core/values.js";
import { tr } from "./i18n.js";
import { eventsOf, parseStrokes, strokeOf, strokesLabel, type PressedKey, type StrokeProblem } from "./key-strokes.js";
import { PALETTE_ACTIONS, type ShortcutKey } from "./palette-list.js";

export interface KeyAction { readonly id: string; readonly defaults: readonly string[]; readonly label: () => string; readonly event?: ShortcutKey }
export type BindingIssue =
  | { readonly kind: "action"; readonly action: string }
  | { readonly kind: "keys"; readonly action: string; readonly keys: string; readonly problem: StrokeProblem }
  | { readonly kind: "conflict"; readonly action: string; readonly keys: string; readonly other: string }
  | { readonly kind: "file"; readonly detail: string };
export interface KeyBindings {
  readonly keys: ReadonlyMap<string, readonly string[]>;
  readonly issues: readonly BindingIssue[];
  readonly customized: boolean;
}

export const KEY_ACTIONS: readonly KeyAction[] = [
  ...PALETTE_ACTIONS.map(action => ({ id: action.id, defaults: action.keys ? [action.keys.toLowerCase()] : [], label: action.label })),
  { id: "palette", defaults: ["ctrl+p"], label: () => tr("Apri tutti i comandi", "Open all the commands") },
  { id: "find", defaults: ["ctrl+f"], label: () => tr("Cerca nella chat", "Search the chat") },
  { id: "history", defaults: ["alt+r"], label: () => tr("Riprendi un messaggio già scritto", "Reuse a message you wrote before") },
  { id: "editor", defaults: ["ctrl+x ctrl+e"], label: () => tr("Scrivi il messaggio nel tuo editor", "Write the message in your editor") },
  { id: "stash", defaults: ["ctrl+s"], label: () => tr("Metti da parte la bozza o riprendine una", "Put the draft aside or get one back") },
  { id: "background", defaults: ["ctrl+b"], label: () => tr("Sposta il comando in background", "Move the command to the background") },
  { id: "send-now", defaults: ["alt+s"], label: () => tr("Invia subito, anche durante la risposta", "Send right away, even during the answer") },
  { id: "team", defaults: ["alt+t"], label: () => tr("Invia la coda al team", "Send the queue to the team") },
  { id: "sessions", defaults: ["alt+a"], label: () => tr("Seleziona le sessioni degli agenti", "Select the agent sessions") },
  { id: "suspend", defaults: [], event: { text: "", name: "suspend" }, label: () => tr("Sospendi Talos e torna alla shell", "Suspend Talos and go back to the shell") },
  { id: "voice", defaults: ["ctrl+space"], label: () => tr("Parla con Talos", "Talk to Talos") },
  { id: "paste", defaults: ["ctrl+v", "alt+v"], label: () => tr("Incolla testo o immagini", "Paste text or images") },
  { id: "undo", defaults: ["ctrl+z"], label: () => tr("Annulla l'ultima modifica al testo", "Undo the last text change") },
  { id: "redo", defaults: ["ctrl+y", "ctrl+shift+z"], label: () => tr("Ripeti la modifica annullata", "Redo the undone change") },
  { id: "line-start", defaults: ["ctrl+a"], label: () => tr("Vai all'inizio del testo", "Go to the start of the text") },
  { id: "line-end", defaults: ["ctrl+e"], label: () => tr("Vai alla fine del testo", "Go to the end of the text") },
  { id: "cut-before", defaults: ["ctrl+u"], label: () => tr("Taglia fino all'inizio", "Cut to the start") },
  { id: "cut-after", defaults: ["ctrl+k"], label: () => tr("Taglia fino alla fine", "Cut to the end") },
  { id: "cut-word", defaults: ["ctrl+w"], label: () => tr("Taglia la parola prima del cursore", "Cut the word before the cursor") },
  { id: "yank", defaults: ["alt+y"], label: () => tr("Reincolla il testo tagliato", "Paste the cut text back") },
];

const actionOf = (id: string): KeyAction | undefined => KEY_ACTIONS.find(action => action.id === id);
const prefixOf = (keys: string): string | undefined => keys.includes(" ") ? keys.split(" ")[0] : undefined;
const clash = (left: string, right: string): boolean => left === right || prefixOf(left) === right || prefixOf(right) === left;

export const DEFAULT_BINDINGS: KeyBindings = { keys: new Map(KEY_ACTIONS.map(action => [action.id, action.defaults])), issues: [], customized: false };

function requested(value: unknown): readonly string[] | undefined {
  if (value === null || value === false || value === "off") return [];
  const list = Array.isArray(value) ? value : [value];
  return list.every((item): item is string => typeof item === "string") ? list : undefined;
}

export function resolveBindings(raw: Readonly<Record<string, unknown>>): KeyBindings {
  const issues: BindingIssue[] = [], keys = new Map<string, readonly string[]>();
  const owner = (sequence: string): string | undefined => [...keys].find(([, bound]) => bound.some(other => clash(other, sequence)))?.[0];
  for (const [id, value] of Object.entries(raw)) {
    const wanted = requested(value);
    if (!actionOf(id)) { issues.push({ kind: "action", action: id }); continue; }
    if (!wanted) { issues.push({ kind: "keys", action: id, keys: JSON.stringify(value), problem: "unknown" }); continue; }
    const accepted: string[] = [];
    for (const text of wanted) {
      const parsed = parseStrokes(text);
      if ("problem" in parsed) { issues.push({ kind: "keys", action: id, keys: text, problem: parsed.problem }); continue; }
      const other = owner(parsed.keys);
      if (other) issues.push({ kind: "conflict", action: id, keys: parsed.keys, other });
      else if (!accepted.includes(parsed.keys)) accepted.push(parsed.keys);
    }
    if (accepted.length || !wanted.length) keys.set(id, accepted);
  }
  const customized = keys.size > 0;
  for (const action of KEY_ACTIONS) {
    if (keys.has(action.id)) continue;
    const free = action.defaults.filter(sequence => {
      const other = owner(sequence);
      if (other) issues.push({ kind: "conflict", action: action.id, keys: sequence, other });
      return !other;
    });
    keys.set(action.id, free);
  }
  return { keys, issues, customized };
}

export function keyBindingsPath(env: NodeJS.ProcessEnv): string | null {
  return env["TALOS_NO_GLOBAL_CONFIG"] === "1" ? null : join(talosConfigDir(env), "keybindings.json");
}

export function loadKeyBindings(env: NodeJS.ProcessEnv): KeyBindings {
  const path = keyBindingsPath(env);
  if (!path || !existsSync(path)) return DEFAULT_BINDINGS;
  try {
    const saved = readConfigObject(path)["bindings"];
    return saved === undefined ? DEFAULT_BINDINGS : resolveBindings(isRecord(saved) ? saved : {});
  } catch (error) {
    return { ...DEFAULT_BINDINGS, issues: [{ kind: "file", detail: error instanceof Error ? error.message : String(error) }] };
  }
}

export function saveKeyBinding(env: NodeJS.ProcessEnv, action: string | undefined, value: string | readonly string[] | null | undefined): boolean {
  const path = keyBindingsPath(env);
  if (!path) return false;
  try {
    mkdirSync(dirname(path), { recursive: true });
    updateConfigObject(path, current => {
      if (action === undefined) return { ...current, bindings: {} };
      const kept = Object.entries(isRecord(current["bindings"]) ? current["bindings"] : {}).filter(([id]) => id !== action);
      return { ...current, bindings: Object.fromEntries(value === undefined ? kept : [...kept, [action, value]]) };
    });
    return true;
  } catch { return false; }
}

let active: KeyBindings = DEFAULT_BINDINGS;
export const activeBindings = (): KeyBindings => active;
export function useKeyBindings(bindings: KeyBindings): void { active = bindings; }

export function actionKeys(id: string): string {
  return (active.keys.get(id) ?? []).map(strokesLabel).join(" / ");
}

const DEFAULT_LABELS: ReadonlyMap<string, string> = new Map(KEY_ACTIONS.flatMap(action => action.defaults.map(keys => [strokesLabel(keys), action.id] as const)));
const LABEL_PATTERN = new RegExp("(?<![\\w+])(?:" + [...DEFAULT_LABELS.keys()].sort((a, b) => b.length - a.length).map(label => label.replace(/[+\\^\]]/g, "\\$&")).join("|") + ")(?![\\w+])", "g");

export function withKeys(text: string): string {
  if (!active.customized) return text;
  return text.replace(LABEL_PATTERN, label => {
    const bound = (active.keys.get(DEFAULT_LABELS.get(label)!) ?? []).map(strokesLabel);
    return bound.includes(label) ? label : bound[0] ?? tr("nessun tasto", "no key");
  });
}

export function liveDescriptions<T extends { readonly desc: string }>(commands: readonly T[]): readonly T[] {
  return commands.map(command => Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(command),
    desc: { get: () => withKeys(command.desc), enumerable: true, configurable: true } }) as T);
}

const CHORD_MS = 1500;

export class KeyRemapper {
  private pending: { readonly stroke: string; readonly event: ShortcutKey; readonly at: number } | undefined;
  constructor(private readonly now: () => number = Date.now) {}

  press(text: string, key: PressedKey): readonly ShortcutKey[] | undefined {
    if (!active.customized) { this.pending = undefined; return undefined; }
    const stroke = strokeOf(key, text), event: ShortcutKey = { ...key, text, name: key.name ?? "" }, held = this.pending;
    this.pending = undefined;
    if (!stroke) return undefined;
    if (held && this.now() - held.at < CHORD_MS) {
      const together = this.lookup(held.stroke + " " + stroke);
      return together ?? [held.event, ...(this.lookup(stroke) ?? [event])];
    }
    if (this.startsChord(stroke)) { this.pending = { stroke, event, at: this.now() }; return []; }
    return this.lookup(stroke) ?? (key.shift ? this.lookup(strokeOf({ ...key, shift: false }, text.toLowerCase())!) : undefined);
  }

  private startsChord(stroke: string): boolean {
    return [...active.keys.values(), ...KEY_ACTIONS.map(action => action.defaults)].some(list => list.some(keys => prefixOf(keys) === stroke))
      && !this.lookup(stroke)?.length;
  }

  private lookup(sequence: string): readonly ShortcutKey[] | undefined {
    const id = [...active.keys].find(([, list]) => list.includes(sequence))?.[0];
    if (id) return actionEvents(id);
    return KEY_ACTIONS.some(action => action.defaults.includes(sequence)) ? [] : undefined;
  }
}

export function actionEvents(id: string): readonly ShortcutKey[] {
  const known = actionOf(id)?.event ?? PALETTE_ACTIONS.find(action => action.id === id)?.key, defaults = actionOf(id)?.defaults[0];
  return known ? [known] : defaults ? eventsOf(defaults) : [];
}

export function issueText(issue: BindingIssue): string {
  if (issue.kind === "file") return tr("keybindings.json non si legge: {detail}", "keybindings.json cannot be read: {detail}", { detail: issue.detail });
  if (issue.kind === "action") return tr("Azione sconosciuta: {action}", "Unknown action: {action}", { action: issue.action });
  if (issue.kind === "conflict") return tr("{keys} serve già a {other}: {action} non lo usa", "{keys} already belongs to {other}: {action} does not use it", { keys: strokesLabel(issue.keys), other: issue.other, action: issue.action });
  const reason = issue.problem === "reserved" ? tr("tasto riservato a Talos", "key reserved by Talos")
    : issue.problem === "ambiguous" ? tr("i terminali non lo distinguono da un altro tasto", "terminals cannot tell it from another key")
    : issue.problem === "long" ? tr("al massimo due pressioni di seguito", "two presses in a row at most")
    : tr("tasto non riconosciuto", "key not recognized");
  return tr("{keys} non va bene per {action}: {reason}", "{keys} cannot be used for {action}: {reason}", { keys: issue.keys, action: issue.action, reason });
}
