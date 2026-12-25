import { colorRgb, type ThemeSpec, type ThemeToken } from "./theme.js";
import { fgRgb, mixRgb, type Rgb } from "./rgb.js";
import { fitLine } from "./terminal-text.js";
import { bgRgb, paintSpans, spread, type Span } from "./panel-kit.js";
import { tr } from "./i18n.js";
import { skySidebarRows } from "./sky-sidebar.js";
import { themeColors, themeLandscapePalette } from "./theme-landscape.js";

export interface PreviewLine {
  readonly spans: readonly Span[];
  readonly fill?: Rgb;
}

export type Tone = (token: ThemeToken, fallback?: Rgb) => Rgb;

export function themeTone(spec: ThemeSpec): Tone {
  const { text } = themeColors(spec);
  return (token, fallback = text) => colorRgb(spec, spec.colors[token]) ?? fallback;
}

function chatLines(spec: ThemeSpec, tone: Tone): readonly PreviewLine[] {
  const { background, panel, text, accent } = themeColors(spec);
  const code = tone("rowBg", panel);
  return [
    { spans: [] },
    { spans: [{ text: " › ", fg: tone("muted") }, { text: tr("Rendi la sidebar coerente col tema", "Make the sidebar match the theme"), fg: tone("userMessageText") }], fill: tone("userMessageBg", panel) },
    { spans: [] },
    { spans: [{ text: " " }, { text: tr("Ho aggiornato ", "I updated ") }, { text: "theme.ts", fg: tone("mdCode", accent) },
      { text: tr(" e la ", " and the ") }, { text: "palette", fg: tone("mdLink", accent), underline: true }, { text: "." }] },
    { spans: [{ text: " " }, { text: tr("Modifiche", "Changes"), fg: tone("mdHeading", accent), bold: true }] },
    { spans: [{ text: " " }, { text: "• ", fg: tone("mdListBullet", accent) }, { text: tr("colori presi dal tema attivo", "colours taken from the active theme") }] },
    { spans: [] },
    { spans: [{ text: " ● ", fg: tone("success") }, { text: "Edit", fg: tone("toolTitle"), bold: true }, { text: " src/tui/theme.ts", fg: tone("toolOutput") }] },
    { spans: [{ text: "   - ", fg: tone("toolDiffRemoved", tone("error")) }, { text: "const sky = LIME;" }], fill: tone("toolDiffRemovedBg", mixRgb(background, tone("error"), 0.18)) },
    { spans: [{ text: "   + ", fg: tone("toolDiffAdded", tone("success")) }, { text: "const", fg: tone("toolDiffDeclaration") }, { text: " sky = " },
      { text: "themeSky", fg: tone("toolDiffFunction") }, { text: "(spec);" }], fill: tone("toolDiffAddedBg", mixRgb(background, tone("success"), 0.18)) },
    { spans: [] },
    { spans: [{ text: "   export ", fg: tone("syntaxKeyword") }, { text: "function ", fg: tone("syntaxKeyword") }, { text: "paint", fg: tone("syntaxFunction") },
      { text: "(", fg: tone("syntaxPunctuation") }, { text: "spec", fg: tone("syntaxVariable") }, { text: ": ", fg: tone("syntaxPunctuation") },
      { text: "Theme", fg: tone("syntaxType") }, { text: ") {", fg: tone("syntaxPunctuation") }], fill: code },
    { spans: [{ text: "     return ", fg: tone("syntaxKeyword") }, { text: "mix", fg: tone("syntaxFunction") }, { text: "(", fg: tone("syntaxPunctuation") },
      { text: "\"lime\"", fg: tone("syntaxString") }, { text: ", ", fg: tone("syntaxPunctuation") }, { text: "0.42", fg: tone("syntaxNumber") },
      { text: ");", fg: tone("syntaxPunctuation") }], fill: code },
    { spans: [{ text: "   }", fg: tone("syntaxPunctuation") }], fill: code },
    { spans: [] },
    { spans: [{ text: " ✓ ", fg: tone("success") }, { text: tr("12 test superati", "12 tests passed"), fg: tone("success") },
      { text: "   ⚠ ", fg: tone("warning") }, { text: tr("1 avviso", "1 warning"), fg: tone("warning") },
      { text: "   ✗ ", fg: tone("error") }, { text: tr("0 errori", "0 errors"), fg: tone("error") }] },
    { spans: [{ text: " " }, { text: tr("Sto controllando il contrasto…", "Checking the contrast…"), fg: tone("thinkingText", tone("muted")), italic: true }] },
    { spans: [] },
    { spans: [{ text: " │ ", fg: tone("mdQuoteBorder", tone("muted")) }, { text: tr("Ogni colore arriva dal tema attivo.", "Every colour comes from the active theme."), fg: tone("mdQuote", tone("muted")), italic: true }] },
    { spans: [{ text: " " + "─".repeat(28), fg: tone("mdHr", tone("muted")) }] },
    { spans: [{ text: " " }, { text: tr("Attività", "Activities"), bold: true }, { text: "  2/3", fg: tone("muted") }] },
    { spans: [{ text: "   ✓ ", fg: tone("success") }, { text: tr("Cielo della sidebar", "Sidebar sky"), fg: tone("muted") }] },
    { spans: [{ text: "   ✓ ", fg: tone("success") }, { text: tr("Sfondo dei modali", "Modal backdrop"), fg: tone("muted") }] },
    { spans: [{ text: "   ● ", fg: accent }, { text: tr("Selettore dei temi", "Theme picker"), bold: true }] },
  ].map(line => ({ ...line, spans: line.spans.map(span => ({ fg: text, ...span })) }));
}

