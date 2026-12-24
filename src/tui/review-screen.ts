import { tr } from "./i18n.js";
import type { TuiTheme } from "./branding.js";
import { DETAIL_LABELS, reviewDetailLines, detailTabs, type DetailTab } from "./review-detail.js";
import { entryRows, overview, reviewNextStep, reviewTabs, stateLabel, stateMark, type ReviewContext } from "./review-render.js";
import { ReviewStore, type ReviewEntry } from "./review-store.js";
import { teamEntries } from "./review-team.js";
import { fileChanges, fileEntries } from "./review-files.js";
import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import { fitLine, oneLine, plainText, terminalWidth, wrapText } from "./terminal-text.js";
import { reviewButton } from "./review-style.js";
import { themePanel } from "./panel-kit.js";
import { bandRow, ruleRow } from "./panel-kit.js";

interface ReviewHit { row: number; start: number; end: number; kind: "tab" | "detail" | "entry" | "next"; value: string }

export function reviewSection(value = ""): number {
  const names: Readonly<Record<string, number>> = { attivita: 1, "attività": 1, activity: 1, actividad: 1, "aktivität": 1,
    modifiche: 2, changes: 2, cambios: 2, "änderungen": 2, files: 2, file: 2, team: 3, equipo: 3,
    problemi: 4, problems: 4, problemas: 4, probleme: 4, errors: 4 };
  return names[value.toLowerCase()] ?? 0;
}

export class ReviewScreen implements TerminalScreen {
  private hits: ReviewHit[] = [];
  private hovered?: string;
  private tab: number;
  private actor?: string;
  private actorFilter = "tutti";
  private teamPosition?: { selectedId?: string; query: string; listOffset: number };
  private file?: string;
  private filePosition?: { selectedId?: string; query: string; listOffset: number };

  private backToFiles(): void {
    this.file = undefined;
    this.selectedId = this.filePosition?.selectedId;
    this.query = this.filePosition?.query ?? "";
    this.listOffset = this.filePosition?.listOffset ?? 0;
    this.offset = 0;
    this.resetMatching();
  }

  private resetMatching(): void { this.matching = undefined; }
  private backToTeam(): void {
    this.actor = undefined;
    this.actorFilter = "tutti";
    this.selectedId = this.teamPosition?.selectedId;
    this.query = this.teamPosition?.query ?? "";
    this.listOffset = this.teamPosition?.listOffset ?? 0;
    this.offset = 0;
    this.resetMatching();
  }
  private selectedId?: string;
  private detailId?: string;
  private detailTab: DetailTab = "output";
  private offset = 0;
  private listOffset = 0;
  private query = "";
  private searching = false;
  private expandedOverview = false;
  private pageSize = 8;
  private maxOffset = 0;
  private matching: { revision: number; tab: number; query: string; entries: readonly ReviewEntry[] } | undefined;
  private detailCache: { entry: ReviewEntry; tab: DetailTab; width: number; theme: TuiTheme; lines: readonly string[] } | undefined;

  constructor(private readonly store: ReviewStore, private readonly theme: () => TuiTheme,
    private readonly context: () => ReviewContext, section = "") {
    this.tab = reviewSection(section);
  }

