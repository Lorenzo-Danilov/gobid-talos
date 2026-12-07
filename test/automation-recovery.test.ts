import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { ScheduledPrompts, startScheduledPrompts } from "../src/core/scheduled-prompts.js";
import { runtimeEvents } from "../src/core/runtime-events.js";

for (const phase of ["published", "claimed", "effect"] as const) test(`real process death after ${phase} preserves delivery state without implicit effect replay`, { timeout: 15000 }, t => {
  const root = mkdtempSync(join(tmpdir(), "schedule-crash-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, TALOS_CONFIG_DIR: join(root, "config") }, scheduler = new ScheduledPrompts(env), sessionId = "recovery-fixture";
  const now = Date.now() - 2000;
  scheduler.create(sessionId, { prompt: "Write one authorized marker", at: new Date(now + 1000).toISOString() }, now);
  const file = join(root, "crash.mjs"), marker = join(root, "effect.txt");
  writeFileSync(file, `import {startScheduledPrompts,ScheduledPrompts} from ${JSON.stringify(new URL("../src/core/scheduled-prompts.ts", import.meta.url).href)};
import {runtimeEvents} from ${JSON.stringify(new URL("../src/core/runtime-events.ts", import.meta.url).href)};
import {builtinTools} from ${JSON.stringify(new URL("../src/tools/builtin.ts", import.meta.url).href)};
startScheduledPrompts(process.env,()=>${JSON.stringify(sessionId)});
const timer=setInterval(async()=>{if(!runtimeEvents.has(${JSON.stringify(sessionId)}))return;clearInterval(timer);
if(${JSON.stringify(phase)}!=='published') { const items=runtimeEvents.drain(${JSON.stringify(sessionId)}); if(items.length!==1)process.exit(9); }
if(${JSON.stringify(phase)}==='effect') await builtinTools.find(tool=>tool.name==='write_file').handler({path:${JSON.stringify(marker)},content:'one effect'},{cwd:${JSON.stringify(root)},env:process.env,signal:new AbortController().signal,confirm:async()=>true});
process.exit(17);},10);`);
  const result = spawnSync(process.execPath, [file], { env, encoding: "utf8", timeout: 10000 });
  assert.equal(result.status, 17, result.stderr);
  const initial = new ScheduledPrompts(env).deliveries(sessionId)[0]!;
  assert.equal(initial.state, phase === "published" ? "queued" : "running");
  scheduler.recover(sessionId); const recovered = scheduler.deliveries(sessionId)[0]!;
  assert.equal(recovered.state, phase === "published" ? "queued" : "failed");
  scheduler.recover(sessionId); scheduler.tick(sessionId);
  assert.equal(scheduler.deliveries(sessionId).length, 1);
  assert.equal(existsSync(marker), phase === "effect");
  if (phase === "effect") { assert.equal(readFileSync(marker, "utf8"), "one effect"); assert.match(recovered.error ?? "", /effetti potrebbero/); }
  if (phase !== "published") {
    assert.throws(() => scheduler.retry(recovered.id, "different-session"));
    scheduler.retry(recovered.id, sessionId); assert.equal(scheduler.deliveries(sessionId)[0]?.state, "queued");
    assert.equal(scheduler.claim(recovered.id, sessionId, "new-owner"), true);
    scheduler.acknowledge(recovered.id, sessionId, true, initial.owner!.token);
    assert.equal(scheduler.deliveries(sessionId)[0]?.state, "running");
    scheduler.acknowledge(recovered.id, sessionId, true, "new-owner");
    assert.equal(new ScheduledPrompts(env).deliveries(sessionId)[0]?.state, "completed");
  }
});
test("two scheduler instances cannot execute the same delivery and release preserves uncertainty", () => {
  const root = mkdtempSync(join(tmpdir(), "schedule-claim-")), env = { ...process.env, TALOS_CONFIG_DIR: root }, scheduler = new ScheduledPrompts(env), owner = "two-schedulers", now = Date.now() - 2000;
  scheduler.create(owner, { prompt: "Check once", at: new Date(now + 1000).toISOString() }, now); scheduler.tick(owner);
  const delivery = scheduler.deliveries(owner)[0]!, stopA = startScheduledPrompts(env, () => owner), stopB = startScheduledPrompts(env, () => owner);
  try {
    runtimeEvents.publish(owner, "scheduled_prompt", {}, delivery.id);
    assert.equal(runtimeEvents.drain(owner).length, 1);
    scheduler.recover(owner); assert.equal(scheduler.deliveries(owner)[0]?.state, "running");
    assert.equal(scheduler.claim(delivery.id, owner, "another-owner"), false);
    stopA(); assert.equal(scheduler.deliveries(owner)[0]?.state, "failed");
    runtimeEvents.settle(owner, true); assert.equal(scheduler.deliveries(owner)[0]?.state, "failed");
  } finally { stopA(); stopB(); runtimeEvents.settle(owner, false); rmSync(root, { recursive: true, force: true }); }
});
