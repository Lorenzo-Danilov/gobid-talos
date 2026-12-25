import type { TuiTheme } from "./branding.js";
import { ACTIVITY_FILTERS, activityChecklist, activityItems, currentItem, groupToken, isDone, matchesFilter, needsAttention, taskChapters, taskTime, type ActivityFilter, type ActivityGroup,
  type ActivityItem, type ActivityTask, type TaskTime } from "./activity-facts.js";
import { JUMP_ACTION, detailRows, listRows, shownStatus, statusLabel, statusLook, totalTime, type PaneRow, type PaneView } from "./activity-panes.js";
import { activitySidebarRows } from "./activity-sidebar.js";
import { tr } from "./i18n.js";
import { bandRow, clipSpans, hintRow, paintSpans, ruleRow, scrollMark, spanWidth, spread, themePanel, type PanelPalette, type Span } from "./panel-kit.js";
import type { Chapters } from "./task-chapters.js";
import { oneLine, wrapText } from "./terminal-text.js";
import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import { duration } from "./turn-summary.js";

export type { ActivityGroup } from "./activity-facts.js";

export interface ActivityLinks {
  readonly working?: () => boolean;
  readonly chapters?: () => Chapters;
  readonly jump?: (group: string, task: string) => boolean;
  readonly copy?: (text: string) => Promise<boolean>;
  readonly clear?: () => boolean;
  readonly refresh?: () => void;
}

interface Region { readonly y: number; readonly from: number; readonly to: number; readonly action: string }
interface Notice { readonly text: string; readonly tone: "success" | "warning"; readonly until: number }

const MAX_WIDTH = 160;
const SPLIT_WIDTH = 96;
const FRAME_ROWS = 7;
const BODY_TOP = 5;
const NOTICE_MS = 3000;
const SEARCHABLE = 8;
const NOW_ACTION = "now";

export function activityRows(groups: readonly ActivityGroup[], width: number, t: TuiTheme, options: { fill?: string; highlight?: string } = {}): readonly string[] {
  return activitySidebarRows(groups, width, t, { ...options, groupToken });
}

export class ActivityScreen implements TerminalScreen {
  private selected?: string;
  private following = true;
  private hovered?: string;
  private page = false;
  private filter: ActivityFilter = "all";
  private query = "";
  private searching = false;
  private clearing = false;
  private toggled: ReadonlyMap<string, boolean> = new Map();
  private offset = 0;
  private detailOffset = 0;
  private maxOffset = 0;
  private maxDetail = 0;
  private bodyHeight = 1;
  private overDetail = false;
  private split = false;
  private detailFrom = Infinity;
  private reveal = true;
  private regions: readonly Region[] = [];
  private notice?: Notice;

  constructor(private readonly groups: () => readonly ActivityGroup[], private readonly theme: () => TuiTheme, selected?: string, private readonly links: ActivityLinks = {}) {
    if (!selected) return;
    this.selected = selected; this.following = false;
    this.toggled = new Map([[selected.startsWith("group:") ? selected.slice(6) : selected.split(":")[0]!, true]]);
  }

  private items(): readonly ActivityItem[] {
    return activityItems(this.groups(), { filter: this.filter, text: this.query, toggled: this.toggled });
  }

  private current(items = this.items()): ActivityItem | undefined {
    const kept = this.following ? undefined : items.find(item => item.key === this.selected);
    const next = kept ?? currentItem(items);
    if (next?.key !== this.selected) { this.reveal = true; this.detailOffset = 0; }
    this.selected = next?.key;
    return next;
  }

  private select(key: string | undefined): void {
    if (!key) return;
    if (key !== this.selected) this.detailOffset = 0;
    this.selected = key; this.following = false; this.reveal = true;
  }

  private move(step: number, tasksOnly = false): void {
    const items = this.items().filter(item => !tasksOnly || item.task), at = items.findIndex(item => item.key === this.current()?.key);
    this.select(items[Math.max(0, Math.min(items.length - 1, at + step))]?.key);
  }

  private toggle(item: ActivityItem, open = !item.open): void {
    this.toggled = new Map([...this.toggled, [item.token, open]]);
    this.select(`group:${item.token}`);
  }

  private toggleAll(): void {
    const items = this.items().filter(item => !item.task), open = items.some(item => !item.open), at = this.current();
    this.toggled = new Map([...this.toggled, ...items.map(item => [item.token, open] as const)]);
    if (!open && at) this.select(`group:${at.token}`);
    this.reveal = true;
  }

