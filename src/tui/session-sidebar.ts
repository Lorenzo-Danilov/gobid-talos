import type { TuiTheme } from "./branding.js";
import type { ActivityGroup } from "./activity-screen.js";
import type { ActivityTask } from "./activity-card.js";
import { fitLine, oneLine, terminalWidth, wrapText } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { BRAND_NAME, paintPermissionMode } from "./status-line.js";
import { TALOS_WORDMARK, TALOS_WORDMARK_WIDTH } from "./talos-wordmark.js";

export type SidebarMcpState = "connected" | "failed" | "auth" | "pending" | "disabled";
export type SidebarSection = "mcp" | "todo";
export interface SessionSidebarData {
  readonly title: string;
  readonly context?: { readonly tokens: number; readonly percent?: number; readonly archived?: number };
  readonly cost?: number;
  readonly mcp: readonly { readonly name: string; readonly state: SidebarMcpState }[];
  readonly groups: readonly ActivityGroup[];
  readonly location?: string;
  readonly brand?: { readonly project: string; readonly permissions?: string };
}
export interface SessionSidebarOptions {
  readonly height?: number;
  readonly fill?: string;
  readonly closed?: ReadonlySet<SidebarSection>;
}

const PAD = "  ";
const link = (href: string, text: string) => `\x1b]8;;${href}\x1b\\${text}\x1b]8;;\x1b\\`;
const spread = (left: string, right: string, width: number) =>
  left + " ".repeat(Math.max(1, width - terminalWidth(left) - terminalWidth(right))) + right;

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

function mcpLabel(state: SidebarMcpState): string {
  if (state === "connected") return tr("Collegato", "Connected");
  if (state === "failed") return tr("Errore", "Error");
  if (state === "auth") return tr("Accesso richiesto", "Sign-in required");
  if (state === "disabled") return tr("Disattivato", "Disabled");
  return tr("Da collegare", "Not connected");
}

function mcpDot(state: SidebarMcpState, t: TuiTheme): string {
  if (state === "connected") return t.green("●");
  if (state === "failed") return t.red("●");
  if (state === "auth" || state === "pending") return t.yellow("●");
  return t.dark("○");
}

function sectionHeader(section: SidebarSection, label: string, summary: string, count: string, collapsible: boolean, open: boolean, t: TuiTheme, width: number): string {
  const arrow = collapsible ? t.silver(open ? "▼ " : "▶ ") : "";
  const text = arrow + t.bold(t.silver(label)) + (summary && !open ? t.muted(" " + summary) : "");
  const head = collapsible ? link(`talos-sidebar:toggle:${section}`, text) : text;
  return open ? spread(head, t.muted(count), width) : head;
}

function contextRows(data: SessionSidebarData, width: number, t: TuiTheme): string[] {
  const context = data.context && data.context.tokens > 0 ? data.context : undefined;
  const cost = data.cost && data.cost > 0 ? tr("{cost} spesi", "{cost} spent", { cost: `$${data.cost.toFixed(2)}` }) : "";
  if (!context && !cost) return [];
  const title = t.bold(t.silver(tr("Contesto", "Context")));
  const percent = context?.percent;
  const rows = percent === undefined ? [title] : [spread(title, t.muted(`${percent}%`), width), usageBar(percent, width, t)];
  const amount = (label: string, value: number, ink: (text: string) => string): string => {
    const count = value.toLocaleString("en-US"), full = tr("{tokens} token", "{tokens} tokens", { tokens: count });
    return spread(t.muted(label), ink(terminalWidth(label) + 1 + terminalWidth(full) <= width ? full : count), width);
  };
  if (context) rows.push(amount(tr("Attivo", "Active"), context.tokens, t.silver));
  if (context?.archived && context.archived > 0) rows.push(amount(tr("Archiviato", "Archived"), context.archived, t.muted));
  if (cost) rows.push(t.muted(cost));
  return rows;
}

