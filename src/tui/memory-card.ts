import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";
import type { ButtonPalette } from "./link-button.js";
import { detailButton, keyedDetail } from "./detail-modal.js";
import { moreLinesLabel, showDetailsLabel } from "./details-label.js";
import { toolLabel } from "./tool-presentation.js";
import { MemoryModalScreen, memoryLinks, memoryTypeLabel, memoryViewOfInput, type MemoryLibrary } from "./memory-modal.js";
import { DEFAULT_MEMORY_PALETTE, type MemoryPalette } from "./memory-palette.js";
import { fitLine, oneLine, plainText, terminalWidth, wrapText, printableText } from "./terminal-text.js";

const RESET = "\x1b[0m";

const PREVIEW_ROWS = 3;
const INDENT = " ";
const BAR = "▎";

type Input = Readonly<Record<string, unknown>>;
export type MemoryCardTheme = Pick<TuiTheme, "bold" | "dim" | "silver" | "codeBlock" | "questionPanel"> & Partial<Pick<TuiTheme, "accent" | "memory">>;

export function memoryCardTitle(input: Input): string {
  return oneLine(printableText(input["title"]) || printableText(input["name"]));
}

export function memoryCardDescription(input: Input): string {
  return oneLine(printableText(input["description"]).trim());
}

export function memoryCardBody(input: Input): string {
  return printableText(input["body"]).trim();
}

export function memoryCardTags(input: Input): string {
  const type = printableText(input["type"]).trim();
  const links = memoryLinks(memoryCardBody(input));
  const replaced = (Array.isArray(input["supersedes"]) ? input["supersedes"] : [input["supersedes"]]).map(printableText).map(value => value.trim()).filter(Boolean);
  const source = oneLine(printableText(input["source"]).trim());
  return [
    ...(type ? ["#" + memoryTypeLabel(type)] : []),
    ...(links.length ? [tr("collega: {names}", "links: {names}", { names: links.join(", ") })] : []),
    ...(replaced.length ? [tr("sostituisce: {names}", "replaces: {names}", { names: replaced.join(", ") })] : []),
    ...(source ? [tr("fonte: {source}", "source: {source}", { source })] : []),
  ].join(" · ");
}

export interface MemoryCard {
  readonly preview: readonly string[];
  readonly hidden: number;
  readonly button: string | null;
}

export function memoryDetailsButton(href: string, hidden: number, palette: MemoryPalette = DEFAULT_MEMORY_PALETTE): string {
  const label = hidden ? moreLinesLabel(hidden) : showDetailsLabel(tr("apri memoria", "open memory"));
  return detailButton(href, (palette.accent ?? palette.muted) + label + RESET);
}

function linkedTags(tags: string, links: readonly string[], linkHref: (name: string) => string): string {
  let rest = tags, out = "";
  for (const name of links) {
    const at = rest.indexOf(name);
    if (at < 0) continue;
    out += rest.slice(0, at) + "\x1b]8;;" + linkHref(name) + "\x1b\\" + name + "\x1b]8;;\x1b\\";
    rest = rest.slice(at + name.length);
  }
  return out + rest;
}

