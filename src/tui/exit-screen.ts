import type { TerminalScreen, ScreenKey } from "./terminal-screen.js";
import type { TuiTheme } from "./branding.js";
import { fitLine, oneLine, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { bandRow, filledRow, focusRow, hintRow, ink, ruleRow, themePanel } from "./panel-kit.js";

export interface ExitResource { readonly id: string; readonly label: string; readonly kind: "shell" | "agent" | "monitor" | "mcp" | "workflow" }
interface ExitOptions {
  readonly theme: () => TuiTheme;
  readonly resources: () => readonly ExitResource[];
  readonly manage: () => TerminalScreen;
  readonly stopAndExit: () => Promise<void>;
  readonly leaveAndExit?: () => Promise<void>;
  readonly cancel: () => void;
}

export class ExitScreen implements TerminalScreen {
  private index = 2;
  private hovered = -1;
  private detail?: TerminalScreen;
  private stopping = false;
  private error = "";
  private hits: { row: number; index: number; width: number }[] = [];
  constructor(private readonly options: ExitOptions) {}
  private choose(index: number): "close" | void {
    if (this.stopping) return;
    this.index = index;
    if (index === 2) { this.options.cancel(); return "close"; }
    if (index === 1) { this.detail = this.options.manage(); return; }
    this.stopping = true;
    void (index === 3 && this.options.leaveAndExit ? this.options.leaveAndExit() : this.options.stopAndExit()).catch(error => { this.stopping = false; this.error = String(error); });
  }
  key(text: string, key: ScreenKey): "close" | void {
    if (this.stopping) return;
    if (this.detail) {
      if (this.detail.key(text, key) === "close") this.detail = undefined;
      return;
    }
    if (key.name === "escape" || key.ctrl && key.name === "c") return this.choose(2);
    if (key.name === "up" || key.name === "down" || key.name === "tab")
      this.index = (this.index + (key.name === "up" || key.shift ? (this.options.leaveAndExit ? 3 : 2) : 1)) % (this.options.leaveAndExit ? 4 : 3);
    if (key.name === "return" || key.name === "enter") return this.choose(this.index);
    if ((this.options.leaveAndExit ? /^[1234]$/ : /^[123]$/).test(text)) return this.choose(Number(text) - 1);
  }
  scroll(delta: number): void { if (this.detail) this.detail.scroll(delta); else if (delta) this.index = (this.index + (delta < 0 ? this.options.leaveAndExit ? 3 : 2 : 1)) % (this.options.leaveAndExit ? 4 : 3); }
  pointer(x: number, y: number, press: boolean): boolean {
    if (this.detail) return this.detail.pointer?.(x, y, press) ?? false;
    const index = this.hits.find(hit => y === hit.row && x >= 1 && x < hit.width + 1)?.index ?? -1;
    const changed = index !== this.hovered; this.hovered = index;
    if (press && index >= 0) { this.choose(index); return true; }
    return changed;
  }
  render(width: number, height: number): readonly string[] {
    if (this.detail) return this.detail.render(width, height);
    const t = this.options.theme(), p = themePanel(t), w = Math.max(1, width - 3), h = Math.max(1, height);
    const row = (text: string) => " " + fitLine(text, w);
    const divider = " " + ruleRow(p, w);
    const resources = this.options.resources();
    const shellCount = resources.filter(item => item.kind === "shell").length;
    const agentCount = resources.filter(item => item.kind === "agent").length;
    const otherCount = resources.length - shellCount - agentCount;
    const lines = Array.from({ length: h }, () => "");
    lines[0] = " " + bandRow(p, w, "/quit");
    if (h > 1) lines[1] = divider;
    if (h > 3) lines[3] = row(t.bold(tr("Lavoro ancora aperto", "Work still running")) + t.muted(` · ${shellCount} shell · ${agentCount} ${tr("agenti", "agents")}${otherCount ? ` · ${otherCount} monitor/MCP/workflow` : ""}`));
    const cap = Math.max(0, h - 14);
    resources.slice(0, cap).forEach((item, index) => {
      const text = item.kind === "shell" ? `● ${oneLine(item.label)}` : `◆ ${item.id}  ${oneLine(item.label)}`;
      const fitted = fitLine(text, w), padded = fitted + " ".repeat(Math.max(0, w - terminalWidth(fitted)));
      lines[5 + index] = " " + filledRow(ink(item.kind === "shell" ? p.success : p.accent, text.slice(0, 1)) + ink(p.text, fitted.slice(1)), w, index % 2 ? p.card : p.base, p.text);
    });
    const start = Math.max(4, h - 8);
    const labels = [tr("1. Ferma tutto ed esci", "1. Stop everything and exit"), tr("2. Gestisci shell", "2. Manage shells"), tr("3. Torna alla chat", "3. Return to chat"), ...(this.options.leaveAndExit ? [tr("4. Esci lasciando i task remoti", "4. Exit leaving remote tasks running")] : [])];
    this.hits = [];
    if (start < h) lines[start] = divider;
    labels.forEach((label, index) => {
      if (start + 1 + index >= h) return;
      const text = fitLine(`${index === this.index ? "›" : " "} ${label}`, w);
      const padded = text + " ".repeat(Math.max(0, w - terminalWidth(text)));
      lines[start + 1 + index] = " " + (index === this.index || index === this.hovered ? focusRow(padded, w, p) : filledRow(ink(index === 0 ? p.error : p.text, padded), w, p.base, p.text));
      this.hits.push({ row: start + 1 + index, index, width: w });
    });
    if (h > 2) lines[h - 3] = divider;
    if (h > 1) lines[h - 2] = this.stopping || this.error ? row(this.error ? t.red(this.error) : t.muted(tr("Arresto dei processi in corso…", "Stopping running processes…"))) : " " + hintRow(p, w, tr("↑↓ scegli · Invio conferma · Esc annulla", "↑↓ choose · Enter confirm · Esc cancel"));
    lines[h - 1] = row(t.dim(tr("Le conversazioni restano salvate. Vengono fermati anche i processi figli.", "Conversations stay saved. Child processes are stopped too.")));
    return lines;
  }
}