  private entries(): readonly ReviewEntry[] {
    if (this.matching?.revision === this.store.revision && this.matching.tab === this.tab && this.matching.query === this.query) return this.matching.entries;
    const query = this.query.toLocaleLowerCase();
    const source = this.tab === 3 && !this.actor ? teamEntries(this.store)
      : this.tab === 2 ? this.file ? [...fileChanges(this.store, this.file)].reverse().map((e, i, all) =>
        ({ ...e, title: tr("Modifica {p0}/{p1}", "Change {p0}/{p1}", { p0: (all.length - i), p1: all.length }) })) : fileEntries(this.store)
      : this.store.entries();
    const entries = source.filter(e => {
      if (this.actor && e.actor !== this.actor) return false;
      if (this.actor && this.actorFilter === "attivi" && e.state !== "running") return false;
      if (this.actor && this.actorFilter === "problemi" && e.state !== "error" && e.state !== "stopped") return false;
      if (this.actor && this.actorFilter === "file" && !e.change && e.kind !== "file") return false;
      if (this.tab === 2 && !e.change && e.kind !== "file") return false;
      if (this.tab === 3 && e.actor === "Talos" && e.kind !== "team") return false;
      if (this.tab === 4 && e.state !== "error" && e.state !== "stopped") return false;
      return !query || `${e.title}\n${e.target}\n${e.actor}\n${e.output ?? ""}`.toLocaleLowerCase().includes(query);
    });
    this.matching = { revision: this.store.revision, tab: this.tab, query: this.query, entries };
    return entries;
  }

