import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { HOME_LOGO, TERMINAL_TEXT, renderCommands, renderHome, renderSession, renderVault, terminalFiles } from "../scripts/terminal-diagram.mjs";
import { renderBlockLogo } from "../src/tui/logo.js";
import { GOBIDGROUP_LOGO_SVG } from "../src/tui/gobidgroup-art-data.js";

const root = resolve(import.meta.dir, "..");
const readmes = { en: "README.md", it: "README.it.md", es: "README.es.md", de: "README.de.md" } as const;

test("terminal diagram: gli SVG salvati coincidono con lo script", () => {
  const files = terminalFiles();
  expect(files).toHaveLength(Object.keys(TERMINAL_TEXT).length * 4);
  for (const [path, svg] of files) expect(readFileSync(path, "utf8")).toBe(svg);
});

test("terminal diagram: comandi reali, testo che sta nella finestra, footer con attivo e archivio", () => {
  const commands = readFileSync(resolve(root, "src/tui/commands.ts"), "utf8");
  for (const text of Object.values(TERMINAL_TEXT)) {
    for (const [name] of text.commands) expect(commands).toContain(`name: "${name}"`);
    expect(text.say1).toHaveLength(2);
    expect(Math.max(text.prompt.length, ...text.answer.map((line: string) => line.length), ...text.say1.map((line: string) => line.length))).toBeLessThanOrEqual(100);
    for (const svg of [renderCommands(text), renderSession(text), renderHome(text)]) {
      expect(svg).toMatch(/Ctx~ (<\/tspan><tspan[^>]*>)?act/);
      expect(svg).not.toContain("undefined");
    }
  }
});

test("i README affiancano la sessione alla schermata iniziale e mostrano il menu / nel passo 3", () => {
  for (const [lang, file] of Object.entries(readmes)) {
    const text = readFileSync(resolve(root, file), "utf8");
    const session = text.indexOf(`assets/terminal/session.${lang}.svg`), commands = text.indexOf(`assets/terminal/commands.${lang}.svg`);
    expect(session).toBeGreaterThan(text.indexOf(`assets/terminal/home.${lang}.svg`));
    expect(text).not.toContain("talos-screenshot.png");
    expect(session).toBeLessThan(text.indexOf("**3. "));
    expect(commands).toBeGreaterThan(text.indexOf("**3. "));
    expect(commands).toBeLessThan(text.indexOf(`assets/architecture/overview.${lang}.svg`));
  }
});

test("terminal diagram: il logo della schermata iniziale e' quello disegnato dalla TUI, animato e a tema", () => {
  const rows = renderBlockLogo(GOBIDGROUP_LOGO_SVG, { columns: 64, rows: 21, samples: 4, ansi: false }).map(line => line.replace(/\u2588/g, "#").replace(/\u2580/g, "+").replace(/\u2584/g, ".").trim()).filter(Boolean);
  expect(HOME_LOGO.map((line: string) => line.trim())).toEqual(rows);
  const svg = renderHome(TERMINAL_TEXT.en);
  expect(svg).toContain("animateTransform");
  expect(svg).toContain("prefers-color-scheme:dark");
  expect(svg).toContain("/model  \u00b7  /resume  \u00b7  /help");
});

test("terminal diagram: sessione e menu animati in CSS, fermi e completi con movimento ridotto", () => {
  for (const text of Object.values(TERMINAL_TEXT)) {
    const session = renderSession(text), commands = renderCommands(text);
    for (const svg of [session, commands]) {
      expect(svg).toContain("prefers-reduced-motion:reduce");
      expect(svg).not.toContain("<script");
      expect(svg.match(/<g/g)?.length).toBe(svg.match(/<\/g>/g)?.length);
    }
    for (let step = 1; step <= 9; step++) expect(session).toContain(`class="a${step}"`);
    expect(session).toContain("@keyframes type");
    expect(commands).toContain("@keyframes pick");
  }
});

test("terminal diagram: vault con pannello privato, valore mascherato e nome soltanto all'agente", () => {
  const runtime = readFileSync(resolve(root, "src/tui/i18n-runtime-catalog.ts"), "utf8") + readFileSync(resolve(root, "src/tui/vault-request.ts"), "utf8");
  for (const [lang, text] of Object.entries(TERMINAL_TEXT)) {
    const svg = renderVault(text);
    expect(svg).toContain("&lt;vault:redacted&gt;");
    expect(svg).toContain("@keyframes mask");
    expect(svg).not.toMatch(/sk-|Bearer [A-Za-z0-9]{8}/);
    expect(runtime).toContain(text.vHint.replace("\u2019", "\u2019"));
    const readme = readFileSync(resolve(root, readmes[lang as keyof typeof readmes]), "utf8");
    expect(readme.indexOf(`assets/terminal/vault.${lang}.svg`)).toBeGreaterThan(readme.indexOf(`assets/terminal/session.${lang}.svg`));
  }
});
