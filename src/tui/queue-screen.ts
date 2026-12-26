import { withKeys } from "./key-bindings.js";
import { PromptQueue, type QueuedPrompt } from "./prompt-queue.js";
import { tr } from "./i18n.js";
import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import { QUEUE_LINK } from "./link-button.js";
import { fitLine, hyperlink, padLine, oneLine, terminalWidth, wrapText } from "./terminal-text.js";
import { bandRow, filledRow, focusRow, hintRow, ruleRow, type PanelPalette } from "./panel-kit.js";
import { fgRgb } from "./rgb.js";

export interface QueueStyle {
  readonly heading: (s: string) => string;
  readonly muted: (s: string) => string;
  readonly selected: (s: string) => string;
  readonly text?: (s: string) => string;
  readonly panel?: (s: string) => string;
  readonly colors?: boolean;
  readonly palette?: () => PanelPalette;
}
export const PLAIN_QUEUE_STYLE: QueueStyle = { heading: s => s, muted: s => s, selected: s => s };
export const deliveryLabel = (entry: QueuedPrompt): string => (entry.teamBatchId ? tr("al team · ", "to team · ") : "")
  + (entry.delivery === "immediate" ? tr("appena possibile", "as soon as possible")
  : entry.delivery === "during-turn" ? tr("al prossimo passo", "at the next step") : tr("dopo la risposta", "after response"));

const PREVIEW_MESSAGES = 3;
const TIMING_MIN_WIDTH = 60;

function departureOrder(queue: PromptQueue, idle: boolean): readonly QueuedPrompt[] {
  const rank = (entry: QueuedPrompt): number => entry.delivery === "immediate" ? 0 : entry.delivery === "during-turn" && !idle && !queue.paused ? 1 : 2;
  return [...queue.items()].sort((a, b) => rank(a) - rank(b));
}

export function queuePreview(queue: PromptQueue, width: number, style: QueueStyle = PLAIN_QUEUE_STYLE, idle = false, maxRows = 8): readonly string[] {
  if (!queue.length) return queue.storageError ? [fitLine(`  ${queue.storageError}`, width - 1)] : [];
  const strong = style.text ?? style.heading;
  const entries = departureOrder(queue, idle), next = entries[0]!;
  const paused = queue.paused && next.delivery !== "immediate";
  const wide = width >= TIMING_MIN_WIDTH;
  const rows = [style.heading(" •  ") + strong(`${tr("Messaggi in coda", "Queued messages")} · ${queue.length}`)
    + style.muted(paused ? tr(" · in pausa", " · on hold") : wide ? "" : " · " + deliveryLabel(next))];
  let shown = 0;
  for (const entry of entries.slice(0, PREVIEW_MESSAGES)) {
    const free = Math.max(2, maxRows - 1) - rows.length;
    if (free < 1) break;
    const timing = wide && !paused ? deliveryLabel(entry) : "";
    const room = Math.max(1, width - 9 - (timing ? terminalWidth(timing) + 3 : 0));
    const text = wrapText(oneLine(entry.text), room, true), kept = text.slice(0, Math.min(2, free));
    for (const [index, line] of kept.entries()) {
      const cut = index === kept.length - 1 && text.length > kept.length;
      const body = cut ? fitLine(line, Math.max(1, room - 1)) + "…" : line;
      rows.push(style.muted(" │  " + (index ? " " : String(shown + 1)) + "  ") + hyperlink(QUEUE_LINK + entry.id, strong(body))
        + (timing && !index ? " ".repeat(Math.max(1, room - terminalWidth(body) + 2)) + style.muted(timing) : ""));
    }
    shown++;
  }
  const more = queue.length - shown;
  const shortcut = (key: string, label: string) => strong(key) + style.muted(" " + label);
  rows.push(style.muted(" └  ") + [...(more > 0 ? [style.muted(tr("altri {count}", "{count} more", { count: more }))] : []),
    ...(paused && idle ? [shortcut(tr("Invio", "Enter"), tr("riprende", "resumes"))] : []),
    shortcut("Shift+←", tr("modifica ultimo", "edit last")), hyperlink(QUEUE_LINK + "open", shortcut(withKeys("Tab / Alt+Q"), tr("gestisci", "manage")))].join(style.muted(" · ")));
  if (queue.storageError) rows.push(`  ${queue.storageError}`);
  return rows.map(row => fitLine(row, width - 1));
}

