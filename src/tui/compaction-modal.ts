import { tr } from "./i18n.js";
import { DEFAULT_MEMORY_PALETTE, type MemoryPalette } from "./memory-palette.js";
import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import { fitLine, plainText, terminalWidth, wrapText } from "./terminal-text.js";
import { shortTokens, type ContextSettingsSummary } from "./context-commands.js";

const RESET = "\x1b[0m";
const PRESETS = [1_000_000, 500_000, 400_000, 300_000, 200_000, 150_000, 100_000];

export interface CompactionChoice {
  readonly label: string;
  readonly detail: string;
  readonly command: string;
  readonly current: boolean;
}

export function compactionChoices(summary: ContextSettingsSummary): readonly CompactionChoice[] {
  const automatic = summary.enabled && summary.requested === 0;
  const presets = PRESETS.filter(tokens => tokens < summary.usable);
  return [
    { label: tr("Automatico", "Automatic"), detail: summary.enabled && summary.autoCompactAt !== null && automatic ? shortTokens(summary.autoCompactAt) : tr("scelto da Talos", "chosen by Talos"),
      command: "/autocompact auto", current: automatic },
    ...presets.map(tokens => ({ label: shortTokens(tokens), detail: tr("{percent}% della finestra", "{percent}% of the window", { percent: Math.round(tokens / Math.max(1, summary.window) * 100) }),
      command: `/autocompact ${tokens}`, current: summary.enabled && summary.requested === tokens })),
    ...(summary.enabled && summary.requested > 0 && !presets.includes(summary.requested)
      ? [{ label: shortTokens(summary.requested), detail: tr("valore personalizzato", "custom value"), command: `/autocompact ${summary.requested}`, current: true }] : []),
    { label: tr("Disattivata", "Off"), detail: tr("solo /compact manuale", "manual /compact only"), command: "/autocompact off", current: !summary.enabled },
  ];
}

export interface CompactionModalOptions {
  readonly summary: () => ContextSettingsSummary;
  readonly run: (command: string) => void;
  readonly close?: () => void;
  readonly backdrop?: readonly string[];
  readonly palette?: () => MemoryPalette;
}

interface Region { readonly key: string; readonly row: number; readonly start: number; readonly end: number; readonly command?: string }

export class CompactionModalScreen implements TerminalScreen {
  readonly capturesPointer = true;
  private focus: number;
  private hover: string | undefined;
  private regions: Region[] = [];
  private box = { left: 0, top: 0, width: 0, height: 0 };
  private readonly backdrop: readonly string[];

  constructor(private readonly options: CompactionModalOptions) {
    this.backdrop = (options.backdrop ?? []).map(row => plainText(row));
    this.focus = Math.max(0, compactionChoices(options.summary()).findIndex(choice => choice.current));
  }

  private get p(): MemoryPalette { return this.options.palette?.() ?? DEFAULT_MEMORY_PALETTE; }

  key(text: string, key: ScreenKey): "close" | void {
    const name = key.name ?? text;
    if (name === "escape" || name === "q" || key.ctrl && name === "c") return "close";
    const choices = compactionChoices(this.options.summary());
    if (name === "down" || name === "tab" && !key.shift) this.focus = (this.focus + 1) % choices.length;
    else if (name === "up" || name === "tab" && key.shift) this.focus = (this.focus - 1 + choices.length) % choices.length;
    else if (name === "return") { const choice = choices[this.focus]; if (choice) this.options.run(choice.command); return "close"; }
    else if (name === "a") { this.options.run("/context"); return "close"; }
  }

  scroll(delta: number): void {
    const count = compactionChoices(this.options.summary()).length;
    this.focus = Math.max(0, Math.min(count - 1, this.focus + Math.sign(delta)));
  }

  pointer(x: number, y: number, press: boolean): boolean {
    const column = x - 1, row = y - 1;
    const region = this.regions.find(item => item.row === row && column >= item.start && column <= item.end);
    const changed = region?.key !== this.hover;
    this.hover = region?.key;
    if (!press) return changed;
    const inside = column >= this.box.left && column < this.box.left + this.box.width && row >= this.box.top && row < this.box.top + this.box.height;
    if (!region && !inside) { this.options.close?.(); return true; }
    if (region) {
      if (region.command) this.options.run(region.command);
      this.options.close?.();
    }
    return true;
  }

