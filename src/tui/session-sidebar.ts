import type { TuiTheme } from "./branding.js";
import type { ActivityGroup } from "./activity-screen.js";
import type { ActivityTask } from "./activity-facts.js";
import { fitLine, oneLine, terminalWidth, wrapText, hyperlink, spreadRow } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { BRAND_NAME, paintPermissionMode } from "./status-line.js";
import { TALOS_WORDMARK, TALOS_WORDMARK_WIDTH } from "./talos-wordmark.js";
import { contextInks, paintContext } from "./context-palette.js";
import { chatListRows, sidebarBackRow, type SidebarChats } from "./chat-sidebar.js";

export type SidebarMcpState = "connected" | "failed" | "auth" | "pending" | "resting" | "disabled";
export type SidebarSection = "mcp" | "todo";
export interface SessionSidebarData {
  readonly title: string;
  readonly context?: {
    readonly tokens: number; readonly percent?: number; readonly archived?: number; readonly window?: number;
    readonly parts?: readonly { readonly key: string; readonly tokens: number }[];
    readonly compaction?: { readonly enabled: boolean; readonly requested: number; readonly at: number | null };
  };
  readonly contextDetails?: boolean;
  readonly cost?: number;
  readonly mcp: readonly { readonly name: string; readonly state: SidebarMcpState }[];
  readonly groups: readonly ActivityGroup[];
  readonly location?: string;
  readonly brand?: { readonly project: string; readonly permissions?: string };
  readonly chats?: SidebarChats;
}
export interface SessionSidebarOptions {
  readonly height?: number;
  readonly fill?: string;
  readonly closed?: ReadonlySet<SidebarSection>;
  readonly brand?: "welcome";
}

export const WELCOME_BRAND_NAME = "GOBIDGROUP TALOS";

const PAD = "  ";

export function todoMarker(status: ActivityTask["status"]): string {
  if (status === "completed") return "✓";
  if (status === "running") return "●";
  if (status === "failed") return "✕";
  if (status === "suspended") return "‖";
  return "○";
}

function todoMarkerInk(status: ActivityTask["status"], t: TuiTheme): (text: string) => string {
  if (status === "completed") return t.green;
  if (status === "running") return t.accent;
  if (status === "failed") return t.red;
  if (status === "suspended") return t.yellow;
  return t.dark;
}

function todoInk(status: ActivityTask["status"], t: TuiTheme): (text: string) => string {
  if (status === "completed") return t.muted;
  if (status === "running") return text => t.bold(t.silver(text));
  if (status === "failed") return t.red;
  if (status === "suspended") return t.yellow;
  return t.silver;
}

function usageBar(percent: number, width: number, t: TuiTheme): string {
  const cells = Math.max(1, width);
  const filled = Math.min(cells, Math.max(percent > 0 ? 1 : 0, Math.round(percent / 100 * cells)));
  const ink = percent >= 90 ? t.red : percent >= 70 ? t.yellow : t.accent;
  return ink("━".repeat(filled)) + t.dark("─".repeat(cells - filled));
}

export function mcpStateLabel(state: SidebarMcpState): string {
  if (state === "connected") return tr("Collegato", "Connected");
  if (state === "failed") return tr("Errore", "Error");
  if (state === "auth") return tr("Accesso richiesto", "Sign-in required");
  if (state === "disabled") return tr("Disattivato", "Disabled");
  if (state === "resting") return tr("Pronto, parte al primo uso", "Ready, starts on first use");
  return tr("Da collegare", "Not connected");
}

function mcpDot(state: SidebarMcpState, t: TuiTheme): string {
  if (state === "connected") return t.green("●");
  if (state === "failed") return t.red("●");
  if (state === "auth" || state === "pending") return t.yellow("●");
  return t.dark("○");
}

export const SIDEBAR_MCP_VISIBLE = 4;
export const CONTEXT_COMPACTION_HREF = "talos-context:compaction";

const DEFAULT_CONTEXT_INKS = contextInks();
const shortCount = (n: number): string => n >= 1_000_000 ? `${Math.round(n / 100_000) / 10}M` : n >= 1_000 ? `${Math.round(n / 100) / 10}k` : String(Math.max(0, Math.round(n)));

