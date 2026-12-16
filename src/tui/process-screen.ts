import { parseBackgroundDuration, type BackgroundManager, type ProcessSnapshot } from "../core/background.js";
import type { TerminalScreen, ScreenKey } from "./terminal-screen.js";
import type { TuiTheme } from "./branding.js";
import { fitLine, oneLine, plainText, terminalWidth, wrapText } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { bandRow, focusRow, hintRow, ruleRow, themePanel } from "./panel-kit.js";

const statusLabel = (task: ProcessSnapshot) => task.terminationReason === "timeout" ? tr("Limite raggiunto", "Timed out") : task.status === "running" ? tr("In corso", "Running")
  : task.status === "done" ? tr("Completato", "Done") : task.status === "failed" ? tr("Fallito", "Failed") : tr("Terminato", "Stopped");
const placementLabel = (task: ProcessSnapshot) => task.placement === "background" ? "background" : tr("primo piano", "foreground");
const shortDuration = (ms: number) => ms >= 60000 ? `${Math.floor(ms / 60000)}m ${Math.floor(ms % 60000 / 1000)}s` : `${Math.floor(ms / 1000)}s`;
const pad = (text: string, width: number) => { const value = fitLine(text, width); return value + " ".repeat(Math.max(0, width - terminalWidth(value))); };

