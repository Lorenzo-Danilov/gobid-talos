import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { bindCommandHook } from "../src/hooks/bind.js";
import { normalizeHookSpec } from "../src/hooks/spec.js";
import { hookOutcome } from "../src/hooks/output.js";

test("SessionStart titles follow rename semantics and apply only to startup, resume and fork", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "hook-title-")), host = new ExtensionHost(new ToolRegistry(), cwd), names: string[] = [];
  host.bind({ setSessionName: name => names.push(name) });
  const hook = normalizeHookSpec({ command: process.execPath, args: ["-e", `console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'SessionStart',sessionTitle:'Reviewed session'}}))`] }, "SessionStart");
  await host.setBundle("title", api => bindCommandHook(api, hook, { cwd, root: cwd, data: cwd, env: {}, options: {}, signal: new AbortController().signal, context: () => ({}) }));
  for (const reason of ["startup", "resume", "fork", "clear"]) await host.emit("session_start", { reason });
  assert.deepEqual(names, ["Reviewed session", "Reviewed session", "Reviewed session"]);
});
test("UserPromptSubmit applies a top-level title without injecting it into model context", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "hook-submit-title-")), host = new ExtensionHost(new ToolRegistry(), cwd), names: string[] = [];
  host.bind({ setSessionName: name => names.push(name) });
  const hook = normalizeHookSpec({ command: process.execPath, args: ["-e", `console.log(JSON.stringify({sessionTitle:'Request title'}))`] }, "UserPromptSubmit");
  await host.setBundle("title", api => bindCommandHook(api, hook, { cwd, root: cwd, data: cwd, env: {}, options: {}, signal: new AbortController().signal, context: () => ({}) }));
  const result = await host.emit("user_prompt_inspect", { input: "Request", signal: new AbortController().signal });
  assert.deepEqual(names, ["Request title"]); assert.equal(result[0]?.systemAppend, undefined);
  assert.throws(() => hookOutcome({ sessionTitle: "Wrong event" }, "PreToolUse"), /sessionTitle/);
  assert.throws(() => hookOutcome({ sessionTitle: "\u001b[31mUnsafe" }, "UserPromptSubmit"), /sessionTitle/);
});

test("scoped hook titles rename only the worker session and persist on disk", async () => {
  const { Session } = await import("../src/core/session.js");
  const { scopedHookHost } = await import("../src/hooks/scoped.js");
  const cwd = mkdtempSync(join(tmpdir(), "scoped-title-")), parent = Session.create(cwd), worker = Session.create(cwd);
  parent.setName("Parent title");
  const signal = new AbortController().signal, hook = normalizeHookSpec({ command: process.execPath, args: ["-e", `console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'SessionStart',sessionTitle:'Worker title'}}))`] }, "SessionStart");
  const scope = await scopedHookHost(undefined, [{ hook, options: { cwd, root: cwd, data: cwd, env: {}, options: {}, signal, context: () => ({}) } }], signal, { session_id: worker.id }, cwd, { setSessionName: name => worker.setName(name) });
  try { await scope.host.emit("session_initialize", { signal }); }
  finally { scope.close(); }
  assert.equal(parent.name, "Parent title"); assert.equal(worker.name, "Worker title"); assert.equal(Session.load(cwd, worker.id).name, "Worker title");
});

test("worker SessionStart effects replace the inherited parent callback", async t => {
  const { scopedHookHost } = await import("../src/hooks/scoped.js");
  const { SessionStartEffects } = await import("../src/hooks/session-start.js");
  const { runtimeEvents } = await import("../src/core/runtime-events.js");
  const { rmSync } = await import("node:fs");
  const cwd = mkdtempSync(join(tmpdir(), "scoped-effects-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const signal = new AbortController().signal;
  let parentCalls = 0, reloads = 0;
  const hook = normalizeHookSpec({ command: process.execPath, args: ["-e", `console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'SessionStart',reloadSkills:true,initialUserMessage:'Worker context'}}))`] }, "SessionStart");
  let scope: Awaited<ReturnType<typeof scopedHookHost>>;
  const effects = new SessionStartEffects({ cwd: () => cwd, roots: () => [], session: () => "isolated-worker", empty: () => true,
    reloadSkills: () => { reloads++; }, host: { hasHandlers: event => scope.host.hasHandlers(event), emit: (event, payload) => scope.host.emit(event, payload) } });
  scope = await scopedHookHost(undefined, [{ hook, options: { cwd, root: cwd, data: cwd, env: {}, options: {}, signal,
    context: () => ({ session_id: "parent" }), onSessionStart: async () => { parentCalls++; throw new Error("Parent callback leaked"); } } }],
    signal, { session_id: "isolated-worker" }, cwd, { onSessionStart: (result, context, bound) => effects.apply(result, context, bound) });
  t.after(() => { effects.close(); scope.close(); runtimeEvents.drain("isolated-worker"); });
  await scope.host.emit("session_initialize", { signal });
  await scope.host.emit("session_initialize", { signal });
  assert.equal(parentCalls, 0);
  assert.equal(reloads, 1);
  const events = runtimeEvents.drain("isolated-worker");
  assert.equal(events.length, 1);
  assert.equal(events[0]?.source, "hook");
  assert.equal((events[0]?.data as Record<string, unknown>).initialUserMessage, "Worker context");
});
