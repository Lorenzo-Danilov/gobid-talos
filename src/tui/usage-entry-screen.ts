import type { TerminalScreen, ScreenKey } from "./terminal-screen.js";
import { UsageScreen } from "./usage-screen.js";
import { fitLine, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { bandRow, filledRow, focusRow, hintRow, themePanel } from "./panel-kit.js";

export class UsageEntryScreen implements TerminalScreen {
  private detail?: UsageScreen;
  private index = 0;
  private hovered = -1;
  private origin = { x: 0, y: 0, width: 0 };
  constructor(private readonly options: ConstructorParameters<typeof UsageScreen>[0]) {}
  private open(index: number): void {
    this.detail = new UsageScreen({ ...this.options, analytics: true, initialSection: index === 1 ? 2 : 0 });
  }
  key(text: string, key: ScreenKey): "close" | void {
    if (this.detail) {
      if (this.detail.key(text, key) === "close") { this.detail = undefined; this.hovered = -1; }
      return;
    }
    if (key.name === "escape" || (key.ctrl && key.name === "c")) return "close";
    if (key.name === "up" || key.name === "down" || key.name === "tab") this.index = 1 - this.index;
    if (key.name === "return") this.open(this.index);
    if (text === "1" || text === "2") { this.index = Number(text) - 1; this.open(this.index); }
  }
  scroll(delta: number): void {
    if (this.detail) this.detail.scroll(delta);
    else if (delta) this.index = delta > 0 ? 1 : 0;
  }
  pointer(x: number, y: number, press: boolean): boolean {
    if (this.detail) return this.detail.pointer(x, y, press);
    const index = x >= this.origin.x && x < this.origin.x + this.origin.width && y >= this.origin.y + 5 && y <= this.origin.y + 6
      ? y - this.origin.y - 5 : -1;
    const changed = index !== this.hovered;
    this.hovered = index;
    if (press && index >= 0) { this.index = index; this.open(index); return true; }
    return changed;
  }
  render(width: number, height: number): readonly string[] {
    if (this.detail) return this.detail.render(width, height);
    const t = this.options.theme, p = themePanel(t);
    const w = Math.max(1, Math.min(78, width - 3));
    const x = 1, y = Math.max(0, height - 11);
    this.origin = { x, y, width: w };
    const pad = (text: string) => { const value = fitLine(text, w); return value + " ".repeat(Math.max(0, w - terminalWidth(value))); };
    const card = (text = "") => " ".repeat(x) + filledRow(text, w, p.card, p.text);
    const labels = [tr("1. Vedi i consumi", "1. See usage"), tr("2. Limiti e quando ripartono", "2. Limits and when they reset")];
    const descriptions = [tr("Storico dei consumi", "Usage history"), tr("Disponibilità e ripristini", "Availability and resets")];
    const labelWidth = Math.min(Math.max(...labels.map(terminalWidth)), Math.max(10, Math.floor(w * .53)));
    const choices = labels.map((label, index) => {
      const left = fitLine(label, labelWidth);
      const text = `${index === this.index ? "›" : " "} ${left}${" ".repeat(Math.max(0, labelWidth - terminalWidth(left)))}  ${descriptions[index]}`;
      return index === this.index || index === this.hovered ? " ".repeat(x) + focusRow(text, w, p) : card(t.silver(text));
    });
    const rows = Array.from({ length: height }, () => "");
    const menu = [" ".repeat(x) + bandRow(p, w, tr("Consumi", "Usage")), card(), card(t.muted("  " + tr("Consumi dell’account e ripristino delle quote.", "Account usage and resets."))), card(), card(),
      ...choices, card(), " ".repeat(x) + hintRow(p, w, tr("Invio apri · Esc indietro", "Enter open · Esc back"))];
    menu.forEach((line, index) => { if (y + index < height) rows[y + index] = line; });
    return rows;
  }
}
