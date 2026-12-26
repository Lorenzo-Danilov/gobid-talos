import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";


export const THEME_TOKENS = [
  "background",
  "rowBg",
  "composerBg",
  "selectedText",
  "accent",
  "border",
  "borderAccent",
  "borderMuted",
  "success",
  "error",
  "warning",
  "muted",
  "dim",
  "text",
  "thinkingText",
  "selectedBg",
  "userMessageBg",
  "userMessageText",
  "attachmentRef",
  "customMessageBg",
  "customMessageText",
  "customMessageLabel",
  "toolPendingBg",
  "toolSuccessBg",
  "toolErrorBg",
  "toolTitle",
  "toolOutput",
  "mdHeading",
  "mdLink",
  "mdLinkUrl",
  "mdCode",
  "mdCodeBlock",
  "mdCodeBlockBorder",
  "mdQuote",
  "mdQuoteBorder",
  "mdHr",
  "mdListBullet",
  "toolDiffAdded",
  "toolDiffAddedBg",
  "toolDiffRemoved",
  "toolDiffRemovedBg",
  "toolDiffContext",
  "toolDiffContextBg",
  "toolDiffHeaderBg",
  "toolDiffBorder",
  "toolDiffKeyword",
  "toolDiffDeclaration",
  "toolDiffFunction",
  "toolDiffString",
  "toolDiffNumber",
  "toolDiffComment",
  "syntaxComment",
  "syntaxKeyword",
  "syntaxFunction",
  "syntaxVariable",
  "syntaxString",
  "syntaxNumber",
  "syntaxType",
  "syntaxOperator",
  "syntaxPunctuation",
  "thinkingOff",
  "thinkingMinimal",
  "thinkingLow",
  "thinkingMedium",
  "thinkingHigh",
  "thinkingXhigh",
  "bashMode",
] as const;

export type ThemeToken = (typeof THEME_TOKENS)[number];

export type ThemeMode = "dark" | "light";

export interface ThemeSpec {
  readonly name: string;
  readonly mode: ThemeMode;
  readonly vars: Readonly<Record<string, string | number>>;
  readonly colors: Readonly<Record<ThemeToken, string | number>>;
}

const RESET = "\x1b[0m";

const SILVER = "#d2d6dc";
const DARK_SILVER = "#828b96";
const DIM_SILVER = "#5a626c";
const BORDER_SILVER = "#565d68";
const GRAPHITE = "#3d4346";
const CHAT_TEXT = "#e8ebef";

const GOBIDGROUP_DARK_COLORS: Record<ThemeToken, string | number> = {
  background: "#131b24",
  rowBg: "#1d2834",
  composerBg: "#283340",
  selectedText: "#12202a",
  accent: "lime",
  border: "silver",
  borderAccent: "lime",
  borderMuted: "borderSilver",
  success: "#8fc79a",
  error: "#e09a9a",
  warning: "#e0cc8c",
  muted: "#a5afbb",
  dim: "#8996a5",
  text: CHAT_TEXT,
  thinkingText: "darkSilver",
  selectedBg: "#dbe3ed",
  userMessageBg: "#2b2b2b",
  userMessageText: CHAT_TEXT,
  attachmentRef: "#28aacc",
  customMessageBg: "#12151b",
  customMessageText: CHAT_TEXT,
  customMessageLabel: "silver",
  toolPendingBg: "#14161c",
  toolSuccessBg: "#121a14",
  toolErrorBg: "#1c1314",
  toolTitle: "silver",
  toolOutput: CHAT_TEXT,
  mdHeading: SILVER,
  mdLink: "silver",
  mdLinkUrl: "darkSilver",
  mdCode: "#c8cdd4",
  mdCodeBlock: CHAT_TEXT,
  mdCodeBlockBorder: "darkSilver",
  mdQuote: "darkSilver",
  mdQuoteBorder: "darkSilver",
  mdHr: "darkSilver",
  mdListBullet: "silver",
  toolDiffAdded: "#51a0c8",
  toolDiffAddedBg: "#001b29",
  toolDiffRemoved: "#e17373",
  toolDiffRemovedBg: "#3d0100",
  toolDiffContext: "darkSilver",
  toolDiffContextBg: "",
  toolDiffHeaderBg: "#151923",
  toolDiffBorder: "#4d5561",
  toolDiffKeyword: "#fa4687",
  toolDiffDeclaration: "#66d9ef",
  toolDiffFunction: "#a6e22e",
  toolDiffString: "#e6db74",
  toolDiffNumber: "#be84ff",
  toolDiffComment: "#9a957d",
  syntaxComment: "darkSilver",
  syntaxKeyword: SILVER,
  syntaxFunction: "#a9c2d9",
  syntaxVariable: CHAT_TEXT,
  syntaxString: "#a7bdaa",
  syntaxNumber: "#c8bd9c",
  syntaxType: "#86b2c6",
  syntaxOperator: "#7f96b4",
  syntaxPunctuation: "#6b7480",
  thinkingOff: "darkSilver",
  thinkingMinimal: "silver",
  thinkingLow: "#9aa3ad",
  thinkingMedium: "#b9c0c8",
  thinkingHigh: SILVER,
  thinkingXhigh: "#e8ebef",
  bashMode: "#c2b89f",
};

