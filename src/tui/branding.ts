import {projectNextStepsMarkdown} from "./next-step.js";
import type { PiConfig, TalosColor, TalosUiConfig } from "../core/config.js";
import type { GobidGroupState, GobidGroupTaskStatus } from "../gobidgroup/runtime.js";
import { renderGobidGroupTerminalLogo } from "./logo.js";
import { renderMarkdown } from "./markdown.js";
import { tokenAnsi, type ThemeSpec } from "./theme.js";
import { memoryPalette, type MemoryPalette } from "./memory-palette.js";
import { panelPalette, type PanelPalette } from "./panel-kit.js";
import { contextInks, type ContextInks } from "./context-palette.js";
import { fitLine, padLine, plainText, terminalWidth, truncateCells, wrapText as wrapTerminalText, padRight } from "./terminal-text.js";
import { attachmentColor } from "./attachment-color.js";
import type { CodePainter, CodeToken } from "./code-highlight.js";
import { createAttachmentHighlighter } from "./attachment-highlight.js";
import { IMAGE_REF } from "./attachment-refs.js";
import { tr } from "./i18n.js";
import { taskCountLabel } from "./task-labels.js";
import { fileReferenceColor } from "./file-references.js";
import { buttonFace, buttonPalette } from "./link-button.js";
import { clamp01 } from "../core/values.js";
import { fgRgb } from "./rgb.js";
import { bgRgb, chatAccents, type ChatAccents } from "./chat-accents.js";
import { diffPalette, type DiffPalette } from "./diff-palette.js";

const RESET = "\x1b[0m";
const QUESTION_PANEL_DARK = "\x1b[48;5;236m";
const CODE_BLOCK_DARK = "\x1b[48;2;29;40;52m";
const CODE_TOKEN_COLORS: Record<Exclude<CodeToken, "text">, Parameters<typeof tokenAnsi>[1]> = {
  keyword: "syntaxKeyword", comment: "syntaxComment", string: "syntaxString", number: "syntaxNumber", literal: "syntaxNumber",
  function: "syntaxFunction", type: "syntaxType", property: "syntaxType", operator: "syntaxOperator", punctuation: "syntaxPunctuation",
};
const FALLBACK_CODE_COLORS: Record<Exclude<CodeToken, "text">, string> = {
  keyword: "\x1b[38;2;210;214;220m", comment: "\x1b[38;2;104;111;122m", string: "\x1b[38;2;167;189;170m", number: "\x1b[38;2;200;189;156m",
  literal: "\x1b[38;2;200;189;156m", function: "\x1b[38;2;169;194;217m", type: "\x1b[38;2;134;178;198m", property: "\x1b[38;2;134;178;198m",
  operator: "\x1b[38;2;127;150;180m", punctuation: "\x1b[38;2;107;116;128m",
};
const SILVER = "\x1b[38;2;210;214;220m";
const DARK_SILVER = "\x1b[38;2;104;111;122m";
const CHAT_TEXT = "\x1b[38;2;232;235;239m";
const CHAT_BG = "\x1b[48;2;43;43;43m";
const ANSI: Record<TalosColor, string> = {
  blue: "\x1b[34m",
  cyan: "\x1b[36m",
  dim: "\x1b[2m",
  gray: "\x1b[90m",
  green: "\x1b[32m",
  magenta: "\x1b[35m",
  red: "\x1b[31m",
  white: "\x1b[37m",
  yellow: "\x1b[33m",
};

export interface TuiTheme {
  readonly surface?: (s: string) => string;
  readonly stripe?: (s: string, index: number) => string;
  readonly effortSegment?: (label: string, index: number, activeIndex: number, count: number) => string;
  readonly command?: (s: string) => string;
  readonly markdownHeading?: (s: string) => string;
  readonly markdownLink?: (s: string) => string;
  readonly markdownCode?: (s: string) => string;
  readonly markdownTerm?: (s: string) => string;
  readonly markdownPercent?: (s: string) => string;
  readonly markdownBullet?: (s: string) => string;
  readonly fileReference?: (s: string, reference: string) => string;
  readonly accent: (s: string) => string;
  readonly bold: (s: string) => string;
  readonly chatBorder: (s: string) => string;
  readonly chatText: (s: string) => string;
  readonly composerText?: (s: string) => string;
  readonly questionPanel?: (s: string) => string;
  readonly button?: (s: string) => string;
  readonly diffVerb?: (s: string) => string;
  readonly attachmentRef?: (s: string, reference?: string) => string;
  readonly selected: (s: string) => string;
  readonly dark: (s: string) => string;
  readonly diffAdded: (s: string) => string;
  readonly diffBorder: (s: string) => string;
  readonly diffContext: (s: string) => string;
  readonly diffHeader: (s: string) => string;
  readonly diffRemoved: (s: string) => string;
  readonly dim: (s: string) => string;
  readonly frame: (s: string) => string;
  readonly green: (s: string) => string;
  readonly muted: (s: string) => string;
  readonly red: (s: string) => string;
  readonly silver: (s: string) => string;
  readonly yellow: (s: string) => string;
  readonly danTag: (s: string) => string;
  readonly danId: (s: string) => string;
  readonly danValue: (s: string) => string;
  readonly danArrow: (s: string) => string;
  readonly danNum: (s: string) => string;
  readonly danPunct: (s: string) => string;
  readonly bashMode?: (s: string) => string;
  readonly codeBlock?: (s: string) => string;
  readonly memory?: MemoryPalette;
  readonly panel?: PanelPalette;
  readonly contextInks?: ContextInks;
  readonly chat?: ChatAccents;
  readonly diff?: DiffPalette;
  readonly codeToken?: CodePainter;
}

