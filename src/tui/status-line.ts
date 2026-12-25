import { tr } from "./i18n.js";
import { motionClock } from "./reduced-motion.js";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { TuiTheme } from "./branding.js";
import type { ContextArchiveBlock } from "./context-meter.js";
import { formatCost, formatTokenCount, type CostSnapshot } from "./cost-tracker.js";
import { activeActivity } from "../gobidgroup/activity-status.js";
import { fitLine, oneLine, terminalWidth, wrapText } from "./terminal-text.js";


export interface StatusData {
  readonly model: string;
  readonly provider?: string;
  readonly cwd: string;
  readonly effort?: string;
  readonly fast?: boolean;
  readonly vibeMode?: string;
  readonly permissions?: string;
  readonly sessionLabel?: string;
  readonly contextTokens?: number;
  readonly contextWindow?: number;
  readonly contextArchive?: readonly ContextArchiveBlock[];
  readonly contextAutoCompactAt?: number;
  readonly regno?: { readonly done: number; readonly total: number; readonly castles: number } | null;
  readonly cost?: CostSnapshot | null;
  readonly shell?: { readonly running: number; readonly total: number } | null;
  readonly bg?: { readonly running: number; readonly total: number } | null;
  readonly width: number;
}

export type SegmentRender = (d: StatusData, theme: TuiTheme) => string | null;

export interface StatusOptions {
  readonly order?: readonly string[];
  readonly custom?: Readonly<Record<string, SegmentRender>>;
  readonly render?: (d: StatusData, theme: TuiTheme) => string | null;
}

export const DEFAULT_ORDER: readonly string[] = ["usage", "ctx", "cost", "improve", "regno"];

const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
function spinGlyph(): string {
  return SPIN[Math.floor(motionClock() / 90) % SPIN.length]!;
}

function elapsed(since: number): string {
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m${String(s % 60).padStart(2, "0")}s`;
}


function shortModel(model: string): string {
  const slash = model.lastIndexOf("/");
  return (slash >= 0 ? model.slice(slash + 1) : model).replace(/-\d{8}$/, "");
}

function fmtTokens(n: number): string {
  if (n >= 1_000_000) { const v = n / 1_000_000; return `${Number.isInteger(v) ? v : v.toFixed(1)}M`; }
  return n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`;
}

