import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";
import type { ButtonPalette } from "./link-button.js";
import { registerDetail } from "./detail-modal.js";
import { MemoryModalScreen, memoryLinks, memoryTypeLabel, memoryViewOfInput, type MemoryLibrary } from "./memory-modal.js";
import { DEFAULT_MEMORY_PALETTE, type MemoryPalette } from "./memory-palette.js";
import { fitLine, oneLine, plainText, terminalWidth, wrapText } from "./terminal-text.js";

const RESET = "\x1b[0m";

const PREVIEW_ROWS = 3;
const INDENT = "   ";

type Input = Readonly<Record<string, unknown>>;
export type MemoryCardTheme = Pick<TuiTheme, "bold" | "dim" | "silver" | "codeBlock" | "questionPanel"> & Partial<Pick<TuiTheme, "accent" | "memory">>;

function text(value: unknown): string {
  return typeof value === "string" ? plainText(value).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "") : "";
}

export function memoryCardTitle(input: Input): string {
  return oneLine(text(input["title"]) || text(input["name"]));
}

export function memoryCardDescription(input: Input): string {
  return oneLine(text(input["description"]).trim());
}

export function memoryCardBody(input: Input): string {
  return text(input["body"]).trim();
}

export function memoryCardTags(input: Input): string {
  const type = text(input["type"]).trim();
  const links = memoryLinks(memoryCardBody(input));
  const replaced = (Array.isArray(input["supersedes"]) ? input["supersedes"] : [input["supersedes"]]).map(text).map(value => value.trim()).filter(Boolean);
  const source = oneLine(text(input["source"]).trim());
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
  readonly end: string;
}

export function memoryDetailsButton(href: string, hidden: number, palette: MemoryPalette = DEFAULT_MEMORY_PALETTE): string {
  const label = hidden ? tr("Mostra memoria salvata · +{count} righe", "Show saved memory · +{count} lines", { count: hidden }) : tr("Mostra memoria salvata", "Show saved memory");
  return INDENT + "\x1b]8;;" + href + "\x1b\\" + palette.button + "[ " + label + " ]" + RESET + "\x1b]8;;\x1b\\";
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
  const line = (content: string, bg: string = panel, color: string = fg): string => {
    const fitted = fitLine(content, inner);
    return INDENT + bg + color + "  " + fitted.replace(/\x1b\[0?m/g, RESET + bg + color) + bg + color
      + " ".repeat(Math.max(0, inner - terminalWidth(fitted))) + "  " + RESET;
  };
  const type = text(input["type"]).trim();
  const chip = type ? (palette.types[type] ?? palette.chip) + " #" + memoryTypeLabel(type) + " " + RESET : "";
  const titleText = fitLine(title, Math.max(4, inner - terminalWidth(chip) - 2));
  const rows = [line("", header),
    line("\x1b[1m" + titleText + "\x1b[22m" + " ".repeat(Math.max(1, inner - terminalWidth(titleText) - terminalWidth(chip))) + chip, header)];
  for (const row of wrapText(memoryCardDescription(input), inner, true).slice(0, 2)) rows.push(line(row, header, muted));
  rows.push(line("", header));
  const links = memoryLinks(body);
  const replaced = (Array.isArray(input["supersedes"]) ? input["supersedes"] : [input["supersedes"]]).map(text).map(value => value.trim()).filter(Boolean);
  const source = oneLine(text(input["source"]).trim());
  const chips = [...links.map(name => ["↗ " + name, name] as const), ...replaced.map(name => ["↺ " + name, name] as const)];
  if (chips.length || source) {
    rows.push(line(""));
    let content = chips.length ? muted + tr("Collegamenti", "Links") + " " + RESET : "";
    for (const [label, name] of chips) {
      const face = palette.chip + " " + label + " " + RESET;
      content += (details?.linkHref ? "\x1b]8;;" + details.linkHref(name) + "\x1b\\" + face + "\x1b]8;;\x1b\\" : face) + " ";
    }
    if (source) content += muted + (chips.length ? " · " : "") + tr("fonte: {source}", "source: {source}", { source }) + RESET;
    rows.push(line(content));
  }
  rows.push(line(""));
  const rendered = (details?.render ? details.render(body, inner) : body.split("\n").flatMap(row => row.trim() ? wrapText(row.trimEnd(), inner, true) : [""]))
    .flatMap(row => row.split("\n"));
  while (rendered.length && !plainText(rendered[0]!).trim()) rendered.shift();
  const hidden = Math.max(0, rendered.length - PREVIEW_ROWS);
  for (const row of rendered.slice(0, PREVIEW_ROWS)) rows.push(line(row));
  if (hidden) rows.push(line(muted + "…" + RESET));
  rows.push(line(""));
  const button = details ? line(memoryDetailsButton(details.href, hidden, palette).trimStart() + (links.length
    ? muted + "  " + tr("clic sui collegamenti per aprirli", "click a link to open it") + RESET : "")) : null;
  return { preview: rows, hidden, button, end: line("") };
}

const memoryHrefs = new Map<string, string>();

export interface MemoryCardSource {
  readonly render: (body: string, width: number) => readonly string[];
  readonly library?: MemoryLibrary;
  readonly palette?: () => MemoryPalette;
}

function remember(key: string, create: () => string): string {
  const known = memoryHrefs.get(key);
  if (known) return known;
  const href = create();
  memoryHrefs.set(key, href);
  if (memoryHrefs.size > 400) memoryHrefs.delete(memoryHrefs.keys().next().value!);
  return href;
}

export function savedMemoryHref(callId: string, memory: Input, source: MemoryCardSource): string {
  return remember("call:" + callId, () => registerDetail({ title: memoryCardTitle(memory), subtitle: memoryCardDescription(memory), meta: memoryCardTags(memory),
    body: width => source.render(memoryCardBody(memory), width),
    screen: (backdrop, close) => new MemoryModalScreen({ start: memoryViewOfInput(memory), render: source.render, backdrop, close, ...(source.library ? { library: source.library } : {}), ...(source.palette ? { palette: source.palette } : {}) }) }));
}

export function memoryLinkHref(name: string, source: MemoryCardSource): string {
  return remember("link:" + name, () => registerDetail({ title: name, body: () => [],
    screen: (backdrop, close) => new MemoryModalScreen({ start: source.library?.read(name) ?? { name, title: name, description: tr("Memoria non trovata", "Memory not found"), type: "", body: "" },
      render: source.render, backdrop, close, ...(source.library ? { library: source.library } : {}), ...(source.palette ? { palette: source.palette } : {}) }) }));
}

export function savedMemoryInput(name: string, input: Input): Input | undefined {
  if (name === "memory_save") return input;
  const args = input["args"];
  return name === "execute" && input["mode"] === "call" && input["tool"] === "memory_save" && args && typeof args === "object" && !Array.isArray(args) ? args as Input : undefined;
}

export function memoryCardRows(card: MemoryCard): readonly string[] {
  return ["", ...card.preview, ...(card.button ? [card.button] : []), card.end, ""];
}

export function writeMemoryCard(sink: { write(text: string): void }, card: MemoryCard): void {
  sink.write(memoryCardRows(card).join("\n") + "\n");
}
