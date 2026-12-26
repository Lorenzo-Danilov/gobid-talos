import type { ConfigurationRow } from "../extensions/configuration.js";
import type { PiConfig } from "./config.js";
import type { PersistableSettings } from "./settings.js";
import { CURSOR_SHAPES, DEFAULT_RECAP_MINUTES, DEFAULT_WHEEL_SPEED, oneOf, parseRecapMinutes, parseWheelSpeed, RECAP_MINUTES, TAB_PROGRESS, type UiPreferences, WHEEL_SPEEDS } from "./ui-preferences.js";

interface PreferenceRow { readonly key: keyof UiPreferences & string; readonly label: string; readonly options?: readonly string[]; readonly initial: string | boolean; readonly parse: (value: unknown) => unknown }

const flag = (value: unknown): boolean => value === true;
const ROWS: readonly PreferenceRow[] = [
  { key: "mouse", label: "Mouse", initial: true, parse: flag },
  { key: "wheelSpeed", label: "Wheel speed", options: WHEEL_SPEEDS, initial: String(DEFAULT_WHEEL_SPEED), parse: parseWheelSpeed },
  { key: "cursorShape", label: "Cursor shape", options: CURSOR_SHAPES, initial: "block", parse: value => oneOf(CURSOR_SHAPES, value) },
  { key: "timestamps", label: "Message times", initial: false, parse: flag },
  { key: "recapMinutes", label: "Recap after absence", options: RECAP_MINUTES, initial: String(DEFAULT_RECAP_MINUTES), parse: parseRecapMinutes },
  { key: "tabProgress", label: "Tab progress", options: TAB_PROGRESS, initial: "auto", parse: value => oneOf(TAB_PROGRESS, value) },
];

export const PREFERENCE_KEYS: ReadonlySet<string> = new Set(ROWS.map(row => row.key));

export function preferenceRows(options: { get(): PiConfig; set(config: PiConfig): void }, provider: ConfigurationRow["provider"],
  save: (patch: PersistableSettings, signal: AbortSignal) => void): readonly ConfigurationRow[] {
  return ROWS.map(({ key, label, options: choices, initial, parse }) => ({
    key, label, kind: choices ? "choice" as const : "boolean" as const, provider,
    ...(choices ? { options: () => [...new Set([...choices, String(options.get().ui[key] ?? initial)])] } : {}),
    read: () => { const value = options.get().ui[key]; return value === undefined ? initial : choices ? String(value) : value; },
    write: (value: unknown, signal: AbortSignal) => {
      const parsed = parse(value);
      if (parsed === undefined) throw new Error("Valore non valido");
      const patch = { [key]: parsed } as UiPreferences;
      save({ ui: patch }, signal); options.set({ ...options.get(), ui: { ...options.get().ui, ...patch } });
    },
  }));
}
