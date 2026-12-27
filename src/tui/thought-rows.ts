import { isReasoningSummary } from "./reasoning-transcript.js";
import { fitLine, plainText, terminalWidth } from "./terminal-text.js";
import { proseSentences } from "./work-note.js";

export interface ThoughtFold { readonly id: number; readonly start: number; readonly end: number; readonly expanded: boolean; readonly summary: string }
export interface ThoughtPaint { readonly muted: (text: string) => string; readonly accent: (text: string) => string; readonly more: string }

const LIVE_MARK = "✽";
const OPENING_ROWS = 3;
const LATEST_ROWS = 6;
const SHORT_SENTENCE = 12;

export function pastThoughts<T extends ThoughtFold>(folds: readonly T[], apart: (before: T, after: T) => boolean): readonly T[] {
  const thoughts = folds.filter(fold => isReasoningSummary(fold.summary)).sort((a, b) => a.start - b.start), past: T[] = [];
  let newest = thoughts.at(-1);
  for (let index = thoughts.length - 2; index >= 0; index--) {
    const thought = thoughts[index]!;
    if (apart(thought, thoughts[index + 1]!)) newest = thought;
    else if (!thought.expanded && !newest!.expanded) past.push(thought);
  }
  return past;
}

function currentSentence(text: string): string {
  const starts = [0, ...[...text.matchAll(/[.!?:]\s+(?=\S)/g)].map(match => match.index + match[0].length)], last = starts.at(-1)!;
  return text.slice(text.length - last < SHORT_SENTENCE ? starts.at(-2) ?? last : last);
}

function wholeSentences(text: string, room: number): string {
  const sentences = proseSentences(text), openings = sentences.map((_, index) => sentences.slice(0, index + 1).join(" "));
  return terminalWidth(text) <= room ? text : openings.findLast(opening => terminalWidth(opening) <= room) ?? text;
}

export function thoughtLine(summary: string, rows: readonly string[], columns: number, paint: ThoughtPaint): string {
  const title = plainText(summary).trim(), live = title.startsWith(LIVE_MARK), name = title.slice(1).trim();
  const label = live ? name.split(" · ")[0]! : name;
  const words = rows.map(row => plainText(row).replace("┊", "").trim()).filter(Boolean);
  const told = (live ? currentSentence(words.slice(-LATEST_ROWS).join(" ")) : words.slice(0, OPENING_ROWS).join(" ")).replace(/\*\*|`/g, "");
  const room = columns - terminalWidth(label) - 9, text = told && room > 0 ? " · " + fitLine(live ? told : wholeSentences(told, room), room) : "";
  const more = !live && (words.length > OPENING_ROWS || terminalWidth(told) > room) ? " " + paint.more : "";
  if (live) return fitLine(` ${paint.accent(LIVE_MARK)}  \x1b[1m${label}\x1b[0m${paint.muted(text)}`, columns);
  return fitLine(" " + paint.muted(`${title.charAt(0)}  ${label}${text}`) + more, columns);
}
