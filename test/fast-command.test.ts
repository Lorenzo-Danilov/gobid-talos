import { test } from "node:test";
import assert from "node:assert/strict";
import { runFastCommand } from "../src/tui/fast-command.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";

test("fast always reports unavailable for the current model without enabling it", () => {
  const language = getLanguage(); setLanguage("en");
  try {
    for (const args of ["", "status", "on"]) {
      const notices: string[] = [], saves: boolean[] = [];
      runFastCommand(args, { model: "provider/model-a", supported: false, enabled: false,
        setEnabled: value => saves.push(value), notify: message => notices.push(message) });
      assert.deepEqual(saves, []); assert.equal(notices.length, 1);
      assert.match(notices[0]!, /unavailable.*provider\/model-a/);
    }
  } finally { setLanguage(language); }
});

test("fast on and off each persist and confirm the result for the selected model", () => {
  const language = getLanguage(); setLanguage("it");
  try {
    let enabled = false;
    const notices: string[] = [], saves: boolean[] = [];
    const invoke = (args: string, supported = true) => runFastCommand(args, { model: "provider/model-b", supported, enabled,
      setEnabled: value => { enabled = value; saves.push(value); }, notify: message => notices.push(message) });
    invoke("on"); assert.equal(enabled, true); assert.match(notices.at(-1)!, /Fast attivato.*provider\/model-b/);
    invoke("status"); assert.match(notices.at(-1)!, /attivato.*\/fast on \| off/);
    invoke("off"); assert.equal(enabled, false); assert.match(notices.at(-1)!, /Fast disattivato.*provider\/model-b/);
    invoke(""); assert.match(notices.at(-1)!, /disattivato.*\/fast on \| off/);
    assert.deepEqual(saves, [true, false]);
    invoke("off", false); assert.match(notices.at(-1)!, /disattivato.*non disponibile/);
    invoke("invalid"); assert.match(notices.at(-1)!, /Uso:/); assert.deepEqual(saves, [true, false, false]);
  } finally { setLanguage(language); }
});
