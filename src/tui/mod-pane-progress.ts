import { fitLine, plainText, terminalWidth } from "./terminal-text.js";

export interface ProgressPaint { fill(text: string): string; rest(text: string): string; label(text: string): string }

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;

export function progressFraction(value: unknown, max: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const end = max === undefined ? 1 : max;
  if (typeof end !== "number" || !Number.isFinite(end) || end <= 0) return undefined;
  return Math.min(1, Math.max(0, value / end));
}

export function renderModProgress(props: Readonly<Record<string, unknown>>, width: number, paint: ProgressPaint, now = Date.now()): string {
  if (typeof props.label !== "string" || !props.label.trim()) throw new Error("Progress mod richiede una label non vuota");
  if (props.valueText !== undefined && typeof props.valueText !== "string") throw new Error("valueText di Progress mod non valido");
  if (props.children !== undefined) throw new Error("Progress mod non accetta figli");
  const label = plainText(props.label), fraction = progressFraction(props.value, props.max);
  if (fraction === undefined) {
    const frame = SPINNER_FRAMES[Math.floor(now / 80) % SPINNER_FRAMES.length]!;
    const figure = props.valueText === undefined ? "" : " " + plainText(props.valueText);
    return paint.label(fitLine(frame + " " + label + figure, width));
  }
  const figure = props.valueText === undefined ? Math.round(fraction * 100) + "%" : plainText(props.valueText);
  const head = label + " ", tail = " " + figure;
  const bar = width - terminalWidth(head) - terminalWidth(tail);
  if (bar < 4) return fitLine(label + tail, width);
  const filled = Math.round(bar * fraction);
  return head + paint.fill("█".repeat(filled)) + paint.rest("░".repeat(bar - filled)) + tail;
}