  private showFilter(filter: ActivityFilter): void {
    this.filter = filter; this.offset = 0; this.detailOffset = 0; this.reveal = true;
  }

  private get idle(): boolean { return this.links.working?.() === false; }

  private filters(): readonly { readonly filter: ActivityFilter; readonly count: number }[] {
    const tasks = this.groups().flatMap(group => group.tasks);
    return ACTIVITY_FILTERS.map(filter => ({ filter, count: tasks.filter(task => matchesFilter(task, filter)).length }))
      .filter(({ filter, count }) => filter !== "attention" || count > 0 || this.filter === filter);
  }

  private tell(text: string, tone: Notice["tone"] = "success"): void {
    this.notice = { text, tone, until: Date.now() + NOTICE_MS };
    this.links.refresh?.();
  }

  private jump(): boolean {
    const item = this.current();
    return Boolean(item?.task && this.canJump(item) && this.links.jump!(item.group.slug!, item.task.id));
  }

  private canJump(item: ActivityItem | undefined): boolean {
    return Boolean(this.links.jump && item?.task && taskChapters(this.links.chapters?.() ?? [], item.group, item.task).length);
  }

  private copy(): void {
    const item = this.current();
    if (!item || !this.links.copy) return;
    void this.links.copy(activityChecklist(item.group, task => statusLabel(shownStatus(task.status, this.idle)).toLocaleLowerCase())).catch(() => false)
      .then(done => this.tell(done ? tr("Lista copiata negli appunti", "List copied to the clipboard") : tr("Appunti non disponibili", "Clipboard unavailable"), done ? "success" : "warning"));
  }

  private confirmClear(): void {
    this.clearing = false;
    if (this.links.clear?.()) { this.selected = undefined; this.following = true; this.page = false; this.tell(tr("Liste svuotate", "Lists cleared")); }
    else this.tell(tr("Talos sta lavorando: riprova quando ha finito", "Talos is working: try again when it has finished"), "warning");
  }

  private run(action: string): void {
    if (action === JUMP_ACTION) { this.jump(); return; }
    if (action === NOW_ACTION) { this.query = ""; this.showFilter("all"); this.following = true; this.toggled = new Map(); return; }
    if (action.startsWith("filter:")) { this.showFilter(action.slice(7) as ActivityFilter); return; }
    const item = this.items().find(entry => entry.key === action);
    if (!item) return;
    if (!item.task) { this.toggle(item); return; }
    if (this.selected === action || !this.split) this.page = true;
    this.select(action);
  }

  pointer(x: number, y: number, press: boolean): boolean {
    const action = this.regions.find(region => region.y === y && x >= region.from && x <= region.to)?.action, changed = this.hovered !== action;
    this.hovered = action;
    this.overDetail = this.page || this.split && x > this.detailFrom;
    if (!press || !action) return changed;
    this.run(action);
    return true;
  }

  private searchKey(text: string, key: ScreenKey): boolean {
    if (key.name === "escape") { this.searching = false; this.query = ""; }
    else if (key.name === "return" || key.name === "enter") this.searching = false;
    else if (key.name === "backspace") this.query = Array.from(this.query).slice(0, -1).join("");
    else if (key.ctrl && key.name === "u") this.query = "";
    else if (text && !key.ctrl && !key.meta && !/[\x00-\x1f\x7f]/.test(text)) this.query += text;
    else return false;
    this.offset = 0; this.reveal = true;
    return true;
  }

  key(text: string, key: ScreenKey): "close" | void {
    if (key.ctrl && (key.name === "g" || key.name === "c")) return "close";
    const enter = key.name === "return" || key.name === "enter";
    if (!this.groups().length) return key.name === "escape" || text === "q" ? "close" : undefined;
    if (this.clearing) { if (enter) this.confirmClear(); else if (key.name === "escape" || text) this.clearing = false; return; }
    if (this.searching && this.searchKey(text, key)) return;
    if (key.name === "escape") {
      if (this.page) { this.page = false; this.detailOffset = 0; this.reveal = true; return; }
      if (this.query || this.filter !== "all") { this.query = ""; this.showFilter("all"); return; }
      return "close";
    }
    if (key.name === "tab") {
      const filters = this.filters(), at = filters.findIndex(item => item.filter === this.filter);
      this.showFilter(filters[(at + (key.shift ? filters.length - 1 : 1)) % filters.length]!.filter);
      return;
    }
    if (this.page) { if (this.pageKey(key)) return; }
    else if (this.listKey(key, enter)) return;
    if (key.ctrl || key.meta) return;
    const letter = text.toLocaleLowerCase();
    if (letter === "q") return "close";
    if (letter === "/") { this.page = false; this.searching = true; }
    else if (letter === "v") this.jump();
    else if (letter === "c") this.copy();
    else if (letter === "a") { this.page = false; this.toggleAll(); }
    else if (key.name === "delete" && this.links.clear) this.clearing = true;
    else if (/^[1-4]$/.test(letter)) { const chosen = this.filters()[Number(letter) - 1]; if (chosen) this.showFilter(chosen.filter); }
  }

