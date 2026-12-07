import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileCoordinationHub, fileActor, type FileCoordinationContext } from "../src/core/file-coordination.js";
import type { ToolContext, ToolHandlerOutput } from "../src/core/types.js";
import { editTool, fileActivityTool, readTool, writeTool } from "../src/tools/builtin.js";
import { acquireLockSync } from "../src/gobidgroup/file-lock.js";

test("edit waits for lease transactions without blocking input timers, including release", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-edit-responsive-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "file.txt"), "before");
  const leases = join(cwd, "leases");
  const hub = new FileCoordinationHub(cwd, undefined, leases);
  let ticks = 0;
  const heartbeat = setInterval(() => { ticks++; }, 5);
  t.after(() => clearInterval(heartbeat));
  const hold = () => {
    const release = acquireLockSync(join(leases, "leases.json"));
    const timer = setTimeout(release, 50);
    t.after(() => { clearTimeout(timer); release(); });
  };
  hold();
  let ticksAtConfirm = 0;
  const ctx = context(cwd, { hub, actor: fileActor("agent", "main", "main") }, async () => {
    ticksAtConfirm = ticks;
    hold();
    return true;
  });
  const result = await editTool.handler({ path: "file.txt", old_string: "before", new_string: "after" }, ctx);
  assert.match(output(result), /modificato:/);
  assert.ok(ticksAtConfirm > 0, "input timers run while acquiring the lease");
  assert.ok(ticks > ticksAtConfirm, "input timers run while releasing the lease");
  assert.equal(readFileSync(join(cwd, "file.txt"), "utf8"), "after");
  assert.equal(hub.list().length, 0);
});

test("cancelling an edit waiting for a lease leaves the file untouched", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-edit-cancel-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "file.txt"), "before");
  const leases = join(cwd, "leases");
  const hub = new FileCoordinationHub(cwd, undefined, leases);
  const release = acquireLockSync(join(leases, "leases.json"));
  t.after(release);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20);
  t.after(() => clearTimeout(timer));
  const ctx = { ...context(cwd, { hub, actor: fileActor("agent", "main", "main") }), signal: controller.signal };
  const result = await editTool.handler({ path: "file.txt", old_string: "before", new_string: "after" }, ctx);
  assert.equal(typeof result === "object" && result.isError, true);
  assert.equal(readFileSync(join(cwd, "file.txt"), "utf8"), "before");
});

function context(cwd: string, fileCoordination: FileCoordinationContext, confirm = async () => true): ToolContext {
  return {
    cwd,
    signal: new AbortController().signal,
    confirm,
    fileCoordination,
  };
}

function output(value: string | ToolHandlerOutput): string {
  return typeof value === "string" ? value : String(value.output ?? "");
}

test("una modifica umana dirty blocca write_file ed edit_file senza toccare il disco", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-file-coordination-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const target = join(cwd, "shared.ts");
  writeFileSync(target, "const value = 1;\n", "utf8");
  const hub = new FileCoordinationHub(cwd);
  const human = fileActor("human", "Lorenzo", "human");
  const agent = fileActor("agent", "Talos", "main");
  hub.replaceActorPresence(human, [{ path: target, mode: "editing" }]);
  const ctx = context(cwd, { hub, actor: agent });

  const write = await writeTool.handler({ path: target, content: "sovrascritto" }, ctx);
  assert.match(output(write), /conflitto file.*Lorenzo/i);
  assert.equal(typeof write === "object" && write.isError, true);

  const edit = await editTool.handler({ path: target, old_string: "1", new_string: "2" }, ctx);
  assert.match(output(edit), /conflitto file.*Lorenzo/i);
  assert.equal(readFileSync(target, "utf8"), "const value = 1;\n");
});

test("un conflitto iniziato durante la conferma viene rivalidato prima della scrittura", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-file-race-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const target = join(cwd, "race.txt");
  writeFileSync(target, "originale", "utf8");
  const hub = new FileCoordinationHub(cwd);
  const human = fileActor("human", "Editor umano", "human");
  const agent = fileActor("agent", "Main agent", "main");
  const ctx = context(cwd, { hub, actor: agent }, async () => {
    hub.replaceActorPresence(human, [{ path: target, mode: "editing" }]);
    return true;
  });

  const result = await writeTool.handler({ path: target, content: "nuovo" }, ctx);
  assert.match(output(result), /conflitto file sopraggiunto/i);
  assert.equal(readFileSync(target, "utf8"), "originale");
});

test("un editor esterno che salva durante la conferma non viene sovrascritto", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-file-external-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const target = join(cwd, "external.txt");
  writeFileSync(target, "versione iniziale", "utf8");
  const hub = new FileCoordinationHub(cwd);
  const ctx = context(cwd, { hub, actor: fileActor("agent", "Talos", "main") }, async () => {
    writeFileSync(target, "versione editor esterno piu lunga", "utf8");
    return true;
  });

  const result = await writeTool.handler({ path: target, content: "versione agente" }, ctx);
  assert.match(output(result), /contenuto sul disco e' cambiato/i);
  assert.equal(readFileSync(target, "utf8"), "versione editor esterno piu lunga");
});

test("le letture vedono chi modifica e file_activity espone il registro", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-file-observe-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const target = join(cwd, "observe.txt");
  writeFileSync(target, "contenuto", "utf8");
  const hub = new FileCoordinationHub(cwd);
  hub.replaceActorPresence(fileActor("human", "Lorenzo", "human"), [{ path: target, mode: "editing" }]);
  const ctx = context(cwd, { hub, actor: fileActor("agent", "Agente", "main") });

  assert.match(output(await readTool.handler({ path: target }, ctx)), /coordinamento file: Lorenzo/i);
  const activity = await fileActivityTool.handler({}, ctx);
  assert.match(output(activity), /editing\s+Lorenzo\s+human/i);
});