export class ProcessScreen implements TerminalScreen {
  private selected?: string;
  private details: boolean;
  private query = "";
  private offset = 0;
  private max = 0;
  private hovered?: string;
  private limitInput?: string;
  private limitError = false;
  private hits: { row: number; id: string }[] = [];
  constructor(private readonly manager: BackgroundManager, private readonly tasks: () => readonly ProcessSnapshot[],
    private readonly theme: () => TuiTheme, id?: string) { this.selected = id; this.details = !!id; }
  private items(): readonly ProcessSnapshot[] {
    const all = this.tasks();
    const words = this.query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    const items = this.details ? all : all.filter(task => words.every(word =>
      `${task.id} ${task.description ?? ""} ${task.command} ${task.cwd ?? ""} ${statusLabel(task)} ${placementLabel(task)}`.toLocaleLowerCase().includes(word)));
    if (!items.some(task => task.id === this.selected)) this.selected = items.at(-1)?.id;
    return items;
  }
  key(text: string, key: ScreenKey): "close" | void {
    if (this.limitInput !== undefined) {
      if (key.name === "escape" || key.ctrl && key.name === "c") { this.limitInput = undefined; return; }
      if (key.name === "backspace") this.limitInput = this.limitInput.slice(0, -1);
      else if (key.name === "return" || key.name === "enter") {
        const value = parseBackgroundDuration(this.limitInput);
        if (value === undefined || !this.selected || !this.manager.setBackgroundTimeout(this.selected, value)) this.limitError = true;
        else { this.limitInput = undefined; this.limitError = false; }
      } else if (!key.ctrl && !key.meta && /^[0-9.msh ]+$/i.test(text)) this.limitInput = (this.limitInput + text).slice(0, 20);
      return;
    }
    if (key.ctrl && key.name === "c") return "close";
    if (key.name === "escape" || text === "q" && this.details) {
      if (this.details) { this.details = false; this.offset = 0; return; }
      return "close";
    }
    const tasks = this.items();
    if (this.details && text.toLowerCase() === "t" && !key.ctrl && !key.meta) {
      const task = tasks.find(task => task.id === this.selected);
      if (task?.status === "running" && task.placement === "background") { this.limitInput = task.backgroundTimeoutMs ? `${task.backgroundTimeoutMs / 60000}m` : "0"; this.limitError = false; return; }
    }
    if (key.ctrl && key.name === "k" && this.selected) { this.manager.kill(this.selected); return; }
    if (key.ctrl && key.name === "b" && this.selected) { this.manager.requestTaskBackground(this.selected); return; }
    if (key.name === "return" || key.name === "tab") {
      if (this.selected) { this.details = !this.details; this.offset = 0; }
      return;
    }
    if (this.details) {
      if (key.name === "up" || key.name === "pageup") this.scroll(key.name === "up" ? -1 : -10);
      if (key.name === "down" || key.name === "pagedown") this.scroll(key.name === "down" ? 1 : 10);
      if (key.name === "end") this.offset = 0;
      if (key.name === "home") this.offset = this.max;
      return;
    }
    const index = tasks.findIndex(task => task.id === this.selected);
    if (["up", "down", "pageup", "pagedown", "home", "end"].includes(key.name ?? "")) {
      const next = key.name === "home" ? 0 : key.name === "end" ? tasks.length - 1
        : index + (key.name === "up" ? -1 : key.name === "down" ? 1 : key.name === "pageup" ? -10 : 10);
      this.selected = tasks[Math.max(0, Math.min(tasks.length - 1, next))]?.id;
      return;
    }
    if (key.ctrl && key.name === "u") this.query = "";
    else if (key.name === "backspace") this.query = Array.from(this.query).slice(0, -1).join("");
    else if (text && !key.ctrl && !key.meta && !/[\x00-\x1f\x7f]/.test(text)) this.query += text;
  }
  scroll(delta: number): void {
    if (this.details) this.offset = Math.max(0, Math.min(this.max, this.offset - delta));
    else {
      const tasks = this.items(), index = tasks.findIndex(task => task.id === this.selected);
      this.selected = tasks[Math.max(0, Math.min(tasks.length - 1, index + delta))]?.id;
    }
  }
  pointer(_x: number, y: number, press: boolean): boolean {
    if (this.details) return false;
    const hit = this.hits.find(hit => hit.row === y);
    const changed = this.hovered !== hit?.id;
    this.hovered = hit?.id;
    if (press && hit) { this.selected = hit.id; this.details = true; this.offset = 0; return true; }
    return changed;
  }
  render(width: number, height: number): readonly string[] {
    const t = this.theme(), p = themePanel(t), w = Math.max(1, width - 5);
    const tasks = this.items(), selected = tasks.find(task => task.id === this.selected);
    const index = tasks.findIndex(task => task.id === this.selected);
    const bodyHeight = Math.max(0, height - 7);
    const divider = "  " + ruleRow(p, w);
    const body: string[] = [];
    this.hits = [];
    const stateColor = (task: ProcessSnapshot) => task.terminationReason === "timeout" ? t.yellow : task.status === "running" ? t.green : task.status === "failed" ? t.red : t.muted;
    if (this.details && selected) {
      body.push(t.muted(`PID ${selected.pid ?? "—"}`) + t.dim(" · ") + stateColor(selected)(statusLabel(selected))
        + t.dim(` · ${placementLabel(selected)} · ${shortDuration(selected.elapsedMs)} · exit ${selected.exitCode ?? "—"}`));
      if (selected.cwd) body.push(t.dim(oneLine(selected.cwd)));
      if (selected.description) body.push(t.bold(oneLine(selected.description)));
      if (selected.placement === "background") body.push(t.dim(tr("Limite: {limit}{remaining}", "Limit: {limit}{remaining}", {
        limit: selected.backgroundTimeoutMs ? shortDuration(selected.backgroundTimeoutMs) : tr("nessuno", "none"),
        remaining: selected.status === "running" && selected.deadlineAt ? tr(" · restano {time}", " · {time} left", { time: shortDuration(Math.max(0, selected.deadlineAt - Date.now())) }) : "" })));
      body.push(...wrapText(oneLine(selected.command), w, true).slice(0, 3).map(t.silver), "");
      const output = wrapText(plainText(selected.output || tr("In attesa di output…", "Waiting for output…")), w, true);
      const room = Math.max(0, bodyHeight - body.length);
      this.max = Math.max(0, output.length - room); this.offset = Math.min(this.max, this.offset);
      const start = Math.max(0, output.length - room - this.offset);
      body.push(...output.slice(start, start + room).map(t.silver));
    } else {
      const room = Math.max(1, bodyHeight - 1);
      const start = Math.max(0, Math.min(index - Math.floor(room / 2), tasks.length - room));
      const rightWidth = w >= 75 ? 36 : w >= 46 ? 22 : 0;
      const commandWidth = Math.max(1, w - rightWidth - (rightWidth ? 2 : 0) - 2);
      body.push("  " + t.dim(pad(tr("Processo / comando", "Process / command"), commandWidth))
        + (rightWidth ? t.dim("  " + (rightWidth > 22 ? tr("Stato · posizione · durata", "Status · placement · elapsed") : tr("Stato · durata", "Status · elapsed"))) : ""));
      tasks.slice(start, start + room).forEach(task => {
        const label = `${task.id}  ${oneLine(task.description || task.command)}`;
        const meta = statusLabel(task) + (rightWidth > 22 ? ` · ${placementLabel(task)}` : "") + ` · ${shortDuration(task.elapsedMs)}`;
        const row = t.silver(pad(label, commandWidth)) + (rightWidth ? "  " + stateColor(task)(fitLine(meta, rightWidth)) : "");
        this.hits.push({ row: 4 + body.length, id: task.id });
        body.push(task.id === this.selected || task.id === this.hovered ? focusRow("› " + row, w, p) : "  " + row);
      });
      if (!tasks.length) body.push(t.muted(this.query ? tr("Nessun processo corrispondente.", "No matching processes.")
        : tr("Nessun processo tracciato nella chat.", "No tracked processes in this chat.")));
    }
    const canDetach = selected?.status === "running" && selected.placement === "foreground";
    const canLimit = this.details && selected?.status === "running" && selected.placement === "background";
    const help = (selected?.status === "running" ? tr("Ctrl+K interrompi · ", "Ctrl+K stop · ") : "") + (canLimit ? tr("T limite · ", "T time limit · ") : "") + (canDetach ? "Ctrl+B background · " : "") + (this.details ? tr("↑↓ / PgUp/PgDn output · Tab elenco · Esc indietro", "↑↓ / PgUp/PgDn output · Tab list · Esc back")
      : tr("↑↓ seleziona · Invio output · Esc chiudi", "↑↓ select · Enter output · Esc close"));
    const metadata = this.details && selected ? `${selected.id} · ${this.offset ? tr("Scorrimento output", "Scrolling output") : tr("Output in tempo reale", "Live output")}`
      : `${tasks.length} ${tr("processi", "processes")} · ${index < 0 ? 0 : index + 1}/${tasks.length}`;
    return [" " + bandRow(p, Math.max(1, width - 2), this.details && selected ? `/shell · ${selected.id}` : "/shell", metadata), divider,
      "  " + fitLine(this.limitInput !== undefined ? t.accent(`${this.limitError ? tr("Limite non valido · ", "Invalid limit · ") : ""}${tr("Limite totale: ", "Total limit: ")}${this.limitInput}▏ · 30m / 2h / 0 · Invio / Esc`)
        : this.details ? t.muted(tr("Monitor del processo", "Process monitor"))
        : this.query ? t.silver(`/ ${this.query}▏`) : t.dim(tr("/ Cerca comando, stato o cartella", "/ Search command, status or directory")), w), divider,
      ...Array.from({ length: bodyHeight }, (_, i) => body[i] === undefined ? "" : "  " + fitLine(body[i]!, w)),
      divider, "", "  " + hintRow(p, w, help)].slice(0, height);
  }
}