const GOBIDGROUP_LIGHT_COLORS: Record<ThemeToken, string | number> = {
  ...GOBIDGROUP_DARK_COLORS,
  background: "#f5f4ee",
  rowBg: "#e7e9e1",
  composerBg: "#e2e6db",
  selectedText: "#202719",
  accent: "#4d641b",
  border: "graphite",
  borderAccent: "#4d641b",
  borderMuted: "#9aa1a8",
  muted: "#505b65",
  dim: "#606b75",
  success: "#2e7146",
  error: "#a33340",
  warning: "#806117",
  text: "#1c2024",
  thinkingText: "#6b727a",
  selectedBg: "#d3e65d",
  userMessageBg: "#e2e6db",
  userMessageText: "#1c2024",
  attachmentRef: "#006d8f",
  customMessageBg: "#eef0f2",
  customMessageText: "#1c2024",
  customMessageLabel: "graphite",
  toolPendingBg: "#ecedf0",
  toolSuccessBg: "#e7f0e9",
  toolErrorBg: "#f3e7e8",
  toolTitle: "graphite",
  toolOutput: "#1c2024",
  mdHeading: "#4d641b",
  mdLink: "graphite",
  mdCode: "#2a2f33",
  mdCodeBlock: "#1c2024",
  mdLinkUrl: "#505b65",
  mdCodeBlockBorder: "#7c8779",
  mdQuote: "#505b65",
  mdQuoteBorder: "#7c8779",
  mdHr: "#7c8779",
  mdListBullet: "#4d641b",
  toolDiffContext: "#6b727a",
  toolDiffAdded: "#1f5f93",
  toolDiffRemoved: "#a8323a",
  toolDiffAddedBg: "#d6e8fb",
  toolDiffRemovedBg: "#fbdcdb",
  toolDiffHeaderBg: "#e8ebef",
  toolDiffBorder: "#a9b0b8",
  toolDiffKeyword: "#a60f49",
  toolDiffDeclaration: "#0b5c78",
  toolDiffFunction: "#3c6300",
  toolDiffString: "#6f5200",
  toolDiffNumber: "#5d35b5",
  toolDiffComment: "#566069",
  syntaxKeyword: GRAPHITE,
  syntaxComment: "#606b75",
  syntaxVariable: "#1c2024",
  syntaxFunction: "#3f6280",
  syntaxString: "#4e6b54",
  syntaxNumber: "#7a6c45",
  syntaxType: "#2f6378",
  syntaxOperator: "#445877",
  syntaxPunctuation: "#626d76",
  thinkingOff: "#606b75",
  thinkingMinimal: "#505b65",
  thinkingLow: "#505b65",
  thinkingMedium: "#3d484f",
  thinkingHigh: "#27333c",
  thinkingXhigh: "#4d641b",
  bashMode: "#6b5526",
};