function mcpRows(data: SessionSidebarData, width: number, t: TuiTheme, closed: ReadonlySet<SidebarSection>): string[] {
  const list = data.mcp;
  if (!list.length) return [];
  const collapsible = list.length > 2, open = !collapsible || !closed.has("mcp");
  const active = list.filter(item => item.state === "connected").length, failed = list.filter(item => item.state === "failed").length;
  const summary = "(" + tr("{count} attivi", "{count} active", { count: active })
    + (failed ? ", " + tr("{count} con errore", "{count} failed", { count: failed }) : "") + ")";
  const rows = [sectionHeader("mcp", "MCP", summary, `${active}/${list.length}`, collapsible, open, t, width)];
  if (!open) return rows;
  for (const item of list) {
    const status = item.state === "connected" ? "" : mcpLabel(item.state);
    const name = fitLine(oneLine(item.name), Math.max(1, width - 2 - (status ? terminalWidth(status) + 1 : 0)));
    const left = mcpDot(item.state, t) + " " + (item.state === "disabled" ? t.muted : t.silver)(name);
    rows.push(status ? spread(left, (item.state === "failed" ? t.red : t.muted)(status), width) : left);
  }
  return rows;
}

function todoRows(data: SessionSidebarData, width: number, t: TuiTheme, closed: ReadonlySet<SidebarSection>): string[] {
  const groups = data.groups.filter(group => group.tasks.length);
  const tasks = groups.flatMap(group => group.tasks);
  if (!tasks.length) return [];
  const collapsible = tasks.length > 2, open = !collapsible || !closed.has("todo");
  const remaining = tasks.filter(task => task.status !== "completed").length;
  const summary = "(" + tr("{count} da fare", "{count} remaining", { count: remaining }) + ")";
  const rows = [sectionHeader("todo", tr("Attività", "Todo"), summary, `${tasks.length - remaining}/${tasks.length}`, collapsible, open, t, width)];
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
  const info = terminalWidth(project) + 2 + terminalWidth(permission) <= width ? [spread(project, permission, width)]
    : [fitLine(project, width), fitLine(permission, width)];
  return [...TALOS_WORDMARK.map(line => t.accent(line.trimEnd())), "", ...info, ""];
}

function brandRows(brand: SessionSidebarData["brand"], width: number, t: TuiTheme): string[] {
  if (!brand) return [];
  if (width >= TALOS_WORDMARK_WIDTH) return wordmarkRows(brand, width, t);
  const name = t.silver(BRAND_NAME), project = t.muted(" · " + oneLine(brand.project));
  const permission = paintPermissionMode(brand.permissions, t);
  const head = terminalWidth(BRAND_NAME) + 3 <= width ? fitLine(name + project, width) : fitLine(name, width);
  if (terminalWidth(head) + 2 + terminalWidth(permission) <= width) return [spread(head, permission, width), ""];
  return [head, fitLine(permission, width), ""];
}

export function sessionSidebarRows(data: SessionSidebarData, width: number, t: TuiTheme, options: SessionSidebarOptions = {}): readonly string[] {
  const w = Math.max(1, width), inner = Math.max(1, w - PAD.length - 1);
  const closed = options.closed ?? new Set<SidebarSection>();
  const title = wrapText(oneLine(data.title) || tr("Nuova sessione", "New session"), inner, true).slice(0, 2)
    .map(line => link("talos-tasks:open", t.bold(t.silver(line))));
  const body: string[] = [...brandRows(data.brand, inner, t), ...title, ""];
  for (const section of [contextRows(data, inner, t), mcpRows(data, inner, t, closed), todoRows(data, inner, t, closed)]) {
    if (section.length) body.push(...section, "");
  }
  const footer = data.location ? [fitLine(t.muted(data.location.length > inner ? "…" + data.location.slice(-(inner - 1)) : data.location), inner)] : [];
  const height = options.height ?? 0;
  const gap = Math.max(0, height - body.length - footer.length - 1);
  const rows = [...body, ...Array.from({ length: gap }, () => ""), ...footer, ...(height > body.length + footer.length ? [""] : [])];
  const fill = options.fill;
  return rows.map(row => {
    const fitted = PAD + fitLine(row, inner);
    return fill ? fill + fitted.replace(/\x1b\[0m/g, "\x1b[0m" + fill) + " ".repeat(Math.max(0, w - terminalWidth(fitted))) + "\x1b[0m" : fitted;
  });
}
