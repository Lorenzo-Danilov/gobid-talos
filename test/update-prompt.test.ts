import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { handleTalosUpdate, promptForUpdate, updatePromptText } from "../src/tui/update-prompt.js";
import { setLanguage } from "../src/tui/i18n.js";

const update = { currentVersion: "0.1.0", version: "0.2.0", tag: "v0.2.0" };

test("the update prompt shows the version arrow and both actions in the selected language", () => {
  setLanguage("it");
  assert.match(updatePromptText(update), /0\.1\.0 → 0\.2\.0/);
  assert.match(updatePromptText(update), /Salta per ora/);
  assert.match(updatePromptText(update), /Aggiorna subito/);
  setLanguage("en");
  assert.match(updatePromptText(update), /Skip for now/);
  assert.match(updatePromptText(update), /Update now/);
  setLanguage("it");
});

test("Enter skips; choosing update requires 2; invalid answers and EOF are handled", async () => {
  for (const [answer, expected] of [["\n", "skip"], ["1\n", "skip"], ["2\n", "update"], ["9\n2\n", "update"]]) {
    const input = new PassThrough();
    const output = new PassThrough();
    output.resume();
    const pending = promptForUpdate(update, input, output);
    input.write(answer!);
    assert.equal(await pending, expected);
    input.destroy(); output.destroy();
  }
  const input = new PassThrough();
  const output = new PassThrough();
  output.resume();
  const pending = promptForUpdate(update, input, output);
  input.end();
  assert.equal(await pending, "cancel");
  output.destroy();
});

test("skip is temporary and never installs or restarts; cancelling exits", async () => {
  let prompts = 0;
  const hooks = {
    prompt: async () => { prompts++; return "skip" as const; },
    install: async () => { throw new Error("must not install"); },
    restart: async () => { throw new Error("must not restart"); },
    write: () => {},
  };
  assert.equal(await handleTalosUpdate(update, hooks), null);
  assert.equal(await handleTalosUpdate(update, hooks), null);
  assert.equal(prompts, 2);
  assert.equal(await handleTalosUpdate(update, { ...hooks, prompt: async () => "cancel" }), 130);
});

test("successful update installs the selected version before restarting and preserves the child exit code", async () => {
  const events: string[] = [];
  const result = await handleTalosUpdate(update, {
    prompt: async () => "update",
    install: async selected => { assert.deepEqual(selected, update); events.push("install"); return { ok: true }; },
    restart: async () => { events.push("restart"); return 42; },
    write: () => {},
  });
  assert.deepEqual(events, ["install", "restart"]);
  assert.equal(result, 42);
});

test("failed updates never claim success or restart; incomplete builds stop before session startup", async () => {
  for (const changed of [false, true]) {
    let output = "";
    const result = await handleTalosUpdate(update, {
      prompt: async () => "update",
      install: async () => ({ ok: false, reason: changed ? "build" : "modified", changed }),
      restart: async () => { throw new Error("must not restart"); },
      write: text => { output += text; },
    });
    assert.equal(result, changed ? 1 : null);
    assert.doesNotMatch(output, /Talos aggiornato a/);
    assert.match(output, changed ? /bun run install:cli/ : /modifiche locali/);
  }
});
