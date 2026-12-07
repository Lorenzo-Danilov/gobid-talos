import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stdout } from "node:process";
import { bootstrap } from "../src/core/bootstrap.js";
import { Session } from "../src/core/session.js";
import { BottomInput, type BottomInputHandlers } from "../src/tui/bottom-input.js";
import { startRepl } from "../src/tui/repl.js";

test("REPL startup, new, clear, resume and tree replace the visible conversation", async () => {
  const root = mkdtempSync(join(tmpdir(), "talos-session-conversation-"));
  const dir = join(root, "sessions");
  const saved = Session.create(dir, "original");
  const first = saved.append({ role: "user", content: [{ type: "text", text: "ORIGINAL-PROMPT" }] });
  saved.append({ role: "assistant", content: [{ type: "text", text: "ORIGINAL-ANSWER" }] });
  const harness = await bootstrap({ cwd: root, sessionId: saved.id, env: {
    TALOS_CONFIG_DIR: join(root, "config"), TALOS_SESSION_DIR: dir, TALOS_NO_GLOBAL_CONFIG: "1",
    TALOS_NO_LOGIN: "1", TALOS_THEME: "gobidgroup-dark", TALOS_MODELS_DEV: "0",
    TALOS_NO_SKILLS: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_WORKSPACE_SESSIONS: "0", TALOS_COMPUTER_USE: "0",
  } });
  const supported = BottomInput.supported;
  const start = BottomInput.prototype.start;
  const write = stdout.write;
  let input: BottomInput | undefined;
  type Probe = { active: boolean; h: BottomInputHandlers; render(): void };
  BottomInput.supported = () => true;
  BottomInput.prototype.start = async function () {
    input = this;
    const probe = this as unknown as Probe;
    probe.active = true;
    probe.render = () => {};
    probe.h.onReady?.();
  };
  stdout.write = (() => true) as typeof stdout.write;
  try {
    await startRepl({ harness });
    assert.ok(input);
    const probe = input as unknown as Probe;
    const text = () => Array.from({ length: input!.logLength() }, (_, i) => input!.getLogLine(i)).join("\n");
    const command = (line: string) => probe.h.onSubmit(line, new AbortController().signal);
    assert.match(text(), /ORIGINAL-PROMPT/);
    assert.match(text(), /ORIGINAL-ANSWER/);
    for (const reset of ["/new", "/clear"]) {
      await command(reset);
      assert.notEqual(harness.session.id, saved.id);
      assert.equal(harness.session.history().length, 0);
      assert.doesNotMatch(text(), /ORIGINAL-PROMPT|ORIGINAL-ANSWER/);
      if (reset === "/clear") assert.equal(text(), "", "/clear leaves no operational message in the new conversation");
      assert.equal(Session.load(dir, saved.id).history().length, 2);
      await command(`/resume ${saved.id}`);
      assert.equal(harness.session.id, saved.id);
      assert.equal(text().match(/ORIGINAL-PROMPT/g)?.length, 1);
      assert.equal(text().match(/ORIGINAL-ANSWER/g)?.length, 1);
    }
    await command(`/resume ${saved.id}`);
    assert.equal(text().match(/ORIGINAL-PROMPT/g)?.length, 1);
    await command("/resume missing-session");
    assert.equal(harness.session.id, saved.id);
    assert.equal(text().match(/ORIGINAL-ANSWER/g)?.length, 1);
    await command(`/tree ${first.id}`);
    assert.match(text(), /ORIGINAL-PROMPT/);
    assert.doesNotMatch(text(), /ORIGINAL-ANSWER/);
  } finally {
    input?.setRoomStatus(null);
    input?.setStatus(null);
    if (input) (input as unknown as Probe).active = false;
    stdout.write = write;
    BottomInput.supported = supported;
    BottomInput.prototype.start = start;
    harness.dispose();
  }
});