  private pageKey(key: ScreenKey): boolean {
    const name = key.name ?? "";
    if (name === "left" || name === "right") this.move(name === "left" ? -1 : 1, true);
    else if (name === "up" || name === "down") this.scrollDetail(name === "up" ? -1 : 1);
    else if (name === "pageup" || name === "pagedown") this.scrollDetail((name === "pageup" ? -1 : 1) * this.bodyHeight);
    else if (name === "home" || name === "end") this.detailOffset = name === "home" ? 0 : this.maxDetail;
    else return false;
    return true;
  }

  private listKey(key: ScreenKey, enter: boolean): boolean {
    const name = key.name ?? "", item = this.current();
    if (name === "up" || name === "down") this.move(name === "up" ? -1 : 1);
    else if (name === "pageup" || name === "pagedown") this.move((name === "pageup" ? -1 : 1) * Math.max(1, this.bodyHeight - 2));
    else if (name === "home" || name === "end") this.move(name === "home" ? -Infinity : Infinity);
    else if (name === "left" && item) { if (item.task) this.select(`group:${item.token}`); else this.toggle(item, false); }
    else if (name === "right" && item) { if (item.task) this.page = true; else if (item.open) this.move(1); else this.toggle(item, true); }
    else if (enter && item) { if (item.task) this.page = true; else this.toggle(item); }
    else return false;
    return true;
  }

  private scrollDetail(delta: number): void { this.detailOffset = Math.max(0, Math.min(this.maxDetail, this.detailOffset + delta)); }

  scroll(delta: number): void {
    if (this.page || this.overDetail && this.maxDetail) this.scrollDetail(delta);
    else this.offset = Math.max(0, Math.min(this.maxOffset, this.offset + delta));
  }

  private nowSpans(p: PanelPalette, now: number, time: PaneView["time"]): { readonly spans: readonly Span[]; readonly right: readonly Span[] } {
    if (this.clearing) return { spans: [{ text: tr("Svuotare tutte le liste?", "Clear every list?"), fg: p.warning, bold: true }, { text: "  " + tr("Non si può annullare", "This cannot be undone"), fg: p.muted }], right: [] };
    if (this.notice && this.notice.until > now) return { spans: [{ text: this.notice.text, fg: p[this.notice.tone], bold: true }], right: [] };
    const groups = this.groups(), tasks = groups.flatMap(group => group.tasks.map(task => ({ group, task })));
    const spent = groups.reduce((sum, group) => sum + totalTime(group, { time }), 0);
    const worked: readonly Span[] = spent >= 1000 ? [{ text: tr("{time} di lavoro", "{time} of work", { time: duration(spent) }), fg: p.muted }] : [];
    const lead = (label: string, entry: { group: ActivityGroup; task: ActivityTask }) => {
      const look = statusLook(shownStatus(entry.task.status, this.idle), p, now, time(entry.group, entry.task)?.live);
      return { spans: [{ text: `${look.glyph} ${label}  `, fg: look.color, bold: true }, { text: oneLine(entry.task.title) }], right: worked };
    };
    const running = tasks.find(({ task }) => task.status === "running"), held = tasks.find(({ task }) => needsAttention(task)), next = tasks.find(({ task }) => !isDone(task));
    if (running) return lead(this.idle ? tr("In pausa", "Paused") : tr("Adesso", "Now"), running);
    if (held) return lead(held.task.status === "failed" ? tr("Non riuscita", "Did not work") : tr("In attesa", "On hold"), held);
    if (next) return lead(tr("Prossima", "Next"), next);
    return { spans: [{ text: "✓ " + tr("Tutto concluso", "Everything is done"), fg: p.success, bold: true }], right: worked };
  }

