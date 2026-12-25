import { highlightCommand } from "./command-transcript.js";
import { wrapStyledLine } from "./sidebar-layout.js";
import type { TuiTheme } from "./branding.js";
import { fileLink, highlightDanilov, isDanilovLine } from "./branding.js";
import { isImagePath, renderImageFile } from "./images.js";
import { isAbsolute, resolve } from "node:path";
import { wrapInline } from "./markdown-inline.js";
import { isFileReference } from "./file-references.js";
import { isTableSeparator, renderTable, tableCells } from "./markdown-table.js";
import { isWide, wideBlockHref, wideBlockLabel, wideTableHref } from "./wide-block.js";
import { fitLine, hyperlink, padLine, plainText, terminalWidth, wrapText } from "./terminal-text.js";
import { highlightCode } from "./code-highlight.js";
import { themeChat, type ChatAccents } from "./chat-accents.js";
import { copyCodeHref } from "./code-copy.js";
import { renderMermaidTerminal, renderMermaidTree } from "../mermaid/index.js";
import { tr } from "./i18n.js";
import { showInvisibles } from "./visible-invisibles.js";
import { displayMath } from "./math-unicode.js";
import { mathBlock } from "./math-text.js";

const HEADING_RULE_TAIL = 8;

export interface MarkdownRenderOptions {
  readonly width: number;
  readonly theme: TuiTheme;
  readonly imageCtx?: { readonly cwd: string; readonly env: NodeJS.ProcessEnv };
  readonly copyButtons?: boolean;
}

