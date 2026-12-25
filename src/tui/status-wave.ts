import type { GenerationProgress } from "./generation-progress.js";

export const WAVE_WIDTH = 6;
export const COMPACT_WAVE_WIDTH = 4;
export const STATUS_FRAME_MS = 100;

export type WaveMood = "think" | "write" | "work";
export type WavePaint = (light: number, text: string) => string;

interface Motion { readonly length: number; readonly speed: number; readonly swell: number }
const MOTION: Readonly<Record<WaveMood, Motion>> = {
  think: { length: 12, speed: 0.35, swell: 32 },
  write: { length: 6, speed: 0.9, swell: 0 },
  work: { length: 8, speed: 0.6, swell: 0 },
};
const DOT_ROWS = 4;
const DOTS = [[0x01, 0x02, 0x04, 0x40], [0x08, 0x10, 0x20, 0x80]] as const;
const BRAILLE = 0x2800;
const CREST_FLOOR = 0.3;

export function waveMood(progress: GenerationProgress | null | undefined, thinking: boolean): WaveMood {
  if (thinking || progress?.active && progress.phase === "reasoning") return "think";
  return progress?.active && progress.phase === "text" ? "write" : "work";
}

function height(column: number, frame: number, { length, speed, swell }: Motion): number {
  const reach = swell ? 0.45 + 0.55 * (0.5 + 0.5 * Math.sin((frame / swell) * 2 * Math.PI)) : 1;
  return 0.5 + 0.5 * reach * Math.sin(((column - frame * speed) / length) * 2 * Math.PI);
}

export function waveCells(frame: number, width = WAVE_WIDTH, mood: WaveMood = "work"): readonly { readonly glyph: string; readonly light: number }[] {
  const motion = MOTION[mood];
  return Array.from({ length: Math.max(1, Math.floor(width)) }, (_, cell) => {
    const heights = [height(cell * 2, frame, motion), height(cell * 2 + 1, frame, motion)];
    const bits = heights.reduce((mask, value, side) => mask | DOTS[side]![DOT_ROWS - 1 - Math.round(value * (DOT_ROWS - 1))]!, 0);
    return { glyph: String.fromCodePoint(BRAILLE + bits), light: CREST_FLOOR + (1 - CREST_FLOOR) * Math.max(...heights) };
  });
}

export function statusWave(frame: number, width = WAVE_WIDTH, mood: WaveMood = "work", paint: WavePaint = (_light, text) => text): string {
  return waveCells(frame, width, mood).map(({ glyph, light }) => paint(light, glyph)).join("");
}

export type StepState = "done" | "running" | "failed" | "todo";
export interface StepInk { readonly done: (text: string) => string; readonly failed: (text: string) => string; readonly todo: (text: string) => string; readonly label: (text: string) => string; readonly glow: WavePaint }
const STEP_CELLS = 8;
const STEP_BEAT = 12;
const STEP = "━";

export function stepTrack(steps: readonly StepState[], frame: number, ink: StepInk): string {
  if (steps.length < 2) return "";
  const cells = Math.min(STEP_CELLS, steps.length);
  const beat = 0.35 + 0.65 * (0.5 + 0.5 * Math.cos((frame / STEP_BEAT) * 2 * Math.PI));
  const track = Array.from({ length: cells }, (_, cell) => {
    const part = steps.slice(Math.floor(cell * steps.length / cells), Math.floor((cell + 1) * steps.length / cells));
    if (part.includes("running")) return ink.glow(beat, STEP);
    if (part.includes("failed")) return ink.failed(STEP);
    return part.every(step => step === "done") ? ink.done(STEP) : ink.todo(STEP);
  }).join("");
  return track + ink.label(` ${steps.filter(step => step === "done").length}/${steps.length}`);
}