const GOBIDGROUP_WHITE_COLORS: Record<ThemeToken, string | number> = {
  ...GOBIDGROUP_LIGHT_COLORS,
  background: "#ffffff",
  rowBg: "#f3f4f6",
  composerBg: "#f2f3f5",
  userMessageBg: "#f2f3f5",
  userMessageText: "#111417",
  text: "#111417",
  toolOutput: "#111417",
  customMessageBg: "#f7f8f9",
  customMessageText: "#111417",
  borderMuted: "#c4c9cf",
  mdCodeBlockBorder: "#c4c9cf",
  mdQuoteBorder: "#c4c9cf",
  mdHr: "#c4c9cf",
  toolPendingBg: "#f5f6f7",
  toolSuccessBg: "#eef6f0",
  toolErrorBg: "#fbefef",
  toolDiffHeaderBg: "#f1f3f5",
};

const GOBIDGROUP_GRAY_COLORS: Record<ThemeToken, string | number> = {
  ...GOBIDGROUP_DARK_COLORS,
  background: "#181818",
  rowBg: "#202020",
  composerBg: "#252525",
  selectedText: "lime",
  selectedBg: "#3a3a3a",
  userMessageBg: "#2a2a2a",
  userMessageText: "#e8e8e8",
  text: "#e8e8e8",
  toolOutput: "#e8e8e8",
  customMessageBg: "#1e1e1e",
  customMessageText: "#e8e8e8",
  muted: "#a8a8a8",
  dim: "#909090",
  borderMuted: "#454545",
  mdCodeBlockBorder: "#454545",
  mdQuoteBorder: "#454545",
  mdHr: "#454545",
  toolPendingBg: "#1e1e1e",
  toolSuccessBg: "#1b241d",
  toolErrorBg: "#2a1c1d",
  toolDiffHeaderBg: "#222222",
  toolDiffBorder: "#555555",
  mdHeading: "#f4f4f4",
  mdListBullet: "lime",
};

const LIME = "#d3e65d";
const LIME_SCURO = "#c2d64e";
const SU_LIME = "#101010";

const COMMON_VARS: Readonly<Record<string, string>> = {
  silver: SILVER,
  darkSilver: DARK_SILVER,
  dimSilver: DIM_SILVER,
  borderSilver: BORDER_SILVER,
  graphite: GRAPHITE,
  lime: LIME,
  limeScuro: LIME_SCURO,
  suLime: SU_LIME,
};

export const GOBIDGROUP_DARK: ThemeSpec = {
  name: "gobidgroup-dark",
  mode: "dark",
  vars: COMMON_VARS,
  colors: GOBIDGROUP_GRAY_COLORS,
};

export const GOBIDGROUP_LIGHT: ThemeSpec = {
  name: "gobidgroup-light",
  mode: "light",
  vars: COMMON_VARS,
  colors: GOBIDGROUP_LIGHT_COLORS,
};

export const GOBIDGROUP_WHITE: ThemeSpec = {
  name: "gobidgroup-white",
  mode: "light",
  vars: COMMON_VARS,
  colors: GOBIDGROUP_WHITE_COLORS,
};

const GOBIDGROUP_LIME_COLORS: Record<ThemeToken, string | number> = {
  ...GOBIDGROUP_DARK_COLORS,
  background: "#171d18",
  rowBg: "#232d23",
  composerBg: "#2c3828",
  selectedText: SU_LIME,
  accent: "lime",
  borderAccent: LIME,
  customMessageLabel: "lime",
  mdHeading: LIME,
  mdLink: "lime",
  mdListBullet: "lime",
  selectedBg: LIME,
  thinkingXhigh: LIME,
  syntaxFunction: "#b9c77f",
};

export const GOBIDGROUP_LIME: ThemeSpec = {
  name: "gobidgroup-lime",
  mode: "dark",
  vars: COMMON_VARS,
  colors: GOBIDGROUP_LIME_COLORS,
};