function findGitEntry(start: string): string | null {
  let cur = resolve(start);
  for (;;) {
    const g = join(cur, ".git");
    if (existsSync(g)) return g;
    const parent = dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

let gitCache: { cwd: string; branch: string | null; at: number } | null = null;
function gitBranch(cwd: string): string | null {
  const now = Date.now();
  if (gitCache && gitCache.cwd === cwd && now - gitCache.at < 4000) return gitCache.branch;
  let branch: string | null = null;
  try {
    const dir = findGitEntry(cwd);
    if (dir) {
      let headFile = join(dir, "HEAD");
      if (!existsSync(headFile)) {
        const m = /gitdir:\s*(.+)/.exec(readFileSync(dir, "utf8"));
        if (m && m[1]) headFile = join(m[1].trim(), "HEAD");
      }
      if (existsSync(headFile)) {
        const txt = readFileSync(headFile, "utf8").trim();
        const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(txt);
        branch = ref && ref[1] ? ref[1] : txt.slice(0, 7);
      }
    }
  } catch {
    branch = null;
  }
  gitCache = { cwd, branch, at: now };
  return branch;
}

export const BUILTIN_SEGMENTS: Readonly<Record<string, SegmentRender>> = {
  model: (d, t) => t.accent("◇ ") + t.silver(shortModel(d.model)) + (d.fast ? t.accent(" fast") : ""),
  provider: (d, t) => (d.provider ? t.muted(d.provider) : null),
  dir: (d, t) => t.muted(basename(d.cwd) || d.cwd),
  git: (d, t) => { const b = gitBranch(d.cwd); return b ? t.dark("⎇ ") + t.muted(b) : null; },
  branch: (d, t) => BUILTIN_SEGMENTS["git"]!(d, t),
  effort: (d, t) => (d.effort ? t.muted(`effort ${d.effort}`) : null),
  vibe: (d, t) => (d.vibeMode ? t.accent("~ ") + t.muted(d.vibeMode) : null),
  ctx: (d, t) => {
    if (d.contextTokens === undefined || !d.contextWindow) return null;
    const limit = d.contextAutoCompactAt && d.contextAutoCompactAt < d.contextWindow ? d.contextAutoCompactAt : d.contextWindow;
    const pct = Math.min(100, Math.round((d.contextTokens / limit) * 100));
    return t.muted(`ctx~ ${formatTokenCount(d.contextTokens)}/${fmtTokens(d.contextWindow)}`) + t.dark(` ${pct}%`);
  },
  regno: (d, t) => {
    if (!d.regno || !d.regno.total) return null;
    const r = d.regno;
    const head = r.castles > 1 ? `◆ ${r.castles} gruppi · ${r.done}/${r.total}` : `◆ ${r.done}/${r.total}`;
    return "\x1b]8;;talos-tasks:open\x1b\\" + t.silver(`[ ${tr("Attività", "Activities")} ${r.done}/${r.total} ]`) + "\x1b]8;;\x1b\\" + (d.width < 140 ? t.dark(" Ctrl+G") : "");
  },
  bg: (d, t) => BUILTIN_SEGMENTS["shell"]!(d, t),
  shell: (d, t) => {
    const b = d.shell ?? d.bg;
    if (!b || b.running <= 0) return null;
    return t.silver(tr("{count} shell attive", "{count} shells running", { count: b.running })) + t.dark(" /shell");
  },
  time: (_d, t) => {
    const dt = new Date();
    const hh = String(dt.getHours()).padStart(2, "0");
    const mm = String(dt.getMinutes()).padStart(2, "0");
    return t.dark(`${hh}:${mm}`);
  },
  cost: (d, t) => {
    const c = d.cost;
    if (!c || !c.anyPriced || c.totalCost <= 0) return null;
    const head = t.accent("$ ") + t.silver(formatCost(c.totalCost).slice(1));
    const cur = c.current;
    if (cur && cur.priced && c.perModel.length > 1 && cur.cost > 0) {
      return head + t.dark(` (${formatCost(cur.cost)} cur)`);
    }
    return head;
  },
  improve: (_d, t) => {
    const a = activeActivity("improve");
    if (!a) return null;
    const label = a.label || "auto-miglioramento";
    const head = t.accent(spinGlyph() + " ") + t.silver(label);
    return head + t.dark(` ${elapsed(a.since)}`);
  },
  usage: (d, t) => {
    const c = d.cost;
    if (!c || (c.totalPromptTokens === 0 && c.totalOutputTokens === 0)) return null;
    const cache = c.totalCacheReadTokens + c.totalCacheWriteTokens;
    let line = t.muted(tr("Token nuovi {count}", "New tokens {count}", { count: formatTokenCount(c.totalInputTokens) }));
    if (cache > 0) line += t.dark(` · cache ${formatTokenCount(cache)}`);
    return line + t.dark(` · out ${formatTokenCount(c.totalOutputTokens)}`);
  },
};

export function buildStatusLine(d: StatusData, theme: TuiTheme, opts: StatusOptions = {}): string {
  if (opts.render) {
    const s = opts.render(d, theme);
    return s == null ? "" : fitLine("  " + s, Math.max(0, d.width - 1));
  }
  const order = opts.order && opts.order.length ? opts.order : DEFAULT_ORDER;
  const reg: Record<string, SegmentRender> = { ...BUILTIN_SEGMENTS, ...(opts.custom ?? {}) };
  const segs = order
    .map((id) => { try { return reg[id]?.(d, theme) ?? null; } catch { return null; } })
    .filter((x): x is string => Boolean(x));
  if (!segs.length) return "";
  const sep = theme.dark("  ·  ");
  const vis = [...segs];
  while (vis.length > 1 && terminalWidth("  " + vis.join(sep)) > d.width - 2) vis.pop();
  return fitLine("  " + vis.join(sep), Math.max(0, d.width - 1));
}

export function permissionModeLabel(mode: string | undefined): string {
  const labels: Record<string, string> = {
    normal: tr("Conferma azioni", "Ask before actions"),
    acceptEdits: tr("Modifiche automatiche", "Automatic edits"),
    plan: tr("Pianificazione", "Plan"), dontAsk: tr("Nega senza chiedere", "Don't ask"),
    bypassPermissions: tr("Bypass permessi", "Bypass permissions"), auto: tr("Revisione automatica", "Auto review"),
  };
  return labels[mode ?? "normal"] ?? labels["normal"]!;
}

export function paintPermissionMode(mode: string | undefined, theme: TuiTheme): string {
  const label = permissionModeLabel(mode);
  return mode === "bypassPermissions" ? theme.red(label) : mode === "auto" ? theme.yellow(label) : theme.muted(label);
}

export const BRAND_NAME = "GOBIDGROUP TALOS";

export function buildTerminalHeader(d: StatusData, theme: TuiTheme): readonly string[] {
  const width = Math.max(0, d.width - 3);
  const project = oneLine(basename(d.cwd) || d.cwd);
  const mode = permissionModeLabel(d.permissions);
  const brand = theme.silver(BRAND_NAME);
  const permission = paintPermissionMode(d.permissions, theme);
  const right = terminalWidth(mode);
  const leftBudget = Math.max(0, width - right - 2);
  const left = leftBudget < terminalWidth(brand) ? "" : fitLine(brand + theme.muted(" · " + project), leftBudget);
  return ["  " + fitLine((left ? left + " ".repeat(Math.max(2, width - terminalWidth(left) - right)) : "") + permission, width)];
}

export function buildTerminalWelcome(width: number, theme: TuiTheme, accountNote = ""): string {
  const available = Math.max(0, width - 3);
  const shortcuts = [
    { command: "/model", label: tr("Modello", "Model") },
    { command: "/resume", label: tr("Chat recenti", "Recent chats") },
    { command: "/help", label: tr("Guida", "Help") },
  ];
  const items = shortcuts.map(({ command, label }) => theme.accent(command) + " " + theme.muted(label));
  const inline = items.join(theme.dim("  ·  "));
  const lines = terminalWidth(inline) <= available ? [inline] : shortcuts.flatMap(({ command, label }) => {
    if (terminalWidth(command + " " + label) <= available) return [theme.accent(command) + " " + theme.muted(label)];
    return [theme.accent(fitLine(command, available)), ...wrapText(label, Math.max(1, available), true).map(line => theme.muted(line))];
  });
  if (accountNote) lines.push(...wrapText(oneLine(accountNote), Math.max(1, available), true).map(line => theme.muted(line)));
  return "\n" + lines.map(line => fitLine("  " + line, Math.max(0, width - 1))).join("\n") + "\n\n";
}
