import { tr } from "./i18n.js";
import { DEFAULT_MEMORY_PALETTE, type MemoryPalette } from "./memory-palette.js";
import { mcpSidebarState, type SidebarMcpRuntime } from "./session-sidebar-source.js";
import type { SidebarMcpState } from "./session-sidebar.js";
import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import { fitLine, oneLine, overlayRow, terminalWidth } from "./terminal-text.js";
import { dimBackdropRows } from "./modal-backdrop.js";
import { type PanelPalette } from "./panel-kit.js";
import { fgRgb } from "./rgb.js";

const RESET = "\x1b[0m";
export const MCP_OVERVIEW_HREF = "talos-mcp:open";

export interface McpOverviewEntry {
  readonly name: string;
  readonly state: SidebarMcpState;
  readonly tools: number;
  readonly error?: string;
}

export type McpOverviewRuntime = SidebarMcpRuntime & { readonly errors: { has(name: string): boolean; get?(name: string): string | undefined } };

export function mcpOverviewEntries(runtimes: readonly McpOverviewRuntime[], toolNames: readonly string[]): readonly McpOverviewEntry[] {
  return runtimes.flatMap(runtime => Object.entries(runtime.configurations()).map(([name, config]) => {
    const state = mcpSidebarState(runtime, name, config.enabled !== false);
    const tools = toolNames.filter(tool => tool.startsWith(`mcp__${name}__`)).length;
    const error = state === "failed" || state === "auth" ? runtime.errors.get?.(name) : undefined;
    return { name, state, tools, ...(error ? { error: oneLine(error) } : {}) };
  }));
}

export function mcpStateLabel(state: SidebarMcpState): string {
  if (state === "connected") return tr("Collegato", "Connected");
  if (state === "failed") return tr("Errore", "Error");
  if (state === "auth") return tr("Accesso richiesto", "Sign-in required");
  if (state === "disabled") return tr("Disattivato", "Disabled");
  return tr("Da collegare", "Not connected");
}

const DOTS: Readonly<Record<SidebarMcpState, readonly [string, string]>> = {
  connected: ["●", "\x1b[38;2;86;196;124m"], failed: ["●", "\x1b[38;2;235;96;96m"], auth: ["●", "\x1b[38;2;235;190;72m"],
  pending: ["●", "\x1b[38;2;235;190;72m"], disabled: ["○", ""],
};

export interface McpOverviewOptions {
  readonly servers: () => readonly McpOverviewEntry[];
  readonly manage: (server?: string) => void;
  readonly close?: () => void;
  readonly backdrop?: readonly string[];
  readonly palette?: () => MemoryPalette;
  readonly panel?: () => PanelPalette;
}

type Action = { readonly kind: "manage"; readonly server?: string } | { readonly kind: "close" };
interface Region { readonly key: string; readonly row: number; readonly start: number; readonly end: number; readonly action: Action }

export class McpOverviewScreen implements TerminalScreen {
  readonly capturesPointer = true;
  private offset = 0;
  private page = 1;
  private total = 0;
  private focus = -1;
  private hover: string | undefined;
  private regions: Region[] = [];
  private box = { left: 0, top: 0, width: 0, height: 0 };
  private readonly backdrop: readonly string[];

  constructor(private readonly options: McpOverviewOptions) {
    this.backdrop = options.backdrop ?? [];
  }

  private get p(): MemoryPalette { return this.options.palette?.() ?? DEFAULT_MEMORY_PALETTE; }

  private run(action: Action): "close" | void {
    if (action.kind === "close") return "close";
    this.options.manage(action.server);
  }

  key(text: string, key: ScreenKey): "close" | void {
    const name = key.name ?? text;
    if (name === "escape" || name === "q" || key.ctrl && name === "c") return "close";
    const servers = this.options.servers();
    if (name === "return") return this.run({ kind: "manage", ...(servers[this.focus] ? { server: servers[this.focus]!.name } : {}) });
    if (name === "g" || name === "m") return this.run({ kind: "manage" });
    if ((name === "down" || name === "tab" && !key.shift) && servers.length) { this.focus = Math.min(servers.length - 1, this.focus + 1); this.reveal(); return; }
    if ((name === "up" || name === "tab" && key.shift) && servers.length) { this.focus = Math.max(-1, this.focus - 1); this.reveal(); return; }
    const steps: Record<string, number> = { pageup: -this.page, pagedown: this.page, home: -Infinity, end: Infinity };
    if (steps[name] !== undefined) this.scroll(steps[name]!);
  }

  private reveal(): void {
    if (this.focus < 0) return;
    if (this.focus < this.offset) this.offset = this.focus;
    else if (this.focus >= this.offset + this.page) this.offset = this.focus - this.page + 1;
  }

  scroll(delta: number): void {
    const limit = Math.max(0, this.total - this.page);
    this.offset = Math.max(0, Math.min(limit, Number.isFinite(delta) ? this.offset + delta : delta > 0 ? limit : 0));
  }

  pointer(x: number, y: number, press: boolean): boolean {
    const column = x - 1, row = y - 1;
    const region = this.regions.find(item => item.row === row && column >= item.start && column <= item.end);
    const changed = region?.key !== this.hover;
    this.hover = region?.key;
    if (!press) return changed;
    const inside = column >= this.box.left && column < this.box.left + this.box.width && row >= this.box.top && row < this.box.top + this.box.height;
    if (!region && !inside) { this.options.close?.(); return true; }
    if (region && this.run(region.action) === "close") this.options.close?.();
    return true;
  }

