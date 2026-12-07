export type LegacyMouse = {
  readonly length: number;
  readonly button: number;
  readonly x: number;
  readonly y: number;
  readonly press: boolean;
};

const PREFIX = "\x1b[M";

export function isPartialLegacyMouse(rest: string): boolean {
  return rest.startsWith(PREFIX) && rest.length < PREFIX.length + 3;
}

export function parseLegacyMouse(rest: string): LegacyMouse | null {
  if (!rest.startsWith(PREFIX) || rest.length < PREFIX.length + 3) return null;
  const [code, column, row] = [...rest.slice(PREFIX.length, PREFIX.length + 3)].map((char) => char.charCodeAt(0) - 32);
  if (code === undefined || column === undefined || row === undefined || code < 0 || column < 1 || row < 1) return null;
  const released = (code & 3) === 3 && !(code & 32) && !(code & 64);
  return { length: PREFIX.length + 3, button: code, x: column, y: row, press: !released };
}
