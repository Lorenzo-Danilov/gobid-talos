import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { optionLines, promptForUpdate, updateCard, COLOR_PAINT, PLAIN_PAINT } from "../src/tui/update-prompt.js";
import { updateSteps } from "../src/tui/update-steps.js";
import { UpdateReminderSlot, updateReminderLines } from "../src/tui/update-reminder.js";
import { runTalosUpdateCommand } from "../src/tui/talos-update.js";
import { setLanguage } from "../src/tui/i18n.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { makeTheme } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import type { TalosUiConfig } from "../src/core/config.js";

const update = { currentVersion: "0.1.0", version: "0.2.0", tag: "v0.2.0" };

function keyboard(): PassThrough & { isTTY: boolean; raw: boolean[]; setRawMode(mode: boolean): void } {
  const input = Object.assign(new PassThrough(), { isTTY: true, raw: [] as boolean[] });
  return Object.assign(input, { setRawMode(mode: boolean) { input.raw.push(mode); } });
}

test("the update card frames versions, install kind and release notes inside the terminal width", () => {
  setLanguage("it");
  for (const columns of [40, 80, 140]) {
    const lines = updateCard(update, "git", columns, COLOR_PAINT);
    const widths = new Set(lines.slice(0, -1).map(line => terminalWidth(line)));
    assert.match(plainText(lines.at(-1)!), /^  Novita': https:\/\/github\.com\/.*\/releases\/tag\/v0\.2\.0$/);
    assert.equal(widths.size, 1, `${columns}: ${[...widths]}`);
    assert.ok([...widths][0]! <= Math.max(columns, 30), `${columns}`);
  }
  const text = plainText(updateCard(update, "package", 120).join("\n"));
  assert.match(text, /Aggiornamento di Talos disponibile/);
  assert.match(text, /0\.1\.0 → 0\.2\.0/);
  assert.match(text, /pacchetto npm firmato/);
  assert.match(text, /releases\/tag\/v0\.2\.0/);
});

test("the highlighted option shows its detail and the key hint", () => {
  setLanguage("it");
  const lines = optionLines(update, 1, PLAIN_PAINT);
  assert.match(lines[1]!, /❯ 2\. Aggiorna subito  installa 0\.2\.0 e riavvia Talos/);
  assert.match(lines[0]!, /^ {4}1\. Salta per ora$/);
  assert.match(lines.at(-1)!, /Invio conferma/);
});

test("arrow keys move the selection and Enter confirms it in raw mode", async () => {
  setLanguage("it");
  for (const [keys, expected] of [["\x1b[B\r", "update"], ["\x1b[B\x1b[B\r", "dismiss"], ["\x1b[A\r", "dismiss"], ["\r", "skip"], ["2", "update"], ["\x03", "cancel"]] as const) {
    const input = keyboard();
    const output = new PassThrough();
    let printed = "";
    output.on("data", chunk => { printed += String(chunk); });
    const pending = promptForUpdate(update, input, output, { method: "git", paint: PLAIN_PAINT, columns: 80 });
    input.write(keys);
    assert.equal(await pending, expected, JSON.stringify(keys));
    assert.deepEqual(input.raw, [true, false]);
    assert.match(printed, expected === "cancel" ? /Annullato/ : /✓ /);
    input.destroy(); output.destroy();
  }
});

test("update steps draw an OpenCode style flow and stop the spinner", async () => {
  setLanguage("it");
  let output = "";
  const steps = updateSteps(text => { output += text; }, { tty: true });
  steps.intro("Aggiornamento di Talos");
  steps.info("Installazione", "checkout git");
  assert.equal(await steps.task("Controllo…", async () => 7, value => `Trovato ${value}`), 7);
  await assert.rejects(steps.task("Download…", async () => { throw new Error("offline"); }, () => "mai"));
  steps.failure("Rete assente", "https://example.test");
  const text = plainText(output.replace(/\r\x1b\[2K/g, "\n"));
  assert.match(text, /┌  Aggiornamento di Talos/);
  assert.match(text, /◇  Installazione  checkout git/);
  assert.match(text, /◇  Trovato 7/);
  assert.match(text, /■  Download…/);
  assert.match(text, /▲  Rete assente\n│  https:\/\/example\.test\n└  Aggiornamento non riuscito/);
  assert.doesNotMatch(text, /mai/);
});

test("talos update reports each step and the final result", async () => {
  setLanguage("it");
  let output = "";
  const code = await runTalosUpdateCommand({}, text => { output += text; }, { currentVersion: "0.1.0", method: "git", source: "github",
    check: async () => update, install: async () => ({ ok: true }) });
  assert.equal(code, 0);
  assert.match(output, /Installazione  checkout git · ramo Production/);
  assert.match(output, /Trovata la versione 0\.2\.0/);
  assert.match(output, /Versione  0\.1\.0 → 0\.2\.0/);
  assert.match(output, /Installata la versione 0\.2\.0/);
  assert.match(output, /└  Talos aggiornato a 0\.2\.0/);
  output = "";
  assert.equal(await runTalosUpdateCommand({}, text => { output += text; }, { currentVersion: "0.1.0", method: "git", source: "github",
    check: async () => update, install: async () => ({ ok: false, reason: "modified", changed: false }) }), 1);
  assert.doesNotMatch(output, /Installata/);
  assert.match(output, /▲  Il repository di Talos contiene modifiche locali/);
});

test("the in-session reminder stays on the welcome screen and expires once work starts", () => {
  setLanguage("it");
  const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
  const reminder = { tone: "info" as const, title: "Aggiornamento disponibile", message: "Talos 0.1.0 → 0.2.0", hint: "Scrivi ! talos update" };
  const lines = updateReminderLines(reminder, 30, theme);
  assert.equal(lines.length, 2);
  for (const line of lines) assert.ok(terminalWidth(line) <= 29);
  assert.match(plainText(updateReminderLines(reminder, 120, theme)[0]!), /↑ Aggiornamento disponibile · Talos 0\.1\.0 → 0\.2\.0/);
  const slot = new UpdateReminderSlot();
  assert.deepEqual(slot.lines(80, theme, 0, true), []);
  slot.show(reminder, 1_000, 500);
  assert.equal(slot.lines(80, theme, 5_000, true).length, 2);
  assert.equal(slot.lines(80, theme, 1_200, false).length, 2);
  assert.deepEqual(slot.lines(80, theme, 1_600, false), []);
  assert.deepEqual(slot.lines(80, theme, 1_700, true), []);
});