  render(width: number, height: number): readonly string[] {
    const p = this.p;
    const backdrop = dimBackdropRows(this.backdrop, p.backdrop);
    const rows = Array.from({ length: height }, (_, index) => fitLine(backdrop[index] ?? "", Math.max(1, width - 1)) + RESET);
    const boxWidth = Math.max(24, Math.min(76, width - 6)), inner = boxWidth - 4;
    const servers = this.options.servers();
    const lines: { content: string; bg: string; fg: string; spans: { key: string; start: number; end: number; action: Action }[] }[] = [];
    const add = (content = "", bg = p.panel, fg = p.text, spans: { key: string; start: number; end: number; action: Action }[] = []): void => { lines.push({ content, bg, fg, spans }); };
    const spread = (left: string, right: string): string => left + " ".repeat(Math.max(1, inner - terminalWidth(left) - terminalWidth(right))) + right;
    const connected = servers.filter(server => server.state === "connected").length;
    add("", p.header);
    add(spread("\x1b[1m" + tr("Server MCP", "MCP servers") + "\x1b[22m", p.muted + tr("{count}/{total} collegati", "{count}/{total} connected", { count: connected, total: servers.length }) + RESET), p.header);
    add(tr("Anteprima dei server di questa sessione", "Preview of the servers in this session"), p.header, p.muted);
    add("", p.header);
    add();
    const fixed = lines.length + 5;
    const listRows = Math.max(1, Math.min(Math.max(1, servers.length), height - fixed - 2));
    this.page = listRows;
    this.total = servers.length;
    this.scroll(0);
    if (!servers.length) add(p.muted + tr("Nessun server MCP configurato", "No MCP servers configured") + RESET);
    for (const [index, server] of servers.slice(this.offset, this.offset + listRows).entries()) {
      const at = this.offset + index, key = "server:" + at, active = this.focus === at || this.hover === key;
      const [dot, fixedInk] = DOTS[server.state], tones = this.options.panel?.();
      const ink = tones ? server.state === "connected" ? fgRgb(tones.success) : server.state === "failed" ? fgRgb(tones.error)
        : server.state === "disabled" ? "" : fgRgb(tones.warning) : fixedInk;
      const right = (server.state === "connected" ? "" : mcpStateLabel(server.state) + (server.tools ? " · " : ""))
        + (server.tools ? tr("{count} strumenti", "{count} tools", { count: server.tools }) : "");
      const name = fitLine(server.name, Math.max(4, Math.floor(inner * 0.45)));
      const detail = server.error ? fitLine(server.error, Math.max(1, inner - 4 - terminalWidth(name) - terminalWidth(right) - 3)) : "";
      const left = (ink || p.muted) + dot + RESET + p.text + " " + (active ? "\x1b[1m" : "") + name + "\x1b[22m" + (detail ? p.muted + "  " + detail + RESET : "");
      const face = active ? p.chipOn : "";
      const content = face + spread(left, (server.state === "failed" ? p.error : p.muted) + right + RESET).replace(/\x1b\[0m/g, RESET + face) + RESET;
      add(content, active ? p.chip : p.panel, p.text, [{ key, start: 0, end: inner - 1, action: { kind: "manage", server: server.name } }]);
    }
    if (servers.length > listRows) add(p.muted + `${this.offset + 1}-${Math.min(servers.length, this.offset + listRows)}/${servers.length}` + RESET);
    add();
    add(p.muted + "─".repeat(inner) + RESET);
    const manageLabel = " " + tr("Gestisci MCP", "Manage MCP") + " ", closeLabel = " " + tr("Esc Chiudi", "Esc Close") + " ";
    const manageOn = this.hover === "manage", closeOn = this.hover === "close";
    const closeStart = inner - terminalWidth(closeLabel);
    add((manageOn ? p.chipOn : p.button) + manageLabel + RESET + " ".repeat(Math.max(1, closeStart - terminalWidth(manageLabel))) + (closeOn ? p.chipOn : p.chip) + closeLabel + RESET,
      p.panel, p.text, [{ key: "manage", start: 0, end: terminalWidth(manageLabel) - 1, action: { kind: "manage" } }, { key: "close", start: closeStart, end: inner - 1, action: { kind: "close" } }]);
    add(tr("Clic su un server per gestirlo · Invio apri · Esc chiudi", "Click a server to manage it · Enter open · Esc close"), p.panel, p.muted);
    add();
    const top = Math.max(0, Math.floor((height - lines.length) / 2)), left = Math.max(0, Math.floor((width - boxWidth) / 2));
    this.box = { left, top, width: boxWidth, height: lines.length };
    this.regions = [];
    for (const [index, line] of lines.entries()) {
      const y = top + index;
      if (y >= height) break;
      const fitted = fitLine(line.content, inner);
      const body = line.bg + line.fg + "  " + fitted.replace(/\x1b\[0?m/g, RESET + line.bg + line.fg) + line.bg + line.fg + " ".repeat(Math.max(0, inner - terminalWidth(fitted))) + "  " + RESET;
      rows[y] = overlayRow(backdrop[y] ?? "", left, body, boxWidth, width, p.backdrop);
      for (const span of line.spans) this.regions.push({ key: span.key, row: y, start: left + 2 + span.start, end: left + 2 + span.end, action: span.action });
    }
    return rows;
  }
}
