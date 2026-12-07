import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import type { InputControl } from "../src/tui/repl.js";
import { showSkillsMenu } from "../src/tui/skills-menu.js";
import { plainText } from "../src/tui/terminal-text.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

const skill = (name: string) => ({ name, description: `Skill ${name}`, path: `/skills/${name}/SKILL.md`, body: name, allowedTools: null, disableModelInvocation: false });

test("going back from a skill keeps the panel open, the cursor on that skill and the search text", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => saved[i] ? Object.defineProperty(target, key, saved[i]!) : Reflect.deleteProperty(target, key)));
  let frame: string[] = [], closes = 0, resumes = 0;
  const ctl = { pause() {}, resume() { resumes++; }, write() {},
    setOverlay(lines: string[] | null) { if (lines) frame = lines; else closes++; }, promptInput: async () => null } as unknown as InputControl;
  const controller = new AbortController(); t.after(() => controller.abort());
  const press = async (key: string) => { stdin.emit("data", key); await new Promise(resolve => setImmediate(resolve)); };
  const escape = async () => { stdin.emit("data", "\x1b"); await new Promise(resolve => setTimeout(resolve, 600)); };
  const selectedRow = () => plainText(frame.find(line => plainText(line).includes("›")) ?? "");
  const onList = () => plainText(frame.join("\n")).includes("Cerca una skill") || plainText(frame.join("\n")).includes("beta-one");
  const pending = showSkillsMenu({ skills: [skill("alpha"), skill("beta-one"), skill("beta-two"), skill("gamma")], commandsEnabled: true, title: "Skills",
    ctl, theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 100, signal: controller.signal });
  await press("b"); await press("e");
  await press("\x1b[B");
  assert.match(selectedRow(), /beta-two/);
  await press("\r");
  assert.match(plainText(frame.join("\n")), /Leggi istruzioni/);
  await escape();
  assert.ok(onList(), "Esc torna all'elenco delle skill");
  assert.match(selectedRow(), /beta-two/, "tornando indietro il cursore resta sulla skill aperta");
  assert.match(plainText(frame.join("\n")), /be/, "la ricerca resta");
  assert.doesNotMatch(plainText(frame.join("\n")), /gamma/, "il filtro e' ancora applicato");
  assert.equal(closes, 0, "il pannello non si chiude fra un menu e l'altro");
  await escape();
  assert.equal(await pending, null);
  assert.ok(resumes >= 1, "alla scelta l'input e' ripreso subito (contratto di selectOption)");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closes, 1, "all'uscita il pannello si chiude una volta");
});
