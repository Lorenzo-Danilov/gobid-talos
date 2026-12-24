import type { ToolCallPart, ToolResultPart } from "../core/types.js";
import type { TuiTheme } from "./branding.js";
import { detailButton, keyedDetail, plainDetailBody } from "./detail-modal.js";
import { tr } from "./i18n.js";
import { fitLine, oneLine, plainText, printableText, wrapText } from "./terminal-text.js";

const PREVIEW_ROWS = 3;
const ANSWER_LEAD = /^risposta utente: ?/;

type AnswerResult = Pick<ToolResultPart, "output"> & Partial<Pick<ToolResultPart, "isError" | "structuredContent">>;
export type UserAnswerTheme = Pick<TuiTheme, "dim" | "dark"> & Partial<Pick<TuiTheme, "button">>;

export function userAnswerText(call: Pick<ToolCallPart, "name"> | undefined, result: AnswerResult): string | undefined {
  if (call?.name !== "ask_user" || result.isError) return undefined;
  const status = result.structuredContent?.["status"];
  if (status !== undefined && status !== "answered") return undefined;
  const text = plainText(result.output).trim();
  if (!ANSWER_LEAD.test(text)) return undefined;
  return text.replace(ANSWER_LEAD, "").trim() || undefined;
}

export function userAnswerHref(callId: string, question: unknown, answer: string): string {
  const subtitle = oneLine(printableText(question).trim());
  return keyedDetail("user-answer:" + callId, () => ({
    title: tr("La tua risposta", "Your answer"),
    ...(subtitle ? { subtitle } : {}),
    body: plainDetailBody(answer),
  }));
}

export function userAnswerRows(answer: string, href: string, columns: number, theme: UserAnswerTheme, indent = ""): readonly string[] {
  const width = Math.max(4, columns - 1);
  const bodyWidth = Math.max(1, width - indent.length - 3);
  const rows = (tr("Hai risposto: ", "You answered: ") + answer).split("\n")
    .flatMap(line => line.trim() ? wrapText(line.trimEnd(), bodyWidth, true) : []);
  const shown = rows.slice(0, PREVIEW_ROWS);
  const hidden = rows.length - shown.length;
  const label = hidden
    ? tr("Leggi tutta la risposta · +{count} righe", "Read the full answer · +{count} lines", { count: hidden })
    : tr("Leggi la risposta", "Read the answer");
  const face = theme.button ? theme.button(label) : "[ " + label + " ]";
  const body = [...shown.map(row => theme.dim(row)), ...(rows.length > 1 ? [detailButton(href, face)] : [])];
  return body.map((row, index) => fitLine(theme.dark(indent + (index === body.length - 1 ? " └ " : " │ ")) + row, width));
}

export function userQuestionRows(question: unknown, columns: number, theme: Pick<TuiTheme, "accent" | "silver">): readonly string[] {
  const width = Math.max(8, columns - 4);
  const rows = wrapText(oneLine(printableText(question).trim()) || tr("Domanda", "Question"), width, true).slice(0, PREVIEW_ROWS);
  return rows.map((row, index) => " " + theme.accent(index ? "  " : "? ") + theme.silver(row));
}
