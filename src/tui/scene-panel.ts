import { stdout } from "node:process";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { padLine } from "./terminal-text.js";
import { setupScene } from "./setup-scenes.js";

export function sceneLayout(columns: number, rows: number): { contentWidth: number; artWidth: number } {
  const artWidth = columns >= 104 && rows >= 20 ? Math.min(48, Math.floor(columns * .36)) : 0;
  return { contentWidth: artWidth ? columns - artWidth - 3 : columns, artWidth };
}

export function scenePanel(control: InputControl, opts: { columns(): number; theme(): TuiTheme; name(): string }) {
  const terminalColumns = () => sceneLayout(opts.columns(), stdout.rows || 24).contentWidth;
  const banner = (columns: number, rows: number): readonly string[] => {
    if (sceneLayout(opts.columns(), rows).artWidth || columns < 32 || rows < 22) return [];
    return setupScene(opts.name(), opts.theme(), Math.max(1, columns - 3), Math.min(7, rows - 17));
  };
  const ctl = new Proxy(control, { get(target, key) {
    if (key === "setOverlay") return (lines: string[] | null) => {
      const { contentWidth, artWidth } = sceneLayout(opts.columns(), stdout.rows || 24);
      if (!lines || !artWidth) { target.setOverlay(lines); return; }
      const theme = opts.theme(), art = setupScene(opts.name(), theme, artWidth);
      const top = Math.max(3, Math.floor((lines.length - art.length) / 2));
      target.setOverlay(lines.map((line, i) => padLine(line, contentWidth) + "  "
        + (theme.surface?.(padLine(art[i - top] ?? "", artWidth)) ?? padLine(art[i - top] ?? "", artWidth))));
    };
    const value = Reflect.get(target, key, target);
    return typeof value === "function" ? value.bind(target) : value;
  } });
  return { ctl, terminalColumns, banner };
}
