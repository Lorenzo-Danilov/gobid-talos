import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { registerTeam, updateTeamMember, forgetTeam } from "../src/gobidgroup/team-session.js";
import { readTeamHandoff } from "../src/gobidgroup/team-handoff.js";
import { teamReportTool } from "../src/tools/team-tools.js";
import { outputPageTool } from "../src/tools/builtin.js";
import { ToolOutputStore } from "../src/core/tool-result-store.js";
import { FileCoordinationHub, fileActor } from "../src/core/file-coordination.js";
import { workspaceLeaseDirectory } from "../src/core/file-lease-store.js";
import type { ToolContext, ToolHandlerOutput } from "../src/core/types.js";

test("team results preserve task identity and artifacts across runtime loss and scope collisions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-handoff-"));
  const teamId = "team-artifacts", sessionId = "owner-artifacts";
  const own = ToolOutputStore.open(dir, sessionId);
  own.put("own", "own artifact", "OWN-CONTENT");
  const source = ToolOutputStore.open(dir, teamId);
  const entry = source.put("worker", "validation", "WORKER-OUTPUT with full evidence")!;
  let finish!: (value: string) => void;
  const work = new Promise<string>((done) => { finish = done; });
  registerTeam({ id: teamId, sessionDir: dir, sessionId, at: Date.now(), work,
    members: [{ slug: "api", role: "developer", mandate: "implement API", tasks: ["project/api"] }] });
  const first = readTeamHandoff(dir, sessionId)!;
  updateTeamMember(teamId, "api", { status: "completed", summary: "API verified", artifacts: [{
    id: entry.id, scope: teamId, name: entry.name, sha256: entry.sha256!, chars: entry.chars,
  }] });
  assert.ok(readTeamHandoff(dir, sessionId)!.revision > first.revision);
  finish("API verified");
  await work;
  await Promise.resolve();
  forgetTeam(sessionId, teamId);
  const ctx: ToolContext = { cwd: dir, sessionDir: dir, sessionId, signal: new AbortController().signal, confirm: async () => true };
  const report = await teamReportTool.handler({}, ctx) as ToolHandlerOutput;
  assert.equal(report.structuredContent?.["runtime"], "offline");
  assert.equal(report.structuredContent?.["done"], true);
  assert.match(report.output!, /output_page id="tr1" scope="team-artifacts"/);
  assert.deepEqual(readTeamHandoff(dir, sessionId)!.members[0]!.tasks, ["project/api"]);
  const fetched = await outputPageTool.handler({ id: entry.id, scope: teamId }, ctx) as ToolHandlerOutput;
  assert.match(fetched.output!, /WORKER-OUTPUT/);
  assert.doesNotMatch(fetched.output!, /OWN-CONTENT/);
  const imported = fetched._meta?.["talosArtifact"] as { id: string };
  assert.notEqual(imported.id, entry.id);
  assert.equal(own.text(imported.id), source.text(entry.id));
  const denied = await outputPageTool.handler({ id: entry.id, scope: "unrelated-session" }, ctx) as ToolHandlerOutput;
  assert.equal(denied.isError, true);
});

test("an interrupted checkpoint never claims that an absent team is still working", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-interrupted-team-"));
  registerTeam({ id: "interrupted", sessionDir: dir, sessionId: "parent", at: Date.now(),
    members: [{ slug: "api", role: "developer", mandate: "API" }], work: new Promise(() => {}) });
  forgetTeam("parent", "interrupted");
  const report = await teamReportTool.handler({}, { cwd: dir, sessionDir: dir, sessionId: "parent",
    signal: new AbortController().signal, confirm: async () => true }) as ToolHandlerOutput;
  assert.equal(report.structuredContent?.["done"], false);
  assert.equal(report.structuredContent?.["runtime"], "offline");
  assert.match(report.output!, /incarichi incompleti vanno ripresi/);
});

test("write leases block a second process while the owner lives, and recover after its death", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-process-lease-"));
  const script = join(cwd, "lease-owner.ts");
  const moduleUrl = pathToFileURL(resolve("src/core/file-coordination.ts")).href;
  writeFileSync(script, `import { FileCoordinationHub, fileActor } from ${JSON.stringify(moduleUrl)};
const result = new FileCoordinationHub(process.argv[2]).acquire('shared.ts', fileActor('same-id', 'Child owner', 'agent'));
console.log(JSON.stringify(result));
setInterval(() => {}, 1000);
`);
  const child = spawn(process.execPath, [script, cwd], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const ready = await Promise.race([
    once(child.stdout!, "data").then(([chunk]) => JSON.parse(String(chunk))),
    once(child, "exit").then(() => { throw new Error("lease owner exited before acquiring"); }),
  ]) as { ok: boolean };
  assert.equal(ready.ok, true);
  const indexPath = join(workspaceLeaseDirectory(cwd), "leases.json");
  const records = JSON.parse(readFileSync(indexPath, "utf8"));
  for (const value of Object.values(records) as { at: number }[]) value.at = 1;
  writeFileSync(indexPath, JSON.stringify(records));
  const hub = new FileCoordinationHub(cwd);
  const actor = fileActor("same-id", "Parent owner", "agent");
  assert.equal(hub.acquire("shared.ts", actor).ok, false, "same actor id and old timestamp must not steal a live lease");
  assert.match(hub.list("shared.ts")[0]!.actor.label, /Child/);
  const exited = once(child, "exit");
  child.kill();
  await exited;
  const acquired = hub.acquire("shared.ts", actor);
  assert.equal(acquired.ok, true);
  if (!acquired.ok) return;
  assert.deepEqual(hub.validate(acquired.lease), []);
  const other = new FileCoordinationHub(cwd);
  other.release({ ...acquired.lease, id: "forged-lease" });
  assert.equal(other.acquire("shared.ts", actor).ok, false);
  hub.release(acquired.lease);
  const next = other.acquire("shared.ts", actor);
  assert.equal(next.ok, true);
  if (next.ok) other.release(next.lease);
});
