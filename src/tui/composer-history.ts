export interface ComposerSnapshot { readonly text: string; readonly cursor: number }
interface Step extends ComposerSnapshot { readonly run?: number }
interface Group { readonly kind: "type" | "erase"; readonly cursor: number; readonly at: number; readonly space: boolean }
export interface ComposerHistoryState {
  readonly past: readonly Step[];
  readonly future: readonly Step[];
  readonly present: ComposerSnapshot;
  readonly group?: Group;
}

const MAX_STEPS = 500, MAX_CHARS = 2_000_000, PAUSE_MS = 1000;
const EMPTY: ComposerSnapshot = { text: "", cursor: 0 };

export const emptyComposerHistory = (present: ComposerSnapshot = EMPTY): ComposerHistoryState => ({ past: [], future: [], present });

function trimmed(steps: readonly Step[]): readonly Step[] {
  let first = Math.max(0, steps.length - MAX_STEPS), chars = 0;
  for (let index = steps.length - 1; index >= first; index--) {
    chars += steps[index]!.text.length;
    if (chars > MAX_CHARS) { first = index + 1; break; }
  }
  return first ? steps.slice(first) : steps;
}

function singleKey(before: ComposerSnapshot, after: ComposerSnapshot, now: number): Group | undefined {
  const size = after.text.length - before.text.length;
  if (size === 1 && after.cursor === before.cursor + 1
    && after.text.slice(0, before.cursor) + after.text.slice(after.cursor) === before.text)
    return { kind: "type", cursor: after.cursor, at: now, space: /\s/.test(after.text[before.cursor]!) };
  if (size === -1 && before.text.slice(0, after.cursor) + before.text.slice(after.cursor + 1) === after.text)
    return { kind: "erase", cursor: after.cursor, at: now, space: false };
  return undefined;
}

function continues(group: Group | undefined, next: Group | undefined, before: ComposerSnapshot): boolean {
  return !!group && !!next && group.kind === next.kind && group.cursor === before.cursor
    && next.at - group.at <= PAUSE_MS && !(group.space && !next.space);
}

export function recordEdit(state: ComposerHistoryState, before: ComposerSnapshot, after: ComposerSnapshot, now: number, run?: number): ComposerHistoryState {
  const synced = syncComposer(state, before);
  if (before.text === after.text) return { past: synced.past, future: synced.future, present: after };
  const group = singleKey(before, after, now);
  const joined = continues(synced.group, group, before) && synced.past.length > 0 && synced.past.at(-1)!.run === run;
  return {
    past: joined ? synced.past : trimmed([...synced.past, { ...before, ...(run === undefined ? {} : { run }) }]),
    future: [], present: after, ...(group ? { group } : {}),
  };
}

export function syncComposer(state: ComposerHistoryState, current: ComposerSnapshot): ComposerHistoryState {
  if (state.present.text === current.text) return state;
  return { past: trimmed([...state.past, state.present]), future: [], present: current };
}

function move(state: ComposerHistoryState, from: "past" | "future", whole: boolean): ComposerHistoryState | undefined {
  const target = state[from].at(-1);
  if (!target) return undefined;
  const to = from === "past" ? "future" : "past", { run } = target;
  const next: ComposerHistoryState = {
    ...state, [from]: state[from].slice(0, -1),
    [to]: [...state[to], { ...state.present, ...(run === undefined ? {} : { run }) }],
    present: { text: target.text, cursor: target.cursor }, group: undefined,
  };
  return whole && run !== undefined && next[from].at(-1)?.run === run ? move(next, from, whole) : next;
}

export const undoEdit = (state: ComposerHistoryState, whole = false): ComposerHistoryState | undefined => move(state, "past", whole);
export const redoEdit = (state: ComposerHistoryState, whole = false): ComposerHistoryState | undefined => move(state, "future", whole);

export type HistoryKey = "undo" | "redo";

export function historyKey(key: { readonly name?: string; readonly ctrl?: boolean; readonly meta?: boolean; readonly shift?: boolean }): HistoryKey | undefined {
  if (!key.ctrl || key.meta) return undefined;
  if (key.name === "z") return key.shift ? "redo" : "undo";
  return key.name === "y" && !key.shift ? "redo" : undefined;
}

export function vimHistoryKey(vim: { readonly mode: string; readonly pending: string } | undefined, key: { readonly name?: string; readonly text?: string; readonly ctrl?: boolean; readonly meta?: boolean }): { readonly action: HistoryKey; readonly count: number } | undefined {
  if (vim?.mode !== "normal" || key.meta || !/^\d*$/.test(vim.pending)) return undefined;
  const count = Math.min(MAX_STEPS, Number(vim.pending || 1));
  if (key.ctrl) return key.name === "r" ? { action: "redo", count } : undefined;
  return key.text === "u" ? { action: "undo", count } : key.text === "U" ? { action: "redo", count } : undefined;
}

export class ComposerHistory {
  private states: ReadonlyMap<string, ComposerHistoryState> = new Map();
  constructor(private readonly now: () => number = Date.now) {}

  open(key: string, present: ComposerSnapshot): void { this.states = new Map([...this.states, [key, emptyComposerHistory(present)]]); }
  forget(key?: string): void { this.states = new Map(key === undefined ? [] : [...this.states].filter(([name]) => name !== key)); }
  save(): () => void { const states = this.states; return () => { this.states = states; }; }

  record(key: string, before: ComposerSnapshot, after: ComposerSnapshot, run?: number): void {
    this.states = new Map([...this.states, [key, recordEdit(this.of(key), before, after, this.now(), run)]]);
  }

  move(key: string, current: ComposerSnapshot, action: HistoryKey, count = 1, whole = false): ComposerSnapshot | undefined {
    let state = syncComposer(this.of(key), current);
    for (let step = 0; step < count; step++) state = (action === "undo" ? undoEdit : redoEdit)(state, whole) ?? state;
    this.states = new Map([...this.states, [key, state]]);
    return state.present.text === current.text ? undefined : state.present;
  }

  private of(key: string): ComposerHistoryState { return this.states.get(key) ?? emptyComposerHistory(); }
}
