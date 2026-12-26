import { withKeys } from "./key-bindings.js";
import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";
import { terminalWidth } from "./terminal-text.js";

export const HINT_MIN_ROWS = 20;
const SEPARATOR = " · ";

function shortcuts(): readonly (readonly [string, string])[] {
  return [
    ["/", tr("comandi", "commands")],
    ["@", tr("file", "files")],
    ["!", tr("terminale", "shell")],
    [withKeys("Shift+Tab"), tr("permessi", "permissions")],
    [withKeys("Ctrl+O"), tr("modifiche", "changes")],
  ];
}

export function composerHints(theme: Pick<TuiTheme, "silver" | "dark">, width: number): string {
  let used = 2;
  const shown: string[] = [];
  for (const [key, label] of shortcuts()) {
    const size = terminalWidth(`${key} ${label}`) + (shown.length ? SEPARATOR.length : 0);
    if (used + size > width) break;
    used += size;
    shown.push(theme.silver(key) + theme.dark(" " + label));
  }
  return shown.length ? "  " + shown.join(theme.dark(SEPARATOR)) : "";
}
