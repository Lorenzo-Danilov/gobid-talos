import { padLine, plainText } from "./terminal-text.js";
import type { ReviewState } from "./review-store.js";
import { DEFAULT_PANEL_PALETTE, bgRgb, type PanelPalette } from "./panel-kit.js";
import { fgRgb, mixRgb } from "./rgb.js";

export function reviewButton(label: string, selected: boolean, hovered = false, p: PanelPalette = DEFAULT_PANEL_PALETTE): string {
  const code = selected ? bgRgb(p.primary) + fgRgb(p.onPrimary) : hovered ? bgRgb(p.focus) + fgRgb(p.text) : bgRgb(p.chip) + fgRgb(p.muted);
  return code + (selected ? "\x1b[1m" : "\x1b[22m") + label + "\x1b[0m";
}

export function reviewRow(text: string, width: number, index: number, selected: boolean, state: ReviewState, hovered = false, p: PanelPalette = DEFAULT_PANEL_PALETTE): string {
  if (selected) return bgRgb(p.focus) + fgRgb(p.text) + "\x1b[1m" + padLine(plainText(text), width) + "\x1b[0m";
  const color = state === "error" ? p.error : state === "stopped" ? p.warning : state === "ok" ? p.success : state === "running" ? p.accent : p.muted;
  const background = hovered ? mixRgb(p.base, p.focus, 0.6) : index % 2 ? p.card : p.base;
  return bgRgb(background) + fgRgb(color) + "\x1b[22m" + padLine(plainText(text), width) + "\x1b[0m";
}
