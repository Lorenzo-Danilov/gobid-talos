import { DEFAULT_PALETTE, OPAQUE_SPACE, renderSkyScene, PET_STRIP_ROWS, type LandscapePalette } from "./pet-landscape.js";
import { TALOS_WORDMARK, TALOS_WORDMARK_WIDTH } from "./talos-wordmark.js";
import { terminalWidth } from "./terminal-text.js";

export const SKY_WELCOME_MIN_WIDTH = 34;
export const SKY_WELCOME_MIN_HEIGHT = 14;

export function skyWelcome(columns: number, rows: number, tick: number, palette: LandscapePalette = DEFAULT_PALETTE): readonly string[] {
  const width = Math.max(0, Math.floor(columns) - 1), height = Math.max(0, Math.floor(rows));
  if (width < SKY_WELCOME_MIN_WIDTH || height < SKY_WELCOME_MIN_HEIGHT) return [];
  const text = [...TALOS_WORDMARK, "", "GOBIDGROUP TALOS", "", "/model  ·  /resume  ·  /help"];
  const top = Math.max(0, Math.floor((height - PET_STRIP_ROWS - text.length) / 2));
  const block = Math.max(TALOS_WORDMARK_WIDTH, ...text.map(line => terminalWidth(line)));
  const left = Math.max(0, Math.floor((width - block) / 2));
  const overlay = Array.from({ length: height }, (_, row) => {
    const line = text[row - top];
    if (!line) return "";
    const inset = row - top < TALOS_WORDMARK.length ? left + Math.floor((block - TALOS_WORDMARK_WIDTH) / 2) : left + Math.floor((block - terminalWidth(line)) / 2);
    const solid = row - top < TALOS_WORDMARK.length ? line : line.replace(/ /g, OPAQUE_SPACE);
    return " ".repeat(inset) + solid;
  });
  return renderSkyScene(width, height, tick, overlay, palette);
}