function sidebarRows(spec: ThemeSpec, tone: Tone, width: number, height: number): readonly string[] {
  const { accent } = themeColors(spec);
  const ink = (rgb: Rgb, value: string): string => fgRgb(rgb) + value + "\x1b[39m";
  const lines = ["", "  " + ink(accent, "GOBIDGROUP TALOS"), "", "  gobid-talos", "  " + ink(tone("muted"), "develop"), "",
    "  " + ink(tone("success"), "✓ ") + tr("Tema", "Theme"), "  " + ink(accent, "● ") + tr("Anteprima", "Preview")];
  const rows = Array.from({ length: height }, (_, index) => " " + fitLine(lines[index] ?? "", Math.max(1, width - 2)));
  return skySidebarRows(rows, width, themeLandscapePalette(spec));
}

export function themePreviewRows(spec: ThemeSpec, title: string, width: number, height: number): readonly string[] {
  const w = Math.max(10, Math.floor(width)), h = Math.max(4, Math.floor(height));
  const tone = themeTone(spec), { background, panel, text } = themeColors(spec);
  const bar = tone("composerBg", panel);
  const side = w >= 64 ? Math.min(26, Math.floor(w * 0.32)) : 0;
  const chatWidth = side ? w - side - 1 : w;
  const titleRow = paintSpans(spread([{ text: " ● ", fg: tone("error") }, { text: "● ", fg: tone("warning") }, { text: "● ", fg: tone("success") },
    { text: "  " + title, fg: text, bold: true }], [{ text: "talos ", fg: tone("muted") }], w), w, bar, text);
  const lines = chatLines(spec, tone).slice(0, Math.max(0, h - 3));
  const composer: PreviewLine = { spans: spread([{ text: " › ", fg: tone("accent") }, { text: tr("Scrivi qui…", "Type here…"), fg: tone("muted") }],
    [{ text: tr("Invio ", "Enter "), fg: tone("dim", tone("muted")) }], chatWidth), fill: tone("composerBg", panel) };
  const body = Array.from({ length: h - 1 }, (_, index) => index === h - 2 ? composer : lines[index] ?? { spans: [] });
  const sky = side ? sidebarRows(spec, tone, side, h - 1) : [];
  const rule = fgRgb(tone("border", tone("muted"))) + bgRgb(background) + "│";
  return [titleRow, ...body.map((line, index) => paintSpans(line.spans, chatWidth, line.fill ?? background, text)
    + (side ? rule + (sky[index] ?? "") : ""))];
}
