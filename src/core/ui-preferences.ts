export const CURSOR_SHAPES = ["block", "bar", "underline", "terminal"] as const;
export type CursorShape = typeof CURSOR_SHAPES[number];
export const WHEEL_SPEEDS = ["1", "2", "3", "4", "6", "8", "12"] as const;
export const TAB_PROGRESS = ["auto", "on", "off"] as const;
export const RECAP_MINUTES = ["0", "5", "10", "30", "60"] as const;
export const DEFAULT_RECAP_MINUTES = 10;
export const DEFAULT_WHEEL_SPEED = 4;

export interface UiPreferences {
  readonly recapMinutes?: number;
  readonly themeLight?: string;
  readonly themeDark?: string;
  readonly tabProgress?: typeof TAB_PROGRESS[number];
  readonly wheelSpeed?: number;
  readonly mouse?: boolean;
  readonly cursorShape?: CursorShape;
  readonly timestamps?: boolean;
}

function wholeNumber(value: unknown, least: number, most: number): number | undefined {
  const found = typeof value === "number" ? value : typeof value === "string" && /^\d{1,3}$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isInteger(found) && found >= least && found <= most ? found : undefined;
}

export const parseWheelSpeed = (value: unknown): number | undefined => wholeNumber(value, 1, 20);
export const parseRecapMinutes = (value: unknown): number | undefined => wholeNumber(value, 0, 240);

export const oneOf = <T extends string>(choices: readonly T[], value: unknown): T | undefined => choices.find(choice => choice === value);
