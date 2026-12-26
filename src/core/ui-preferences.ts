export const CURSOR_SHAPES = ["block", "bar", "underline", "terminal"] as const;
export type CursorShape = typeof CURSOR_SHAPES[number];
export const WHEEL_SPEEDS = ["1", "2", "3", "4", "6", "8", "12"] as const;
export const TAB_PROGRESS = ["auto", "on", "off"] as const;
export const DEFAULT_WHEEL_SPEED = 4;

export interface UiPreferences {
  readonly themeLight?: string;
  readonly themeDark?: string;
  readonly tabProgress?: typeof TAB_PROGRESS[number];
  readonly wheelSpeed?: number;
  readonly mouse?: boolean;
  readonly cursorShape?: CursorShape;
  readonly timestamps?: boolean;
}

export function parseWheelSpeed(value: unknown): number | undefined {
  const lines = typeof value === "number" ? value : typeof value === "string" && /^\d{1,2}$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isInteger(lines) && lines >= 1 && lines <= 20 ? lines : undefined;
}

export const oneOf = <T extends string>(choices: readonly T[], value: unknown): T | undefined => choices.find(choice => choice === value);