export function renderMarkdown(text: string, opts: MarkdownRenderOptions): readonly string[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let codeLang: string | null = null;
  let codeLines: string[] = [];

  const flushCode = (closed = false): void => {
    if (codeLang === null) return;
    out.push(...renderCodeBlock(codeLines, codeLang, closed ? opts : { ...opts, copyButtons: false }));
    codeLang = null;
    codeLines = [];
  };

  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index]!;
    const fence = /^```\s*([\w-]+)?\s*$/.exec(raw);
    if (fence) {
      if (codeLang !== null) {
        flushCode(true);
      } else {
        codeLang = fence[1] ?? "text";
        codeLines = [];
      }
      continue;
    }
    if (codeLang !== null) {
      codeLines.push(raw);
      continue;
    }

    if (raw.includes("|") && isTableSeparator(lines[index + 1] ?? "")) {
      const header = tableCells(raw);
      const separator = tableCells(lines[index + 1]!);
      if (header.length === separator.length) {
        const rows: string[][] = [];
        index += 1;
        while (lines[index + 1]?.trim() && lines[index + 1]!.includes("|")) {
          rows.push(tableCells(lines[++index]!));
        }
        out.push(...renderTable(header.map(showInvisibles), separator, rows.map(row => row.map(showInvisibles)), opts.width, opts.theme));
        const wide = opts.copyButtons ? wideTableHref([header, ...rows], opts.width) : undefined;
        if (wide && terminalWidth(wideBlockLabel()) <= opts.width) out.push(hyperlink(wide, opts.theme.muted(wideBlockLabel())));
        continue;
      }
    }
    const math = mathBlock(lines, index);
    if (math) {
      const rows = displayMath(math.source + math.tail, Math.max(1, opts.width - 2));
      out.push(...rows ? rows.map(row => "  " + opts.theme.silver(row))
        : lines.slice(index, math.end + 1).flatMap(line => wrapPlain(showInvisibles(line), opts.width)).map(line => opts.theme.silver(line)));
      index = math.end;
      continue;
    }
    out.push(...renderMarkdownLine(showInvisibles(raw), opts));
  }
  if (codeLang === "mermaid") out.push(...mermaidPending(codeLines, opts));
  else flushCode();
  return out.length ? out : [""];
}

function renderMarkdownLine(raw: string, opts: MarkdownRenderOptions): readonly string[] {
  const line = raw.trimEnd();
  if (!line.trim()) return [""];

  const image = /^!\[([^\]]*)]\(([^)]+)\)\s*$/.exec(line);
  if (image) {
    const alt = (image[1] ?? "").trim();
    const src = (image[2] ?? "").trim();
    const caption = opts.theme.dark(`[immagine]${alt ? ` ${alt}` : ""}`);
    const ctx = opts.imageCtx;
    const isRemote = /^https?:\/\//i.test(src);
    if (ctx && !isRemote && isImagePath(src)) {
      const abs = isAbsolute(src) ? src : resolve(ctx.cwd, src);
      const seq = renderImageFile(abs, ctx.env);
      if (seq) return [caption, seq];
      return [caption + opts.theme.dim(`  ${fileLink(abs, src)}`)];
    }
    return [caption + opts.theme.dim(`  ${src}`)];
  }

  const standalone = /^\[([^\]]+)\]\((<[^>]+>|[^\s]+)\)$/.exec(line.trim());
  if (standalone && opts.width >= 8 && !line.includes("(talos-activities:")
    && !(isFileReference(standalone[1]!) && isFileReference(standalone[2]!))) {
    const body = wrapInline(line.trim(), opts.width - 4, opts.theme, 0, opts.theme.silver, false);
    const width = Math.min(opts.width - 4, Math.max(1, ...body.map(terminalWidth)));
    const border = opts.theme.chatBorder;
    return [border("╭" + "─".repeat(width + 2) + "╮"),
      ...body.map(row => border("│ ") + row + " ".repeat(Math.max(0, width - terminalWidth(row))) + border(" │")),
      border("╰" + "─".repeat(width + 2) + "╯")];
  }

  const heading = /^(#{1,6})\s+(.+)$/.exec(line);
  if (heading) {
    const text = heading[2] ?? "";
    const rows = wrapInline(text, opts.width, opts.theme, 0, s => opts.theme.bold((opts.theme.markdownHeading ?? opts.theme.silver)(s)));
    const chat = themeChat(opts.theme);
    if (!chat || heading[1]!.length > 2) return rows;
    return [...rows, chat.rule(Math.min(opts.width, Math.max(...rows.map(terminalWidth)) + HEADING_RULE_TAIL))];
  }

  const quote = /^>\s?(.*)$/.exec(line);
  if (quote) {
    const bar = themeChat(opts.theme)?.quoteBar().concat(" ") ?? opts.theme.dark("│ ");
    return wrapInline(quote[1] ?? "", Math.max(2, opts.width - 2), opts.theme, 0, opts.theme.dark)
      .map(row => bar + row);
  }

  const task = /^\s*[-*+] \[([ xX])]\s+(.*)$/.exec(line);
  if (task) {
    const done = task[1]?.toLowerCase() === "x";
    const mark = done ? opts.theme.green("✓ ") : opts.theme.muted("○ ");
    return wrapInline(task[2] ?? "", Math.max(2, opts.width - 2), opts.theme, 0, done ? opts.theme.muted : opts.theme.silver)
      .map((row, index) => (index ? "  " : mark) + row);
  }

  const list = /^(\s*)([-*+] |\d+[.)] )(.*)$/.exec(line);
  if (list) {
    const marker = (list[2] ?? "- ").trim();
    const text = list[3] ?? "";
    const bullet = /^\d/.test(marker) ? `${marker} ` : "• ";
    const indent = " ".repeat(Math.min(list[1]!.length, Math.max(0, opts.width - 6)));
    const prefix = indent + bullet;
    return wrapInline(text, Math.max(2, opts.width - terminalWidth(prefix)), opts.theme).map((row, index) =>
      (index === 0 ? (opts.theme.markdownBullet ?? opts.theme.accent)(prefix) : " ".repeat(terminalWidth(prefix))) + row);
  }

  const hr = /^\s*(-{3,}|_{3,}|\*{3,})\s*$/.exec(line);
  if (hr) return [themeChat(opts.theme)?.rule(Math.min(opts.width, 60), "─") ?? opts.theme.dark("─".repeat(Math.min(opts.width, 60)))];

  if (isDanilovLine(line)) {
    const parts = wrapPlain(line, opts.width);
    if (parts.length <= 1) return [highlightDanilov(line, opts.theme)];
    return parts.map((part, index) =>
      index === 0
        ? highlightDanilov(part, opts.theme)
        : opts.theme.dark("  ") + highlightDanilov(part, opts.theme),
    );
  }

  return wrapInline(line, opts.width, opts.theme, 0);
}

function renderCodeBlock(lines: readonly string[], lang: string, opts: MarkdownRenderOptions): readonly string[] {
  const shell = ["bash","sh","shell","zsh","ksh","fish","console","shell-session","powershell","pwsh","ps1","cmd","bat","batch"].includes(lang.toLowerCase());
  if (lang.toLowerCase() === "mermaid") return renderMermaid(lines, opts);
  const path = lines.length === 1 ? lines[0]!.trim() : "";
  if ((["text", "plain", "path"].includes(lang.toLowerCase()) || /^(?:cd|pushd)\s+/.test(path))
    && /^(?:(?:cd|pushd)\s+)?(?:\/(?!\/)|~[\\/]|\.{1,2}[\\/]|[A-Za-z]:[\\/]|\\\\)/.test(path)
    && !/[|;&<>]/.test(path)) {
    return wrapText(showInvisibles(path), Math.max(1, opts.width), true).map(part =>
      shell ? highlightCommand(part,opts.theme) : (opts.theme.markdownCode ?? opts.theme.silver)(part));
  }
  const width = opts.width;
  const body = lines.length ? lines : [""];
  const panel = opts.theme.codeBlock;
  const paint = opts.theme.codeToken;
  const header = lang && lang !== "text" ? lang : "";
  const chat = panel ? themeChat(opts.theme) : undefined;
  const rows = [
    ...(header && !chat ? [opts.theme.dark(header)] : []),
    ...body.map(showInvisibles).flatMap(line => shell
      ? wrapStyledLine(highlightCommand(line || " ",opts.theme),Math.max(1,width))
      : paint ? wrapStyledLine(highlightCode(line || " ", lang, paint), Math.max(8, width))
        : wrapPlain(line || " ", Math.max(8, width)).map(part=>opts.theme.silver(part))),
  ];
  if (!panel) return rows;
  return [
    ...(chat ? codeHeaderRow(header, body, width, chat, opts.copyButtons === true) : []),
    ...rows.map(row => panel(row + " ".repeat(Math.max(0, width - terminalWidth(plainText(row)))))),
  ];
}

function codeHeaderRow(label: string, body: readonly string[], width: number, chat: ChatAccents, copyButton: boolean): readonly string[] {
  const button = "[ " + tr("copia", "copy") + " ]";
  const lead = label ? label + "  " : "";
  const free = width - terminalWidth(lead) - terminalWidth(button), open = "  " + wideBlockLabel();
  const wide = copyButton && isWide(body, width) && free >= terminalWidth(open) ? chat.codeHeader("  ") + hyperlink(wideBlockHref(body.join("\n")), chat.codeHeader(wideBlockLabel())) : "";
  const room = free - (wide ? terminalWidth(open) : 0);
  if (copyButton && room >= 0 && body.some(line => line.trim()))
    return [chat.codeHeader(lead) + hyperlink(copyCodeHref(body.join("\n")), chat.codeHeader(button)) + wide + chat.codeHeader(" ".repeat(room))];
  return label ? [chat.codeHeader(padLine(fitLine(label, width), width))] : [];
}

function mermaidPending(lines: readonly string[], opts: MarkdownRenderOptions): readonly string[] {
  const title = ` mermaid · ${detectMermaidKind(lines)} `;
  return [
    opts.theme.dark(`╭─${title}${"─".repeat(Math.max(0, opts.width - terminalWidth(title) - 2))}`),
    opts.theme.dark("│ ") + opts.theme.dim(tr("Disegno del diagramma in corso…", "Drawing the diagram…")),
    opts.theme.dark(`╰${"─".repeat(Math.max(0, opts.width - 1))}`),
  ];
}

function renderMermaid(lines: readonly string[], opts: MarkdownRenderOptions): readonly string[] {
  const kind = detectMermaidKind(lines);
  const width = opts.width;
  const title = ` mermaid · ${kind} `;
  const drawn = renderMermaidTerminal(lines.join("\n"), Math.max(8, width - 2));
  const tree = drawn?.length ? null : renderMermaidTree(lines.join("\n"), Math.max(8, width - 4));
  const view = drawn?.length ? drawn.map((line) => opts.theme.silver(line)) :
    tree?.length ? tree.map((line) => opts.theme.silver(line)) :
    kind === "flowchart" ? renderFlowchartView(lines, opts) :
    kind === "sequence" ? renderSequenceView(lines, opts) :
    kind === "pie" ? renderPieView(lines, opts) :
    null;
  const body = view && view.length ? view : (lines.length ? lines.map((l) => opts.theme.accent(l)) : [opts.theme.dim("(vuoto)")]);
  return [
    opts.theme.dark(`╭─${title}${"─".repeat(Math.max(0, width - terminalWidth(title) - 2))}`),
    ...body.flatMap((line) => wrapPlain(line, Math.max(8, width - 4)).map((part) => opts.theme.dark("│ ") + part)),
    opts.theme.dark(`╰${"─".repeat(Math.max(0, width - 1))}`),
  ];
}


function harvestNodeLabels(token: string, labels: Map<string, string>): string {
  const m = /^([A-Za-z0-9_]+)\s*(?:\[([^\]]*)\]|\(\(([^)]*)\)\)|\(([^)]*)\)|\{([^}]*)\})?/.exec(token.trim());
  if (!m) return token.trim();
  const id = m[1] ?? token.trim();
  const label = (m[2] ?? m[3] ?? m[4] ?? m[5] ?? "").trim();
  if (label) labels.set(id, label);
  return id;
}

function nodeLabel(id: string, labels: Map<string, string>): string {
  return labels.get(id) ?? id;
}

function renderFlowchartView(lines: readonly string[], opts: MarkdownRenderOptions): readonly string[] {
  const labels = new Map<string, string>();
  const edges: { from: string; to: string; label: string }[] = [];
  const edgeRe = /^(.+?)\s*(-->|---|-\.->|==>)\s*(?:\|([^|]*)\|\s*)?(.+)$/;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || /^(graph|flowchart)\b/i.test(line) || line.startsWith("%%")) continue;
    const m = edgeRe.exec(line);
    if (m) {
      const from = harvestNodeLabels(m[1] ?? "", labels);
      const label = (m[3] ?? "").trim();
      const to = harvestNodeLabels(m[4] ?? "", labels);
      edges.push({ from, to, label });
    } else {
      harvestNodeLabels(line, labels);
    }
  }
  if (!edges.length) return [];
  return edges.map(({ from, to, label }) => {
    const arrow = label ? opts.theme.dim(` ──(${label})──► `) : opts.theme.dim(" ──► ");
    return opts.theme.accent(`[${nodeLabel(from, labels)}]`) + arrow + opts.theme.accent(`[${nodeLabel(to, labels)}]`);
  });
}

function renderSequenceView(lines: readonly string[], opts: MarkdownRenderOptions): readonly string[] {
  const out: string[] = [];
  const msgRe = /^(.+?)\s*(->>|-->>|->|-->|-x|--x)\s*(.+?)\s*:\s*(.*)$/;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || /^sequenceDiagram\b/i.test(line) || line.startsWith("%%")) continue;
    const part = /^(participant|actor)\s+(.+)$/i.exec(line);
    if (part) {
      out.push(opts.theme.dim("• ") + opts.theme.accent((part[2] ?? "").trim()));
      continue;
    }
    const m = msgRe.exec(line);
    if (m) {
      const dashed = (m[2] ?? "").includes("--");
      const arrow = dashed ? " ┈┈► " : " ──► ";
      out.push(
        opts.theme.accent((m[1] ?? "").trim()) + opts.theme.dim(arrow) + opts.theme.accent((m[3] ?? "").trim()) +
          opts.theme.dim(`  : ${(m[4] ?? "").trim()}`),
      );
    }
  }
  return out;
}

function renderPieView(lines: readonly string[], opts: MarkdownRenderOptions): readonly string[] {
  const slices: { label: string; value: number }[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    const m = /^"([^"]+)"\s*:\s*([\d.]+)$/.exec(line);
    if (m) slices.push({ label: m[1] ?? "", value: Number(m[2] ?? 0) });
  }
  if (!slices.length) return [];
  const total = slices.reduce((a, s) => a + s.value, 0) || 1;
  const labelWidth = Math.min(20, Math.max(...slices.map((s) => s.label.length)));
  return slices.map((s) => {
    const pct = s.value / total;
    const bars = Math.round(pct * 24);
    const label = s.label.padEnd(labelWidth).slice(0, labelWidth);
    return opts.theme.accent(label) + " " + opts.theme.silver("█".repeat(bars)) + opts.theme.dim(` ${Math.round(pct * 100)}%`);
  });
}

function detectMermaidKind(lines: readonly string[]): string {
  const first = lines.map((line) => line.trim()).find(Boolean) ?? "diagram";
  if (/^(graph|flowchart)\b/i.test(first)) return "flowchart";
  if (/^sequenceDiagram\b/i.test(first)) return "sequence";
  if (/^classDiagram\b/i.test(first)) return "class";
  if (/^stateDiagram/i.test(first)) return "state";
  if (/^erDiagram\b/i.test(first)) return "er";
  if (/^gantt\b/i.test(first)) return "gantt";
  if (/^pie\b/i.test(first)) return "pie";
  return "diagram";
}

export function wrapPlain(text: string, width: number): readonly string[] {
  if (width <= 0) return [text];
  return wrapText(text, width, true);
}

