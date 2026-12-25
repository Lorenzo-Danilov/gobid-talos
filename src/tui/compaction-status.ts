import { frostPaint } from "./branding.js";
import { tr } from "./i18n.js";
import { fitLine, terminalWidth, plainText } from "./terminal-text.js";
import type { CompactionReason } from "../core/types.js";

const identity = (text: string): string => text;

function elapsedLabel(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  if (safe < 60) return `${safe}s`;
  return `${Math.floor(safe / 60)}m ${safe % 60}s`;
}

export type GlowPaint = (light: number, text: string) => string;

const REST_LIGHT = 0.24;
const GLOW_SPREAD = 2.4;
const GLOW_STEPS = 8;
const GLOW_MARGIN = 8;

function glowLight(distance: number): number {
  const near = Math.exp(-(distance * distance) / (2 * GLOW_SPREAD * GLOW_SPREAD));
  return REST_LIGHT + (1 - REST_LIGHT) * Math.round(near * GLOW_STEPS) / GLOW_STEPS;
}

export function shimmerText(text: string, frame: number, paint: GlowPaint = frostPaint): string {
  const chars = Array.from(plainText(text));
  const travel = chars.length + GLOW_MARGIN * 2;
  const head = ((frame % travel) + travel) % travel - GLOW_MARGIN;
  return chars.map((char, index) => paint(glowLight(index - head), char)).join("");
}

export function compactionCopy(reason?: CompactionReason): { readonly title: string; readonly detail: string } {
  switch (reason) {
    case "auto": return { title: tr("Compattazione automatica del contesto", "Auto-compacting context"),
      detail: tr("Soglia del contesto raggiunta: riassumo la conversazione per continuare…", "Context threshold reached: summarizing the conversation to continue…") };
    case "manual": return { title: tr("Compattazione richiesta (/compact)", "Manual compaction (/compact)"),
      detail: tr("Riassumo la conversazione come richiesto…", "Summarizing the conversation as requested…") };
    case "checkpoint": return { title: tr("Compattazione al checkpoint", "Checkpoint compaction"),
      detail: tr("Attività conclusa: riassumo il lavoro fatto per liberare spazio…", "Task finished: summarizing completed work to free up space…") };
    case "overflow": return { title: tr("Compattazione d'emergenza", "Emergency compaction"),
      detail: tr("Il contesto supera la finestra del modello: riassumo e riprovo…", "Context exceeds the model window: summarizing and retrying…") };
    case "idle": return { title: tr("Compattazione durante l'inattività", "Idle compaction"),
      detail: tr("Sessione inattiva: riassumo la conversazione in anticipo…", "Session idle: summarizing the conversation ahead of time…") };
    default: return { title: tr("Compattazione del contesto", "Compacting context"),
      detail: tr("Creo spazio per continuare…", "Making room to continue…") };
  }
}

export function renderCompactionStatus(input: {
  readonly frame: number;
  readonly elapsedSeconds: number;
  readonly columns: number;
  readonly style?: (text: string) => string;
  readonly reason?: CompactionReason;
  readonly glow?: GlowPaint;
}): readonly string[] {
  const width = Math.max(1, input.columns - 1);
  const style = input.style ?? identity;
  const copy = compactionCopy(input.reason);
  const glow = input.glow ?? frostPaint;
  const title = shimmerText(copy.title, input.frame, glow);
  const left = `  ${style("╭─")} ${glow(0.72, "✦")} ${title}`;
  const elapsed = style(elapsedLabel(input.elapsedSeconds));
  const gap = Math.max(2, width - terminalWidth(left) - terminalWidth(elapsed));
  const headline = terminalWidth(left) + 2 + terminalWidth(elapsed) <= width
    ? left + " ".repeat(gap) + elapsed
    : `${left} ${elapsed}`;

  return [
    fitLine(headline, width),
    fitLine(`  ${style("│")}  ${glow(0.58, copy.detail)}`, width),
    fitLine(`  ${style("╰─")} ${style(tr("Esc interrompe", "Esc to interrupt"))}`, width),
  ];
}
