import { THEME_TOKENS, type ThemeSpec, type ThemeToken } from "./theme.js";

const ALIASES: Readonly<Record<string, readonly ThemeToken[]>> = {
  bg: ["background"], "bg-primary": ["background"], "bg-secondary": ["rowBg", "composerBg"], surface: ["rowBg"],
  fg: ["text"], "text-primary": ["text"], "text-secondary": ["muted"], "text-tertiary": ["dim"],
  claude: ["accent", "borderAccent"], brand: ["accent", "borderAccent"], primary: ["accent", "borderAccent"],
  "border-primary": ["border"], "border-secondary": ["borderMuted"],
  danger: ["error"], destructive: ["error"], info: ["mdLink"],
  "bg-user-message": ["userMessageBg"], "text-user-message": ["userMessageText"],
  "bg-assistant-message": ["customMessageBg"], "text-assistant-message": ["customMessageText"],
  "diff-added": ["toolDiffAdded"], "diff-removed": ["toolDiffRemoved"],
};
const TOKENS = new Set<string>(THEME_TOKENS);

export interface ModThemeColors { readonly v: 1; readonly label: string; readonly inputs: { readonly light?: Readonly<Record<string, string>>; readonly dark?: Readonly<Record<string, string>> } }

export function validateModThemeColors(value: unknown): asserts value is ModThemeColors {
  const colors = value as ModThemeColors;
  if (!colors || typeof colors !== "object" || colors.v !== 1 || typeof colors.label !== "string" || !colors.inputs || typeof colors.inputs !== "object") throw new Error("theme.colors non valido: servono v:1, label e inputs");
  for (const mode of ["light", "dark"] as const) {
    const inputs = colors.inputs[mode];
    if (inputs === undefined) continue;
    if (!inputs || typeof inputs !== "object" || Object.keys(inputs).length > 256) throw new Error("theme.colors.inputs." + mode + " non valido");
    for (const [token, color] of Object.entries(inputs)) if (!/^[\w-]{1,64}$/.test(token) || typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) throw new Error("Colore non valido per " + token);
  }
}

export function modThemeSpec(base: ThemeSpec, colors: ModThemeColors, override?: "light" | "dark"): { spec: ThemeSpec; applied: number } {
  const mode = override ?? base.mode;
  const inputs = colors.inputs[mode] ?? colors.inputs[mode === "dark" ? "light" : "dark"] ?? {};
  const next: Record<string, string | number> = { ...base.colors };
  let applied = 0;
  for (const [token, color] of Object.entries(inputs)) {
    const targets = TOKENS.has(token) ? [token as ThemeToken] : ALIASES[token] ?? [];
    for (const target of targets) { next[target] = color; applied++; }
  }
  return { spec: { name: "mod:" + colors.label.slice(0, 64), mode, vars: base.vars, colors: next as ThemeSpec["colors"] }, applied };
}
