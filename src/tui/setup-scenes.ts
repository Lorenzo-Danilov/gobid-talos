import type { TuiTheme } from "./branding.js";
import { fitLine, padLine, terminalWidth } from "./terminal-text.js";
import { pixelScene, renderPixelScene } from "./setup-pixels.js";

export function setupScene(name: string, theme: TuiTheme, width: number, height = 16): readonly string[] {
  if (width < 24 || height < 5) return [];
  const center = (text: string) => padLine(" ".repeat(Math.max(0, Math.floor((width - terminalWidth(text)) / 2))) + fitLine(text, width), width);
  const art = renderPixelScene(pixelScene(name), width, height - 2);
  return [center(theme.accent(name.replace(/^gobidgroup-/, "").replace(/-/g, " ").toUpperCase())), "", ...art.map(center)];
}
