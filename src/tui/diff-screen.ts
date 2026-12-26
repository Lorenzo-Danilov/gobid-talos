import { MAIN_BRANCH, type DiffBase, type FileDiff, type HiddenReason, type RepositoryDiff } from "../core/workspace-diff.js";
import type { TuiTheme } from "./branding.js";
import { HORIZONTAL_STEP, HorizontalOffset, sliceCells } from "./horizontal-scroll.js";
import { bandRow, hintRow, ruleRow, themePanel } from "./panel-kit.js";
import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import { commentPrompt, DiffComments, numberedLines, type DiffLine } from "./diff-comments.js";
import { fitLine, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";

const MARKS = { modified: "M", added: "A", deleted: "D", untracked: "?" } as const;

function hiddenLabel(reason: HiddenReason): string {
  if (reason === "secret") return tr("File con segreti: contenuto non mostrato", "File with secrets: content not shown");
  if (reason === "policy") return tr("Lettura non consentita dalle regole del progetto", "Reading not allowed by the project rules");
  if (reason === "binary") return tr("File binario", "Binary file");
  if (reason === "large") return tr("File troppo grande per essere mostrato", "File too large to show");
  return tr("Collegamento o file speciale: contenuto non letto", "Link or special file: content not read");
}

interface DiffRow { readonly text: string; readonly tone: "file" | "hunk" | "added" | "removed" | "context" | "note" | "comment"; readonly target?: DiffLine }

function lineTone(line: string): DiffRow["tone"] {
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("+")) return "added";
  return line.startsWith("-") ? "removed" : "context";
}

function fileRows(file: FileDiff, root: string): readonly DiffRow[] {
  const targets = numberedLines(root, file.path, file.lines);
  return [
    { text: `${MARKS[file.state]}  ${file.path}  +${file.added} -${file.removed}`, tone: "file" },
    ...file.lines.map((line, index): DiffRow => ({ text: line, tone: lineTone(line), ...(targets[index] ? { target: targets[index] } : {}) })),
    ...(file.hidden ? [{ text: hiddenLabel(file.hidden), tone: "note" as const }] : []),
    ...(file.truncated ? [{ text: tr("Il resto del file non è mostrato", "The rest of the file is not shown"), tone: "note" as const }] : []),
    { text: "", tone: "context" },
  ];
}

export function diffRows(repository: RepositoryDiff): readonly DiffRow[] {
  return [
    ...(repository.error ? [{ text: tr("Git non ha risposto: {error}", "Git did not answer: {error}", { error: repository.error }), tone: "note" as const }] : []),
    ...(repository.missingBase ? [{ text: tr("Ramo di confronto non trovato: qui vedi solo le modifiche non salvate in git", "Comparison branch not found: only uncommitted changes are shown here"), tone: "note" as const }] : []),
    ...repository.files.flatMap(file => fileRows(file, repository.root)),
    ...(repository.truncated ? [{ text: tr("Modifiche troppo grandi: elenco incompleto", "Changes too large: incomplete list"), tone: "note" as const }] : []),
    ...(!repository.files.length && !repository.error ? [{ text: tr("Nessuna modifica", "No changes"), tone: "note" as const }] : []),
  ];
}

const branchLabel = (repository: RepositoryDiff): string => repository.branch + (repository.base ? ` ← ${repository.base}` : "");

export function diffText(repositories: readonly RepositoryDiff[]): string {
  if (!repositories.length) return tr("Nessun repository git nel progetto o nelle cartelle aggiunte.", "No git repository in the project or in the added folders.");
  return repositories.map(repository => [`${repository.name} (${branchLabel(repository)}) ${repository.root}`, ...diffRows(repository).map(row => row.text)].join("\n")).join("\n");
}

export class DiffScreen implements TerminalScreen {
  private tab = 0;
  private offset = 0;
  private page = 1;
  private loading = 0;
  private picked: DiffLine | undefined;
  private leaving = false;
  private unsent = false;
  private readonly comments = new DiffComments();
  private readonly horizontal = new HorizontalOffset();
  private tabs: readonly { readonly start: number; readonly end: number }[] = [];
  private rows: readonly (readonly DiffRow[])[];

  constructor(private repositories: readonly RepositoryDiff[], private readonly theme: () => TuiTheme,
    private readonly reload?: (base?: DiffBase) => Promise<readonly RepositoryDiff[]>, private readonly refresh: () => void = () => {}, private base?: DiffBase,
    private readonly send?: (prompt: string) => boolean) {
    this.rows = repositories.map(diffRows);
  }

