import { test } from "node:test";
import assert from "node:assert/strict";
import { runtimeFailure, runtimeFailureCard } from "../src/tui/runtime-failure-card.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { BottomInput } from "../src/tui/bottom-input.js";
const message = "Error: Risposta Anthropic incompleta: EOF prematuro dopo 177 caratteri; le chiamate incomplete sono state scartate.";

test("stream failures become compact actionable cards with technical detail kept out of the preview", () => {
  for (const width of [24, 40, 80]) {
    const rows = runtimeFailureCard(message, width, { allowResume: true });
    const text = plainText(rows.join("\n"));
    assert.doesNotMatch(text, /EOF|177|chiamate incomplete/);
    assert.ok(rows.some(row => row.includes("talos-error:resume")));
    assert.ok(rows.some(row => row.includes("talos-error:details")));
    for (const row of rows) assert.ok(terminalWidth(row) < width);
    assert.ok(rows.length <= 6);
  }
  assert.equal(runtimeFailure(message).resumable, true);
  assert.ok(!runtimeFailureCard(message, 80, { allowResume: false }).join("").includes("talos-error:resume"));
});

test("quota and login errors require their own recovery; busy providers allow an explicit retry", () => {
  assert.equal(runtimeFailure("Limite raggiunto. Quota esaurita").resumable, false);
  assert.equal(runtimeFailure("HTTP 401 authentication_error").resumable, false);
  assert.equal(runtimeFailure("HTTP 529 overloaded_error").resumable, true);
  const secret = "sk-proj-" + "a".repeat(40);
  assert.doesNotMatch(runtimeFailure("Unknown failure " + secret).detail, new RegExp(secret));
});

test("failed footer exposes resume only with an empty idle composer and keeps raw diagnostics intact", () => {
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { buffer: string; running: boolean; rows(): number;
    roomStatus: { label: string }; layout(): { lines: string[] } };
  probe.rows = () => 24;
  input.setRoomStatus(message, "failed");
  try {
    assert.ok(probe.layout().lines.join("").includes("talos-error:resume"));
    assert.equal(probe.roomStatus.label, message);
    probe.buffer = "draft";
    assert.ok(!probe.layout().lines.join("").includes("talos-error:resume"));
    assert.doesNotMatch(plainText(probe.layout().lines.join("\n")), /EOF prematuro|177/);
  } finally { input.setRoomStatus(null); input.setStatus(null); }
});

test("continue action requires an idle empty composer and preserves an existing draft", () => {
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {} });
  const sent: string[] = [];
  const probe = input as unknown as { active: boolean; running: boolean; buffer: string; render(): void;
    dispatch(text: string): void; linkButtons: unknown[]; handleMouse(button: number, x: number, y: number, press: boolean): void };
  probe.active = true; probe.render = () => {}; probe.dispatch = text => sent.push(text);
  probe.linkButtons = [{ row: 1, start: 1, end: 20, href: "talos-error:resume" }];
  probe.handleMouse(0, 2, 1, true); assert.equal(sent.length, 1);
  probe.buffer = "keep my draft";
  probe.handleMouse(0, 2, 1, true); assert.equal(sent.length, 1); assert.equal(probe.buffer, "keep my draft");
  probe.buffer = ""; probe.running = true;
  probe.handleMouse(0, 2, 1, true); assert.equal(sent.length, 1);
  probe.active = false;
});
