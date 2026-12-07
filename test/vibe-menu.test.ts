import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { showVibeMenu } from "../src/tui/vibe-menu.js";
import { loadVibeProfiles } from "../src/core/vibe-profiles.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import type { InputControl } from "../src/tui/repl.js";
import { plainText } from "../src/tui/terminal-text.js";

test("vibe panels create, edit and delete personal profiles while keeping Classic", async t => {
  const signal = new AbortController(); t.after(() => signal.abort());
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => saved[i] ? Object.defineProperty(target, key, saved[i]!) : Reflect.deleteProperty(target, key)));
  const env = { TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "talos-vibe-menu-")) };
  let current = "classic", frame: string[] = [];
  const answers = ["Personale", "Il mio stile", "Usa spiegazioni compatte", "Verifica con test mirati"];
  const ctl = { pause() {}, resume() {}, write() { assert.fail("profile setup stays outside chat"); },
    setOverlay(lines: string[] | null) { if (lines) frame = lines; },
    promptInput: async () => answers.shift() ?? null,
  } as unknown as InputControl;
  const opts = { env, ctl, theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 100, signal: signal.signal,
    current: () => current, select: (id: string) => { current = id; return true; } };
  const press = async (key: string) => { stdin.emit("data", key); await new Promise(resolve => setImmediate(resolve)); };
  const create = showVibeMenu(opts);
  assert.doesNotMatch(plainText(frame.join("\n")), /Ultracheck|Debug Lab|Swarm/);
  await press("\x1b[B"); await press("\r");
  assert.equal(loadVibeProfiles(env).length, 0);
  await press("\r"); await create;
  assert.equal(current, "custom-personale");
  assert.equal(loadVibeProfiles(env).length, 1);
  answers.push("Personale aggiornato", "Descrizione nuova", "Istruzioni modificate", "Verifiche modificate");
  const manage = showVibeMenu(opts);
  await press("\r");
  await press("\x1b[B"); await press("\x1b[B"); await press("\r");
  await press("\r");
  assert.equal(loadVibeProfiles(env)[0]?.instructions, "Istruzioni modificate");
  await press("\r");
  await press("\x1b[B"); await press("\x1b[B"); await press("\x1b[B"); await press("\r");
  await press("\x1b[B"); await press("\r");
  assert.equal(current, "classic");
  assert.equal(loadVibeProfiles(env).length, 0);
  assert.match(plainText(frame.join("\n")), /Classic/);
  await press("\x03"); await manage;
});
