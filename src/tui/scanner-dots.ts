export const SCANNER_WIDTH = 8;
export const COMPACT_SCANNER_WIDTH = 5;
const TRAIL = 4;
const HOLD_END = 2;
const HOLD_START = 5;
const ACTIVE = "■";
const IDLE = "⬝";

export interface ScannerPalette {
  readonly trail: readonly ((cell: string) => string)[];
  readonly idle: (cell: string) => string;
}

export const PLAIN_SCANNER: ScannerPalette = { trail: [cell => cell], idle: cell => cell };

export function scannerCycle(width: number): number {
  return width + HOLD_END + (width - 1) + HOLD_START;
}

export function scannerLevels(frame: number, width = SCANNER_WIDTH): readonly number[] {
  const size = Math.max(1, Math.floor(width));
  const step = ((Math.floor(frame) % scannerCycle(size)) + scannerCycle(size)) % scannerCycle(size);
  let head: number, forward: boolean, fade = 0;
  if (step < size) { head = step; forward = true; }
  else if (step < size + HOLD_END) { head = size - 1; forward = true; fade = step - size + 1; }
  else if (step < size + HOLD_END + size - 1) { head = size - 2 - (step - size - HOLD_END); forward = false; }
  else { head = 0; forward = false; fade = step - (size + HOLD_END + size - 1) + 1; }
  return Array.from({ length: size }, (_, cell) => {
    const distance = forward ? head - cell : cell - head;
    if (distance < 0) return -1;
    const level = distance + fade;
    return level < TRAIL ? level : -1;
  });
}

export function scannerDots(frame: number, palette: ScannerPalette = PLAIN_SCANNER, width = SCANNER_WIDTH): string {
  const last = palette.trail.length - 1;
  return scannerLevels(frame, width)
    .map(level => level < 0 ? palette.idle(IDLE) : palette.trail[Math.min(level, last)]!(ACTIVE))
    .join("");
}
