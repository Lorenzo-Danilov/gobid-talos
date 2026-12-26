import { DEFAULT_RECAP_MINUTES, DEFAULT_WHEEL_SPEED, type UiPreferences } from "../core/ui-preferences.js";

let active: UiPreferences = {};
export function useUiPreferences(preferences: UiPreferences): void { active = preferences; }

const CURSORS = { terminal: 0, block: 2, underline: 4, bar: 6 } as const;

export const wheelLines = (): number => active.wheelSpeed ?? DEFAULT_WHEEL_SPEED;
export const tabProgressChoice = (): NonNullable<UiPreferences["tabProgress"]> => active.tabProgress ?? "auto";
export const recapAfterMs = (): number => (active.recapMinutes ?? DEFAULT_RECAP_MINUTES) * 60_000;
export const mouseEnabled = (): boolean => active.mouse !== false;

export function cursorStyle(vimMode: string | undefined): string {
  const chosen = CURSORS[active.cursorShape ?? "block"];
  return "\x1b[" + (vimMode === undefined ? chosen : vimMode === "insert" ? active.cursorShape && active.cursorShape !== "block" ? chosen : CURSORS.bar : CURSORS.block) + " q";
}

export function messageTime(at: number, now = Date.now()): string | undefined {
  if (!active.timestamps || !Number.isFinite(at) || at <= 0) return undefined;
  const date = new Date(at), two = (value: number): string => String(value).padStart(2, "0"), time = two(date.getHours()) + ":" + two(date.getMinutes());
  return date.toDateString() === new Date(now).toDateString() ? time : two(date.getDate()) + "/" + two(date.getMonth() + 1) + " " + time;
}

export const messageLabel = (at: number, label?: string, now = Date.now()): string | undefined => [messageTime(at, now), label].filter(Boolean).join(" ") || undefined;
