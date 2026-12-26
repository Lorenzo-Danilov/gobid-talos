const CANDIDATE = /[\u{AD}\u{34F}\u{61C}\u{115F}\u{1160}\u{17B4}\u{17B5}\u{180B}-\u{180E}\u{200B}-\u{200F}\u{2028}-\u{202E}\u{2060}-\u{206F}\u{3164}\u{FE00}-\u{FE0F}\u{FEFF}\u{FFA0}\u{FFF9}-\u{FFFB}\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}]/u;
const RUNS = new RegExp("(?:" + CANDIDATE.source + ")+", "gu");
const FLAGS = new Set(["gbeng", "gbsct", "gbwls"].map(code => [...code].map(char => String.fromCodePoint(0xe0000 + char.charCodeAt(0))).join("") + "\u{E007F}"));
const FLAG_BASE = /\u{1F3F4}$/u;
const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
const JOINING = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Mongolian}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Khmer}\p{Script=Myanmar}]\p{M}*$/u;
const PICTURE_BEFORE = /(?:\p{Extended_Pictographic}|\p{Emoji_Modifier})\u{FE0F}?$/u;
const PICTURE_AFTER = /^\p{Extended_Pictographic}/u;
const VARIANT_BASE = /[\p{Extended_Pictographic}\p{S}\p{P}\d]$/u;
const IDEOGRAPH_BASE = /[\p{Script=Han}\p{Script=Mongolian}\p{Script=Myanmar}\p{Script=Phags_Pa}]$/u;
const LONGEST_RUN = 6;

const code = (char: string): string => "U+" + char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");

function legitimate(run: string, before: string, after: string, line: string): boolean {
  if (FLAGS.has(run)) return FLAG_BASE.test(before);
  if (run === "\u{FE0F}\u{200D}") return VARIANT_BASE.test(before) && PICTURE_AFTER.test(after);
  if ([...run].length !== 1) return false;
  if (run === "\u{200D}") return PICTURE_BEFORE.test(before) && PICTURE_AFTER.test(after) || JOINING.test(before);
  if (run === "\u{200C}") return JOINING.test(before);
  if (run === "\u{FE0E}" || run === "\u{FE0F}") return VARIANT_BASE.test(before);
  if (/^[\u{180B}-\u{180D}\u{FE00}-\u{FE0D}\u{E0100}-\u{E01EF}]$/u.test(run)) return IDEOGRAPH_BASE.test(before);
  return /^[\u{200E}\u{200F}\u{61C}]$/u.test(run) && RTL.test(line);
}

function named(run: string): string {
  const chars = [...run];
  return chars.length <= LONGEST_RUN ? chars.map(char => "<" + code(char) + ">").join("") : `<${code(chars[0]!)} … ${code(chars.at(-1)!)} ×${chars.length}>`;
}

export function showInvisibles(text: string): string {
  if (!CANDIDATE.test(text)) return text;
  return text.replace(RUNS, (run: string, at: number) => {
    const start = text.lastIndexOf("\n", at - 1) + 1, end = text.indexOf("\n", at);
    const line = text.slice(at - start > 200 ? at - 200 : start, end < 0 ? at + 200 : Math.min(end, at + 200));
    return legitimate(run, text.slice(Math.max(0, at - 8), at), text.slice(at + run.length, at + run.length + 2), line) ? run : named(run);
  });
}
