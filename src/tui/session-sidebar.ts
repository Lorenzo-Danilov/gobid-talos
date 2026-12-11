import type { TuiTheme } from "./branding.js";
import type { ActivityGroup } from "./activity-screen.js";
import type { ActivityTask } from "./activity-card.js";
import { fitLine, oneLine, terminalWidth, wrapText } from "./terminal-text.js";
import { tr } from "./i18n.js";

export type SidebarMcpState = "connected" | "failed" | "auth" | "pending" | "disabled";
export type SidebarSection = "mcp" | "todo";
export interface SessionSidebarData {
  readonly title: string;
  readonly context?: { readonly tokens: number; readonly percent?: number };
  readonly cost?: number;
  readonly mcp: readonly { readonly name: string; readonly state: SidebarMcpState }[];
  readonly groups: readonly ActivityGroup[];
  readonly location?: string;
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
  if (status === "completed") return "[✓]";
  if (status === "running") return "[•]";
  if (status === "failed") return "[!]";
  if (status === "suspended") return "[-]";
  return "[ ]";
}

function todoInk(status: ActivityTask["status"], t: TuiTheme): (text: string) => string {
  if (status === "running") return t.yellow;
  if (status === "failed") return t.red;
  if (status === "suspended") return t.dark;
  return t.muted;
}

function mcpLabel(state: SidebarMcpState): string {
  if (state === "connected") return tr("Collegato", "Connected");
  if (state === "failed") return tr("Errore", "Error");
  if (state === "auth") return tr("Accesso richiesto", "Sign-in required");
  if (state === "disabled") return tr("Disattivato", "Disabled");
  return tr("Da collegare", "Not connected");
}

function mcpDot(state: SidebarMcpState, t: TuiTheme): string {
  if (state === "connected") return t.green("•");
  if (state === "failed") return t.red("•");
  if (state === "auth" || state === "pending") return t.yellow("•");
  return t.dark("•");
}

function sectionHeader(section: SidebarSection, label: string, summary: string, collapsible: boolean, open: boolean, t: TuiTheme): string {
  const arrow = collapsible ? t.silver(open ? "▼ " : "▶ ") : "";
  const text = arrow + t.bold(t.silver(label)) + (summary && !open ? t.muted(" " + summary) : "");
  return collapsible ? link(`talos-sidebar:toggle:${section}`, text) : text;
}

function contextRows(data: SessionSidebarData, width: number, t: TuiTheme): string[] {
  const rows: string[] = [];
  if (data.context && data.context.tokens > 0) {
    rows.push(t.muted(tr("{tokens} token", "{tokens} tokens", { tokens: data.context.tokens.toLocaleString("en-US") })));
    if (data.context.percent !== undefined) rows.push(t.muted(tr("{percent}% usato", "{percent}% used", { percent: data.context.percent })));
  }
  if (data.cost && data.cost > 0) rows.push(t.muted(tr("{cost} spesi", "{cost} spent", { cost: `$${data.cost.toFixed(2)}` })));
  return rows.length ? [t.bold(t.silver(tr("Contesto", "Context"))), ...rows.map(row => fitLine(row, width))] : [];
}

function mcpRows(data: SessionSidebarData, width: number, t: TuiTheme, closed: ReadonlySet<SidebarSection>): string[] {
  const list = data.mcp;
  if (!list.length) return [];
  const collapsible = list.length > 2, open = !collapsible || !closed.has("mcp");
  const active = list.filter(item => item.state === "connected").length, failed = list.filter(item => item.state === "failed").length;
  const summary = "(" + tr("{count} attivi", "{count} active", { count: active })
    + (failed ? ", " + tr("{count} con errore", "{count} failed", { count: failed }) : "") + ")";
  const rows = [sectionHeader("mcp", "MCP", summary, collapsible, open, t)];
  if (!open) return rows;
  for (const item of list) {
    const status = mcpLabel(item.state);
    const name = fitLine(oneLine(item.name), Math.max(1, width - terminalWidth(status) - 3));
    rows.push(spread(mcpDot(item.state, t) + " " + t.bold(t.silver(name)), (item.state === "failed" ? t.red : t.muted)(status), width));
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
  const rows = [sectionHeader("todo", tr("Attività", "Todo"), summary, collapsible, open, t)];
  if (!open) return rows;
  for (const group of groups) {
    if (groups.length > 1) rows.push(...wrapText(oneLine(group.title), width, true).map(line => t.dark(line)));
    for (const task of group.tasks) {
      const marker = todoMarker(task.status) + " ", ink = todoInk(task.status, t);
      wrapText(oneLine(task.title), Math.max(1, width - marker.length), true)
        .forEach((line, index) => rows.push(ink((index ? " ".repeat(marker.length) : marker) + line)));
    }
  }
  return rows;
}

export function sessionSidebarRows(data: SessionSidebarData, width: number, t: TuiTheme, options: SessionSidebarOptions = {}): readonly string[] {
  const w = Math.max(1, width), inner = Math.max(1, w - PAD.length - 1);
  const closed = options.closed ?? new Set<SidebarSection>();
  const body: string[] = [...wrapText(oneLine(data.title) || tr("Nuova sessione", "New session"), inner, true).slice(0, 2).map(line => t.bold(t.silver(line))), ""];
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
