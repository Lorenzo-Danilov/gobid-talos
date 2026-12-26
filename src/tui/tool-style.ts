import { fgRgb } from "./rgb.js";
const RESET = "\x1b[0m";

export type ToolCategory =
  | "read"
  | "write"
  | "shell"
  | "search"
  | "web"
  | "danilov"
  | "kingdom"
  | "ask"
  | "image"
  | "misc";

const CATEGORY: Readonly<Record<string, ToolCategory>> = {
  read_file: "read",
  list_dir: "read",
  bash_output: "read",
  process_monitor: "read",
  process_stop: "shell",
  terminal_open: "shell",
  terminal_read: "read",
  terminal_write: "shell",
  terminal_handover: "ask",
  terminal_close: "shell",
  output_page: "read",
  recall: "read",
  write_file: "write",
  edit_file: "write",
  bash: "shell",
  bash_bg: "shell",
  reload_extensions: "shell",
  grep: "search",
  glob: "search",
  tool_search: "search",
  skill_search: "search",
  skill_load: "search",
  tool_invoke: "search",
  web_fetch: "web",
  gobidgroup_plan: "danilov",
  gobidgroup_mark: "danilov",
  gobidgroup_note: "danilov",
  gobidgroup_skill: "danilov",
  gobidgroup_addtasks: "danilov",
  kingdoms_warm: "kingdom",
  kingdom_send: "kingdom",
  kingdom_inbox: "kingdom",
  kingdom_wait: "kingdom",
  ask_user: "ask",
  wait: "ask",
  image_generate: "image",
  video_generate: "image",
};

export function toolCategory(name: string): ToolCategory {
  if (/(?:^|_)(?:widget_)?read_me$/.test(name)) return 'search';
  if (/(?:^|_)(?:visualize|show_widget)$/.test(name)) return 'image';
  return CATEGORY[name] ?? "misc";
}

const CATEGORY_RGB: Readonly<Record<ToolCategory, readonly [number, number, number]>> = {
  read: [122, 178, 198],
  write: [143, 199, 154],
  shell: [200, 184, 159],
  search: [186, 162, 217],
  web: [128, 170, 220],
  danilov: [210, 214, 220],
  kingdom: [224, 196, 130],
  ask: [224, 204, 140],
  image: [222, 150, 180],
  misc: [150, 160, 174],
};

const CATEGORY_PULSE: Readonly<Record<ToolCategory, readonly string[]>> = {
  read: ["◌", "◎", "●", "◎"],
  write: ["✎", "✐", "✏", "✐"],
  shell: ["▹", "▸", "▶", "▸"],
  search: ["·", "∴", "⁘", "∴"],
  web: ["◜", "◝", "◞", "◟"],
  danilov: ["✶", "✸", "✺", "✦"],
  kingdom: ["♢", "♦", "♦", "♢"],
  ask: ["?", "?", "?", "?"],
  image: ["◍", "◐", "◑", "◒"],
  misc: ["✶", "✸", "✺", "✦"],
};

export function paintToolName(name: string, label: string): string {
  return `${fgRgb(CATEGORY_RGB[toolCategory(name)])}${label}${RESET}`;
}

export function paintCategoryName(category: ToolCategory, label: string): string {
  return `${fgRgb(CATEGORY_RGB[category])}${label}${RESET}`;
}

function wave(frame: number, period: number): number {
  const p = period <= 0 ? 1 : period;
  const x = ((frame % p) + p) % p;
  const half = p / 2;
  return x <= half ? x / half : (p - x) / half;
}

function pulseRgb(rgb: readonly [number, number, number], t: number): readonly [number, number, number] {
  const lo = 0.42;
  const k = lo + (1 - lo) * (t < 0 ? 0 : t > 1 ? 1 : t);
  return [Math.round(rgb[0] * k), Math.round(rgb[1] * k), Math.round(rgb[2] * k)];
}

export function pulseGlyph(name: string, frame: number): string {
  const cat = toolCategory(name);
  const seq = CATEGORY_PULSE[cat];
  const glyph = seq[frame % seq.length] ?? seq[0]!;
  const rgb = pulseRgb(CATEGORY_RGB[cat], wave(frame, 8));
  return `${fgRgb(rgb)}${glyph}${RESET}`;
}

export function pulseToolName(name: string, label: string, frame: number): string {
  const rgb = pulseRgb(CATEGORY_RGB[toolCategory(name)], wave(frame, 8));
  return `${fgRgb(rgb)}${label}${RESET}`;
}

export function pulseDot(name: string, frame: number): string {
  const rgb = pulseRgb(CATEGORY_RGB[toolCategory(name)], wave(frame, 12));
  return `${fgRgb(rgb)}●${RESET}`;
}
