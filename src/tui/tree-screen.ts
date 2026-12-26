import { TREE_FILTERS, treeRows, type ChatPoint, type TreeFilter, type TreeRow } from "./chat-tree.js";
import type { TuiTheme } from "./branding.js";
import { bandRow, focusRow, hintRow, ruleRow, themePanel } from "./panel-kit.js";
import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import { fitLine, terminalWidth } from "./terminal-text.js";
import { getLanguage, tr } from "./i18n.js";

const MAX_DEPTH = 12;
const MAX_LABEL = 60;

export interface TreeScreenOptions {
  readonly points: readonly ChatPoint[];
  readonly head: string | null;
  readonly theme: () => TuiTheme;
  readonly label: (id: string) => string;
  readonly setLabel: (id: string, text: string) => void;
  readonly done: (choice: ChatPoint | null) => void;
}

const filterName = (filter: TreeFilter): string => filter === "requests" ? tr("solo richieste", "requests only") : filter === "answers" ? tr("richieste e risposte", "requests and answers")
  : filter === "all" ? tr("tutto", "everything") : tr("solo con etichetta", "labelled only");

function kindMark(row: TreeRow): string {
  return { request: "›", summary: "≡", answer: "●", tool: "·", notice: "·" }[row.point.kind];
}

export class TreeScreen implements TerminalScreen {
  private filter: TreeFilter = "requests";
  private folded: ReadonlySet<string> = new Set();
  private rows: readonly TreeRow[] = [];
  private selected = 0;
  private offset = 0;
  private page = 1;
  private naming: string | undefined;
  private finished = false;

  constructor(private readonly options: TreeScreenOptions) { this.refresh(); this.selected = Math.max(0, this.rows.findIndex(row => row.here)); }

  private refresh(keep = this.rows[this.selected]?.point.id): void {
    this.rows = treeRows(this.options.points, { head: this.options.head, filter: this.filter, folded: this.folded, label: this.options.label });
    const same = this.rows.findIndex(row => row.point.id === keep), here = this.rows.findIndex(row => row.here);
    this.selected = Math.max(0, same >= 0 ? same : here);
  }

  private finish(choice: ChatPoint | null): "close" {
    if (!this.finished) { this.finished = true; this.options.done(choice); }
    return "close";
  }

  dispose(): void { this.finish(null); }

  private fold(row: TreeRow, close: boolean): void {
    if (close && (row.folded || !row.children)) {
      const parent = this.rows.slice(0, this.selected).findLastIndex(item => item.depth < row.depth);
      if (parent >= 0) this.selected = parent;
      return;
    }
    this.folded = new Set(close ? [...this.folded, row.point.id] : [...this.folded].filter(id => id !== row.point.id));
    this.refresh();
  }

  private name(text: string, key: ScreenKey): void {
    const row = this.rows[this.selected];
    if (key.name === "return" || key.name === "enter") { if (row) this.options.setLabel(row.point.id, this.naming ?? ""); this.naming = undefined; this.refresh(); return; }
    if (key.name === "escape" || key.ctrl && key.name === "c") { this.naming = undefined; return; }
    if (key.name === "backspace") { this.naming = [...this.naming ?? ""].slice(0, -1).join(""); return; }
    if (!key.ctrl && !key.meta) this.paste(text);
  }

  paste(text: string): void {
    if (this.naming !== undefined) this.naming = (this.naming + text.replace(/[\x00-\x1f\x7f]+/g, " ")).slice(0, MAX_LABEL);
  }