export function contextCompactionLabel(compaction: NonNullable<NonNullable<SessionSidebarData["context"]>["compaction"]>): string {
  if (!compaction.enabled || compaction.at === null) return tr("Disattivata", "Off");
  return compaction.requested > 0 ? shortCount(compaction.at) : tr("Automatico · {tokens}", "Automatic · {tokens}", { tokens: shortCount(compaction.at) });
}

function contextDetailRows(context: NonNullable<SessionSidebarData["context"]>, width: number, t: TuiTheme): string[] {
  const inks = t.contextInks ?? DEFAULT_CONTEXT_INKS;
  const inkOf = (key: string) => (text: string): string => paintContext(inks, key, text);
  const window = Math.max(1, context.window ?? 0);
  const labels: Record<string, string> = {
    messages: tr("Messaggi", "Messages"), tools: tr("Strumenti di sistema", "System tools"), mcp: tr("Strumenti MCP", "MCP tools"),
    system: tr("Prompt di sistema", "System prompt"),
  };
  const parts = (context.parts ?? []).filter(part => part.tokens > 0);
  const used = parts.reduce((sum, part) => sum + part.tokens, 0);
  const at = context.compaction?.enabled && context.compaction.at !== null ? Math.min(window, context.compaction.at) : window;
  const buffer = Math.max(0, window - Math.max(at, used));
  const free = Math.max(0, window - used - buffer);
  const cells = Math.max(1, width);
  let bar = "", drawn = 0;
  for (const part of parts) {
    const share = Math.max(1, Math.round(part.tokens / window * cells));
    const count = Math.min(cells - drawn, share);
    bar += inkOf(part.key)("━".repeat(count)); drawn += count;
  }
  const bufferCells = Math.min(cells - drawn, Math.round(buffer / window * cells));
  bar += t.dark("─".repeat(Math.max(0, cells - drawn - bufferCells))) + inkOf("buffer")("┄".repeat(Math.max(0, bufferCells)));
  const percent = (tokens: number): string => `${(tokens / window * 100).toFixed(1)}%`;
  const row = (key: string, label: string, tokens: number, square = "■"): string => {
    const right = shortCount(tokens).padStart(6) + " " + percent(tokens).padStart(6);
    return spreadRow(inkOf(key)(square) + " " + t.silver(fitLine(label, Math.max(1, width - 16))), t.muted(right), width);
  };
  const rows = [bar];
  for (const part of parts) rows.push(row(part.key, labels[part.key] ?? part.key, part.tokens));
  if (context.archived && context.archived > 0) rows.push(spreadRow(inkOf("archived")("■") + " " + t.muted(tr("Archiviato", "Archived")), t.muted(shortCount(context.archived).padStart(6) + " " + "—".padStart(6)), width));
  if (buffer > 0) rows.push(row("buffer", tr("Buffer compattazione", "Compaction buffer"), buffer));
  rows.push(spreadRow(t.dark("□") + " " + t.muted(tr("Spazio libero", "Free space")), t.muted(shortCount(free).padStart(6) + " " + percent(free).padStart(6)), width));
  if (context.compaction) {
    rows.push("");
    const label = t.muted(tr("Compattazione auto", "Auto-compact"));
    const value = hyperlink(CONTEXT_COMPACTION_HREF, t.silver("[ " + contextCompactionLabel(context.compaction) + " ▾ ]"));
    if (terminalWidth(label) + 2 + terminalWidth(value) <= width) rows.push(spreadRow(label, value, width));
    else rows.push(label, value);
  }
  return rows;
}


const MCP_OPEN_HREF = "talos-mcp:open";

function sectionHeader(section: SidebarSection, label: string, summary: string, count: string, collapsible: boolean, open: boolean, t: TuiTheme, width: number, labelHref?: string): string {
  const arrow = collapsible ? t.silver(open ? "▼ " : "▶ ") : "";
  const title = labelHref ? hyperlink(labelHref, t.bold(t.silver(label))) : t.bold(t.silver(label));
  const rest = summary && !open ? t.muted(" " + summary) : "";
  const head = labelHref ? (collapsible ? hyperlink(`talos-sidebar:toggle:${section}`, arrow) : "") + title + rest
    : collapsible ? hyperlink(`talos-sidebar:toggle:${section}`, arrow + title + rest) : title + rest;
  return open ? spreadRow(head, t.muted(count), width) : head;
}