  render(width: number, height: number): readonly string[] {
    const t = this.theme();
    const w = Math.max(1, width - 2);
    const h = Math.max(1, height);
    const margin = width >= 12 ? " " : "";
    this.hits = [];
    const palette = themePanel(t), divider = ruleRow(palette, w);
    const tabs = reviewTabs(this.tab, w, t, true, this.hovered?.startsWith("tab:") ? Number(this.hovered.slice(4)) - 1 : -1);
    const state = this.store.running ? tr("in corso", "in progress") : oneLine(this.store.label);
    const title = t.bold(t.silver(tr("Revisione", "Review")));
    const head = [bandRow(palette, w, plainText(title), state), divider, tabs, divider];
    for (const match of plainText(tabs).matchAll(/\[(\d) [^\]]+\]/g)) this.hits.push({ row: 3,
      start: margin.length + match.index! + 1, end: margin.length + match.index! + match[0].length,
      kind: "tab", value: match[1]! });
    if (this.tab === 2 && !this.detailId) {
      head.push(t.bold(this.file ? tr("Modifiche > {p0}", "Changes > {p0}", { p0: oneLine(this.file) }) : tr("Scegli un file · {p0} file", "Choose a file · {p0} files", { p0: fileEntries(this.store).length })));
      if (this.file && h >= 12) head.push(t.muted(tr("La più recente è in cima · Invio confronta · Esc file", "Most recent first · Enter compare · Esc files")));
    }
    if (this.tab === 3 && !this.detailId) {
      const agents = teamEntries(this.store);
      const counts = `${agents.length} · ${agents.filter(e => e.state === "running").length} attivi · ${agents.filter(e => e.state === "error").length} errori`;
      head.push(t.bold(this.actor ? `Team > ${oneLine(this.actor)}` : `Collaboratori · ${counts}`));
      if (this.actor) {
        const agent = agents.find(e => e.actor === this.actor);
        head.push(t.muted(oneLine(agent?.output?.split("\n")[0] ?? tr("Incarico non disponibile", "Assignment not available"))));
        head.push(t.muted(`f filtro: ${this.actorFilter} · Esc team`));
      }
    }
    let body: readonly string[] = [];
    const selected = this.detailId ? this.store.get(this.detailId) : undefined;
    if (this.detailId && !selected) { this.detailId = undefined; this.offset = 0; }
    if (selected) {
      const actor = selected.actor !== "Talos" && selected.actor !== selected.title ? ` [${selected.actor}]` : "";
      head.push(stateMark(selected.state, t) + " " + t.bold(selected.title) + t.muted(actor + " · " + stateLabel(selected.state)) +
        (h < 16 ? t.muted(" · " + oneLine(selected.target)) : ""));
      if (h >= 16) head.push(...wrapText(oneLine(selected.target), w).slice(0, 2).map(t.muted));
      const detailOptions = detailTabs(selected);
      const sections = detailOptions.map(tab => reviewButton(`[${DETAIL_LABELS[tab]}]`, tab === this.detailTab, this.hovered === `detail:${tab}`, themePanel(t))).join(" ");
      const detailRow = head.length + 1;
      head.push(terminalWidth(sections) <= w ? sections : reviewButton(`[${DETAIL_LABELS[this.detailTab]}]`, true, false, themePanel(t)) + t.dim(" · Tab"));
      let detailX = margin.length + 1;
      for (const tab of terminalWidth(sections) <= w ? detailOptions : [this.detailTab]) {
        const size = terminalWidth(`[${DETAIL_LABELS[tab]}]`);
        this.hits.push({ row: detailRow, start: detailX, end: detailX + size - 1, kind: "detail", value: tab });
        detailX += size + 1;
      }
      head.push(divider);
      const cache = this.detailCache;
      if (!cache || cache.entry !== selected || cache.tab !== this.detailTab || cache.width !== w || cache.theme !== t) {
        this.detailCache = { entry: selected, tab: this.detailTab, width: w, theme: t, lines: reviewDetailLines(selected, this.detailTab, w, t) };
      }
      body = this.detailCache!.lines;
    } else if (this.tab === 0) {
      body = overview(this.store, this.context(), Math.min(w, 104), t, this.expandedOverview);
    } else {
      const entries = this.entries();
      let index = entries.findIndex(e => e.id === this.selectedId);
      if (index < 0) { index = 0; this.selectedId = entries[0]?.id; }
      if (this.tab === 3 && !this.actor && entries[index]) {
        const info = entries[index]!.output?.split("\n") ?? [];
        head.push(t.muted(oneLine(info[0] ?? "")));
        head.push(t.muted(oneLine(info[4] ?? "")));
      }
      if (this.query || this.searching) head.push(t.accent(`Cerca: ${this.query}${this.searching ? "▏" : ""}`) + t.dim(` · ${entries.length} risultati`));
      if (head.length > 4) head.push(divider);
      this.pageSize = Math.max(1, h - head.length - 3);
      this.listOffset = Math.min(this.listOffset, Math.max(0, entries.length - this.pageSize));
      if (index < this.listOffset) this.listOffset = index;
      if (index >= this.listOffset + this.pageSize) this.listOffset = index - this.pageSize + 1;
      body = entries.slice(this.listOffset, this.listOffset + this.pageSize).flatMap((entry, index) => {
        this.hits.push({ row: head.length + index + 1, start: margin.length + 1, end: margin.length + w, kind: "entry", value: entry.id });
        return entryRows(entry, entry.id === this.selectedId, w, t, this.listOffset + index, this.hovered === `entry:${entry.id}`);
      });
      if (!entries.length) {
        const empty = this.query ? tr("Nessun risultato. Premi / per cercare altro o Esc per annullare.", "No results. Press / to search again or Esc to clear.")
          : this.tab === 4 ? tr("Nessun problema.", "No problems.")
          : this.tab === 2 ? tr("Nessun file modificato finora.", "No files changed so far.")
          : this.actor ? tr("Niente con questo filtro. Premi f per cambiarlo o Esc per tornare al team.", "Nothing with this filter. Press f to change it or Esc to go back to the team.")
          : this.tab === 3 ? tr("Nessun collaboratore.", "No agents.")
          : tr("Ancora niente da vedere: qui compare quello che Talos fa.", "Nothing to see yet: what Talos does appears here.");
        body = wrapText(empty, w).map(t.muted);
      }
    }
    const available = Math.max(1, h - head.length - 3);
    if (selected || this.tab === 0) this.pageSize = available;
    this.maxOffset = Math.max(0, body.length - available);
    this.offset = Math.min(this.offset, this.maxOffset);
    const visible = body.slice(this.offset, this.offset + available).map(line => this.tab === 0 && this.hovered === "next:next"
      && plainText(line).includes(`[ ${reviewNextStep(this.store).label} ]`) ? reviewButton(plainText(line), false, true, themePanel(this.theme())) : line);
    if (this.tab === 0 && !selected) visible.forEach((line, index) => {
      if (plainText(line).includes(`[ ${reviewNextStep(this.store).label} ]`)) this.hits.push({ row: head.length + index + 1,
        start: margin.length + 1, end: margin.length + terminalWidth(line), kind: "next", value: "next" });
    });
    const range = selected || this.tab === 0
      ? `${body.length ? this.offset + 1 : 0}–${Math.min(this.offset + available, body.length)}/${body.length}`
      : `${this.entries().length ? this.listOffset + 1 : 0}–${Math.min(this.listOffset + this.pageSize, this.entries().length)}/${this.entries().length}`;
    const retention = this.store.evicted ? ` ${tr("· {p0} più vecchi non mostrati", "· {p0} older ones not shown", { p0: this.store.evicted })}` : "";
    const hint = this.searching ? tr("Invio conferma · Esc cancella ricerca", "Enter confirm · Esc clear search")
      : selected ? tr("Esc elenco · Tab dettaglio · ↑↓ scorri", "Esc list · Tab detail · ↑↓ scroll")
      : this.tab === 0 ? tr("Invio: {p0} · i {p1} · Esc chat", "Enter: {p0} · i {p1} · Esc chat", { p0: reviewNextStep(this.store).label.toLocaleLowerCase(), p1: (this.expandedOverview ? tr("riduci", "less") : tr("dettagli", "details")) })
      : this.actor ? tr("Esc team · Invio apri · f filtro · / cerca", "Esc team · Enter open · f filter · / search")
      : this.tab === 3 ? tr("Esc chat · Invio collaboratore · / cerca", "Esc chat · Enter agent · / search")
      : this.tab === 2 ? tr("↑↓ seleziona · Invio {p0} · / cerca · Esc {p1}", "↑↓ select · Enter {p0} · / search · Esc {p1}", { p0: (this.file ? tr("confronto", "compare") : "file"), p1: (this.query ? tr("azzera", "clear") : this.file ? "file" : "chat") })
      : tr("↑↓ seleziona · Invio apri · / cerca · Esc {p0}", "↑↓ select · Enter open · / search · Esc {p0}", { p0: (this.query ? tr("azzera", "clear") : "chat") });
    const back = this.searching ? tr("Esc annulla", "Esc cancel") : selected ? tr("Esc elenco", "Esc list") : this.query ? tr("Esc azzera", "Esc clear") : this.actor ? "Esc team" : this.file ? "Esc file" : "Esc chat";
    const compactHint = this.searching ? tr("Invio cerca · Esc annulla", "Enter search · Esc cancel") : selected ? tr("Esc elenco · Tab · ↑↓", "Esc list · Tab · ↑↓")
      : this.tab === 0 ? tr("Invio apri · i dettagli · Esc chat", "Enter open · i details · Esc chat") : tr("↑↓ · Invio apri · / cerca · {p0}", "↑↓ · Enter open · / search · {p0}", { p0: back });
    const navigation = selected ? tr("← → cambia dettaglio · ↑ ↓ scorri", "← → change detail · ↑ ↓ scroll") : tr("← → cambia sezione · 1–5 vai subito", "← → change section · 1–5 jump");
    const counter = range + retention;
    const nav = fitLine(navigation, Math.max(0, w - terminalWidth(counter) - 2));
    const footer = [divider, t.muted(nav + " ".repeat(Math.max(1, w - terminalWidth(nav) - terminalWidth(counter))) + counter),
      t.silver(terminalWidth(hint) <= w ? hint : terminalWidth(compactHint) <= w ? compactHint : back)];
    const rows = [...head, ...visible, ...Array.from({ length: Math.max(0, h - head.length - visible.length - footer.length) }, () => ""), ...footer];
    const fitted = rows.length > h ? [...rows.slice(0, Math.max(0, h - 1)), footer.at(-1)!] : rows;
    if (rows.length > h) this.hits = this.hits.filter(hit => hit.row < h);
    return fitted.map(line => fitLine(margin + fitLine(line, w), Math.max(1, width - 1)));
  }

  pointer(x: number, y: number, press: boolean): boolean {
    const hit = this.hits.find(hit => hit.row === y && x >= hit.start && x <= hit.end);
    const hovered = hit ? `${hit.kind}:${hit.value}` : undefined;
    const changed = hovered !== this.hovered;
    this.hovered = hovered;
    if (!press || !hit) return changed;
    if (hit.kind === "tab") this.key(hit.value, {});
    else if (hit.kind === "detail") {
      const entry = this.detailId ? this.store.get(this.detailId) : undefined;
      const tab = entry && detailTabs(entry).find(tab => tab === hit.value);
      if (tab) { this.detailTab = tab; this.offset = 0; }
    } else if (hit.kind === "next") this.key("", { name: "return" });
    else if (hit.value === this.selectedId) this.key("", { name: "return" });
    else { this.selectedId = hit.value; this.offset = 0; }
    return true;
  }

  key(text: string, key: ScreenKey): "close" | void {
    if (key.ctrl && (key.name === "r" || key.name === "c" || key.name === "o")) return "close";
    if (text === "i" && !key.ctrl && !key.meta && this.tab === 0 && !this.detailId) {
      this.expandedOverview = !this.expandedOverview;
      this.offset = 0;
      return;
    }
    if (this.searching) {
      if (key.name === "escape") { this.searching = false; this.query = ""; }
      else if (key.name === "return" || key.name === "enter") this.searching = false;
      else if (key.name === "backspace") this.query = Array.from(this.query).slice(0, -1).join("");
      else if (text && !key.ctrl && !key.meta) this.query += text.replace(/[\x00-\x1f\x7f]/g, "");
      this.selectedId = undefined;
      this.listOffset = 0;
      return;
    }
    if (key.name === "escape" || key.name === "backspace") {
      if (this.detailId) { this.detailId = undefined; this.offset = 0; return; }
      if (this.query) { this.query = ""; this.listOffset = 0; return; }
      if (this.actor) { this.backToTeam(); return; }
      if (this.file) { this.backToFiles(); return; }
      return "close";
    }
    if (this.tab === 0 && !this.detailId && (key.name === "return" || key.name === "enter")) {
      this.tab = reviewNextStep(this.store).tab;
      this.selectedId = undefined;
      this.offset = 0;
      this.listOffset = 0;
      this.resetMatching();
      return;
    }
    if (this.detailId && (key.name === "tab" || key.name === "left" || key.name === "right")) {
      const e = this.store.get(this.detailId);
      if (!e) return;
      const tabs = detailTabs(e);
      const step = key.shift || key.name === "left" ? -1 : 1;
      this.detailTab = tabs[(tabs.indexOf(this.detailTab) + step + tabs.length) % tabs.length]!;
      this.offset = 0;
      return;
    }
    if (text === "f" && this.actor && !this.detailId) {
      const filters = ["tutti", "attivi", "problemi", "file"];
      this.actorFilter = filters[(filters.indexOf(this.actorFilter) + 1) % filters.length]!;
      this.selectedId = undefined; this.listOffset = 0; this.resetMatching();
      return;
    }
    if (/^[1-5]$/.test(text) || (!this.detailId && ["tab", "left", "right"].includes(key.name ?? ""))) {
      this.actor = undefined; this.actorFilter = "tutti"; this.file = undefined; this.resetMatching();
      this.tab = /^[1-5]$/.test(text) ? Number(text) - 1 : (this.tab + (key.shift || key.name === "left" ? 4 : 1)) % 5;
      this.detailId = undefined;
      this.selectedId = undefined;
      this.offset = 0;
      this.listOffset = 0;
      this.query = "";
      return;
    }
    if (text === "/" && this.tab !== 0 && !this.detailId) { this.searching = true; return; }
    if ((key.name === "return" || key.name === "enter") && this.selectedId && !this.detailId) {
      if (this.tab === 2 && !this.file) {
        const entry = this.entries().find(e => e.id === this.selectedId);
        if (!entry) return;
        const changes = fileChanges(this.store, entry.target);
        if (changes.length === 1) {
          this.detailId = changes[0]!.id;
          this.detailTab = changes[0]!.change ? "diff" : "output";
        } else {
          this.filePosition = { selectedId: this.selectedId, query: this.query, listOffset: this.listOffset };
          this.file = entry.target; this.query = ""; this.selectedId = changes.at(-1)?.id;
          this.listOffset = 0; this.resetMatching();
        }
        this.offset = 0;
        return;
      }
      if (this.tab === 3 && !this.actor) {
        const entry = this.entries().find(e => e.id === this.selectedId);
        if (!entry) return;
        this.teamPosition = { selectedId: this.selectedId, query: this.query, listOffset: this.listOffset };
        this.actor = entry.actor; this.query = ""; this.selectedId = undefined;
        this.listOffset = 0; this.offset = 0; this.resetMatching();
        return;
      }
      this.detailId = this.selectedId;
      this.detailTab = this.tab === 2 && this.store.get(this.detailId)?.change ? "diff" : "output";
      this.offset = 0;
      return;
    }
    const step = key.name === "pageup" ? -this.pageSize : key.name === "pagedown" ? this.pageSize
      : key.name === "up" ? -1 : key.name === "down" ? 1 : key.name === "home" ? -Infinity : key.name === "end" ? Infinity : 0;
    if (step) this.scroll(step);
  }

  scroll(delta: number): void {
    if (this.detailId || this.tab === 0) { this.offset = Math.max(0, Math.min(this.maxOffset, this.offset + delta)); return; }
    const entries = this.entries();
    const i = Math.max(0, entries.findIndex(e => e.id === this.selectedId));
    this.selectedId = entries[Math.max(0, Math.min(entries.length - 1, i + delta))]?.id;
  }

  paste(text: string): void {
    if (this.searching) { this.query += oneLine(text); this.selectedId = undefined; this.listOffset = 0; }
  }
}

