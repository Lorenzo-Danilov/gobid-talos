import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";

import type { TalosPermMode } from "../core/config.js";
import { protectedEditDetail } from "../core/protected-files.js";
import { PERMISSION_MODES } from "../core/permission-policy.js";
export type PermMode = TalosPermMode;
export const PERM_CYCLE = PERMISSION_MODES;

export function nextPermMode(mode: PermMode, cycle: readonly PermMode[] = PERM_CYCLE): PermMode {
  const i = cycle.indexOf(mode);
  return cycle[(i + 1) % cycle.length] ?? "normal";
}

const EDIT_ACTIONS: ReadonlySet<string> = new Set(["write_file", "edit_file", "skill_create"]);

export function autoApproves(mode: PermMode, action: string, detail = ""): boolean {
  if (mode === "bypassPermissions") return action !== "hook_permission_request";
  if (mode === "acceptEdits") return EDIT_ACTIONS.has(action) && !protectedEditDetail(detail);
  return false;
}

export function renderModeHint(mode: PermMode, theme: TuiTheme): string {
  if (mode === "normal") return "";
  if (mode === "acceptEdits") {
    return theme.green(tr("> modifiche", "> edits")) + theme.dim(" · Shift+Tab");
  }
  return theme.yellow("> " + permModeLabel(mode)) + theme.dim(" · Shift+Tab");
}

export function renderComposerMode(mode: PermMode, theme: TuiTheme): string {
  if (mode === "acceptEdits") return theme.green("\x1b[7m EDIT \x1b[27m");
  if (mode === "auto") return theme.yellow("\x1b[7m AUTO \x1b[27m");
  if (mode === "plan") return theme.accent("\x1b[7m PLAN \x1b[27m");
  if (mode === "dontAsk") return theme.dark("\x1b[7m DENY \x1b[27m");
  if (mode === "bypassPermissions") return theme.red("\x1b[7m BYPASS \x1b[27m");
  return theme.dark("\x1b[7m ASK \x1b[27m");
}

export function permModeLabel(mode: PermMode): string {
  if (mode === "acceptEdits") return tr("accetta modifiche", "accept edits");
  if (mode === "auto") return tr("auto con revisore", "auto review");
  if (mode === "plan") return tr("pianificazione", "plan");
  if (mode === "dontAsk") return tr("nega senza chiedere", "don't ask");
  if (mode === "bypassPermissions") return tr("bypass permessi", "bypass permissions");
  return tr("normale", "normal");
}
