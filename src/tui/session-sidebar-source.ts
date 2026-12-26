import { homedir } from "node:os";
import { basename } from "node:path";
import type { TuiTheme } from "./branding.js";
import type { ActivityGroup } from "./activity-facts.js";
import { sessionSidebarRows, type SessionSidebarData, type SidebarMcpState, type SidebarSection } from "./session-sidebar.js";
import type { SidebarChats, SidebarView } from "./chat-sidebar.js";

export interface SidebarMcpRuntime {
  configurations(): Readonly<Record<string, { readonly enabled?: boolean }>>;
  connected(name: string): boolean;
  onDemand?(name: string): boolean;
  readonly errors: { has(name: string): boolean };
  readonly authRequired: { has(name: string): boolean };
}

export interface SessionSidebarSourceDeps {
  readonly title: () => string | null;
  readonly started: () => boolean;
  readonly cwd: () => string;
  readonly branch: (cwd: string) => Promise<string | null>;
  readonly context: () => { readonly tokens: number; readonly window: number; readonly archived?: readonly { readonly tokens: number }[]; readonly parts?: readonly { readonly key: string; readonly tokens: number }[] } | undefined;
  readonly compaction?: () => { readonly enabled: boolean; readonly requested: number; readonly at: number | null };
  readonly schedule?: (callback: () => void, ms: number) => void;
  readonly cost: () => number;
  readonly mcp: () => readonly SidebarMcpRuntime[];
  readonly groups: () => readonly ActivityGroup[];
  readonly refresh: () => void;
  readonly permissions?: () => string | undefined;
  readonly now?: () => number;
  readonly chats?: () => Omit<SidebarChats, "view"> | undefined;
  readonly viewed?: () => string;
}

const CONTEXT_TTL_MS = 1000;
const CONTEXT_DETAILS_MS = 60_000;
const BRANCH_TTL_MS = 5000;

export function mcpSidebarState(runtime: SidebarMcpRuntime, name: string, enabled: boolean): SidebarMcpState {
  if (!enabled) return "disabled";
  if (runtime.authRequired.has(name)) return "auth";
  if (runtime.errors.has(name)) return "failed";
  return runtime.connected(name) ? "connected" : runtime.onDemand?.(name) ? "resting" : "pending";
}

export function displayLocation(cwd: string, branch: string | null | undefined, home = homedir()): string {
  const path = home && (cwd === home || cwd.startsWith(home + "/")) ? "~" + cwd.slice(home.length) : cwd;
  return branch ? `${path}:${branch}` : path;
}

export class SessionSidebarSource {
  private readonly closed = new Set<SidebarSection>();
  private context?: { at: number; key: string; value: SessionSidebarData["context"] };
  private branch?: { at: number; cwd: string; value: string | null; pending: boolean };
  constructor(private readonly deps: SessionSidebarSourceDeps) {}

  private contextDetailsUntil = 0;

  private sidebarView: SidebarView = "session";

  get view(): SidebarView { return this.sidebarView; }

  setView(view: SidebarView): void {
    this.sidebarView = view;
  }

  toggle(section: string): boolean {
    if (section === "view-chats" || section === "view-session") { this.setView(section === "view-chats" ? "chats" : "session"); return true; }
    if (section === "context") {
      const open = this.contextDetailsUntil <= this.now();
      this.contextDetailsUntil = open ? this.now() + CONTEXT_DETAILS_MS : 0;
      if (open) {
        const until = this.contextDetailsUntil;
        const schedule = this.deps.schedule ?? ((callback: () => void, ms: number) => { setTimeout(callback, ms).unref?.(); });
        schedule(() => { if (this.contextDetailsUntil === until) { this.contextDetailsUntil = 0; this.deps.refresh(); } }, CONTEXT_DETAILS_MS);
      }
      return true;
    }
    if (section !== "mcp" && section !== "todo") return false;
    if (this.closed.has(section)) this.closed.delete(section); else this.closed.add(section);
    return true;
  }

  private now(): number { return this.deps.now?.() ?? Date.now(); }

  private readContext(): SessionSidebarData["context"] {
    const now = this.now();
    const key = this.deps.viewed?.() ?? "main";
    if (this.context && this.context.key === key && now - this.context.at < CONTEXT_TTL_MS) return this.context.value;
    let value: SessionSidebarData["context"];
    try {
      const reading = this.deps.context();
      const archived = (reading?.archived ?? []).reduce((sum, block) => sum + (Number.isFinite(block.tokens) && block.tokens > 0 ? block.tokens : 0), 0);
      value = reading && reading.tokens > 0
        ? { tokens: reading.tokens, ...(reading.window > 0 ? { window: reading.window, percent: Math.min(100, Math.round(reading.tokens / reading.window * 100)) } : {}),
          ...(reading.parts ? { parts: reading.parts } : {}), ...(this.deps.compaction ? { compaction: this.deps.compaction() } : {}),
          ...(archived > 0 ? { archived: Math.round(archived) } : {}) } : undefined;
    } catch { value = undefined; }
    this.context = { at: now, key, value };
    return value;
  }

  private readBranch(cwd: string): string | null {
    const now = this.now(), cached = this.branch;
    if (cached && cached.cwd === cwd && (cached.pending || now - cached.at < BRANCH_TTL_MS)) return cached.value;
    const entry = { at: now, cwd, value: cached?.cwd === cwd ? cached.value : null, pending: true };
    this.branch = entry;
    this.deps.branch(cwd).then(value => {
      const changed = entry.value !== value;
      this.branch = { at: this.now(), cwd, value, pending: false };
      if (changed) this.deps.refresh();
    }, () => { this.branch = { ...entry, pending: false }; });
    return entry.value;
  }

  data(): SessionSidebarData {
    const mcp = this.deps.mcp().flatMap(runtime => Object.entries(runtime.configurations())
      .map(([name, config]) => ({ name, state: mcpSidebarState(runtime, name, config.enabled !== false) })));
    const cwd = this.deps.cwd();
    const chats = this.deps.chats?.();
    return {
      title: this.deps.title() ?? "",
      context: this.readContext(),
      contextDetails: this.contextDetailsUntil > this.now(),
      cost: this.deps.cost(),
      mcp,
      groups: this.deps.groups(),
      location: displayLocation(cwd, this.readBranch(cwd)),
      brand: { project: basename(cwd) || cwd, permissions: this.deps.permissions?.() },
      ...(chats ? { chats: { ...chats, view: this.sidebarView } } : {}),
    };
  }

  rows(width: number, height: number | undefined, theme: TuiTheme, fill?: string, brand?: "welcome"): readonly string[] | null {
    const parallel = (this.deps.chats?.()?.open.length ?? 0) > 1;
    if (!this.deps.started() && !parallel && this.sidebarView !== "chats") return null;
    const data = this.data();
    const hasContent = parallel || this.sidebarView === "chats" || Boolean(data.context) || data.mcp.length > 0 || data.groups.some(group => group.tasks.length);
    return hasContent ? sessionSidebarRows(data, width, theme, { height, fill, closed: this.closed, brand }) : null;
  }
}