export function reviewText(store: ReviewStore, context: ReviewContext, theme: TuiTheme, width: number, section = ""): string {
  const entry = store.get(section);
  if (entry) return `\n${entry.title} · ${oneLine(entry.target)}\n` + reviewDetailLines(entry, "output", width - 4, theme).join("\n") + "\n";
  const actor = section.startsWith("team ") ? section.slice(5) : undefined;
  const tab = actor ? 3 : reviewSection(section);
  if (tab === 3 && !actor) return "\n" + (teamEntries(store).map(e => `${stateMark(e.state, theme)} ${oneLine(e.target)}\n${e.output}\n/review team ${e.actor}`).join("\n\n") || tr("Nessun collaboratore.", "No agents.")) + "\n";
  if (actor) return "\n" + store.entries().filter(e => e.actor === actor).map(e => `${stateMark(e.state, theme)} ${e.title} · ${oneLine(e.target)}\n/review ${e.id}`).join("\n") + "\n";
  if (tab === 0) return "\n" + overview(store, context, width - 4, theme, true).join("\n") + "\n" + tr("/review attività · /review modifiche · /review team · /review problemi", "/review activity · /review changes · /review team · /review problems") + "\n";
  const entries = store.entries().filter(e => tab === 2 ? e.change || e.kind === "file" : tab === 3 ? e.actor !== "Talos" || e.kind === "team" : tab === 4 ? e.state === "error" || e.state === "stopped" : true);
  return "\n" + (entries.length ? entries.map(e => `${stateMark(e.state, theme)} ${e.title} · ${oneLine(e.target)}\n  /review ${e.id}`).join("\n") : tr("Niente da mostrare.", "Nothing to show.")) + "\n";
}
