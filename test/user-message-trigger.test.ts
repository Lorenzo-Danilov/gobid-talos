import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { BASE_SYSTEM, buildConfig } from "../src/core/config.ts";
import { renderUserMessage } from "../src/tui/branding.ts";

const theme = {
  bold: (text: string) => text,
  accent: (text: string) => text,
  chatText: (text: string) => text,
  dark: (text: string) => text,
  silver: (text: string) => text,
  chatText: (text: string) => text,
} as unknown as Parameters<typeof renderUserMessage>[1];

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;]*m/g, "").replace(/\x1b\]8;;[^\x07\x1b]*(\x07|\x1b\\)/g, "");
}

test("renderUserMessage tratta ultracheck come testo normale", () => {
  const out = renderUserMessage("fai un ultracheck ora", theme, 80);
  assert.equal(stripAnsi(out).includes("fai un ultracheck ora"), true);
  assert.equal(/38;2;\d+;\d+;\d+/.test(out), false);
});

test("il CLI riserva i collaboratori alle richieste esplicite", () => {
  assert.match(BASE_SYSTEM, /team_engage soltanto quando l'utente chiede esplicitamente/);
  assert.match(BASE_SYSTEM, /task semplice restano sempre sul singolo agente principale/);
  const config = buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: "1" } });
  assert.equal(config.autoDelegatePlans, false);
});

test("il TUI non contiene piu' il pre-router Kingdoms persistente", () => {
  const source = readFileSync(new URL("../src/tui/repl.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /readKingdomsModeState|applyPromptTriggerPersisted|autoKingdomEnabled/);
  assert.match(source, /case "kingdoms":/);
});
