import type { AgentSessions } from "./agent-sessions.js";
import type { QueueStyle } from "./queue-screen.js";
import { PLAIN_QUEUE_STYLE } from "./queue-screen.js";
import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import { fitLine, oneLine, padLine, terminalWidth } from "./terminal-text.js";
import { reviewRow } from "./review-style.js";
import { tr } from "./i18n.js";
import { agentLabel } from "./agent-label.js";
import { bandRow, hintRow, ruleRow } from "./panel-kit.js";

export class AgentDirectoryScreen implements TerminalScreen {
  private selected: string;
  private page = 1;
  private hits: { row: number; id: string }[] = [];
  private hovered?: string;
  constructor(private readonly sessions: AgentSessions, active: string, private readonly open: (id: string) => void,
    private readonly style: QueueStyle = PLAIN_QUEUE_STYLE) { this.selected = active; }

  render(columns: number, rows: number): readonly string[] {
    const width = Math.max(1, columns - 2), height = Math.max(1, rows), t = this.style;
    const line = (text: string) => " " + fitLine(text, width);
    const p = t.palette?.();
    const divider = p ? " " + ruleRow(p, width) : line(t.muted("─".repeat(width)));
    const sessions = this.sessions.list();
    if (!sessions.some(session => session.id === this.selected)) this.selected = "main";
    const index = Math.max(0, sessions.findIndex(session => session.id === this.selected));
    this.page = Math.max(1, height - 8);
    const start = Math.max(0, Math.min(index - Math.floor(this.page / 2), sessions.length - this.page));
    const selected = sessions[index];
    const heading = tr("Collaboratori della chat", "Chat helpers");
    const frame = [p ? " " + bandRow(p, width, heading) : line(t.heading(heading)), divider,
      line(t.muted(tr("Scegli una chat: puoi leggere e inviare messaggi all'agente.", "Choose a chat to read and message its agent."))), divider];
    this.hits = [];
    for (const [offset, session] of sessions.slice(start, start + this.page).entries()) {
      const name = session.id === "main" ? tr("Chat principale", "Main chat") : agentLabel(session.actor);
      const state = session.running ? tr("in corso", "running") : tr("disponibile", "ready");
      const nameWidth = Math.max(1, Math.min(26, Math.floor(width * .3)));
      const prefix = `${session.id === this.selected ? "›" : " "} ` + padLine(name, nameWidth);
      const meta = width >= 60 ? "  " + padLine(state, 12) : "";
      const text = prefix + meta + "  " + fitLine(oneLine(session.activity || session.goal), Math.max(1, width - terminalWidth(prefix + meta) - 2));
      this.hits.push({ row: frame.length + 1, id: session.id });
      frame.push(line(reviewRow(text, width, start + offset, session.id === this.selected,
        session.running ? "running" : "ok", this.hovered === session.id, p ?? undefined)));
    }
    if (sessions.length === 1 && height >= 12) frame.push("", line(t.muted(tr("In questa chat non ci sono ancora collaboratori.", "There are no helpers in this chat yet."))));
    while (frame.length < height - 4) frame.push("");
    const helpers = Math.max(0, sessions.length - 1);
    const count = helpers ? `${helpers} ${helpers === 1 ? tr("collaboratore", "helper") : tr("collaboratori", "helpers")}` : "";
    frame.push(divider,
      line(t.muted(oneLine(selected?.goal || tr("Conversazione principale", "Main conversation")))),
      line(t.muted(count)),
      (() => { const keys = tr("↑↓ scegli · Invio / clic apri · Home principale · Ctrl+R / Esc torna", "↑↓ select · Enter / click open · Home main · Ctrl+R / Esc back"); return p ? " " + hintRow(p, width, keys) : line(t.heading(keys)); })());
    if (frame.length > height) {
      this.hits = this.hits.filter(hit => hit.row < height);
      return [...frame.slice(0, height - 1), line(t.muted("Esc"))];
    }
    return frame;
  }

  key(text: string, key: ScreenKey): "close" | void {
    if (key.name === "escape" || key.ctrl && ["r", "c"].includes(key.name ?? "")) return "close";
    if (key.name === "return" || key.name === "enter") { this.open(this.selected); return; }
    if (key.name === "up" || key.name === "down") this.scroll(key.name === "up" ? -1 : 1);
    if (key.name === "pageup" || key.name === "pagedown") this.scroll(key.name === "pageup" ? -this.page : this.page);
    if (key.name === "home") this.scroll(-Infinity);
    if (key.name === "end") this.scroll(Infinity);
  }
  scroll(delta: number): void {
    const items = this.sessions.list(), index = Math.max(0, items.findIndex(session => session.id === this.selected));
    this.selected = items[Math.max(0, Math.min(items.length - 1, index + delta))]?.id ?? "main";
  }
  pointer(_x: number, y: number, press: boolean): boolean {
    const hit = this.hits.find(hit => hit.row === y);
    const changed = this.hovered !== hit?.id; this.hovered = hit?.id;
    if (press && hit) { this.selected = hit.id; this.open(hit.id); return true; }
    return changed;
  }
}
