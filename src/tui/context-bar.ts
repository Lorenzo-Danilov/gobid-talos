import { tr } from "./i18n.js";
import type { TuiTheme } from "./branding.js";
import type { ContextArchiveBlock } from "./context-meter.js";
import { fitLine, terminalWidth } from "./terminal-text.js";

export const AUTOCOMPACT_WARNING_PERCENT = 20;

export function autoCompactPercentLeft(tokens: number, autoCompactAt: number | undefined): number | null {
  if (!autoCompactAt || !Number.isFinite(autoCompactAt) || autoCompactAt <= 0 || !Number.isFinite(tokens)) return null;
  const left = Math.max(0, Math.min(100, Math.round((autoCompactAt - tokens) / autoCompactAt * 100)));
  return left <= AUTOCOMPACT_WARNING_PERCENT ? left : null;
}

export function autoCompactNotice(left: number, width: number): string {
  if (width >= 90) return tr("Contesto rimasto prima della compattazione automatica: {left}%", "Context left until auto-compact: {left}%", { left });
  return tr("auto-compattazione tra {left}%", "auto-compact in {left}%", { left });
}

export function compactContextTokens(tokens: number, short = false): string {
  const n = Math.max(0, Math.round(tokens));
  if (n >= 999_950) return `${Number((n / 1_000_000).toFixed(short ? 1 : 2))}M`;
  if (n >= 1000) return `${Number((n / 1000).toFixed(short ? 0 : 1))}k`;
  return String(n);
}

export function buildContextBar(tokens: number, window: number, archive: readonly ContextArchiveBlock[],
  width: number, t: TuiTheme, warning = "", autoCompactAt?: number): string {
  const archived = archive.reduce((sum, block) => sum
    + (Number.isFinite(block.tokens) && block.tokens > 0 ? block.tokens : 0), 0);
  const activeRatio = Number.isFinite(tokens) && Number.isFinite(window) && window > 0 ? Math.max(0, tokens / window) : 0;
  const pressure = activeRatio >= 0.9 ? t.red : activeRatio >= 0.7 ? t.yellow : t.accent;
  const short = width < 55;
  const fmt = (n: number): string => compactContextTokens(n, short);
  let label = t.muted(`${width >= 72 ? tr("Contesto~", "Context~") : "Ctx~"} `);
  const active = pressure(`${short ? tr("att ", "act ") : tr("attivo ", "active ")}${fmt(tokens)} (${Math.round(activeRatio * 100)}%)`);
  const archiveText = archived <= 0 ? "" : t.muted(`${short ? "arc " : tr("archivio ", "archive ")}${fmt(archived)}`);
  const model = t.muted(`${tr("modello", "model")} ${fmt(window)}`);
  const compact = autoCompactAt && autoCompactAt > 0
    ? t.muted(`${tr("compatta a", "compact at")} ${fmt(autoCompactAt)}`) : "";
  let values = [active, compact, model, archiveText].filter(Boolean).join(t.dark(" · "));
  if (terminalWidth(label + values + warning) > width) {
    values = [active, compact, archiveText].filter(Boolean).join(t.dark(" · "));
  }
  if (terminalWidth(label + values + warning) > width) {
    label = t.muted("~ ");
    values = [active, archiveText].filter(Boolean).join(t.dark(" · "));
  }
  return fitLine(label + values + warning, width);
}