function contextRows(data: SessionSidebarData, width: number, t: TuiTheme): string[] {
  const context = data.context && data.context.tokens > 0 ? data.context : undefined;
  const cost = data.cost && data.cost > 0 ? tr("{cost} spesi", "{cost} spent", { cost: `$${data.cost.toFixed(2)}` }) : "";
  if (!context && !cost) return [];
  const title = t.bold(t.silver(tr("Contesto", "Context")));
  const percent = context?.percent;
  const rows = percent === undefined ? [title] : [spreadRow(title, t.muted(`${percent}%`), width), usageBar(percent, width, t)];
  const amount = (label: string, value: number, ink: (text: string) => string): string => {
    const count = value.toLocaleString("en-US"), full = tr("{tokens} token", "{tokens} tokens", { tokens: count });
    return spreadRow(t.muted(label), ink(terminalWidth(label) + 1 + terminalWidth(full) <= width ? full : count), width);
  };
  if (context) rows.push(amount(tr("Attivo", "Active"), context.tokens, t.silver));
  if (context?.archived && context.archived > 0) rows.push(amount(tr("Archiviato", "Archived"), context.archived, t.muted));
  if (cost) rows.push(t.muted(cost));
  if (context && (context.parts?.length || context.compaction)) {
    const pinned = !data.groups.some(group => group.tasks.length);
    const open = pinned || data.contextDetails === true;
    if (!pinned) rows.push(hyperlink("talos-sidebar:toggle:context", t.silver(open ? "▼ " : "▶ ") + t.muted(open ? tr("Nascondi dettagli", "Hide details") : tr("Dettagli contesto", "Context details"))));
    if (open) rows.push(...contextDetailRows(context, width, t));
  }
  return rows;
}

function mcpRows(data: SessionSidebarData, width: number, t: TuiTheme, closed: ReadonlySet<SidebarSection>): string[] {
  const list = data.mcp;
  if (!list.length) return [];
  const collapsible = list.length > 2, open = !collapsible || !closed.has("mcp");
  const active = list.filter(item => item.state === "connected").length, failed = list.filter(item => item.state === "failed").length;
  const summary = "(" + tr("{count} attivi", "{count} active", { count: active })
    + (failed ? ", " + tr("{count} con errore", "{count} failed", { count: failed }) : "") + ")";
  const rows = [sectionHeader("mcp", "MCP", summary, `${active}/${list.length}`, collapsible, open, t, width, MCP_OPEN_HREF)];
  if (!open) return rows;
  for (const item of list.slice(0, SIDEBAR_MCP_VISIBLE)) {
    const status = item.state === "connected" ? "" : mcpStateLabel(item.state);
    const name = fitLine(oneLine(item.name), Math.max(1, width - 2 - (status ? terminalWidth(status) + 1 : 0)));
    const left = mcpDot(item.state, t) + " " + (item.state === "disabled" ? t.muted : t.silver)(name);
    rows.push(status ? spreadRow(left, (item.state === "failed" ? t.red : t.muted)(status), width) : left);
  }
  const hidden = list.length - SIDEBAR_MCP_VISIBLE;
  if (hidden > 0) rows.push(hyperlink(MCP_OPEN_HREF, t.muted(tr("+{count} altri · mostra tutti", "+{count} more · show all", { count: hidden }))));
  return rows;
}

function todoRows(data: SessionSidebarData, width: number, t: TuiTheme, closed: ReadonlySet<SidebarSection>): string[] {
  const groups = data.groups.filter(group => group.tasks.length);
  const tasks = groups.flatMap(group => group.tasks);
  if (!tasks.length) return [];
  const collapsible = tasks.length > 2, open = !collapsible || !closed.has("todo");
  const remaining = tasks.filter(task => task.status !== "completed").length;
  const summary = "(" + (remaining ? tr("{count} da fare", "{count} remaining", { count: remaining }) : tr("completata", "completed")) + ")";
  const rows = [sectionHeader("todo", tr("Attività", "To do"), summary, `${tasks.length - remaining}/${tasks.length}`, collapsible, open, t, width)];
  if (!open) return rows;
  for (const group of groups) {
    if (groups.length > 1) rows.push(...wrapText(oneLine(group.title), width, true).map(line => t.dark(line)));
    for (const task of group.tasks) {
      const marker = todoMarkerInk(task.status, t)(todoMarker(task.status)) + " ", ink = todoInk(task.status, t);
      wrapText(oneLine(task.title), Math.max(1, width - 2), true)
        .forEach((line, index) => rows.push((index ? "  " : marker) + ink(line)));
    }
  }
  return rows;
}

