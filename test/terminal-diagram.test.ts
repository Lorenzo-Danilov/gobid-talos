import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { TERMINAL_TEXT, renderCommands, renderSession, terminalFiles } from "../scripts/terminal-diagram.mjs";

const root = resolve(import.meta.dir, "..");
const readmes = { en: "README.md", it: "README.it.md", es: "README.es.md", de: "README.de.md" } as const;

test("terminal diagram: gli SVG salvati coincidono con lo script", () => {
  const files = terminalFiles();
  expect(files).toHaveLength(Object.keys(TERMINAL_TEXT).length * 2);
  for (const [path, svg] of files) expect(readFileSync(path, "utf8")).toBe(svg);
});

test("terminal diagram: comandi reali, testo che sta nella finestra, footer con attivo e archivio", () => {
  const commands = readFileSync(resolve(root, "src/tui/commands.ts"), "utf8");
  for (const text of Object.values(TERMINAL_TEXT)) {
    for (const [name] of text.commands) expect(commands).toContain(`name: "${name}"`);
    expect(text.say1).toHaveLength(2);
    expect(Math.max(text.prompt.length, ...text.answer.map((line: string) => line.length), ...text.say1.map((line: string) => line.length))).toBeLessThanOrEqual(100);
    for (const svg of [renderCommands(text), renderSession(text)]) {
      expect(svg).toMatch(/Ctx~ (<\/tspan><tspan[^>]*>)?act/);
      expect(svg).not.toContain("undefined");
    }
  }
});

test("i README affiancano la sessione alla schermata iniziale e mostrano il menu / nel passo 3", () => {
  for (const [lang, file] of Object.entries(readmes)) {
    const text = readFileSync(resolve(root, file), "utf8");
    const session = text.indexOf(`assets/terminal/session.${lang}.svg`), commands = text.indexOf(`assets/terminal/commands.${lang}.svg`);
    expect(session).toBeGreaterThan(text.indexOf("assets/branding/talos-screenshot.png"));
    expect(session).toBeLessThan(text.indexOf("**3. "));
    expect(commands).toBeGreaterThan(text.indexOf("**3. "));
    expect(commands).toBeLessThan(text.indexOf(`assets/architecture/overview.${lang}.svg`));
  }
});
