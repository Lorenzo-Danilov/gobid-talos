import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import type { PanelInputOptions } from "./input-panel.js";
import { fitLine } from "./terminal-text.js";
import { wrapStyledLine } from "./sidebar-layout.js";
import { stdout } from "node:process";
import { tr } from "./i18n.js";

const wrapped = new WeakSet<object>();

export function providerPanelControl(control: InputControl, theme: TuiTheme, columns: () => number): InputControl {
  if (wrapped.has(control) || !stdout.isTTY) return control;
  let notices: string[] = [];
  const full = (content: readonly string[]): string[] => {
    const width = Math.max(1, columns() - 2), height = Math.max(1, (stdout.rows || 24) - 1);
    const divider = " " + theme.muted("─".repeat(width));
    const rows = [...content];
    while (rows.length < height - 2) rows.push("");
    rows.push(divider, " " + theme.muted(tr("Configurazione provider", "Provider setup")));
    return rows.slice(0, height).map(row => fitLine(row, columns() - 1));
  };
  const proxy = new Proxy(control, { get(target, key) {
    if (key === "write") return (text: string) => {
      notices = [...notices, ...text.trim().split("\n").flatMap(line => wrapStyledLine(line, Math.max(1, columns() - 3)))].slice(-100);
      const divider = theme.muted("─".repeat(Math.max(1, columns() - 2)));
      target.setOverlay(full([" " + theme.bold(tr("Configurazione provider", "Provider setup")), " " + divider, "",
        ...notices.slice(-Math.max(1, (stdout.rows || 24) - 7)).map(line => " " + line)]));
    };
    if (key === "setOverlay") return (lines: string[] | null) => target.setOverlay(lines ? full(lines) : null);
    if (key === "promptInput") return (label: string, options?: PanelInputOptions) => {
      target.setOverlay(null);
      return target.promptInput(label, { panelTitle: tr("Configurazione provider", "Provider setup"), ...options });
    };
    const value = Reflect.get(target, key, target);
    return typeof value === "function" ? value.bind(target) : value;
  } });
  wrapped.add(proxy);
  return proxy;
}