export function memoryCard(input: Input, columns: number, theme: MemoryCardTheme, details?: { readonly href: string; readonly palette?: ButtonPalette; readonly linkHref?: (name: string) => string; readonly render?: (body: string, width: number) => readonly string[] }): MemoryCard | null {
  const title = memoryCardTitle(input);
  const body = memoryCardBody(input);
  if (!title && !body) return null;
  const width = Math.max(14, columns - INDENT.length - 1);
  const inner = Math.max(8, width - 4);
  const palette = theme.memory ?? DEFAULT_MEMORY_PALETTE;
  const { panel, header, text: fg, muted } = palette;
  const type = printableText(input["type"]).trim();
  const mark = palette.marks?.[type] ?? fg;
  const line = (content: string, bg: string = panel, color: string = fg): string => {
    const fitted = fitLine(content, inner);
    return INDENT + bg + mark + BAR + color + "  " + fitted.replace(/\x1b\[0?m/g, RESET + bg + color) + bg + color
      + " ".repeat(Math.max(0, inner - terminalWidth(fitted))) + " " + RESET;
  };
  const chip = type ? (palette.types[type] ?? palette.chip) + " " + memoryTypeLabel(type) + " " + RESET : "";
  const heading = fitLine("◆ " + toolLabel("memory_save"), Math.max(4, inner - terminalWidth(chip) - 2));
  const inlineTitle = title && terminalWidth(heading) + terminalWidth(title) + terminalWidth(chip) + 5 <= inner ? " · " + title : "";
  const used = terminalWidth(heading) + terminalWidth(inlineTitle) + terminalWidth(chip);
  const rows = [line(mark + "\x1b[1m" + heading + RESET + (inlineTitle ? "\x1b[1m" + inlineTitle + RESET : "") + " ".repeat(Math.max(1, inner - used)) + chip, header)];
  if (title && !inlineTitle) rows.push(line("\x1b[1m" + fitLine(title, inner) + RESET));
  for (const row of wrapText(memoryCardDescription(input), inner, true).slice(0, 2)) if (row.trim()) rows.push(line(row, panel, muted));
  const links = memoryLinks(body);
  const replaced = (Array.isArray(input["supersedes"]) ? input["supersedes"] : [input["supersedes"]]).map(printableText).map(value => value.trim()).filter(Boolean);
  const source = oneLine(printableText(input["source"]).trim());
  const chips = [...links.map(name => ["↗ " + name, name] as const), ...replaced.map(name => ["↺ " + name, name] as const)];
  if (chips.length || source) {
    let content = "";
    for (const [label, name] of chips) {
      const face = palette.chip + " " + label + " " + RESET;
      content += (details?.linkHref ? "\x1b]8;;" + details.linkHref(name) + "\x1b\\" + face + "\x1b]8;;\x1b\\" : face) + " ";
    }
    if (source) content += muted + (chips.length ? " · " : "") + tr("fonte: {source}", "source: {source}", { source }) + RESET;
    rows.push(line(content));
  }
  const rendered = (details?.render ? details.render(body, inner) : body.split("\n").flatMap(row => row.trim() ? wrapText(row.trimEnd(), inner, true) : [""]))
    .flatMap(row => row.split("\n")).filter(row => plainText(row).trim());
  const hidden = rendered.length > PREVIEW_ROWS + 1 ? rendered.length - PREVIEW_ROWS : 0;
  for (const row of rendered.slice(0, rendered.length - hidden)) rows.push(line(row));
  const button = details ? line(memoryDetailsButton(details.href, hidden, palette)) : null;
  return { preview: rows, hidden, button };
}

export interface MemoryCardSource {
  readonly render: (body: string, width: number) => readonly string[];
  readonly library?: MemoryLibrary;
  readonly palette?: () => MemoryPalette;
}

export function savedMemoryHref(callId: string, memory: Input, source: MemoryCardSource): string {
  return keyedDetail("memory-call:" + callId, () => ({ title: memoryCardTitle(memory), subtitle: memoryCardDescription(memory), meta: memoryCardTags(memory),
    body: width => source.render(memoryCardBody(memory), width),
    screen: (backdrop, close) => new MemoryModalScreen({ start: memoryViewOfInput(memory), render: source.render, backdrop, close, ...(source.library ? { library: source.library } : {}), ...(source.palette ? { palette: source.palette } : {}) }) }));
}

export function memoryLinkHref(name: string, source: MemoryCardSource): string {
  return keyedDetail("memory-link:" + name, () => ({ title: name, body: () => [],
    screen: (backdrop, close) => new MemoryModalScreen({ start: source.library?.read(name) ?? { name, title: name, description: tr("Memoria non trovata", "Memory not found"), type: "", body: "" },
      render: source.render, backdrop, close, ...(source.library ? { library: source.library } : {}), ...(source.palette ? { palette: source.palette } : {}) }) }));
}

export function savedMemoryInput(name: string, input: Input): Input | undefined {
  if (name === "memory_save") return input;
  const args = input["args"];
  return name === "execute" && input["mode"] === "call" && input["tool"] === "memory_save" && args && typeof args === "object" && !Array.isArray(args) ? args as Input : undefined;
}

export function memoryCardRows(card: MemoryCard): readonly string[] {
  return ["", ...card.preview, ...(card.button ? [card.button] : []), ""];
}

export function writeMemoryCard(sink: { write(text: string): void }, card: MemoryCard): void {
  sink.write(memoryCardRows(card).join("\n") + "\n");
}