  private get current(): readonly DiffRow[] {
    const rows = this.rows[this.tab] ?? [];
    if (!this.comments.all.length) return rows;
    return rows.flatMap(row => { const comment = this.comments.at(row.target); return comment ? [row, { text: "  ┃ " + comment.text.replace(/\n/g, " ⏎ "), tone: "comment" as const }] : [row]; });
  }

  private movePick(step: number): void {
    const rows = this.current, usable = rows.flatMap((row, index) => row.target ? [index] : []);
    if (!usable.length) { this.picked = undefined; return; }
    const from = usable.findIndex(index => rows[index]!.target === this.picked);
    const next = from < 0 ? Math.max(0, usable.findIndex(index => index >= this.offset)) : Math.max(0, Math.min(usable.length - 1, from + step));
    this.picked = rows[usable[next]!]!.target;
    const row = usable[next]!;
    this.offset = row < this.offset ? row : row >= this.offset + this.page - 1 ? Math.max(0, row - this.page + 2) : this.offset;
  }

  private pickKey(text: string, key: ScreenKey): boolean {
    if (!this.picked) return false;
    if (key.name === "escape") { this.picked = undefined; return true; }
    const step = { up: -1, down: 1, pageup: -this.page, pagedown: this.page }[key.name ?? ""];
    if (step !== undefined) { this.movePick(step); return true; }
    if (key.name === "return" || key.name === "enter" || text === "c") { this.comments.open(this.picked); return true; }
    if (text === "x" || key.name === "delete") { this.comments.remove(this.picked); return true; }
    return false;
  }

  private submit(): "close" | void {
    if (!this.comments.all.length || !this.send) return;
    if (this.send(commentPrompt(this.comments.all, this.repositories))) { this.comments.clear(); return "close"; }
    this.unsent = true;
  }

  paste(text: string): void { this.comments.type(text); }

  private select(tab: number): void {
    const count = Math.max(1, this.repositories.length);
    this.tab = (tab + count) % count; this.offset = 0; this.picked = undefined; this.horizontal.reset();
  }

  private load(base: DiffBase | undefined): void {
    const request = ++this.loading;
    void this.reload?.(base).then(next => {
      if (request !== this.loading) return;
      if (base !== this.base) this.offset = 0;
      this.picked = undefined;
      this.base = base; this.repositories = next; this.rows = next.map(diffRows);
      this.tab = Math.min(this.tab, Math.max(0, next.length - 1)); this.refresh();
    }, () => {});
  }

  private jumpFile(direction: -1 | 1): void {
    const files = this.current.flatMap((row, index) => row.tone === "file" ? [index] : []);
    const next = direction > 0 ? files.find(index => index > this.offset) : files.filter(index => index < this.offset).at(-1);
    if (next !== undefined) this.offset = next;
  }

  key(text: string, key: ScreenKey): "close" | void {
    if (this.comments.writing) { this.comments.key(text, key); return; }
    if (this.pickKey(text, key)) return;
    if (key.name === "escape" || text === "q" || key.ctrl && key.name === "c") {
      if (!this.comments.all.length || this.leaving) return "close";
      this.leaving = true; return;
    }
    this.leaving = false; this.unsent = false;
    if (text === "c" && this.send) { this.movePick(0); return; }
    if (text === "s") return this.submit();
    if (key.name === "tab") { this.select(this.tab + (key.shift ? -1 : 1)); return; }
    if (/^[1-9]$/.test(text) && Number(text) <= this.repositories.length) { this.select(Number(text) - 1); return; }
    if (key.name === "left" || key.name === "right") { this.horizontal.move(key.name === "left" ? -HORIZONTAL_STEP : HORIZONTAL_STEP); return; }
    if (text === "n" || text === "p") { this.jumpFile(text === "n" ? 1 : -1); return; }
    if (text === "r") { this.load(this.base); return; }
    if (text === "b") { this.load(this.base === undefined ? MAIN_BRANCH : undefined); return; }
    const steps: Readonly<Record<string, number>> = { up: -1, down: 1, pageup: -this.page, pagedown: this.page, home: -Infinity, end: Infinity };
    const step = steps[key.name ?? ""];
    if (step !== undefined) this.scroll(step);
  }

