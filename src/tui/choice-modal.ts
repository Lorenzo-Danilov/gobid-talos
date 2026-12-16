import { DEFAULT_MEMORY_PALETTE, type MemoryPalette } from "./memory-palette.js";
import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import { fitLine, overlayRow, terminalWidth, wrapText } from "./terminal-text.js";
import { dimBackdropRows } from "./modal-backdrop.js";

const RESET = "\x1b[0m";

export interface ModalChoice {
  readonly label: string;
  readonly detail: string;
  readonly command: string;
  readonly current: boolean;
}

export interface ModalSection {
  readonly heading?: string;
  readonly choices: readonly ModalChoice[];
}

export interface ModalFooterAction {
  readonly label: string;
  readonly command: string;
  readonly key: string;
}

export interface ChoiceModalContent {
  readonly title: string;
  readonly status: string;
  readonly intro: string;
  readonly sections: readonly ModalSection[];
  readonly warning?: string;
  readonly footer?: ModalFooterAction;
  readonly hint: string;
  readonly closeLabel: string;
}

export interface ChoiceModalOptions {
  readonly content: () => ChoiceModalContent;
  readonly run: (command: string) => void;
  readonly close?: () => void;
  readonly backdrop?: readonly string[];
  readonly palette?: () => MemoryPalette;
  readonly stayOpen?: boolean;
}

interface Region { readonly key: string; readonly row: number; readonly start: number; readonly end: number; readonly command?: string }

function flatChoices(content: ChoiceModalContent): readonly ModalChoice[] {
  return content.sections.flatMap(section => section.choices);
}

export class ChoiceModalScreen implements TerminalScreen {
  readonly capturesPointer = true;
  private focus: number;
  private hover: string | undefined;
  private regions: Region[] = [];
  private box = { left: 0, top: 0, width: 0, height: 0 };
  private readonly backdrop: readonly string[];

  constructor(private readonly options: ChoiceModalOptions) {
    this.backdrop = options.backdrop ?? [];
    this.focus = Math.max(0, flatChoices(options.content()).findIndex(choice => choice.current));
  }

  private get p(): MemoryPalette { return this.options.palette?.() ?? DEFAULT_MEMORY_PALETTE; }

  private apply(command: string): "close" | void {
    this.options.run(command);
    if (!this.options.stayOpen) return "close";
  }

  key(text: string, key: ScreenKey): "close" | void {
    const name = key.name ?? text, content = this.options.content();
    if (name === "escape" || name === "q" || key.ctrl && name === "c") return "close";
    const choices = flatChoices(content);
    if (name === "down" || name === "tab" && !key.shift) this.focus = (this.focus + 1) % choices.length;
    else if (name === "up" || name === "tab" && key.shift) this.focus = (this.focus - 1 + choices.length) % choices.length;
    else if (name === "return") { const choice = choices[this.focus]; return choice ? this.apply(choice.command) : "close"; }
    else if (content.footer && name === content.footer.key) { this.options.run(content.footer.command); return "close"; }
  }

  scroll(delta: number): void {
    const count = flatChoices(this.options.content()).length;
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
    if (!region) return true;
    if (region.key.startsWith("choice:") && region.command) {
      this.focus = Number(region.key.slice("choice:".length));
      if (this.apply(region.command) === "close") this.options.close?.();
      return true;
    }
    if (region.command) this.options.run(region.command);
    this.options.close?.();
    return true;
  }

  render(width: number, height: number): readonly string[] {
    const p = this.p, content = this.options.content();
    const backdrop = dimBackdropRows(this.backdrop, p.backdrop);
    const rows = Array.from({ length: height }, (_, index) => fitLine(backdrop[index] ?? "", Math.max(1, width - 1)) + RESET);
    const boxWidth = Math.max(28, Math.min(64, width - 6)), inner = boxWidth - 4;
    const lines: { content: string; bg: string; fg: string; region?: { key: string; start: number; end: number; command?: string } }[] = [];
    const add = (text = "", bg = p.panel, fg = p.text, region?: { key: string; start: number; end: number; command?: string }): void => { lines.push({ content: text, bg, fg, ...(region ? { region } : {}) }); };
    const spread = (left: string, right: string): string => left + " ".repeat(Math.max(1, inner - terminalWidth(left) - terminalWidth(right))) + right;
    add("", p.header);
    add("\x1b[1m" + content.title + "\x1b[22m", p.header);
    add(content.status, p.header, p.muted);
    add("", p.header);
    add();
    for (const row of wrapText(content.intro, inner, true)) add(row, p.panel, p.muted);
    add();
    let index = 0;
    for (const [sectionIndex, section] of content.sections.entries()) {
      if (section.heading) {
        if (sectionIndex > 0) add();
        add("\x1b[1m" + section.heading + "\x1b[22m");
      }
      for (const choice of section.choices) {
        const key = "choice:" + index, active = this.focus === index || this.hover === key;
        const face = active ? p.chipOn : "";
        const left = (choice.current ? "✓ " : "  ") + choice.label;
        const row = face + spread(left, (active ? "" : p.muted) + choice.detail + RESET + face).replace(/\x1b\[0m/g, RESET + face) + RESET;
        add(row, active ? p.chip : p.panel, p.text, { key, start: 0, end: inner - 1, command: choice.command });
        index++;
      }
    }
    if (content.warning) add(content.warning, p.panel, p.error);
    add();
    add(p.muted + "─".repeat(inner) + RESET);
    const closeLabel = " " + content.closeLabel + " ", closeStart = inner - terminalWidth(closeLabel);
    const footerLabel = content.footer ? " " + content.footer.label + " " : "";
    lines.push({ content: (footerLabel ? (this.hover === "footer" ? p.chipOn : p.button) + footerLabel + RESET : "") + " ".repeat(Math.max(1, closeStart - terminalWidth(footerLabel)))
      + (this.hover === "close" ? p.chipOn : p.chip) + closeLabel + RESET,
      bg: p.panel, fg: p.text, ...(content.footer ? { region: { key: "footer", start: 0, end: terminalWidth(footerLabel) - 1, command: content.footer.command } } : {}) });
    const closeRow = lines.length - 1;
    add(content.hint, p.panel, p.muted);
    add();
    const top = Math.max(0, Math.floor((height - lines.length) / 2)), left = Math.max(0, Math.floor((width - boxWidth) / 2));
    this.box = { left, top, width: boxWidth, height: lines.length };
    this.regions = [];
    for (const [lineIndex, line] of lines.entries()) {
      const y = top + lineIndex;
      if (y >= height) break;
      const fitted = fitLine(line.content, inner);
      rows[y] = overlayRow(backdrop[y] ?? "", left, line.bg + line.fg + "  " + fitted.replace(/\x1b\[0?m/g, RESET + line.bg + line.fg) + line.bg + line.fg
        + " ".repeat(Math.max(0, inner - terminalWidth(fitted))) + "  " + RESET, boxWidth, width, p.backdrop);
      const shift = left + 2;
      if (line.region) this.regions.push({ key: line.region.key, row: y, start: shift + line.region.start, end: shift + line.region.end, ...(line.region.command ? { command: line.region.command } : {}) });
      if (lineIndex === closeRow) this.regions.push({ key: "close", row: y, start: shift + closeStart, end: shift + inner - 1 });
    }
    return rows;
  }
}
