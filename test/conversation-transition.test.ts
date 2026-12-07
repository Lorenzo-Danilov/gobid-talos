import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { changeConversation } from "../src/core/conversation-transition.js";

test("conversation switches await old observers, serialize writes and never end a missing resume", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-transition-")), lifetime = new AbortController();
  const harness = await bootstrap({ cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"),
    TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0" } });
  t.after(() => { lifetime.abort(); harness.dispose(); rmSync(cwd, { recursive: true, force: true }); });
  const first = harness.session; first.append({ role: "user", content: [{ type: "text", text: "saved" }] });
  const seen: Record<string, unknown>[] = []; let nested = false;
  harness.tools.middleware.register("session.end", async (event, next) => {
    seen.push({ ...event, current: harness.session.id });
    await assert.rejects(changeConversation(harness, { fresh: true }, lifetime.signal), /lifecycle attivo/); nested = true;
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(harness.session.id, event.sessionId);
    return next(event);
  }, { plugin: "observer", signal: lifetime.signal });
  harness.tools.middleware.register("session.start", (event, next) => { seen.push({ started: event.sessionId }); return next(event); },
    { plugin: "observer", signal: lifetime.signal });
  await assert.rejects(changeConversation(harness, { id: "missing" }, lifetime.signal), /non trovata/);
  assert.deepEqual(seen, []); assert.equal(harness.session.id, first.id);
  const fresh = await changeConversation(harness, { fresh: true }, lifetime.signal);
  assert.ok(nested); assert.notEqual(fresh.id, first.id);
  assert.deepEqual(seen[0], { reason: "clear", sessionId: first.id, resume: { id: first.id }, current: first.id });
  assert.deepEqual(seen[1], { started: fresh.id });
  await changeConversation(harness, { id: first.id }, lifetime.signal);
  assert.equal(harness.session.history().length, 1);
  assert.deepEqual(seen[2], { reason: "resume", sessionId: fresh.id, resume: { id: fresh.id }, current: fresh.id });
  assert.deepEqual(seen[3], { started: first.id });
  await changeConversation(harness, { id: first.id }, lifetime.signal); assert.equal(seen.length, 4);
  lifetime.abort(); await assert.rejects(changeConversation(harness, { fresh: true }, lifetime.signal)); assert.equal(harness.session.id, first.id);
});