  private filterLabel(filter: ActivityFilter): string {
    return filter === "all" ? tr("Tutte", "All tasks") : filter === "open" ? tr("Da finire", "To finish") : filter === "done" ? tr("Concluse", "Finished") : tr("Da guardare", "Needs a look");
  }

  private filterSpans(p: PanelPalette): readonly (Span & { readonly action?: string })[] {
    const chips = this.filters().flatMap(({ filter, count }) => {
      const on = this.filter === filter, action = `filter:${filter}`, hover = this.hovered === action;
      return [{ text: ` ${this.filterLabel(filter)} ${count} `, bg: on ? p.primary : p.chip, fg: on ? p.onPrimary : filter === "attention" ? p.warning : hover ? p.accent : p.text, bold: on || hover, action }, { text: " " }];
    });
    if (!this.searching && !this.query) return chips;
    const found = this.items().filter(item => item.task).length;
    return [{ text: tr("Cerca", "Looking for") + "  ", fg: p.accent, bold: true }, { text: this.query + (this.searching ? "▏" : "") },
      { text: "  " + (found === 1 ? tr("1 trovata", "1 found") : tr("{count} trovate", "{count} found", { count: found })), fg: p.muted }];
  }

  private hints(item: ActivityItem | undefined, tasks: number): string {
    if (this.clearing) return tr("Invio svuota · Esc annulla", "Enter clear · Esc cancel");
    if (this.searching) return tr("Invio conferma · Esc annulla", "Enter confirm · Esc cancel");
    const jump = this.canJump(item) ? " · " + tr("V vai in chat", "V go to chat") : "", copy = this.links.copy && item ? " · " + tr("C copia lista", "C copy list") : "";
    if (this.page) return tr("←→ altra attività · ↑↓ scorri · Esc indietro", "←→ other task · ↑↓ scroll · Esc back") + jump + copy;
    if (!item) return this.groups().length ? tr("Esc mostra tutte", "Esc show all") : tr("Esc chiudi", "Esc close");
    return tr("↑↓ scegli", "↑↓ choose") + " · " + (item.task ? tr("Invio dettagli", "Enter details") : item.open ? tr("Invio riduci", "Enter collapse") : tr("Invio apri", "Enter open"))
      + " · " + (this.filter === "all" && !this.query ? tr("Esc chiudi", "Esc close") : tr("Esc mostra tutte", "Esc show all")) + jump + " · " + tr("Tab filtra", "Tab filter")
      + (tasks >= SEARCHABLE ? " · " + tr("/ cerca", "/ search") : "") + copy + (this.links.clear ? " · " + tr("Canc svuota", "Del clear") : "");
  }

  private emptyRows(p: PanelPalette, width: number): readonly PaneRow[] {
    const say = (text: string, style: Omit<Span, "text">): readonly PaneRow[] => wrapText(text, Math.max(2, width - 2), true).map(line => ({ spans: [{ text: " " }, { ...style, text: line }] }));
    if (this.groups().length) return say(this.query ? tr("Nessuna attività contiene questo testo", "No task contains this text") : tr("Nessuna attività in questo elenco", "No tasks in this view"), { fg: p.muted });
    return [...say(tr("Ancora nessuna attività", "No tasks yet"), { bold: true }),
      ...say(tr("Talos crea la lista da solo quando il lavoro ha più passi, e qui ne segui l'avanzamento.", "Talos makes the list by itself when the work has several steps, and you follow it here."), { fg: p.muted }),
      ...say(tr("Puoi anche chiederla: «prima di iniziare prepara una lista».", "You can also ask for it: “make a list before you start”."), { fg: p.muted })];
  }

