import { frostPaint } from "./branding.js";
import { tr } from "./i18n.js";
import { fitLine, terminalWidth, plainText } from "./terminal-text.js";

const identity = (text: string): string => text;

function elapsedLabel(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  if (safe < 60) return `${safe}s`;
  return `${Math.floor(safe / 60)}m ${safe % 60}s`;
}

export function shimmerText(text: string, frame: number): string {
  const chars = Array.from(plainText(text));
  const travel = chars.length + 10;
  const head = ((frame % travel) + travel) % travel - 5;
  return chars.map((char, index) => {
    const distance = Math.abs(index - head);
    const light = distance < 0.75 ? 1 : distance < 1.75 ? 0.82 : distance < 3.25 ? 0.55 : 0.24;
    return frostPaint(light, char);
  }).join("");
}

export function renderCompactionStatus(input: {
  readonly frame: number;
  readonly elapsedSeconds: number;
  readonly columns: number;
  readonly style?: (text: string) => string;
}): readonly string[] {
  const width = Math.max(1, input.columns - 1);
  const style = input.style ?? identity;
  const title = shimmerText(tr("Compattazione del contesto", "Compacting context"), input.frame);
  const left = `  ${style("╭─")} ${frostPaint(0.72, "✦")} ${title}`;
  const elapsed = style(elapsedLabel(input.elapsedSeconds));
  const gap = Math.max(2, width - terminalWidth(left) - terminalWidth(elapsed));
  const headline = terminalWidth(left) + 2 + terminalWidth(elapsed) <= width
    ? left + " ".repeat(gap) + elapsed
    : `${left} ${elapsed}`;

  return [
    fitLine(headline, width),
    fitLine(`  ${style("│")}  ${frostPaint(0.58, tr("Creo spazio per continuare…", "Making room to continue…"))}`, width),
    fitLine(`  ${style("╰─")} ${style(tr("Esc interrompe", "Esc to interrupt"))}`, width),
  ];
}
