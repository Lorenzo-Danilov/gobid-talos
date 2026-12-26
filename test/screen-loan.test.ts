import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { withCommandFeedback } from "../src/tui/command-feedback.js";
import { withDialog, withScreenLoan } from "../src/tui/screen-loan.js";

test("una domanda aspetta l'editor anche se il comando vede lo schermo attraverso un involucro", async () => {
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {} });
  const steps: string[] = [];
  let close = (): void => {};
  const closed = new Promise<void>(resolve => { close = resolve; });
  const editor = withCommandFeedback(input, ctl => withScreenLoan(ctl, new AbortController().signal, async () => { steps.push("editor"); await closed; steps.push("chiuso"); }), async () => {});
  await new Promise(resolve => setTimeout(resolve, 10));
  const question = withDialog(input, undefined, async () => { steps.push("domanda"); });
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.deepEqual(steps, ["editor"]);
  close();
  await Promise.all([editor, question]);
  assert.deepEqual(steps, ["editor", "chiuso", "domanda"]);
});