export class QueueScreen implements TerminalScreen {
  private selectedId?: string;
  private notice = "";
  private detailOffset = 0;
  private detailPage = 3;

  constructor(private readonly queue: PromptQueue, private readonly edit: (id: string) => void,
    private readonly style: QueueStyle = PLAIN_QUEUE_STYLE) {}

  private selected(): QueuedPrompt | undefined {
    const entry = (this.selectedId && this.queue.get(this.selectedId)) || this.queue.items()[0];
    this.selectedId = entry?.id;
    return entry;
  }

  render(width: number, height: number): readonly string[] {
    const w = Math.max(1, width - 2), h = Math.max(1, height);
    const t = this.style;
    const selected = this.selected();
    const items = this.queue.items();
    const p = t.palette?.();
    const divider = p ? ruleRow(p, w) : t.muted("─".repeat(w));
    const title = `${tr("Messaggi in coda", "Queued messages")} · ${items.length}${this.queue.paused ? tr(" · pausa", " · paused") : ""}`;
    const head = [p ? bandRow(p, w, title) : t.heading(title),
      ...(selected ? [t.muted(tr("Finché resti qui i messaggi non partono.", "Messages do not leave while you are here."))] : []), divider];
    const help = !selected ? [tr("Tab / Esc chat", "Tab / Esc chat")] : [tr("↑↓ scegli · Invio modifica · Canc elimina · Shift+↑↓ riordina", "↑↓ select · Enter edit · Del remove · Shift+↑↓ reorder"),
      tr("Ctrl+Enter / s invia subito · t cambia momento · p pausa/riprendi · Tab / Esc chat", "Ctrl+Enter / s send now · t timing · p pause/resume · Tab / Esc chat")];
    if (this.queue.teamRequestCount >= 3) help.push(withKeys(tr("g / Alt+T · Invia al team le {count} richieste", "g / Alt+T · Send {count} requests to team", { count: this.queue.teamRequestCount })));
    const body: string[] = [];
    if (!selected) body.push("", t.heading(tr("La coda è vuota.", "The queue is empty.")), t.muted(tr("Mentre Talos lavora scrivi e premi Tab: il messaggio parte da solo dopo la risposta.", "While Talos works, type and press Tab: the message leaves by itself after the response.")));
    else {
      const index = items.indexOf(selected);
      const cap = Math.max(1, Math.min(6, Math.floor((h - 9) / 2)));
      const start = Math.max(0, Math.min(index - Math.floor(cap / 2), items.length - cap));
      for (const [offset, entry] of items.slice(start, start + cap).entries()) {
        const active = entry.id === selected.id;
        const labelWidth = w >= 60 ? Math.floor(w * .62) : w;
        const label = padLine(`${active ? "›" : " "} ${start + offset + 1}. ${oneLine(entry.text)}`, labelWidth);
        const timing = w >= 60 ? "  " + fitLine(deliveryLabel(entry), w - labelWidth - 2) : "";
        const tone = entry.delivery === "immediate" ? "211;164;181" : entry.delivery === "during-turn" ? "157;190;176" : "158;181;207";
        const background = `\x1b[48;2;${(start + offset) % 2 ? "30;36;46" : "21;27;36"}m`;
        const paint = (text: string, color: string) => p ? active ? focusRow(text, w, p) : filledRow(fgRgb(color === "193;201;213" ? p.text : p.muted) + text, w, (start + offset) % 2 ? p.card : p.base, p.text)
          : !t.colors ? active ? t.selected(padLine(text, w)) : t.muted(text)
          : active ? "\x1b[48;2;255;255;255m\x1b[38;2;0;0;0m\x1b[1m" + padLine(text, w) + "\x1b[0m"
          : background + `\x1b[38;2;${color}m` + padLine(text, w) + "\x1b[0m";
        if (w >= 60 && t.colors && !active && !p) {
          body.push(background + "\x1b[38;2;193;201;213m" + label + `\x1b[38;2;${tone}m` + padLine(timing, w - labelWidth) + "\x1b[0m");
        } else body.push(paint(label + timing, "193;201;213"));
        if (w < 60) body.push(paint(`   ${deliveryLabel(entry)}`, tone));
      }
      const detail = wrapText(selected.text, w, true);
      this.detailPage = Math.max(1, h - head.length - help.length - body.length - 4);
      this.detailOffset = Math.max(0, Math.min(this.detailOffset, detail.length - this.detailPage));
      body.push("", t.heading(`${tr("Testo", "Text")} · ${this.detailOffset + 1}–${Math.min(detail.length, this.detailOffset + this.detailPage)}/${detail.length} · ${tr("PgSu/PgGiù scorri", "PgUp/PgDn scroll")}`));
      body.push(...detail.slice(this.detailOffset, this.detailOffset + this.detailPage));
    }
    const note = this.notice || this.queue.storageError || (selected?.delivery === "immediate"
      ? tr("Invia subito interrompe la risposta; un'operazione già avviata termina prima.", "Send now interrupts the response; a running operation finishes first.")
      : selected?.delivery === "during-turn"
      ? tr("Al prossimo passo: appena finisce la risposta o l'operazione in corso.", "At the next step: as soon as the current response or operation ends.")
      : tr("Dopo la risposta: un nuovo turno, in ordine di coda.", "After response: a new turn, in queue order."));
    const footer = [divider, ...(selected || this.notice || this.queue.storageError ? [t.muted(note)] : []), ...help.map(line => p ? hintRow(p, w, line) : t.muted(line))];
    const room = Math.max(0, h - head.length - footer.length);
    const rows = [...head, ...body.slice(0, room)];
    while (rows.length < h - footer.length) rows.push("");
    return [...rows, ...footer].slice(0, h).map(row => " " + fitLine(row, w));
  }

