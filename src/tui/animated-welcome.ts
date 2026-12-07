import type { TuiTheme } from "./branding.js";
import { renderBlockLogo } from "./logo.js";
import { GOBIDGROUP_LOGO_SVG } from "./gobidgroup-art-data.js";
import { fitLine, terminalWidth } from "./terminal-text.js";

const artwork = new Map<number, readonly string[]>();
function asciiLogo(size: number): readonly string[] {
  const cached = artwork.get(size);
  if (cached) return cached;
  const lines = renderBlockLogo(GOBIDGROUP_LOGO_SVG, { columns: size, rows: Math.round(size / 3), samples: 4, ansi: false })
    .map(line => line.replace(/█/g, "#").replace(/▀/g, "+").replace(/▄/g, "."));
  const left = Math.min(...lines.filter(line => line.trim()).map(line => line.search(/\S/)));
  const right = Math.max(0, ...lines.map(line => line.trimEnd().length));
  const cropped = lines.map(line => line.slice(left, right).padEnd(right - left));
  artwork.set(size, cropped);
  return cropped;
}

export function animatedWelcome(columns: number, rows: number, frame: number, theme: TuiTheme): readonly string[] {
  const width = Math.max(0, Math.floor(columns) - 1);
  const height = Math.max(0, Math.floor(rows));
  if (!width || !height) return [];
  const size = width >= 74 && height >= 28 ? 72 : width >= 62 && height >= 22 ? 64 : width >= 44 && height >= 16 ? 48 : 30;
  const logo = width >= 44 && height >= 12 ? asciiLogo(size) : [];
  const sweep = ((frame % 64) + 64) % 64 - 10;
  const center = (line: string): string => {
    const clipped = fitLine(line, width);
    return " ".repeat(Math.max(0, Math.floor((width - terminalWidth(clipped)) / 2))) + clipped;
  };
  const artWidth = Math.max(0, ...logo.map(terminalWidth));
  const inset = " ".repeat(Math.max(0, Math.floor((width - artWidth) / 2)));
  const body = [
    ...logo.map((line, y) => inset + [...line].map((cell, x) => {
      if (cell === " ") return cell;
      const distance = Math.abs(x + y * 0.7 - sweep);
      return distance < 2 ? theme.accent(cell) : distance < 5 ? theme.silver(cell) : theme.muted(cell);
    }).join("")),
    ...(logo.length ? [""] : []),
    center(theme.silver("GOBIDGROUP TALOS")),
    ...(height >= logo.length + 5 ? [center(theme.muted("/model  ·  /resume  ·  /help"))] : []),
  ].slice(0, height);
  const top = Math.max(0, Math.floor((height - body.length) / 2));
  return [...Array<string>(top).fill(""), ...body];
}