const ADDED_ON_BLUE = "#00263a";

function accentTheme(name: string, background: string, rowBg: string, composerBg: string, accent: string,
  toolDiffAddedBg = GOBIDGROUP_DARK_COLORS.toolDiffAddedBg): ThemeSpec {
  return { name, mode: "dark", vars: COMMON_VARS, colors: {
    ...GOBIDGROUP_DARK_COLORS, background, rowBg, composerBg, accent, selectedBg: accent, selectedText: "#101820",
    borderAccent: accent, userMessageBg: composerBg, customMessageBg: background, customMessageLabel: accent,
    mdHeading: accent, mdLink: accent, mdListBullet: accent, thinkingXhigh: accent, syntaxFunction: accent, toolDiffAddedBg,
  } };
}

export const GOBIDGROUP_ACQUA = accentTheme("gobidgroup-acqua", "#111f24", "#1c3038", "#233e47", "#79d4d2", ADDED_ON_BLUE);
export const GOBIDGROUP_DARK_BLUE = accentTheme("gobidgroup-dark-blue", "#111a2a", "#1b2a43", "#243a55", "#a6c6ff", ADDED_ON_BLUE);
export const GOBIDGROUP_AMETHYST = accentTheme("gobidgroup-amethyst", "#1c1928", "#2b253c", "#382f49", "#c7b0ed");
export const GOBIDGROUP_COPPER = accentTheme("gobidgroup-copper", "#211b19", "#302621", "#413128", "#dfb28e");
export const GOBIDGROUP_ROSE = accentTheme("gobidgroup-rose", "#221b22", "#322733", "#423142", "#e0b1c7");

export const BUILTIN_THEMES: readonly ThemeSpec[] = [GOBIDGROUP_DARK, GOBIDGROUP_LIGHT, GOBIDGROUP_WHITE, GOBIDGROUP_LIME,
  GOBIDGROUP_ACQUA, GOBIDGROUP_DARK_BLUE, GOBIDGROUP_AMETHYST, GOBIDGROUP_COPPER, GOBIDGROUP_ROSE];

function hexToRgb(hex: string): readonly [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m || !m[1]) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

export function colorRgb(spec: ThemeSpec, value: string | number | undefined, depth = 0): readonly [number, number, number] | null {
  if (typeof value !== "string" || depth > 8) return null;
  const raw = value.trim();
  if (raw.startsWith("#")) return hexToRgb(raw);
  return colorRgb(spec, spec.vars[raw], depth + 1);
}

export const themeColorOr = (spec: ThemeSpec) => (token: ThemeToken, fallback: readonly [number, number, number]): readonly [number, number, number] =>
  colorRgb(spec, spec.colors[token]) ?? fallback;

export function ansiFor(spec: ThemeSpec, value: string | number, background = false): string {
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 0 && value <= 255
      ? `\x1b[${background ? 48 : 38};5;${value}m`
      : "";
  }
  const raw = value.trim();
  if (raw === "") return "";
  if (raw.startsWith("#")) {
    const rgb = hexToRgb(raw);
    return rgb ? `\x1b[${background ? 48 : 38};2;${rgb[0]};${rgb[1]};${rgb[2]}m` : "";
  }
  const ref = spec.vars[raw];
  if (ref !== undefined) return ansiFor(spec, ref, background);
  return "";
}

export function tokenAnsi(spec: ThemeSpec, token: ThemeToken, background = false): string {
  return ansiFor(spec, spec.colors[token], background);
}

export function painter(spec: ThemeSpec): (token: ThemeToken, s: string, background?: boolean) => string {
  return (token, s, background = false) => {
    const code = tokenAnsi(spec, token, background);
    return code ? `${code}${s}${RESET}` : s;
  };
}

function isThemeSpec(raw: unknown): raw is { name?: unknown; mode?: unknown; vars?: unknown; colors?: unknown } {
  return typeof raw === "object" && raw !== null;
}