  key(text: string, key: ScreenKey): "close" | void {
    if (this.naming !== undefined) { this.name(text, key); return; }
    if (key.name === "escape" || text === "q" || key.ctrl && key.name === "c") return this.finish(null);
    const row = this.rows[this.selected];
    if (text === "f") { this.filter = TREE_FILTERS[(TREE_FILTERS.indexOf(this.filter) + 1) % TREE_FILTERS.length]!; this.refresh(); return; }
    const step = { up: -1, down: 1, pageup: -this.page, pagedown: this.page, home: -Infinity, end: Infinity }[key.name ?? ""];
    if (step !== undefined) { this.selected = Math.max(0, Math.min(this.rows.length - 1, this.selected + step)); return; }
    if (!row) return;
    if (key.name === "left" || key.name === "right") { this.fold(row, key.name === "left"); return; }
    if (text === "l") { this.naming = this.options.label(row.point.id); return; }
    if (key.name === "return" || key.name === "enter") return this.finish(row.point);
  }

  scroll(delta: number): void { this.selected = Math.max(0, Math.min(this.rows.length - 1, this.selected + delta)); }

  pointer(_x: number, y: number, press: boolean): boolean {
    const index = this.offset + y - 3;
    if (!press || y < 3 || y >= 3 + this.page || !this.rows[index]) return false;
    this.selected = index;
    return true;
  }

  private line(row: TreeRow, width: number, focused: boolean, t: TuiTheme): string {
    const label = this.options.label(row.point.id), fold = row.folded ? "▸ " : row.children > 1 ? "▾ " : "  ";
    const when = new Date(row.point.ts).toLocaleString(getLanguage(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    const tail = (row.hidden ? "  +" + row.hidden : "") + (row.here ? "  ← " + tr("sei qui", "you are here") : "") + "  " + when;
    const lead = "  ".repeat(Math.min(MAX_DEPTH, row.depth)) + fold + kindMark(row) + " " + (label ? `[${label}] ` : ""), room = Math.max(1, width - terminalWidth(lead) - terminalWidth(tail));
    const body = fitLine(row.point.preview || tr("(senza testo)", "(no text)"), room, true), gap = " ".repeat(Math.max(0, room - terminalWidth(body)));
    if (focused) return focusRow(lead + body + gap + tail, width, themePanel(t));
    return t.accent(lead) + (row.point.kind === "request" ? t.silver(body) : t.muted(body)) + gap + (row.here ? t.green(tail) : t.muted(tail));
  }

  render(width: number, height: number): readonly string[] {
    const t = this.options.theme(), p = themePanel(t), w = Math.max(1, width - 5), body = Math.max(1, height - 4), row = this.rows[this.selected];
    this.page = body;
    this.offset = Math.max(0, Math.min(Math.max(0, this.rows.length - body), this.selected < this.offset ? this.selected : this.selected >= this.offset + body ? this.selected - body + 1 : this.offset));
    return [
      " " + bandRow(p, Math.max(1, width - 2), `${tr("Punti della chat", "Points in the chat")} · ${filterName(this.filter)}`, `${this.rows.length ? this.selected + 1 : 0}/${this.rows.length}`),
      "  " + ruleRow(p, w),
      ...Array.from({ length: body }, (_, index) => {
        const item = this.rows[this.offset + index];
        if (item) return "  " + this.line(item, w, this.offset + index === this.selected, t);
        return index || this.rows.length ? "" : "  " + t.muted(this.filter === "labels" ? tr("Nessun punto con etichetta: L ne mette una", "No labelled points: L adds one") : tr("La chat è ancora vuota", "The chat is still empty"));
      }),
      "  " + ruleRow(p, w),
      this.naming !== undefined ? "  " + fitLine(tr("Etichetta: ", "Label: ") + this.naming + "▏", w)
        : "  " + hintRow(p, w, row?.point.kind === "request" ? tr("↑↓ scegli · Invio modifica e riparti da qui · ←→ ramo · F filtro · L etichetta · Esc chiudi", "↑↓ choose · Enter edit and restart from here · ←→ branch · F filter · L label · Esc close")
          : tr("↑↓ scegli · Invio torna qui · ←→ ramo · F filtro · L etichetta · Esc chiudi", "↑↓ choose · Enter go back here · ←→ branch · F filter · L label · Esc close")),
    ].slice(0, height);
  }
}
