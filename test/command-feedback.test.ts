import { test } from "node:test";
import assert from "node:assert/strict";
import { plainText } from "../src/tui/terminal-text.js";
import { withCommandFeedback } from "../src/tui/command-feedback.js";
import { makeSink, type InputControl } from "../src/tui/repl.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { BottomInput } from "../src/tui/bottom-input.js";

const theme = new Proxy({}, { get: () => (text: string) => text }) as TuiTheme;
function control() {
  const chat: string[] = [], notices: string[] = [], panels: readonly string[][] = [];
  const ctl = { write: (s: string) => chat.push(s), logLength: () => chat.length,
    setStatus: (s: string | null) => { if (s) notices.push(s); },
    setRoomStatus: (s: string | null) => { if (s) notices.push(s); },
  };
  return { ctl, chat, notices, panels: panels as string[][] };
}

test("commands show temporary feedback and panels without a single chat write", async () => {
  const { ctl, chat, notices, panels } = control();
  await withCommandFeedback(ctl, async c => { c.write("Changed\n"); }, async lines => { panels.push([...lines]); });
  await withCommandFeedback(ctl, async c => { c.write("Configuration\n"); c.write("One\nTwo\n");
    assert.equal(c.logLength(), -1); }, async lines => { panels.push([...lines]); });
  assert.deepEqual(chat, []); assert.deepEqual(notices, ["Changed"]);
  assert.deepEqual(panels, [["Configuration", "One", "Two"]]);
});

test("nested command errors stay temporary; only explicit conversation replay can bypass the sink", async () => {
  const { ctl, chat, notices, panels } = control();
  await assert.rejects(withCommandFeedback(ctl, async c => {
    await withCommandFeedback(c, async nested => { throw new Error("configuration failed"); }, async rows => { panels.push([...rows]); });
  }, async rows => { panels.push([...rows]); }), /configuration failed/);
  assert.deepEqual(chat, []); assert.ok(notices.some(n => n.includes("configuration failed")));
  await withCommandFeedback(ctl, async c => withCommandFeedback(c, async nested => {
    (nested as InputControl).writeConversation!("User and assistant history");
  }, async () => {}), async () => {});
  assert.deepEqual(chat, ["User and assistant history"]);
});

test("agent status and raw errors never pollute conversation; compaction and a failed answer leave one short line", () => {
  const { ctl, chat, notices } = control();
  const sink = makeSink(theme, () => 90, process.cwd(), {}, new Proxy(ctl, {
    get(target, prop) { return Reflect.get(target, prop) ?? (() => {}); },
  }) as unknown as InputControl);
  sink({ type: "status", label: "Working" });
  sink({ type: "compacted", tokensBefore: 1000, tokensAfter: 500 });
  sink({ type: "error", message: "Provider unavailable" });
  assert.equal(chat.length, 3);
  assert.match(plainText(chat[1]!), /^ ─+\n$/);
  assert.match(chat[2]!, /^\n × (Risposta interrotta|Response interrupted)\n$/);
  assert.doesNotMatch(chat.join(""), /Provider unavailable/);
  assert.match(chat[0]!, /(chat riassunta|chat summarized)[^\n]*\n[^\n]*1[.,]?000.*500/);
  assert.ok(notices.some(n => n.includes("Provider unavailable")));
  sink({ type: "text", delta: "Useful answer" }); sink({ type: "done" });
  assert.ok(chat.join("").includes("Useful answer"));
});

test("the warning before a limit stays in the conversation", () => {
  const { ctl, chat } = control();
  const sink = makeSink(theme, () => 90, process.cwd(), {}, new Proxy(ctl, { get(target, prop) { return Reflect.get(target, prop) ?? (() => {}); } }) as unknown as InputControl);
  sink({ type: "budget_warning", kind: "costUsd", threshold: 70, used: 3.6, limit: 5 });
  assert.match(chat.join(""), /72%.*3\.6.*5/);
});

test("opening and closing help-like overlays leaves the native chat unchanged", () => {
  const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {} });
  const probe = ui as unknown as { active: boolean; render(): void };
  probe.active = true; probe.render = () => {};
  ui.write("Conversation\n"); const before = ui.logLength();
  ui.setOverlay(["Commands", "/model", "/help"]); ui.setOverlay(null);
  ui.setRoomStatus("Changed effort", "done"); ui.setRoomStatus(null);
  assert.equal(ui.logLength(), before);
});

test("user interruption and session limits are chat warnings, not failed status panels", () => {
  for (const message of ["interrotto", "Interrupted", "Richiesta interrotta"]) {
    const { ctl, chat, notices } = control();
    const states: unknown[] = [];
    const sink = makeSink(theme, () => 64, process.cwd(), {}, new Proxy({ ...ctl,
      handlesInterruptionNotice: false,
      setRoomStatus: (_label: unknown, state: unknown) => states.push(state),
    }, { get(target, prop) { return Reflect.get(target, prop) ?? (() => {}); } }) as unknown as InputControl);
    sink({ type: "error", message });
    const output = chat.join("");
    assert.match(output, /Interrotto|Interrupted/);
    assert.doesNotMatch(output, /Error:|Errore:|Ctrl\+R/);
    assert.ok(!states.includes("failed"));
    assert.deepEqual(notices, []);
    chat.length = 0;
    sink({ type: "status", label: "Limite sessione di 5 ore raggiunto · reset alle 19:10 (Europe/Rome) · riprendo automaticamente al reset · Esc per annullare" });
    assert.match(chat.join(""), /19:10/);
    assert.match(chat.join(""), /[Ee]sc/);
    assert.ok(!states.includes("failed"));
  }
});
