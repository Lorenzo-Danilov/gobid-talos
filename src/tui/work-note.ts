import { renderAssistantSegment, type TuiTheme } from "./branding.js";
import { inlineText } from "./markdown-inline.js";
import { terminalWidth } from "./terminal-text.js";

const SENTENCE_BREAK = /(?<=[\p{L}\d`)»”"*'’]{2}[.!?…])(?<!(?:^|[\s(])(?:es|cfr|cf|pag|pp|art|fig|vs|sig|dott|ing)\.)\s+(?=(?:\*\*)?[\p{Lu}`«“"(])/u;
const FENCE = /^\s*(?:```|~~~)/;
const BLOCK = /^\s*(?:[-*+]\s|\d{1,3}[.)]\s|[>#|$!]|\[|(?:[-_*]\s*){3,}$)/;
const SHORT_OPENING = 12;
const CHAT_MARGINS = 2;

const isOpen = (text: string): boolean => (text.match(/`/g)?.length ?? 0) % 2 === 1 || (text.match(/\*\*/g)?.length ?? 0) % 2 === 1;

export function proseSentences(text: string): readonly string[] {
  return text.trim().split(SENTENCE_BREAK).reduce<readonly string[]>((told, piece) => {
    const last = told.at(-1);
    return last !== undefined && (isOpen(last) || last.length < SHORT_OPENING) ? [...told.slice(0, -1), last + " " + piece] : [...told, piece];
  }, []);
}

export function dividedNote(text: string, width: number): string {
  const lines = text.trim().split("\n");
  let fenced = false;
  return lines.map((line, index) => {
    if (FENCE.test(line)) { fenced = !fenced; return line; }
    if (fenced || !line.trim() || BLOCK.test(line) || line.includes("|")) return line;
    const [opening = "", ...rest] = proseSentences(line);
    const title = index || /\*\*|__/.test(opening) ? opening : `**${opening}**`;
    return [title, ...rest].join(terminalWidth(inlineText(line.trim())) > width ? "\n" : " ");
  }).join("\n");
}

export function renderWorkNote(text: string, theme: TuiTheme, columns: number, imageCtx?: { readonly cwd: string; readonly env: NodeJS.ProcessEnv }): string {
  return renderAssistantSegment(dividedNote(text, columns - CHAT_MARGINS), theme, columns, imageCtx, "progress");
}
