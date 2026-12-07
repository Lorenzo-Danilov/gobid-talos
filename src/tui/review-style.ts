import { padLine, plainText } from "./terminal-text.js";
import type { ReviewState } from "./review-store.js";

export function reviewButton(label: string, selected: boolean, hovered = false): string {
  const code = selected || hovered ? "\x1b[48;2;255;255;255m\x1b[38;2;0;0;0m"
    : "\x1b[48;2;40;45;57m\x1b[38;2;168;178;191m";
  return code + (selected ? "\x1b[1m" : "\x1b[22m") + label + "\x1b[0m";
}

export function reviewRow(text: string, width: number, index: number, selected: boolean, state: ReviewState, hovered = false): string {
  if (selected) return reviewButton(padLine(plainText(text), width), true);
  const color = state === "error" ? "216;148;155" : state === "stopped" ? "207;189;145"
    : state === "ok" ? "154;190;173" : state === "running" ? "156;185;209" : "167;175;189";
  const background = hovered ? "45;52;65" : index % 2 ? "30;36;46" : "21;27;36";
  return `\x1b[48;2;${background}m\x1b[38;2;${color}m\x1b[22m` + padLine(plainText(text), width) + "\x1b[0m";
}