interface StartupLogo {
  readonly lines: readonly string[];
  readonly precolored: boolean;
}

export interface StartupMeta {
  readonly provider?: string;
  readonly sessionId?: string;
  readonly sessionNodes?: number;
  readonly headId?: string | null;
}

export interface InputMeta extends StartupMeta {
  readonly status: string;
  readonly contextTokens?: number;
  readonly contextWindow?: number;
  readonly cacheHitRate?: number;
  readonly cacheMissCause?: string;
}

export interface StartupRenderOptions {
  readonly columns?: number;
  readonly compact?: boolean;
}

function paintColor(color: TalosColor, s: string): string {
  return `${ANSI[color]}${s}${RESET}`;
}

export function frostSilver(t: number): readonly [number, number, number] {
  const x = clamp01(t);
  const stops: readonly (readonly [number, number, number, number])[] = [
    [0.0, 58, 66, 80],
    [0.45, 150, 160, 174],
    [0.8, 208, 215, 224],
    [1.0, 238, 244, 252],
  ];
  for (let i = 1; i < stops.length; i += 1) {
    const a = stops[i - 1]!;
    const b = stops[i]!;
    if (x <= b[0]) {
      const span = b[0] - a[0] || 1;
      const k = (x - a[0]) / span;
      return [
        Math.round(a[1] + (b[1] - a[1]) * k),
        Math.round(a[2] + (b[2] - a[2]) * k),
        Math.round(a[3] + (b[3] - a[3]) * k),
      ];
    }
  }
  const last = stops[stops.length - 1]!;
  return [last[1], last[2], last[3]];
}


export function frostPaint(t: number, s: string): string {
  return `${fgRgb(frostSilver(t))}${s}${RESET}`;
}

function effortSegmentPainter(spec?: ThemeSpec): NonNullable<TuiTheme["effortSegment"]> {
  const light = spec?.mode === "light";
  const fg = (rgb: string) => `\x1b[38;2;${rgb}m`;
  const bg = (rgb: string) => `\x1b[48;2;${rgb}m`;
  const fill = (index: number, active: number, background: boolean): string => {
    if (spec) return tokenAnsi(spec, index === active ? "selectedBg" : index % 2 ? "rowBg" : "composerBg", background);
    if (index === active) return (background ? bg : fg)("211;233;92");
    const rgb = light ? (index % 2 ? "210;217;225" : "229;233;238")
      : (index % 2 ? "49;58;70" : "35;43;54");
    return (background ? bg : fg)(rgb);
  };
  return (label, index, active, count) => {
    const edge = index ? fill(index - 1, active, false) + fill(index, active, true) + ">" : "";
    const ink = spec ? tokenAnsi(spec, index === active ? "selectedText" : "text") : index === active ? fg("13;20;28")
      : (light ? fg("48;58;70") : fg("196;207;220"));
    const body = fill(index, active, true) + ink + (index === active ? "\x1b[1m" : "\x1b[22m") + ` ${label} `;
    const tip = index === count - 1 ? "\x1b[49m" + fill(index, active, false) + ">" : "";
    return edge + body + tip + RESET;
  };
}

