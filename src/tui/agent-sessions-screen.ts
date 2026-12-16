import {preparationCard} from "./preparation-card.js";
import type { AgentSession, AgentSessions } from "./agent-sessions.js";
import { tr } from "./i18n.js";
import type { QueueStyle } from "./queue-screen.js";
import { PLAIN_QUEUE_STYLE } from "./queue-screen.js";
import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import { fitLine, oneLine, terminalWidth } from "./terminal-text.js";
import { SessionTranscriptLayout } from "./session-transcript-layout.js";
import { agentLabel } from "./agent-label.js";
import { bandRow, hintRow } from "./panel-kit.js";
import { PromptViewport } from "./prompt-viewport.js";

export function sessionDuration(ms: number): string {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
function tokenCount(n: number): string {
  return n < 1000 ? String(n) : n < 1_000_000 ? `${(n / 1000).toFixed(1)}k` : `${(n / 1_000_000).toFixed(1)}m`;
}
function metrics(session: AgentSession): string {
  const total = session.inputTokens + session.outputTokens;
  return `${sessionDuration(session.elapsedMs)} · ${session.usageMissing ? "≥" : ""}${session.usageKnown ? tokenCount(total) : "—"} tokens`;
}

const PROMPT_SEARCH_ROWS = 4000;

export class AgentSessionsScreen implements TerminalScreen {
  private selected = "main";
  private shown = "main";
  private readonly promptViewport = new PromptViewport();
  private get active(): string { return this.shown; }
  private set active(id: string) { this.shown = id; this.store.view(id); }
  private offset = 0;
  private pageSize = 1;
  private maxOffset = 0;
  private follow = true;
  private readonly transcript = new SessionTranscriptLayout();
  focused = false;
  private deleteConfirmation?: { id: string; until: number };

  constructor(private readonly store: AgentSessions, private readonly style: QueueStyle = PLAIN_QUEUE_STYLE,
    private readonly onDelete?: (session: AgentSession) => { ok: boolean; error?: string },
    private readonly rowSite?: (session: AgentSession, width: number) => { lines?: readonly string[]; hidden?: boolean } | undefined) { store.view("main"); }

  private deleteSelected(): void {
    const session = this.store.get(this.selectedId);
    if (!session || session.id === "main" || !this.onDelete) return;
    if (session.running && (this.deleteConfirmation?.id !== session.id || this.deleteConfirmation.until < Date.now())) {
      this.deleteConfirmation = { id: session.id, until: Date.now() + 3000 };
      return;
    }
    this.deleteConfirmation = undefined;
    const result = this.onDelete(session);
    if (result.ok) { this.store.delete(session.id); this.sync(); }
    else this.store.notify(session.id, result.error ?? tr("Eliminazione non riuscita", "Deletion failed"));
  }

  get session(): AgentSession { return this.store.get(this.activeId)!; }

  conversation(width: number, height: number): readonly string[] {
    const session = this.session;
    const original = this.store.conversations.layout(session.id, width)
      ?? this.transcript.lines(session.id, [session.goal, ...session.transcript], Math.max(2, width - 2));
    const preparing=preparationCard(session.generation,width);
    const lines={length:original.length+preparing.length,slice:(start:number,end:number)=>[
      ...original.slice(start,Math.min(end,original.length)),...preparing.slice(Math.max(0,start-original.length),Math.max(0,end-original.length))]};
    this.pageSize = Math.max(1, height);
    this.maxOffset = Math.max(0, lines.length - this.pageSize);
    this.offset = this.follow ? this.maxOffset : Math.min(this.offset, this.maxOffset);
    if (!session.chat || this.offset !== this.maxOffset) return lines.slice(this.offset, this.offset + this.pageSize);
    const start = Math.max(0, lines.length - PROMPT_SEARCH_ROWS);
    const entries = lines.slice(start, lines.length).map((text, index) => ({ id: start + index, text }));
    return this.promptViewport.view(entries, this.pageSize, 0).entries.map(entry => entry?.text ?? "");
  }

  get selectedId(): string { this.sync(); return this.selected; }
  get activeId(): string { this.sync(); return this.active; }
  get available(): boolean { return this.store.hasAgents; }

  sessions(): readonly AgentSession[] { return this.store.list(); }

  open(id: string): boolean {
    if (!this.store.get(id)?.live) return false;
    this.active = id; this.selected = id; this.focused = false;
    this.follow = true; this.offset = 0;
    return true;
  }

  returnToMain(): void {
    this.active = "main";
    this.selected = "main";
    this.focused = false;
    this.follow = true;
    this.offset = 0;
  }

  sync(): void {
    this.transcript.retain(new Set(this.store.list().map(s => s.id)));
    if (!this.store.get(this.active)?.live) this.returnToMain();
    if (!this.store.get(this.selected)?.live) this.selected = this.active;
    if (!this.available) this.focused = false;
    if (this.deleteConfirmation && (!this.focused || this.deleteConfirmation.id !== this.selected || this.deleteConfirmation.until < Date.now())) {
      this.deleteConfirmation = undefined;
    }
  }

  private select(delta: number): void {
    this.sync();
    const sessions = this.store.list();
    const index = sessions.findIndex(s => s.id === this.selected);
    this.selected = sessions[Math.max(0, Math.min(sessions.length - 1, index + delta))]!.id;
    this.focused = true;
  }

  key(_text: string, key: ScreenKey): "close" | void {
    this.sync();
    if (key.name === "delete" && this.focused) { this.deleteSelected(); return; }
    this.deleteConfirmation = undefined;
    if (key.name === "up" || key.name === "down") this.select(key.name === "up" ? -1 : 1);
    else if (key.name === "return" || key.name === "enter") {
      this.active = this.selected;
      this.follow = true;
      this.offset = 0;
      if (this.active === "main") { this.focused = false; return "close"; }
    } else if (key.name === "pageup" || key.name === "pagedown") {
      this.scroll(key.name === "pageup" ? -this.pageSize : this.pageSize);
    } else if (key.name === "end") { this.follow = true; this.offset = this.maxOffset; }
    else if (key.name === "home") { this.follow = false; this.offset = 0; }
  }

  scroll(delta: number): void {
    this.offset = Math.max(0, Math.min(this.maxOffset, this.offset + delta));
    this.follow = this.offset === this.maxOffset;
  }

  preview(width: number, maxRows = 5, idleHelp?: string): readonly string[] {
    this.sync();
    if (!this.available) return [];
    const sessions = this.store.list();
    const capacity = Math.max(1, maxRows - 1);
    const index = Math.max(0, sessions.findIndex(s => s.id === this.selected));
    const start = Math.max(0, Math.min(index - Math.floor(capacity / 2), sessions.length - capacity));
    const deletion = this.onDelete && this.selected !== "main"
      ? this.deleteConfirmation ? tr("[Canc: conferma stop ed elimina]", "[Del: confirm stop and delete]")
        : tr("[Canc: elimina sessione]", "[Del: delete session]") : "";
    const help = this.focused
      ? `${deletion ? deletion + " · " : ""}${tr("↑↓ seleziona · Invio apri", "↑↓ select · Enter open")}`
      : idleHelp ?? tr("↓ sessioni · Alt+A seleziona", "↓ sessions · Alt+A select");
    const range = sessions.length > capacity ? ` [${start + 1}–${Math.min(sessions.length, start + capacity)}/${sessions.length}]` : "";
    const rows = [this.style.muted(fitLine(`  ${help}${range}`, width - 1))];
    for (const s of sessions.slice(start, start + capacity)) {
      const drawn = this.rowSite?.(s, width);
      if (drawn?.hidden) continue;
      const indicator = this.focused && s.id === this.selected ? ">" : " ";
      const name = `  ${indicator} ${s.id === this.active ? "*" : " "} ${oneLine(agentLabel(s.actor))}`;
      if (drawn?.lines?.length) {
        const custom = fitLine(`  ${indicator} ` + oneLine(drawn.lines[0]!), width - 1);
        rows.push(s.id === this.selected && this.focused ? this.style.selected(custom) : this.style.muted(custom));
        continue;
      }
      const tail = `  ${metrics(s)}`;
      const room = Math.max(1, width - 1 - terminalWidth(tail));
      const activity = s.activity ? `  ${oneLine(s.activity)}` : "";
      const label = fitLine(name + activity, room);
      const row = width < 36 ? fitLine(`${name} ${metrics(s)}`, width - 1)
        : label + " ".repeat(Math.max(0, room - terminalWidth(label))) + tail;
      rows.push(s.id === this.selected && this.focused ? this.style.selected(row) : this.style.muted(row));
    }
    return rows;
  }

  render(width: number, height: number): readonly string[] {
    this.sync();
    const h = Math.max(1, height), w = Math.max(1, width - 2);
    const session = this.store.get(this.active)!;
    const palette = this.style.palette?.();
    const title = `${tr("Sessione", "Session")} · ${oneLine(agentLabel(session.actor))}`;
    const heading = palette ? bandRow(palette, width - 1, title, metrics(session)) : this.style.heading(fitLine(` ${title} · ${metrics(session)}`, width - 1));
    const list = this.preview(width, Math.min(6, Math.max(2, Math.floor(h / 3))));
    const keys = tr("↑↓ seleziona · Invio apri · seleziona principale per tornare · PgSu/PgGiù output", "↑↓ select · Enter open · select main to return · PgUp/PgDn output");
    const help = palette ? hintRow(palette, width - 1, keys) : this.style.muted(fitLine(keys, width - 1));
    const head = [heading, ...list, ""];
    const usage = session.usageKnown
      ? `Input: ${tokenCount(session.inputTokens)} · Output: ${tokenCount(session.outputTokens)}`
      : tr("Token non ancora comunicati dal provider.", "Tokens not yet reported by the provider.");
    const blocks = [session.goal, usage, ...session.transcript].filter(Boolean);
    const lines = this.transcript.lines(session.id,
      blocks.length ? blocks : [tr("In attesa di attività…", "Waiting for activity…")], w);
    this.pageSize = Math.max(1, h - head.length - 1);
    this.maxOffset = Math.max(0, lines.length - this.pageSize);
    this.offset = this.follow ? this.maxOffset : Math.min(this.offset, this.maxOffset);
    const body = lines.slice(this.offset, this.offset + this.pageSize).map(line => " " + line);
    const rows = [...head, ...body];
    while (rows.length < h - 1) rows.push("");
    return [...rows.slice(0, Math.max(0, h - 1)), help].map(row => fitLine(row, width - 1));
  }
}