  render(width: number, height: number): readonly string[] {
    const p = this.p, summary = this.options.summary(), choices = compactionChoices(summary);
    const rows = Array.from({ length: height }, (_, index) => p.backdrop + fitLine(this.backdrop[index] ?? "", Math.max(1, width - 1)) + RESET);
    const boxWidth = Math.max(28, Math.min(64, width - 6)), inner = boxWidth - 4;
    const lines: { content: string; bg: string; fg: string; region?: { key: string; start: number; end: number; command?: string } }[] = [];
    const add = (content = "", bg = p.panel, fg = p.text, region?: { key: string; start: number; end: number; command?: string }): void => { lines.push({ content, bg, fg, ...(region ? { region } : {}) }); };
    const spread = (left: string, right: string): string => left + " ".repeat(Math.max(1, inner - terminalWidth(left) - terminalWidth(right))) + right;
    add("", p.header);
    add("\x1b[1m" + tr("Compattazione automatica", "Automatic compaction") + "\x1b[22m", p.header);
    const status = summary.autoCompactAt === null ? tr("Disattivata", "Off")
      : tr("Ora a {at} su {usable} utili · finestra {window}", "Now at {at} of {usable} usable · window {window}", { at: shortTokens(summary.autoCompactAt), usable: shortTokens(summary.usable), window: shortTokens(summary.window) });
    add(status, p.header, p.muted);
    add("", p.header);
    add();
    for (const row of wrapText(tr("Un valore più basso consuma meno token per chiamata. Talos riassume prima i messaggi meno recenti e, con le stanze attive, crea checkpoint prima della soglia.",
      "A lower value uses fewer tokens per call. Talos summarizes the oldest messages first and, with rooms enabled, creates checkpoints before the threshold."), inner, true)) add(row, p.panel, p.muted);
    add();
    for (const [index, choice] of choices.entries()) {
      const key = "choice:" + index, active = this.focus === index || this.hover === key;
      const face = active ? p.chipOn : "";
      const left = (choice.current ? "✓ " : "  ") + choice.label;
      const content = face + spread(left, (active ? "" : p.muted) + choice.detail + RESET + face).replace(/\x1b\[0m/g, RESET + face) + RESET;
      add(content, active ? p.chip : p.panel, p.text, { key, start: 0, end: inner - 1, command: choice.command });
    }
    if (summary.clamped) add(tr("Il valore richiesto supera la finestra utile: Talos usa il massimo.", "The requested value exceeds the usable window: Talos uses the maximum."), p.panel, p.error);
    add();
    add(p.muted + "─".repeat(inner) + RESET);
    const advancedLabel = " " + tr("Impostazioni avanzate", "Advanced settings") + " ", closeLabel = " " + tr("Esc Chiudi", "Esc Close") + " ";
    const closeStart = inner - terminalWidth(closeLabel);
    lines.push({ content: (this.hover === "advanced" ? p.chipOn : p.button) + advancedLabel + RESET + " ".repeat(Math.max(1, closeStart - terminalWidth(advancedLabel))) + (this.hover === "close" ? p.chipOn : p.chip) + closeLabel + RESET,
      bg: p.panel, fg: p.text, region: { key: "advanced", start: 0, end: terminalWidth(advancedLabel) - 1, command: "/context" } });
    const closeRow = lines.length - 1;
    add(tr("↑↓ scegli · Invio applica · a avanzate · Esc chiudi", "↑↓ choose · Enter apply · a advanced · Esc close"), p.panel, p.muted);
    add();
    const top = Math.max(0, Math.floor((height - lines.length) / 2)), left = Math.max(0, Math.floor((width - boxWidth) / 2));
    this.box = { left, top, width: boxWidth, height: lines.length };
    this.regions = [];
    for (const [index, line] of lines.entries()) {
      const y = top + index;
      if (y >= height) break;
      const fitted = fitLine(line.content, inner);
      rows[y] = p.backdrop + " ".repeat(left) + RESET + line.bg + line.fg + "  " + fitted.replace(/\x1b\[0?m/g, RESET + line.bg + line.fg) + line.bg + line.fg
        + " ".repeat(Math.max(0, inner - terminalWidth(fitted))) + "  " + RESET;
      const shift = left + 2;
      if (line.region) this.regions.push({ key: line.region.key, row: y, start: shift + line.region.start, end: shift + line.region.end, ...(line.region.command ? { command: line.region.command } : {}) });
      if (index === closeRow) this.regions.push({ key: "close", row: y, start: shift + closeStart, end: shift + inner - 1 });
    }
    return rows;
  }
}