  render(width: number, height: number): readonly string[] {
    const p = themePanel(this.theme()), w = Math.max(1, Math.min(MAX_WIDTH, width - 4)), inset = Math.max(1, Math.floor((width - w) / 2)), pad = " ".repeat(inset), now = Date.now();
    const chapters = this.links.chapters?.() ?? [], times = new Map<ActivityTask, TaskTime | undefined>();
    const time = (group: ActivityGroup, task: ActivityTask): TaskTime | undefined => {
      if (!times.has(task)) times.set(task, taskTime(chapters, group, task, now));
      return times.get(task);
    };
    const items = this.items(), item = this.current(items), groups = this.groups(), tasks = groups.flatMap(group => group.tasks), h = this.bodyHeight = Math.max(1, height - FRAME_ROWS);
    if (!item) this.page = false;
    this.split = !this.page && w >= SPLIT_WIDTH && Boolean(item);
    const listWidth = this.split ? Math.floor(w * 0.52) : w, detailWidth = this.split ? w - listWidth - 1 : w, regions: Region[] = [];
    const view = { palette: p, now, time, hovered: this.hovered, selected: this.selected, canJump: this.canJump(item), idle: this.idle };
    const list = this.page ? [] : item ? listRows(items, { ...view, width: listWidth - 1, reasons: !this.split }) : this.emptyRows(p, w);
    const detail = item && (this.page || this.split) ? detailRows(item, groups, { ...view, width: Math.max(4, detailWidth - 4) }) : [];
    this.maxOffset = Math.max(0, list.length - h);
    this.maxDetail = Math.max(0, detail.length - h);
    this.detailOffset = Math.min(this.detailOffset, this.maxDetail);
    if (this.reveal && list.length) {
      const first = list.findIndex(row => row.key === this.selected), last = list.findLastIndex(row => row.key === this.selected);
      if (first >= 0) this.offset = first < this.offset ? (first <= 1 ? 0 : first) : last >= this.offset + h ? last - h + 1 : this.offset;
      this.reveal = false;
    }
    this.offset = Math.min(this.offset, this.maxOffset);
    this.detailFrom = this.split ? inset + listWidth : Infinity;
    const region = (y: number, from: number, size: number, action?: string): void => { if (action) regions.push({ y, from: inset + from + 1, to: inset + from + size, action }); };
    const line = this.nowSpans(p, now, time), done = tasks.filter(isDone).length;
    const status = tasks.length ? clipSpans(line.spans, Math.max(1, w - spanWidth(line.right) - 3)) : [];
    if (tasks.length && !this.clearing) region(2, 0, w, NOW_ACTION);
    let at = 1;
    const chips = tasks.length ? this.filterSpans(p) : [];
    for (const span of chips) { const size = spanWidth([span]); if (at + size <= w) region(3, at, size, span.action); at += size; }
    const listPane = (index: number): string => {
      const row = list[this.offset + index], mark = scrollMark(index, h, this.offset, list.length, p);
      if (row) region(index + BODY_TOP, 0, listWidth - 1, row.action);
      return paintSpans(row?.spans ?? [], listWidth - 1, row?.fill ?? p.base, p.text) + paintSpans([mark], 1, p.base, p.text);
    };
    const detailPane = (index: number): string => {
      const row = detail[this.detailOffset + index], from = this.split ? listWidth + 3 : 2;
      if (row?.action) region(index + BODY_TOP, from, spanWidth(row.spans), row.action);
      const more = this.split && this.maxDetail > this.detailOffset && index === h - 1;
      const spans: readonly Span[] = more ? [{ text: tr("… Invio per leggere tutto", "… Enter to read it all"), fg: p.accent }] : row?.spans ?? [];
      return paintSpans([{ text: "  " }, ...clipSpans(spans, Math.max(1, detailWidth - 4))], detailWidth - 1, p.card, p.text) + paintSpans([scrollMark(index, h, this.detailOffset, detail.length, p)], 1, p.card, p.text);
    };
    const body = Array.from({ length: h }, (_, index) => pad + (this.page ? detailPane(index) : this.split ? listPane(index) + paintSpans([], 1, p.base, p.text) + detailPane(index) : listPane(index)));
    this.regions = regions;
    const title = this.page ? tr("Attività", "Activities") + " › " + oneLine(item!.group.title) : tr("Attività", "Activities");
    const count = !tasks.length ? "" : done === 1 ? tr("1 di {total} conclusa", "1 of {total} finished", { total: tasks.length }) : tr("{done} di {total} concluse", "{done} of {total} finished", { done, total: tasks.length });
    const heading = clipSpans([{ text: title }], Math.max(1, w - spanWidth([{ text: count }]) - 6)).map(span => span.text).join("");
    return [pad + bandRow(p, w, heading, count), pad + paintSpans(spread([{ text: " " }, ...status], [...line.right, { text: " " }], w), w, p.base, p.text),
      pad + paintSpans([{ text: " " }, ...chips], w, p.base, p.text), pad + paintSpans([], w, p.base, p.text), ...body, pad + ruleRow(p, w), pad + hintRow(p, w, this.hints(item, tasks.length)), ""].slice(0, Math.max(0, height));
  }
}
