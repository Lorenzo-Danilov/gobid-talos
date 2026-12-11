import { padLine } from "./terminal-text.js";

const NAMED: Readonly<Record<string, string>> = { black: "40", red: "41", green: "42", yellow: "43", blue: "44", magenta: "45", cyan: "46", white: "47", gray: "100", grey: "100" };

export function backgroundSgr(color: unknown): string | undefined {
  if (color === undefined) return undefined;
  if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) return `\x1b[48;2;${[1, 3, 5].map(index => Number.parseInt(color.slice(index, index + 2), 16)).join(";")}m`;
  if (typeof color === "string" && Object.hasOwn(NAMED, color)) return `\x1b[${NAMED[color]}m`;
  throw new Error("backgroundColor mod non valido");
}

export function paintBackground(lines: readonly string[], width: number, color: unknown): string[] {
  const sgr = backgroundSgr(color);
  if (!sgr) return [...lines];
  return lines.map(line => sgr + padLine(line, width).replace(/\x1b\[0?m|\x1b\[49m/g, match => match + sgr) + "\x1b[49m");
}