const DIFF_INK_SOURCES: Readonly<Partial<Record<ThemeToken, ThemeToken>>> = {
  toolDiffKeyword: "syntaxKeyword", toolDiffDeclaration: "syntaxKeyword", toolDiffFunction: "syntaxFunction",
  toolDiffString: "syntaxString", toolDiffNumber: "syntaxNumber", toolDiffComment: "syntaxComment",
};

function coerceColorMap(raw: unknown, base: Record<ThemeToken, string | number>): Record<ThemeToken, string | number> {
  if (typeof raw !== "object" || raw === null) return { ...base };
  const map = raw as Record<string, unknown>;
  const out: Record<ThemeToken, string | number> = { ...base };
  for (const token of THEME_TOKENS) {
    const v = map[token] ?? map[DIFF_INK_SOURCES[token] ?? token];
    if (typeof v === "string" || typeof v === "number") out[token] = v;
  }
  return out;
}

export function parseThemeFile(path: string): ThemeSpec | null {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!isThemeSpec(raw)) return null;
    const name = typeof raw.name === "string" && raw.name ? raw.name : path.replace(/.*[\\/]/, "").replace(/\.json$/i, "");
    const mode: ThemeMode = raw.mode === "light" ? "light" : "dark";
    const baseColors = mode === "light" ? GOBIDGROUP_LIGHT_COLORS : GOBIDGROUP_DARK_COLORS;
    const vars = typeof raw.vars === "object" && raw.vars !== null
      ? { ...COMMON_VARS, ...(raw.vars as Record<string, string | number>) }
      : COMMON_VARS;
    return { name, mode, vars, colors: coerceColorMap(raw.colors, baseColors) };
  } catch {
    return null;
  }
}

function themeDirs(cwd: string, projectTrusted: boolean): readonly string[] {
  const dirs = [join(homedir(), ".talos", "themes")];
  if (projectTrusted) dirs.push(join(cwd, ".talos", "themes"));
  return dirs;
}

export interface LoadedThemes {
  readonly themes: readonly ThemeSpec[];
  readonly paths: Readonly<Record<string, string>>;
}

export function loadThemes(
  cwd: string,
  env: NodeJS.ProcessEnv,
  projectTrusted = true,
  extraDirs: readonly string[] = [],
): LoadedThemes {
  const byName = new Map<string, ThemeSpec>();
  for (const t of BUILTIN_THEMES) byName.set(t.name, t);
  const paths: Record<string, string> = {};
  for (const dir of [...themeDirs(cwd, projectTrusted), ...extraDirs]) {
    if (!existsSync(dir)) continue;
    if (dir.toLowerCase().endsWith(".json")) {
      const spec = parseThemeFile(dir);
      if (spec) {
        byName.set(spec.name, spec);
        paths[spec.name] = dir;
      }
      continue;
    }
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of entries) {
      if (!file.toLowerCase().endsWith(".json")) continue;
      const full = join(dir, file);
      const spec = parseThemeFile(full);
      if (spec) {
        byName.set(spec.name, spec);
        paths[spec.name] = full;
      }
    }
  }
  return { themes: [...byName.values()], paths };
}

export function findTheme(themes: readonly ThemeSpec[], name: string): ThemeSpec | undefined {
  return themes.find((t) => t.name === name);
}

export function detectTerminalMode(env: NodeJS.ProcessEnv): ThemeMode {
  const fgbg = env["COLORFGBG"];
  if (fgbg) {
    const parts = fgbg.split(";");
    const bg = Number(parts[parts.length - 1]);
    if (Number.isInteger(bg)) return bg <= 6 || bg === 0 ? "dark" : "light";
  }
  const theme = (env["TERM_BACKGROUND"] || env["APPLE_INTERFACE_STYLE"] || "").toLowerCase();
  if (theme.includes("light")) return "light";
  if (theme.includes("dark")) return "dark";
  return "dark";
}

export function defaultThemeName(env: NodeJS.ProcessEnv): string {
  return detectTerminalMode(env) === "light" ? "gobidgroup-white" : "gobidgroup-dark";
}