export function makeTheme(ui: TalosUiConfig, spec?: ThemeSpec): TuiTheme {
  if (spec) {
    const wrap = (code: string, s: string): string => (code ? `${code}${s}${RESET}` : s);
    const fg = (t: Parameters<typeof tokenAnsi>[1]): string => tokenAnsi(spec, t);
    const bg = (t: Parameters<typeof tokenAnsi>[1]): string => tokenAnsi(spec, t, true);
    const chatBg = tokenAnsi(spec, "userMessageBg", true);
    const composerBg = bg("composerBg");
    const chat = chatAccents(spec);
    const cardBg = bgRgb(chat.card);
    const filled = (code: string, text: string) => wrap(code, text.replace(/\x1b\[0m/g, RESET + code));
    return {
      surface: text => filled(bg("background") + fg("text"), text.replace(/\x1b\[39m/g, fg("text")).replace(/\x1b\[49m/g, bg("background"))),
      stripe: (text, index) => filled(bg(index % 2 ? "rowBg" : "background") + fg("muted"), text),
      effortSegment: effortSegmentPainter(spec),
      command: (s) => wrap(spec.mode === "light" ? "\x1b[38;2;0;95;185m" : "\x1b[38;2;85;170;255m", s),
      markdownHeading: (s) => wrap(fg("mdHeading"), s),
      markdownLink: (s) => wrap(fg("mdLink"), s),
      fileReference: (s, reference) => wrap(fileReferenceColor(reference, spec.mode), s),
      markdownCode: (s) => wrap(fg("mdCode"), s),
      markdownTerm: (s) => wrap(fg("syntaxString"), s),
      markdownPercent: (s) => wrap(fg("syntaxNumber"), s),
      markdownBullet: (s) => wrap(fg("mdListBullet"), s),
      accent: (s) => wrap(fg("accent"), s),
      bold: (s) => `\x1b[1m${s}${RESET}`,
      chatBorder: (s) => wrap(fg("borderAccent"), s),
      attachmentRef: (s, reference = s) => wrap(attachmentColor(reference, spec.mode) ?? fg("attachmentRef"), s),
      chatText: (s) => {
        const code = `${chatBg}${fg("userMessageText")}`;
        return wrap(code, s.replace(/\x1b\[0m/g, RESET + code));
      },
      composerText: (s) => {
        const code = `${cardBg}${fg("userMessageText")}`;
        return wrap(code, s.replace(/\x1b\[0m/g, RESET + code));
      },
      questionPanel: (s) => filled(spec.mode === "light" ? composerBg + fg("text") : QUESTION_PANEL_DARK, s),
      button: (s) => buttonFace(s, buttonPalette(spec)),
      diffVerb: (s) => buttonFace(s, { ...buttonPalette(spec), face: "\x1b[24m" + bg("success") + fg("background") }),
      selected: (s) => {
        const code = `${bg("selectedBg")}${fg("selectedText")}\x1b[1m`;
        return wrap(code, s.replace(/\x1b\[0m/g, RESET + code));
      },
      dark: (s) => wrap(fg("muted"), s),
      diffAdded: (s) => filled(`${bg("toolDiffAddedBg")}${fg("toolDiffAdded")}`, s),
      diffBorder: (s) => wrap(fg("toolDiffBorder"), s),
      diffContext: (s) => filled(`${bg("toolDiffContextBg")}${fg("toolDiffContext")}`, s),
      diffHeader: (s) => wrap(`${bg("toolDiffHeaderBg")}${fg("toolTitle")}`, s),
      diffRemoved: (s) => filled(`${bg("toolDiffRemovedBg")}${fg("toolDiffRemoved")}`, s),
      dim: (s) => wrap(fg("dim"), s),
      frame: (s) => wrap(fg("border"), s),
      green: (s) => wrap(fg("success"), s),
      muted: (s) => wrap(fg("muted"), s),
      red: (s) => wrap(fg("error"), s),
      silver: (s) => wrap(fg("text"), s),
      yellow: (s) => wrap(fg("warning"), s),
      danTag: (s) => wrap(fg("syntaxFunction"), s),
      danId: (s) => wrap(fg("syntaxType"), s),
      danValue: (s) => wrap(fg("syntaxString"), s),
      danArrow: (s) => wrap(fg("syntaxOperator"), s),
      danNum: (s) => wrap(fg("syntaxNumber"), s),
      danPunct: (s) => wrap(fg("syntaxPunctuation"), s),
      bashMode: (s) => wrap(fg("bashMode"), s),
      codeBlock: (s) => filled(bg("rowBg") + fg("mdCodeBlock"), s),
      memory: memoryPalette(spec),
      panel: panelPalette(spec),
      contextInks: contextInks(spec),
      chat,
      diff: diffPalette(spec),
      codeToken: (kind, s) => kind === "text" ? s : wrap((kind === "keyword" ? "\x1b[1m" : "") + fg(CODE_TOKEN_COLORS[kind]), s),
    };
  }
  return {
    effortSegment: effortSegmentPainter(),
    markdownHeading: (s) => paintColor("yellow", s),
    markdownLink: (s) => paintColor("cyan", s),
    fileReference: (s, reference) => fileReferenceColor(reference) + s + RESET,
    markdownCode: (s) => paintColor("cyan", s),
    markdownTerm: (s) => `\x1b[38;2;167;189;170m${s}${RESET}`,
    markdownPercent: (s) => `\x1b[38;2;200;189;156m${s}${RESET}`,
    markdownBullet: (s) => paintColor("blue", s),
    accent: (s) => paintColor(ui.accentColor, s),
    bold: (s) => `\x1b[1m${s}${RESET}`,
    chatBorder: (s) => `${DARK_SILVER}${s}${RESET}`,
    attachmentRef: (s, reference = s) => `${attachmentColor(reference) ?? ANSI.cyan}${s}${RESET}`,
    chatText: (s) => `${CHAT_BG}${CHAT_TEXT}${s.replace(/\x1b\[0m/g, RESET + CHAT_BG + CHAT_TEXT)}${RESET}`,
    questionPanel: (s) => `${QUESTION_PANEL_DARK}${s.replace(/\x1b\[0m/g, RESET + QUESTION_PANEL_DARK)}${RESET}`,
    composerText: (s) => `\x1b[48;2;40;42;54m${CHAT_TEXT}${s.replace(/\x1b\[0m/g, RESET + "\x1b[48;2;40;42;54m" + CHAT_TEXT)}${RESET}`,
    selected: (s) => {
      const code = "\x1b[48;2;255;255;255m\x1b[38;2;13;20;28m\x1b[1m";
      return `${code}${s.replace(/\x1b\[0m/g, RESET + code)}${RESET}`;
    },
    dark: (s) => `${DARK_SILVER}${s}${RESET}`,
    diffAdded: (s) => `\x1b[48;2;0;27;41m\x1b[38;2;81;160;200m${s}${RESET}`,
    diffBorder: (s) => `\x1b[38;2;77;85;97m${s}${RESET}`,
    diffContext: (s) => `${DARK_SILVER}${s}${RESET}`,
    diffHeader: (s) => `\x1b[48;2;21;25;35m${SILVER}${s}${RESET}`,
    diffRemoved: (s) => `\x1b[48;2;61;1;0m\x1b[38;2;225;115;115m${s}${RESET}`,
    dim: (s) => paintColor("dim", s),
    frame: (s) => `${SILVER}${s}${RESET}`,
    green: (s) => paintColor("green", s),
    muted: (s) => paintColor(ui.mutedColor, s),
    red: (s) => paintColor("red", s),
    silver: (s) => `${SILVER}${s}${RESET}`,
    yellow: (s) => paintColor("yellow", s),
    command: (s) => `\x1b[38;2;85;170;255m${s}${RESET}`,
    danTag: (s) => `\x1b[38;2;169;194;217m${s}${RESET}`,
    danId: (s) => `\x1b[38;2;134;178;198m${s}${RESET}`,
    danValue: (s) => `\x1b[38;2;167;189;170m${s}${RESET}`,
    danArrow: (s) => `\x1b[38;2;127;150;180m${s}${RESET}`,
    danNum: (s) => `\x1b[38;2;200;189;156m${s}${RESET}`,
    danPunct: (s) => `\x1b[38;2;107;116;128m${s}${RESET}`,
    bashMode: (s) => `\x1b[38;2;194;184;159m${s}${RESET}`,
    codeBlock: (s) => `${CODE_BLOCK_DARK}${CHAT_TEXT}${s.replace(/\x1b\[0m/g, RESET + CODE_BLOCK_DARK + CHAT_TEXT)}${RESET}`,
    codeToken: (kind, s) => kind === "text" ? s : `${kind === "keyword" ? "\x1b[1m" : ""}${FALLBACK_CODE_COLORS[kind]}${s}${RESET}`,
  };
}

function startupLogo(ui: TalosUiConfig, columns: number): StartupLogo {
  if (ui.banner === "none" || ui.banner === "minimal") return { lines: [], precolored: false };
  if (ui.banner === "custom") return { lines: ui.logoLines, precolored: false };
  if (ui.logoLines.length) return { lines: ui.logoLines, precolored: false };
  return { lines: renderGobidGroupTerminalLogo(logoSize(columns)), precolored: true };
}

export function renderStartup(
  config: PiConfig,
  meta: StartupMeta = {},
  options: StartupRenderOptions = {},
  spec?: ThemeSpec,
): string {
  return `${renderStartupLines(config, meta, options, spec).join("\n")}\n`;
}

export function renderStartupLines(
  config: PiConfig,
  meta: StartupMeta = {},
  options: StartupRenderOptions = {},
  spec?: ThemeSpec,
): readonly string[] {
  const theme = makeTheme(config.ui, spec);
  const columns = clampRange(options.columns ?? 100, 36, 180);
  const contentWidth = Math.max(30, columns - 2);
  if (options.compact) return [
    fitLine(theme.silver(` ${config.ui.title}`) + theme.muted(` · ${config.model}`), columns - 1),
    fitLine(" " + commandsHint(theme, columns - 2), columns - 1),
  ];
  const logo = startupLogo(config.ui, columns);
  const logoLines = logo.lines.map((line) => `  ${logo.precolored ? line : theme.accent(line)}`);
  const gap = columns >= 110 ? 6 : 4;
  const logoWidth = Math.max(0, ...logoLines.map(terminalWidth));
  const sideCard = renderStartupCard(config, meta, theme, Math.max(30, contentWidth - logoWidth - gap));
  const sideWidth = logoWidth + gap + Math.max(0, ...sideCard.map(terminalWidth));
  const canUseSideBySide = logoLines.length > 0 && columns >= 82 && sideWidth <= contentWidth;
  const card = canUseSideBySide
    ? sideCard
    : renderStartupCard(config, meta, theme, Math.min(62, contentWidth));
  const body = canUseSideBySide
    ? beside(logoLines, card, gap)
    : stack(logoLines, card);
  return ["", ...body, ""];
}

const CHAT_MARGIN = " ";

export type AssistantSegmentKind = "start" | "progress" | "final" | "only";

export function renderAssistantTurnStart(_theme: TuiTheme, _columns: number): string {
  return "";
}

export function renderAssistantSegment(
  text: string,
  theme: TuiTheme,
  columns: number,
  imageCtx?: { readonly cwd: string; readonly env: NodeJS.ProcessEnv },
  _kind: AssistantSegmentKind = "start",
  _sequence = 1,
): string {
  const contentWidth = Math.max(2, columns - 1 - CHAT_MARGIN.length);
  const copyButtons = (imageCtx?.env ?? process.env)["TALOS_NATIVE_SCROLL"] !== "1";
  const lines = renderMarkdown(projectNextStepsMarkdown(text.trimEnd()), { width: contentWidth, theme, imageCtx, copyButtons });
  const rows = lines.length ? lines : [""];
  return [
    "",
    ...rows.map(line => line ? CHAT_MARGIN + highlightDanilov(line, theme) : line),
  ].join("\n") + "\n";
}

export function renderAnswerRule(theme: TuiTheme, columns: number): string {
  return "\n" + CHAT_MARGIN + theme.dark("─".repeat(Math.max(1, columns - 2 - CHAT_MARGIN.length))) + "\n";
}

export function renderAssistantTurnEnd(
  theme: TuiTheme,
  sequence: number,
  status: "completed" | "error" = "completed",
): string {
  return status === "error" ? theme.red(`  × ${tr("Risposta interrotta", "Response interrupted")}\n`) : "";
}

export function renderChatBox(
  text: string,
  theme: TuiTheme,
  columns: number,
  imageCtx?: { readonly cwd: string; readonly env: NodeJS.ProcessEnv },
): string {
  return renderAssistantSegment(text, theme, columns, imageCtx, "only", 1) +
    renderAssistantTurnEnd(theme, 1);
}

export function isDanilovLine(line: string): boolean {
  const body = line.replace(/^\s+/, "");
  if (!body) return false;
  if (/^(INDICE|DEFINIZIONI|RELAZIONI|OUTPUT)\b/.test(body)) return true;
  if (/^@[A-Za-z_]\w*(\[[^\]]*\])?\s*[:\[]/.test(body)) return true;
  if (/\s->\s/.test(body)) return true;
  return false;
}

export function highlightDanilov(line: string, theme: TuiTheme): string {
  if (line.includes("\x1b")) return line;

  const lead = /^(\s*)/.exec(line)?.[1] ?? "";
  let body = line.slice(lead.length);

  const sec = /^(INDICE|DEFINIZIONI|RELAZIONI|OUTPUT)(:?)(.*)$/.exec(body);
  if (sec) {
    const kw = `\x1b[1m${theme.accent(sec[1]!)}\x1b[22m`;
    const colon = sec[2] ? theme.danPunct(sec[2]) : "";
    return lead + kw + colon + colorizeDanilovRest(sec[3] ?? "", theme);
  }

  return lead + colorizeDanilovRest(body, theme);
}

function colorizeDanilovRest(input: string, theme: TuiTheme): string {
  let s = input;
  let out = "";
  let inValue = false;

  while (s.length > 0) {
    let m = /^@([A-Za-z_]\w*)(\[[^\]]*\])?/.exec(s);
    if (m) {
      out += theme.danPunct("@") + theme.danTag(m[1]!);
      if (m[2]) {
        const id = m[2].slice(1, -1);
        out += theme.danPunct("[") + theme.danId(id) + theme.danPunct("]");
      }
      s = s.slice(m[0].length);
      inValue = false;
      continue;
    }
    m = /^\s*->\s*/.exec(s);
    if (m) {
      out += theme.danArrow(m[0]);
      s = s.slice(m[0].length);
      inValue = false;
      continue;
    }
    m = /^0x[0-9a-fA-F]+|^\b\d+\b/.exec(s);
    if (m) {
      out += theme.danNum(m[0]);
      s = s.slice(m[0].length);
      continue;
    }
    m = /^T\d{2}\b/.exec(s);
    if (m) {
      out += theme.danId(m[0]);
      s = s.slice(m[0].length);
      continue;
    }
    const ch = s[0]!;
    if (ch === ":" || ch === "=") {
      out += theme.danPunct(ch);
      s = s.slice(1);
      inValue = true;
      continue;
    }
    if (ch === "·" || ch === "|" || ch === "," || ch === ";" || ch === "[" || ch === "]") {
      out += theme.danPunct(ch);
      s = s.slice(1);
      inValue = false;
      continue;
    }
    m = /^[^@\-:=·|,;\[\]]+|^-(?!>)/.exec(s);
    const chunk = m ? m[0] : ch;
    out += inValue ? theme.danValue(chunk) : chunk;
    s = s.slice(chunk.length);
  }
  return out;
}

export function renderUserMessage(
  text: string,
  theme: TuiTheme,
  columns: number,
  label?: string,
): string {
  const width = Math.max(1, columns - 2);
  const source = plainText(text.trimEnd());
  const paint = theme.composerText ?? theme.chatText;
  const highlight = createAttachmentHighlighter(source, theme.attachmentRef);
  const badge = label ? "[" + plainText(fitLine(plainText(label).replace(/\s+/g," "),Math.max(1,Math.min(14,width-8)))) + "]" : "";
  const reserved = badge ? terminalWidth(badge)+2 : 0;
  const bodyWidth = Math.max(1,width-2);
  const lines = wrapTerminalText(source,bodyWidth,true);
  let rows = lines.length ? lines : [""];
  if (badge) {
    const first = wrapTerminalText(source,Math.max(1,bodyWidth-reserved),true)[0] ?? "";
    let rest = source.slice(first.length);
    if (rest.startsWith("\n") || rest.startsWith(" ")) rest = rest.slice(1);
    rows = [first,...(rest ? wrapTerminalText(rest,bodyWidth,true) : [])];
  }
  let offset = 0;
  return "\n" + rows.map((line, index) => {
    const start = source.indexOf(line, offset);
    const highlighted = highlight(line, start);
    offset = start + line.length;
    const marker = index === 0 ? theme.accent(theme.bold("›")) + " " : "  ";
    const body = marker + highlighted;
    const row = index === 0 && badge
      ? padLine(body,Math.max(1,width-terminalWidth(badge)-1)) + " " + theme.accent(badge)
      : body;
    return " " + paint(padLine(row,width));
  }).join("\n") + "\n" + imageReferenceRows(source, theme, width);
}

function imageReferenceRows(source: string, theme: TuiTheme, width: number): string {
  const seen = new Set<string>();
  const rows: string[] = [];
  for (const match of source.matchAll(new RegExp(IMAGE_REF, "gi"))) {
    const ref = `[Image #${match[1]}]`;
    if (seen.has(ref)) continue;
    seen.add(ref);
    const shown = fitLine(ref, Math.max(1, width - 5));
    rows.push(promptAttachmentRow(theme, theme.attachmentRef?.(shown, ref) ?? shown));
  }
  return rows.length ? rows.join("\n") + "\n" : "";
}

export function promptAttachmentRow(theme: TuiTheme, content: string): string {
  return "   " + theme.muted("└ ") + content;
}

export function renderImageArtifact(ref: string, label: string): string {
  const WHITE_BG = "\x1b[47m";
  const BLACK_FG = "\x1b[30m";
  const inner = ` ${ref} · ${label} `;
  const body = `${WHITE_BG}${BLACK_FG}\x1b[1m${inner}${RESET}`;
  return ` ${body}`;
}

export function renderGobidGroupStatus(state: GobidGroupState, theme: TuiTheme, columns: number): string {
  if (!state.kingdom.castles.length) return "";
  const width = clampRange(columns - 8, 40, 96);
  const contentWidth = width - 4;
  const title = ` ${tr("attività", "tasks")} `;
  const top = theme.chatBorder("  ╭─") + theme.silver(`\x1b[1m${title}${RESET}`) +
    theme.chatBorder("─".repeat(Math.max(0, contentWidth + 1 - terminalWidth(title))) + "╮");
  const goal = truncateCells(state.goal ?? tr("nessun obiettivo", "no goal"), contentWidth - 6);
  const line = (text: string, color: (s: string) => string = theme.dark): string =>
    theme.chatBorder("  │ ") + color(padRight(truncateCells(text, contentWidth), contentWidth)) + theme.chatBorder(" │");
  const castles = state.kingdom.castles;
  const totalRooms = castles.reduce((n, c) => n + c.tasks.length, 0);
  const compact = castles.length > 1 || totalRooms > 6;
  const rows: string[] = [line(tr("obiettivo  {p0}", "goal  {p0}", { p0: goal }))];
  if (!castles.length) rows.push(line(tr("nessuna attività", "no tasks")));
  for (const castle of castles) {
    const done = castle.tasks.filter((t) => t.status === "completed").length;
    const failed = castle.tasks.filter((t) => t.status === "failed").length;
    if (compact) {
      const bar = `${done}/${castle.tasks.length} (${pctDone(castle.tasks)}%)${failed ? ` · ${failed} fallit${failed === 1 ? "a" : "e"}` : ""}`;
      const vstatus = castleStatus(castle.tasks);
      const color = vassalStatusColor(vstatus, theme);
      rows.push(line(`${vassalGlyph(vstatus)} ${castle.slug} · ${truncateCells(castle.title, contentWidth - 18)}  ${bar}`, color));
    } else {
      if ((castle.title || castle.slug) && castles.length > 0) {
        rows.push(line(`◆ ${castle.title || castle.slug}`, theme.silver));
      }
      for (const task of castle.tasks) {
        const color = taskStatusColor(task.status, theme);
        const tok = task.tokens !== undefined ? theme.dark(` ↓${fmtTokShort(task.tokens)}`) : "";
        const content = color(`${statusGlyph(task.status)} \x1b[1m${task.id}\x1b[22m`) +
          " " + theme.silver(truncateCells(task.title, contentWidth - 14)) + tok;
        rows.push(theme.chatBorder("  │ ") + padRight(content, contentWidth) + theme.chatBorder(" │"));
        const sub: string[] = [];
        if (task.skills?.length) sub.push(`@skill ${task.skills.join(", ")}`);
        if (task.notes?.length) sub.push(`${task.notes.length} note`);
        if (sub.length) {
          rows.push(theme.chatBorder("  │ ") + padRight(theme.dark(`   └ ${truncateCells(sub.join(" · "), contentWidth - 6)}`), contentWidth) + theme.chatBorder(" │"));
        }
      }
    }
  }
  if (compact) rows.push(line(tr("Ctrl+G per le attività", "Ctrl+G for tasks"), theme.dark));
  const bottom = theme.chatBorder("  ╰" + "─".repeat(contentWidth + 2) + "╯");
  return ["", top, ...rows, bottom].join("\n") + "\n";
}

export function gobidgroupFooterLine(state: GobidGroupState, theme: TuiTheme, columns: number): string {
  const castles = state.kingdom.castles;
  if (!castles.length) return "";
  const width = inputWidth(columns) + 2;
  const allTasks = castles.flatMap((c) => c.tasks);
  const done = allTasks.filter((t) => t.status === "completed").length;
  const running = allTasks.filter((t) => t.status === "running").length;
  const failed = allTasks.filter((t) => t.status === "failed").length;
  const head = castles.length > 1
    ? tr("attività · {p0} gruppi", "tasks · {p0} groups", { p0: castles.length })
    : `lista «${truncateCells(castles[0]?.title ?? "", 28)}»`;
  const bits = [tr("{p0}/{p1} attività ({p2}%)", "{p0}/{p1} tasks ({p2}%)", { p0: done, p1: allTasks.length, p2: pctDone(allTasks) })];
  if (running) bits.push(tr("{p0} in corso", "{p0} in progress", { p0: running }));
  if (failed) bits.push(`${failed} fallit${failed === 1 ? "a" : "e"}`);
  const body = `◆ ${head} · ${bits.join(" · ")} · Ctrl+G dettagli`;
  const summary = theme.silver(`  ${truncateCells(body, width)}`);
  if (castles.length < 2) return summary;
  const indicators = castles.map((c) => vassalIndicator(c, theme)).join(theme.dark("  "));
  return `${summary}\n${theme.dark("  ")}${truncateCells(indicators, width + 32)}`;
}

export function renderGobidGroupNotice(kind: "castle" | "kingdom" | "start" | "done" | "fail", text: string, theme: TuiTheme): string {
  if (kind === "fail") return theme.red(`\n  ✗ ${text}\n`);
  if (kind === "done") return theme.yellow(`\n  ✦ ${text}\n`);
  if (kind === "start") return theme.accent(`\n  ▸ ${text}\n`);
  const glyph = "◆";
  return theme.accent(`\n  ${glyph} ${text}\n`);
}

export function renderCastleBorn(
  opts: { title: string; slug: string; tasks: readonly string[]; kingdomCount: number },
  theme: TuiTheme,
  columns: number,
): string {
  const isKingdom = opts.kingdomCount > 1;
  const available = Math.max(30, columns - 34);
  const title = truncateCells(opts.title || opts.slug, available);
  const kingdom = isKingdom ? theme.dark(` · ${opts.kingdomCount} ${tr("liste", "lists")}`) : "";
  return "\n  " + theme.accent("◆ ") + theme.silver(`\x1b[1m${title}${RESET}`) +
    theme.dark(` · ${taskCountLabel(opts.tasks.length)}`) + kingdom + theme.dark(` · ${tr("Ctrl+G dettagli", "Ctrl+G details")}\n`);
}

export function renderModelChanged(
  opts: { model: string; provider?: string; warn?: string },
  theme: TuiTheme,
): string {
  const badge = theme.accent(`\x1b[1m  ⇄ modello${RESET}`);
  const name = theme.silver(`\x1b[1m${opts.model}${RESET}`);
  const prov = opts.provider ? theme.dim(`  ·  ${opts.provider}`) : "";
  const head = `${badge}  ${name}${prov}`;
  if (opts.warn) {
    return `\n${head}\n` + theme.yellow(`    ! ${opts.warn}`) + "\n";
  }
  return `\n${head}\n`;
}

export const PROMPT_BLOCK_LINES = 3;

export function renderInputPrompt(config: PiConfig, meta: InputMeta, theme: TuiTheme, columns: number): string {
  const footer = inputFooterLine(config, meta, theme, columns);
  const bar = inputBarLine(theme, columns);
  return ["", footer, bar].join("\n") + "\n";
}

export function inputFooterRows(config: PiConfig, meta: InputMeta, theme: TuiTheme, columns: number): readonly string[] {
  return [inputFooterLine(config, meta, theme, columns), inputBarLine(theme, columns)];
}

function inputBarLine(theme: TuiTheme, columns: number): string {
  const width = inputWidth(columns);
  const title = " input ";
  const left = Math.floor(Math.max(0, width - terminalWidth(title)) / 2);
  const right = Math.max(0, width - terminalWidth(title) - left);
  return theme.chatBorder(`  ${"─".repeat(left)}`) +
    theme.silver(`\x1b[1m${title}${RESET}`) +
    theme.chatBorder("─".repeat(right));
}

function inputFooterLine(config: PiConfig, meta: InputMeta, theme: TuiTheme, columns: number): string {
  const width = inputWidth(columns) + 2;
  const provider = meta.provider ?? providerFromModel(config.model);
  const parts = [config.model, provider];
  if (config.effort) parts.push(`effort ${config.effort}`);
  if (meta.contextTokens !== undefined && meta.contextWindow) {
    const pct = Math.round((meta.contextTokens / meta.contextWindow) * 100);
    parts.push(`ctx stimato ~${formatTokens(meta.contextTokens)}/${formatTokens(meta.contextWindow)} (${pct}%)`);
  }
  if (meta.cacheHitRate !== undefined) {
    const cause = meta.cacheHitRate < 0.5 && meta.cacheMissCause ? ` (${meta.cacheMissCause})` : "";
    parts.push(`cache ${Math.round(meta.cacheHitRate * 100)}%${cause}`);
  }
  return theme.dark(`  ${truncateCells(parts.join(" · "), width)}`);
}

export function renderInputFooter(config: PiConfig, meta: InputMeta, theme: TuiTheme, columns: number): string {
  return inputFooterLine(config, meta, theme, columns) + "\n";
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  return n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`;
}

function taskStatusColor(status: GobidGroupTaskStatus, theme: TuiTheme): (s: string) => string {
  if (status === "completed") return theme.green;
  if (status === "running") return theme.yellow;
  if (status === "failed") return theme.red;
  return theme.dark;
}

function statusGlyph(status: GobidGroupTaskStatus): string {
  if (status === "completed") return "✦";
  if (status === "running") return "▸";
  if (status === "failed") return "✗";
  return "·";
}

export type VassalStatus = "completato" | "attivo" | "in_attesa" | "errore";

export function castleStatus(tasks: readonly { readonly status: GobidGroupTaskStatus }[]): VassalStatus {
  if (tasks.some((t) => t.status === "failed")) return "errore";
  if (tasks.some((t) => t.status === "running")) return "attivo";
  if (tasks.length > 0 && tasks.every((t) => t.status === "completed")) return "completato";
  return "in_attesa";
}

function vassalGlyph(status: VassalStatus): string {
  if (status === "completato") return "✦";
  if (status === "attivo") return "▸";
  if (status === "errore") return "✗";
  return "·";
}

function vassalStatusColor(status: VassalStatus, theme: TuiTheme): (s: string) => string {
  if (status === "completato") return theme.green;
  if (status === "attivo") return theme.yellow;
  if (status === "errore") return theme.red;
  return theme.dark;
}

export function vassalIndicator(
  castle: { readonly slug: string; readonly tasks: readonly { readonly status: GobidGroupTaskStatus }[] },
  theme: TuiTheme,
  nameWidth = 14,
): string {
  const status = castleStatus(castle.tasks);
  const color = vassalStatusColor(status, theme);
  const pct = pctDone(castle.tasks);
  const suffix = status === "in_attesa" && pct === 0 ? "" : ` ${pct}%`;
  return color(`${vassalGlyph(status)} ${truncateCells(castle.slug, nameWidth)}${suffix}`);
}

export function pctDone(tasks: readonly { readonly status: GobidGroupTaskStatus }[]): number {
  if (!tasks.length) return 0;
  const done = tasks.filter((t) => t.status === "completed").length;
  return Math.round((done / tasks.length) * 100);
}

function fmtTokShort(n: number): string {
  if (n >= 1_000_000) { const v = n / 1_000_000; return `${v >= 10 ? Math.round(v) : v.toFixed(1)}M`; }
  if (n >= 1000) { const v = n / 1000; return `${v >= 10 ? Math.round(v) : v.toFixed(1)}k`; }
  return `${n}`;
}

function inputWidth(columns: number): number {
  return clampRange(columns - 8, 34, 78);
}

export function osc8(url: string, label: string): string {
  return `\x1b]8;;${url}\x1b\\${label}\x1b]8;;\x1b\\`;
}

export function fileUrl(absPath: string): string {
  const norm = absPath.replace(/\\/g, "/");
  return norm.startsWith("/") ? `file://${norm}` : `file:///${norm}`;
}

export function fileLink(absPath: string, label?: string): string {
  const text = label ?? absPath;
  return osc8(fileUrl(absPath), `\x1b[24m${text}\x1b[24m`);
}

function commandsHint(theme: TuiTheme, width: number): string {
  const key = (s: string): string => theme.silver(`\x1b[1m${s}${RESET}`);
  const full = `${key("Ctrl+R")}${theme.dark(" sub agent  ·  ")}${key("/help")}${theme.dark(" guida")}`;
  const compact = `${key("Ctrl+R")}${theme.dark(" sub agent  ·  ")}${key("/help")}`;
  return terminalWidth(full) <= width ? full : compact;
}

function renderStartupCard(
  config: PiConfig,
  meta: StartupMeta,
  theme: TuiTheme,
  maxWidth: number,
): readonly string[] {
  const width = Math.max(26, maxWidth);
  const rows: readonly (readonly [string, string, boolean])[] = config.ui.showMeta
    ? [
        ["modello", config.model, true],
        ["provider", meta.provider ?? providerFromModel(config.model), false],
        ["sessione", sessionLabel(meta), false],
        ["cwd", compactPath(config.cwd, Math.min(46, width - 12)), false],
      ]
    : [];
  const labelWidth = rows.length ? Math.max(...rows.map(([label]) => label.length)) : 0;
  const out: string[] = [];
  const brand = theme.silver(`\x1b[1m◆ ${truncateCells(config.ui.title, Math.max(8, width - 4))}${RESET}`);
  const subtitle = config.ui.subtitle
    ? theme.dark("  ·  ") + theme.dark(`\x1b[3m${truncateCells(config.ui.subtitle, Math.max(8, width - 2))}\x1b[23m`)
    : "";
  out.push(terminalWidth(brand + subtitle) <= width + 6 ? brand + subtitle : brand);
  if (rows.length) {
    out.push("");
    for (const [label, value, emphasis] of rows) {
      const testo = truncateCells(value, Math.max(10, width - labelWidth - 4));
      const valore = emphasis ? theme.accent(`\x1b[1m${testo}${RESET}`) : theme.silver(testo);
      out.push(theme.accent("▪ ") + theme.dark(padRight(label, labelWidth)) + "  " + valore);
    }
  }
  out.push("");
  out.push(commandsHint(theme, width));
  return out;
}

function logoSize(columns: number): { readonly columns: number; readonly rows: number; readonly samples: number; readonly ansi: true } {
  if (columns >= 92) return { columns: 30, rows: 14, samples: 4, ansi: true };
  if (columns >= 64) return { columns: 20, rows: 10, samples: 4, ansi: true };
  return { columns: 16, rows: 8, samples: 4, ansi: true };
}

function beside(left: readonly string[], right: readonly string[], gap: number): readonly string[] {
  const width = Math.max(0, ...left.map(terminalWidth));
  const rows = Math.max(left.length, right.length);
  const out: string[] = [];
  for (let i = 0; i < rows; i += 1) {
    const l = left[i] ?? "";
    const r = right[i] ?? "";
    out.push(`${padRight(l, width)}${" ".repeat(gap)}${r}`.replace(/\s+$/g, ""));
  }
  return out;
}

function stack(logo: readonly string[], card: readonly string[]): readonly string[] {
  if (!logo.length) return card.map((line) => `  ${line}`);
  return [...logo, "", ...card.map((line) => `  ${line}`)];
}

function providerFromModel(model: string): string {
  const index = model.indexOf("/");
  return index > 0 ? model.slice(0, index) : "auto";
}

function sessionLabel(meta: StartupMeta): string {
  const id = meta.sessionId ?? "nuova";
  const nodes = meta.sessionNodes ?? 0;
  const head = meta.headId ? ` · head ${meta.headId.slice(0, 8)}` : "";
  return `${id} · ${nodes} nodi${head}`;
}

function compactPath(path: string, max: number): string {
  if (path.length <= max) return path;
  const parts = path.split(/[\\/]/).filter(Boolean);
  const tail = parts.slice(-2).join("/");
  const prefix = path.startsWith("\\\\") ? "\\\\" : path[1] === ":" ? `${path.slice(0, 2)}/` : ".../";
  const compact = `${prefix}.../${tail}`;
  return compact.length <= max ? compact : `.../${tail}`.slice(0, max);
}

function wrapParagraphs(text: string, width: number): readonly string[] {
  return text.split("\n").flatMap((line) => wrapLine(line, width));
}

function wrapLine(line: string, width: number): readonly string[] {
  if (!line) return [""];
  const out: string[] = [];
  let rest = line;
  while (terminalWidth(rest) > width) {
    const slice = rest.slice(0, width + 1);
    const breakAt = Math.max(slice.lastIndexOf(" "), slice.lastIndexOf("\t"));
    const cut = breakAt > Math.floor(width * 0.55) ? breakAt : width;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  out.push(rest);
  return out;
}

function clampRange(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
