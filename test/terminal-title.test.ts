import { test } from "node:test";
import assert from "node:assert/strict";
import { TerminalTitle, planProgress, terminalTitleEnabled, terminalTitleText } from "../src/tui/terminal-title.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { BottomInput } from "../src/tui/bottom-input.js";

const plan = (statuses: readonly string[]) => statuses.map((status, index) => ({ title: `Passo ${index + 1}`, status }));

function inLanguage(language: "it" | "en", run: () => void): void {
  const original = getLanguage();
  try { setLanguage(language); run(); } finally { setLanguage(original); }
}

test("home shows only Talos, a session shows only its name, never both", () => {
  assert.equal(terminalTitleText({ busy: false }), "Talos");
  assert.equal(terminalTitleText({ busy: false, name: "Correzioni lotti" }), "Correzioni lotti");
  assert.doesNotMatch(terminalTitleText({ busy: true, name: "Correzioni lotti" }), /Talos/);
});

test("while working the title is Working, the task progress when a list is active, and the session name, with no animation", () => {
  inLanguage("en", () => {
    assert.equal(terminalTitleText({ busy: true, name: "repo" }), "Working · repo");
    assert.equal(terminalTitleText({ busy: true }), "Working");
    const tasks = plan(["completed", "completed", "completed", "completed", "completed", "completed", "running", "pending", "pending"]);
    assert.deepEqual(planProgress(tasks), { position: 7, total: 9, current: "Passo 7" });
    assert.equal(terminalTitleText({ busy: true, name: "repo", tasks }), "Working · 7/9 · repo");
    assert.equal(planProgress(plan(["completed", "completed"])), null);
  });
  inLanguage("it", () => assert.equal(terminalTitleText({ busy: true, name: "repo" }), "Elaborazione · repo"));
});

test("while waiting for the user the title says so, keeping the task progress", () => {
  inLanguage("it", () => {
    assert.equal(terminalTitleText({ busy: true, waiting: true, name: "repo", tasks: plan(["completed", "running", "pending"]) }), "? In attesa di risposta · 2/3 · repo");
  });
});

test("title text cannot inject escape sequences and long names are shortened", () => {
  const text = terminalTitleText({ busy: false, name: "evil\x07\x1b]0;x\x1b\\" + "a".repeat(80) });
  assert.doesNotMatch(text, /[\x00-\x1f\x7f]/);
  assert.ok(text.length < 60);
});

test("the controller writes only on change, saves and restores the previous title, and can be disabled", () => {
  const writes: string[] = [];
  const title = new TerminalTitle(text => writes.push(text), true);
  title.update({ busy: false });
  title.update({ busy: false });
  title.update({ busy: true, name: "x" });
  title.restore();
  title.restore();
  assert.equal(writes.length, 3);
  assert.equal(writes[0], "\x1b[22;0t\x1b]0;Talos\x07");
  assert.equal(writes[2], "\x1b]0;\x07\x1b[23;0t");
  const off: string[] = [];
  const disabled = new TerminalTitle(text => off.push(text), false);
  disabled.update({ busy: true }); disabled.restore();
  assert.deepEqual(off, []);
  assert.equal(terminalTitleEnabled({}, true), true);
  assert.equal(terminalTitleEnabled({ TALOS_TERMINAL_TITLE: "0" }, true), false);
  assert.equal(terminalTitleEnabled({}, false), false);
});

test("spinner frames of the input never rewrite the title; only real state changes do", () => {
  inLanguage("en", () => {
    const writes: string[] = [];
    const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {}, titleContext: () => ({ name: "chat" }) });
    const probe = input as unknown as { active: boolean; running: boolean; frame: number; title: TerminalTitle; renderFrame(): void; render(): void };
    probe.active = true; probe.renderFrame = () => {};
    probe.title = new TerminalTitle(text => writes.push(text), true);
    probe.running = true;
    for (let frame = 0; frame < 20; frame++) { probe.frame = frame; probe.render(); }
    assert.deepEqual(writes, ["\x1b[22;0t\x1b]0;Working · chat\x07"]);
    void input.queueQuestion("Quale?", ["A"]);
    probe.render(); probe.render();
    assert.deepEqual(writes.slice(1), ["\x1b]0;? Waiting for your answer · chat\x07"]);
    probe.running = false;
  });
});