function wordmarkRows(brand: NonNullable<SessionSidebarData["brand"]>, width: number, t: TuiTheme): string[] {
  const project = t.muted(oneLine(brand.project)), permission = paintPermissionMode(brand.permissions, t);
  const info = terminalWidth(project) + 2 + terminalWidth(permission) <= width ? [spreadRow(project, permission, width)]
    : [fitLine(project, width), fitLine(permission, width)];
  return [...TALOS_WORDMARK.map(line => t.accent(line.trimEnd())), "", ...info, ""];
}

function welcomeRows(brand: NonNullable<SessionSidebarData["brand"]>, width: number, t: TuiTheme): string[] {
  const pad = (cells: number): string => " ".repeat(Math.max(0, Math.floor((width - cells) / 2)));
  const mark = pad(TALOS_WORDMARK_WIDTH);
  const rows = wordmarkRows(brand, width, t).slice(TALOS_WORDMARK.length);
  return [...TALOS_WORDMARK.map(line => mark + t.accent(line.trimEnd())), "",
    pad(terminalWidth(WELCOME_BRAND_NAME)) + t.accent(WELCOME_BRAND_NAME), ...rows];
}

function brandRows(brand: SessionSidebarData["brand"], width: number, t: TuiTheme, welcome = false): string[] {
  if (!brand) return [];
  if (width >= TALOS_WORDMARK_WIDTH) return welcome ? welcomeRows(brand, width, t) : wordmarkRows(brand, width, t);
  const name = t.silver(BRAND_NAME), project = t.muted(" · " + oneLine(brand.project));
  const permission = paintPermissionMode(brand.permissions, t);
  const head = terminalWidth(BRAND_NAME) + 3 <= width ? fitLine(name + project, width) : fitLine(name, width);
  if (terminalWidth(head) + 2 + terminalWidth(permission) <= width) return [spreadRow(head, permission, width), ""];
  return [head, fitLine(permission, width), ""];
}

export function sessionSidebarRows(data: SessionSidebarData, width: number, t: TuiTheme, options: SessionSidebarOptions = {}): readonly string[] {
  const w = Math.max(1, width), inner = Math.max(1, w - PAD.length - 1);
  const closed = options.closed ?? new Set<SidebarSection>();
  const title = wrapText(oneLine(data.title) || tr("Nuova sessione", "New session"), inner, true).slice(0, 2)
    .map(line => hyperlink("talos-tasks:open", t.bold(t.silver(line))));
  const chats = data.chats;
  const body: string[] = [...brandRows(data.brand, inner, t, options.brand === "welcome"), ...(chats?.view === "chats" ? [sidebarBackRow(inner, t), ""] : [])];
  if (chats?.view === "chats") body.push(...chatListRows(chats, inner, t), "");
  else {
    body.push(...title, "");
    for (const section of [contextRows(data, inner, t), mcpRows(data, inner, t, closed), todoRows(data, inner, t, closed)]) {
      if (section.length) body.push(...section, "");
    }
  }
  const footer = data.location ? [fitLine(t.muted(data.location.length > inner ? "…" + data.location.slice(-(inner - 1)) : data.location), inner)] : [];
  const height = options.height ?? 0;
  const gap = Math.max(0, height - body.length - footer.length - 1);
  const rows = [...body, ...Array.from({ length: gap }, () => ""), ...footer, ...(footer.length || height > body.length ? [""] : [])];
  const fill = options.fill;
  return rows.map(row => {
    const fitted = PAD + fitLine(row, inner);
    return fill ? fill + fitted.replace(/\x1b\[0m/g, "\x1b[0m" + fill) + " ".repeat(Math.max(0, w - terminalWidth(fitted))) + "\x1b[0m" : fitted;
  });
}