  key(text: string, key: ScreenKey): "close" | void {
    if (key.name === "escape" || key.name === "tab" || (key.ctrl && key.name === "c") || (key.meta && key.name === "q")) return "close";
    this.notice = "";
    if (text === "g" || (key.meta && key.name === "t")) {
      if (this.queue.sendToTeam()) return "close";
      this.notice = tr("Invia al team richiede almeno 3 richieste in coda; i comandi sono esclusi.", "Send to team requires at least 3 queued requests, excluding commands.");
      return;
    }
    const entry = this.selected();
    if (text === "p") { this.queue.paused = !this.queue.paused; return; }
    if (!entry) return;
    if (key.name === "pageup" || key.name === "pagedown") {
      this.detailOffset = Math.max(0, this.detailOffset + (key.name === "pageup" ? -this.detailPage : this.detailPage));
      return;
    }
    if (key.name === "up" || key.name === "down") {
      const offset = key.name === "up" ? -1 : 1;
      if (key.shift) this.queue.move(entry.id, offset);
      else this.scroll(offset);
    } else if (((key.name === "return" || key.name === "enter") && (key.meta || key.ctrl)) || text === "s") {
      if (this.queue.sendNow(entry.id)) return "close";
      this.notice = tr("I comandi vengono eseguiti dopo la risposta.", "Commands run after the response.");
    } else if (key.name === "return" || text === "e") this.edit(entry.id);
    else if (key.name === "delete" || text === "d") {
      const index = this.queue.items().indexOf(entry);
      this.queue.remove(entry.id);
      this.selectedId = this.queue.items()[Math.min(index, this.queue.length - 1)]?.id;
    } else if (text === "t") {
      if (!this.queue.setDelivery(entry.id, entry.delivery === "after-turn" ? "during-turn" : "after-turn")) {
        this.notice = tr("I comandi vengono eseguiti dopo la risposta.", "Commands run after the response.");
      }
    }
  }

  scroll(delta: number): void {
    const items = this.queue.items();
    const selected = this.selected();
    if (!selected) return;
    this.selectedId = items[Math.max(0, Math.min(items.length - 1, items.indexOf(selected) + delta))]?.id;
    this.detailOffset = 0;
  }
}