  scroll(delta: number): void { this.offset = Math.max(0, Math.min(Math.max(0, this.current.length - this.page), this.offset + delta)); }
  scrollHorizontal(direction: -1 | 1): void { this.horizontal.move(direction * HORIZONTAL_STEP); }

  pointer(x: number, y: number, press: boolean): boolean {
    const hit = y === 2 && press ? this.tabs.findIndex(tab => x >= tab.start && x <= tab.end) : -1;
    if (hit < 0) return false;
    this.select(hit);
    return true;
  }

  private paint(row: DiffRow, t: TuiTheme): string {
    if (row.tone === "file") return t.bold(t.accent(row.text));
    if (row.tone === "added") return t.green(row.text);
    if (row.tone === "removed") return t.red(row.text);
    if (row.tone === "comment") return t.accent(row.text);
    return row.tone === "context" ? t.silver(row.text) : t.muted(row.text);
  }

  private footer(width: number, p: ReturnType<typeof themePanel>): string {
    const writing = this.comments.writing, count = this.comments.all.length;
    if (writing) {
      const lead = tr("Commento a {place}: ", "Comment on {place}: ", { place: `${writing.target.path}:${writing.target.line}` });
      const room = Math.max(4, width - terminalWidth(fitLine(lead, Math.floor(width / 2))) - 1);
      let shown = writing.text.replace(/\n/g, "⏎") + "▏";
      while (terminalWidth(shown) > room) shown = [...shown].slice(1).join("");
      return fitLine(fitLine(lead, Math.floor(width / 2)) + shown, width);
    }
    const keys = this.leaving ? tr("S invia i commenti · Esc esci senza inviarli", "S send the comments · Esc leave without sending")
      : this.unsent ? tr("S riprova: il messaggio non è partito", "S try again: the message was not sent")
      : this.picked ? tr("↑↓ scegli la riga · Invio scrivi il commento · X toglilo · S invia tutti · Esc fine", "↑↓ choose the line · Enter write the comment · X remove it · S send all · Esc done")
      : this.base === undefined
        ? tr("↑↓ scorri · C commenta · B dal ramo principale · N/P file · R aggiorna · Tab repository · ←→ di lato · Esc chiudi", "↑↓ scroll · C comment · B from the main branch · N/P file · R refresh · Tab repository · ←→ sideways · Esc close")
        : tr("↑↓ scorri · C commenta · B solo non salvate · N/P file · R aggiorna · Tab repository · ←→ di lato · Esc chiudi", "↑↓ scroll · C comment · B uncommitted only · N/P file · R refresh · Tab repository · ←→ sideways · Esc close");
    return hintRow(p, width, keys, count ? tr("Commenti: {count} · S invia", "Comments: {count} · S send", { count }) : "");
  }

  private tabRow(width: number, t: TuiTheme): string {
    let column = 3;
    const cells = this.repositories.map((repository, index) => {
      const label = ` ${index + 1} ${repository.name} ${repository.files.length} `, start = column;
      column += terminalWidth(label) + 1;
      return { start, end: column - 2, text: index === this.tab ? t.selected(label) : t.muted(label) };
    });
    this.tabs = cells.map(({ start, end }) => ({ start, end }));
    return fitLine("  " + cells.map(cell => cell.text).join(" "), width);
  }

  render(width: number, height: number): readonly string[] {
    const t = this.theme(), p = themePanel(t), w = Math.max(1, width - 5), body = Math.max(1, height - 5);
    const repository = this.repositories[this.tab], rows = this.current;
    this.page = body;
    this.scroll(0);
    const offset = this.horizontal.fit(rows.reduce((widest, row) => Math.max(widest, terminalWidth(row.text)), 0), w);
    const place = `${rows.length ? this.offset + 1 : 0}/${rows.length}` + (offset ? ` · → ${offset}` : "");
    return [
      " " + bandRow(p, Math.max(1, width - 2), repository ? `/diff · ${repository.name} · ${branchLabel(repository)}` : "/diff", place),
      this.tabRow(Math.max(1, width - 1), t),
      "  " + ruleRow(p, w),
      ...Array.from({ length: body }, (_, index) => {
        const row = rows[this.offset + index];
        const mark = row?.target && row.target === this.picked ? t.accent("▸ ") : "  ";
        return row ? mark + sliceCells(this.paint(row, t), offset, w) : "";
      }),
      "  " + ruleRow(p, w),
      "  " + this.footer(w, p),
    ].slice(0, height);
  }
}
