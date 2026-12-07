import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  THEME_TOKENS,
  BUILTIN_THEMES,
  GOBIDGROUP_DARK,
  ansiFor,
  tokenAnsi,
  parseThemeFile,
  loadThemes,
  findTheme,
  detectTerminalMode,
  defaultThemeName,
} from "../src/tui/theme.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";

test("builtin themes maintain readable text, secondary labels, selections and composer contrast", () => {
  const luminance = (ansi: string) => {
    const match = /;2;(\d+);(\d+);(\d+)m/.exec(ansi)!;
    const rgb = match.slice(1).map(value => { const v = Number(value) / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
    return .2126 * rgb[0]! + .7152 * rgb[1]! + .0722 * rgb[2]!;
  };
  for (const spec of BUILTIN_THEMES) {
    for (const [foreground, background] of [["text", "background"], ["muted", "background"], ["dim", "background"], ["muted", "rowBg"], ["selectedText", "selectedBg"], ["userMessageText", "composerBg"]] as const) {
      const a = luminance(tokenAnsi(spec, foreground)), b = luminance(tokenAnsi(spec, background, true));
      assert.ok((Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 4.5, `${spec.name}: ${foreground}/${background}`);
    }
    const theme = makeTheme(DEFAULT_UI, spec);
    assert.ok(theme.surface!("text\x1b[0m tail").includes(tokenAnsi(spec, "background", true)));
    assert.ok(theme.stripe!("row", 1).includes(tokenAnsi(spec, "rowBg", true)));
    assert.ok(theme.selected("row").includes(tokenAnsi(spec, "selectedText")));
    assert.ok(theme.effortSegment!("medium", 1, 1, 3).includes(tokenAnsi(spec, "selectedBg", true)));
  }
});

test("ogni tema builtin definisce tutti i token, incluso il colore degli allegati", () => {
  assert.ok(THEME_TOKENS.includes("attachmentRef"));
  for (const theme of BUILTIN_THEMES) {
    for (const token of THEME_TOKENS) {
      assert.ok(token in theme.colors, `${theme.name} manca ${token}`);
    }
  }
});

test("ansiFor: hex -> truecolor foreground", () => {
  assert.equal(ansiFor(GOBIDGROUP_DARK, "#ff0000"), "\x1b[38;2;255;0;0m");
  assert.equal(ansiFor(GOBIDGROUP_DARK, "#ff0000", true), "\x1b[48;2;255;0;0m");
});

test("ansiFor: indice 256 -> codice palette", () => {
  assert.equal(ansiFor(GOBIDGROUP_DARK, 240), "\x1b[38;5;240m");
  assert.equal(ansiFor(GOBIDGROUP_DARK, 240, true), "\x1b[48;5;240m");
});

test("ansiFor: var risolve al valore della var", () => {
  assert.equal(ansiFor(GOBIDGROUP_DARK, "silver"), ansiFor(GOBIDGROUP_DARK, "#d2d6dc"));
});

test("ansiFor: stringa vuota -> default terminale (nessun codice)", () => {
  assert.equal(ansiFor(GOBIDGROUP_DARK, ""), "");
});

test("tokenAnsi: tema Dark nero puro con accento lime e prompt chiaro, inverso di White", () => {
  assert.equal(tokenAnsi(GOBIDGROUP_DARK, "accent"), ansiFor(GOBIDGROUP_DARK, "#d3e65d"));
  assert.equal(tokenAnsi(GOBIDGROUP_DARK, "borderAccent"), tokenAnsi(GOBIDGROUP_DARK, "accent"));
  assert.equal(tokenAnsi(GOBIDGROUP_DARK, "background", true), ansiFor(GOBIDGROUP_DARK, "#000000", true));
  assert.equal(tokenAnsi(GOBIDGROUP_DARK, "userMessageBg", true), ansiFor(GOBIDGROUP_DARK, "#131416", true));
  assert.equal(tokenAnsi(GOBIDGROUP_DARK, "userMessageText"), ansiFor(GOBIDGROUP_DARK, "#eeeff1"));
});

test("gobidgroup-lime: accento lime del marchio, dei token GobidGroup", () => {
  const lime = findTheme(BUILTIN_THEMES, "gobidgroup-lime");
  assert.ok(lime);
  if (!lime) return;
  assert.equal(tokenAnsi(lime, "accent"), "\x1b[38;2;211;230;93m");
  assert.equal(ansiFor(lime, "limeScuro"), "\x1b[38;2;194;214;78m");
  assert.equal(ansiFor(lime, "suLime"), "\x1b[38;2;16;16;16m");
  assert.equal(lime.colors.success, GOBIDGROUP_DARK.colors.success);
  assert.equal(lime.colors.error, GOBIDGROUP_DARK.colors.error);
  assert.equal(lime.colors.text, "#e8ebef");
  assert.equal(lime.mode, "dark");
});

test("parseThemeFile: token mancanti ereditano dal tema base", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-theme-"));
  const path = join(dir, "mio.json");
  writeFileSync(path, JSON.stringify({ name: "mio", mode: "dark", colors: { accent: "#123456" } }));
  const spec = parseThemeFile(path);
  assert.ok(spec);
  assert.equal(spec?.name, "mio");
  assert.equal(spec?.colors.accent, "#123456");
  assert.equal(spec?.colors.error, GOBIDGROUP_DARK.colors.error);
});

test("parseThemeFile: file non valido -> null", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-theme-"));
  const path = join(dir, "rotto.json");
  writeFileSync(path, "{ non json");
  assert.equal(parseThemeFile(path), null);
});

test("loadThemes: include i builtin + i custom dalla dir di progetto", () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-proj-"));
  mkdirSync(join(cwd, ".talos", "themes"), { recursive: true });
  writeFileSync(
    join(cwd, ".talos", "themes", "neon.json"),
    JSON.stringify({ name: "neon", mode: "dark", colors: { accent: "#00ffaa" } }),
  );
  const loaded = loadThemes(cwd, {} as NodeJS.ProcessEnv);
  assert.ok(findTheme(loaded.themes, "gobidgroup-dark"));
  assert.ok(findTheme(loaded.themes, "gobidgroup-light"));
  assert.ok(findTheme(loaded.themes, "neon"));
  assert.ok(loaded.paths["neon"]?.endsWith("neon.json"));
});

test("detectTerminalMode: COLORFGBG con bg scuro -> dark", () => {
  assert.equal(detectTerminalMode({ COLORFGBG: "15;0" } as NodeJS.ProcessEnv), "dark");
  assert.equal(detectTerminalMode({ COLORFGBG: "0;15" } as NodeJS.ProcessEnv), "light");
});

test("defaultThemeName: default e' gobidgroup-dark (brand)", () => {
  assert.equal(defaultThemeName({} as NodeJS.ProcessEnv), "gobidgroup-dark");
  assert.equal(defaultThemeName({ COLORFGBG: "0;15" } as NodeJS.ProcessEnv), "gobidgroup-white");
});
