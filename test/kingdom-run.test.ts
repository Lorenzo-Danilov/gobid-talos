import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runKingdomForHost } from "../src/gobidgroup/kingdom-run.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { builtinTools } from "../src/tools/builtin.js";
import { buildConfig } from "../src/core/config.js";
import type { Harness } from "../src/core/bootstrap.js";
import type { AgentEvent, ModelTurn, Provider } from "../src/core/types.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";
import { kingdomLive } from "../src/gobidgroup/kingdom-live.js";

function fakeProvider(): Provider {
  return {
    id: "fake",
    models: ["m"],
    async complete(): Promise<ModelTurn> {
      return { text: "castello concluso", toolCalls: [], stopReason: "end" };
    },
  };
}

function fakeHarness(dir: string): Harness {
  const providers = new ProviderRegistry();
  providers.register(fakeProvider());
  const tools = new ToolRegistry();
  for (const t of builtinTools) tools.register(t);
  const env = { ...process.env, HOME: dir, TALOS_CONFIG_DIR: join(dir, "config"), TALOS_NO_GLOBAL_CONFIG: "1" };
  const config = buildConfig({ cwd: dir, model: "fake/m", env });
  return { providers, tools, config, env, session: { id: "s-host" } } as unknown as Harness;
}

function kingdomEvents(events: readonly AgentEvent[]) {
  return events.filter((e): e is Extract<AgentEvent, { type: "kingdom" }> => e.type === "kingdom");
}

test("retained agents keep their MCP alive for follow-up messages and close it only on release", async () => {
  const dir = mkdtempSync(join(tmpdir(), "worker-retain-")), server = join(dir, "server.mjs"), harness = fakeHarness(dir), starts = join(dir, "starts.txt");
  writeFileSync(server, `import{createInterface}from'node:readline';createInterface({input:process.stdin}).on('line',l=>{const m=JSON.parse(l);if(m.id===undefined)return;const result=m.method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{}}}:m.method==='tools/list'?{tools:[{name:'ping',inputSchema:{type:'object'}}]}:{content:[{type:'text',text:'MCP still alive'}]};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n')});`);
  let calls = 0;
  harness.providers.register({ id: "fake", models: ["m"], complete: async () => {
    calls++;
    return calls === 2 ? { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "followup", name: "mcp__private__ping", input: {} }] }
      : { text: calls === 1 ? "Initial done" : "Follow-up done", stopReason: "end", toolCalls: [] };
  } });
  const controller = new AbortController(), events: AgentEvent[] = [];
  try {
    await runKingdomForHost({ harness, castles: [{ slug: "retained", goal: "Wait for follow-up", hooks: [{ event: "SessionStart", matcher: "", type: "command", command: process.execPath, args: ["-e", `require('node:fs').appendFileSync(${JSON.stringify(starts)},'start\\n')`], timeout: 5 }], mcpServers: { private: { command: process.execPath, args: [server] } } }],
      retainSessions: true, signal: controller.signal, sink: event => events.push(event), confirm: async () => true,
      env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_KINGDOM_WORKTREE: "0" } });
    const opened = kingdomEvents(events).find(event => event.phase === "session" && event.state === "idle");
    assert.ok(opened && opened.phase === "session");
    const tools = kingdomLive.contextSource(opened.kingdomId, "retained")!.tools;
    assert.ok(tools.get("mcp__private__ping"));
    assert.equal(kingdomLive.deliver(opened.kingdomId, "retained", "Check MCP again", undefined, undefined, true).ok, true);
    const deadline = Date.now() + 3000;
    while ((calls < 3 || kingdomLive.has(opened.kingdomId, "retained")) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.match(JSON.stringify(kingdomLive.contextSource(opened.kingdomId, "retained")!.session.history()), /MCP still alive/);
    assert.equal(readFileSync(starts, "utf8").split("start").length - 1, 1);
    controller.abort();
    assert.equal(tools.get("mcp__private__ping"), undefined);
    assert.equal(kingdomLive.reachable(opened.kingdomId, "retained"), false);
  } finally { controller.abort(); }
});

test("kingdom-run: l'host riceve apertura, vassalli e chiusura come eventi", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-krun-"));
  const events: AgentEvent[] = [];
  const harness = fakeHarness(dir);
  GobidGroupPlanStore.open(harness.config.sessionDir, harness.session.id).setCastle("backend", "Backend", ["Implementa", "Verifica"]);
  let calls = 0;
  harness.providers.register({ id: "fake", models: ["m"], async complete() {
    if (calls++ > 0) return { text: "castello concluso", toolCalls: [], stopReason: "end" };
    return { text: "", stopReason: "tool_use", toolCalls: ["T01", "T02"].map((task) => ({
      type: "tool_call" as const, id: task, name: "gobidgroup_mark",
      input: { castle: "backend", task, evidence: "src/api.ts verificato; bun test passed" },
    })) };
  } });
  const text = await runKingdomForHost({
    harness,
    castles: [
      { slug: "alfa", goal: "fai alfa", castle: "backend", tasks: ["T01", "T02"] },
      { slug: "beta", goal: "fai beta", after: ["alfa"] },
    ],
    signal: new AbortController().signal,
    sink: (e) => {
      events.push(e);
      if (e.type === "kingdom" && e.phase === "session") {
        assert.equal(kingdomLive.has(e.kingdomId, e.slug), e.state === "spawned",
          "session visibility must follow the real worker lifetime");
      }
    },
    confirm: async () => true,
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_KINGDOM_WORKTREE: "0" } as NodeJS.ProcessEnv,
  });

  const ks = kingdomEvents(events);
  const start = ks.find((e) => e.phase === "start");
  assert.ok(start && start.phase === "start");
  assert.equal(start.castles.length, 2);
  assert.equal(start.castles[0]!.castle, "backend");
  assert.deepEqual(start.castles[0]!.tasks, ["T01", "T02"]);
  assert.deepEqual([...start.castles[1]!.after], ["alfa"], "le dipendenze sono gli archi del grafo");
  assert.equal(start.worktree, false);
  const assignments = ks.filter((e) => e.phase === "message" && e.kind === "assignment");
  assert.equal(assignments.length, 2);
  assert.match(assignments[0]!.phase === "message" ? assignments[0]!.text : "", /Task assegnato/);
  assert.equal(assignments[0]!.phase === "message" ? assignments[0]!.workstreamId : "", "backend");
  assert.equal(assignments[0]!.phase === "message" ? assignments[0]!.taskRef : "", "T01");

  const perSlug = (slug: string) => ks.filter((e) => e.phase === "vassal" && e.slug === slug);
  for (const slug of ["alfa", "beta"]) {
    const states = perSlug(slug).map((e) => (e.phase === "vassal" ? e.state : ""));
    assert.ok(states.includes("start"), `${slug} deve annunciarsi`);
    assert.ok(states.includes("done") || states.includes("error"), `${slug} deve chiudersi`);
    const sessions = ks.filter((e): e is Extract<AgentEvent, { type: "kingdom"; phase: "session" }> => e.phase === "session" && e.slug === slug);
    assert.deepEqual(sessions.map(e => e.state), ["spawned", "despawned"]);
    assert.ok(sessions[0]!.sessionId);
    assert.equal(sessions[0]!.sessionId, sessions[1]!.sessionId);
    assert.ok(sessions[1]!.at >= sessions[0]!.at);
  }

  const end = ks.find((e) => e.phase === "end");
  assert.ok(end && end.phase === "end");
  assert.equal(end.reports.length, 2);
  assert.equal(ks.filter((e) => e.phase === "message" && e.kind === "result").length, 2);
  assert.match(text, /ESECUZIONE ATTIVITA CONCLUSA/);
  assert.match(text, /\[alfa\]/);
});

test("kingdom-run: due swarm nella stessa conversazione hanno generazioni distinte", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-krun-epoch-"));
  const harness = fakeHarness(dir);
  const ids: string[] = [];
  for (let index = 0; index < 2; index += 1) {
    await runKingdomForHost({
      harness,
      castles: [{ slug: `agent-${index}`, goal: "task" }],
      signal: new AbortController().signal,
      sink: (event) => {
        if (event.type === "kingdom" && event.phase === "start") ids.push(event.kingdomId);
      },
      confirm: async () => true,
      env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_KINGDOM_WORKTREE: "0" } as NodeJS.ProcessEnv,
    });
  }
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
});

test("kingdom-run: le attivita' del vassallo arrivano etichettate, non grezze", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-krun-"));
  const events: AgentEvent[] = [];
  let call = 0;
  const providers = new ProviderRegistry();
  providers.register({
    id: "fake",
    models: ["m"],
    async complete(): Promise<ModelTurn> {
      call += 1;
      if (call === 1) {
        return {
          text: "",
          toolCalls: [{ type: "tool_call", id: "t1", name: "list_dir", input: { path: "src" } }],
          stopReason: "tool_use",
        };
      }
      return { text: "fatto", toolCalls: [], stopReason: "end" };
    },
  });
  const tools = new ToolRegistry();
  for (const t of builtinTools) tools.register(t);
  const harness = {
    providers,
    tools,
    config: buildConfig({ cwd: dir, model: "fake/m", env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv }),
    session: { id: "s-host2" },
  } as unknown as Harness;

  await runKingdomForHost({
    harness,
    castles: [{ slug: "solo", goal: "guarda src" }],
    signal: new AbortController().signal,
    sink: (e) => events.push(e),
    confirm: async () => true,
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_KINGDOM_WORKTREE: "0" } as NodeJS.ProcessEnv,
  });

  const labels = kingdomEvents(events)
    .filter((e) => e.phase === "vassal" && e.state === "active")
    .map((e) => (e.phase === "vassal" ? e.label ?? "" : ""));
  assert.ok(labels.some((l) => l.startsWith("list_dir(")), `atteso un label del tool, visti: ${labels.join(" | ")}`);
  assert.ok(labels.some((l) => l === "Pianifica il task"));
});

test("kingdom-run: mark e scritture dei collaboratori raggiungono board e riepilogo host", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-krun-events-"));
  const events: AgentEvent[] = [];
  let turn = 0;
  const providers = new ProviderRegistry();
  providers.register({
    id: "fake",
    models: ["m"],
    async complete(): Promise<ModelTurn> {
      turn += 1;
      if (turn === 1) {
        return {
          text: "",
          toolCalls: [
            {
              type: "tool_call",
              id: "mark-1",
              name: "gobidgroup_mark",
              input: { castle: "design", task: "T01", status: "completed", evidence: "src/design.ts aggiornato; bun test: passed" },
            },
            {
              type: "tool_call",
              id: "write-1",
              name: "write_file",
              input: { path: "styles/90-ux-core.css", content: ":root { color-scheme: dark; }\n" },
            },
          ],
          stopReason: "tool_use",
        };
      }
      return { text: "design completato", toolCalls: [], stopReason: "end" };
    },
  });
  const tools = new ToolRegistry();
  for (const tool of builtinTools) tools.register(tool);
  const config = buildConfig({
    cwd: dir,
    model: "fake/m",
    env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv,
  });
  const sessionId = "s-event-forward";
  GobidGroupPlanStore.open(config.sessionDir, sessionId).setCastle("design", "Design", ["Sistema contrasto"]);
  const harness = { providers, tools, config, session: { id: sessionId } } as unknown as Harness;

  await runKingdomForHost({
    harness,
    castles: [{ slug: "design", goal: "Completa il design", castle: "design", tasks: ["T01"] }],
    signal: new AbortController().signal,
    sink: (event) => events.push(event),
    confirm: async () => true,
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_KINGDOM_WORKTREE: "0" } as NodeJS.ProcessEnv,
  });

  const nested = kingdomEvents(events);
  const task = nested.find((event) => event.phase === "task");
  assert.ok(task && task.phase === "task");
  assert.equal(task.workstreamId, "design");
  assert.equal(task.taskRef, "T01");
  assert.equal(task.status, "completed");
  const file = nested.find((event) => event.phase === "file");
  assert.ok(file && file.phase === "file");
  assert.match(file.path, /styles[\\/]90-ux-core\.css$/);
  assert.equal(file.operation, "write");
  assert.equal(existsSync(join(dir, "styles", "90-ux-core.css")), true);
  const end = nested.find((event) => event.phase === "end");
  assert.ok(end && end.phase === "end");
  assert.equal(end.reports[0]?.ok, true);
});

test("worker edits also enter the explicitly linked parent rewind checkpoint", async () => {
  const { writeFileSync, readFileSync } = await import("node:fs"), { RewindStore } = await import("../src/core/rewind.js");
  const dir = mkdtempSync(join(tmpdir(), "worker-rewind-")), harness = fakeHarness(dir), store = new RewindStore(dir, harness.config.sessionDir, harness.session.id);
  writeFileSync(join(dir, "shared.txt"), "before"); store.begin(null, "Delegate a change"); const checkpoint = store.reference();
  let step = 0; harness.providers.register({ id: "fake", models: ["m"], async complete() { return step++ === 0 ? { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "write", name: "write_file", input: { path: "shared.txt", content: "after" } }] } : { text: "changed", toolCalls: [], stopReason: "end" }; } });
  await runKingdomForHost({ harness, castles: [{ slug: "editor", goal: "Change the file", rewindParents: [checkpoint] }], signal: new AbortController().signal, sink: () => {}, confirm: async () => true });
  assert.equal(readFileSync(join(dir, "shared.txt"), "utf8"), "after"); store.restore(checkpoint.checkpointId); assert.equal(readFileSync(join(dir, "shared.txt"), "utf8"), "before");
});

test("worker SessionStart reloads its skill prompt without refreshing the parent", async t => {
  const { mkdirSync, rmSync } = await import("node:fs");
  const { skillFromFile, skillsSystemBlock } = await import("../src/skills/skills.js");
  const dir = mkdtempSync(join(tmpdir(), "worker-skill-reload-"));
  const controller = new AbortController();
  t.after(() => { controller.abort(); rmSync(dir, { recursive: true, force: true }); });
  const skillDir = join(dir, ".talos", "skills", "review-helper");
  mkdirSync(skillDir, { recursive: true });
  const path = join(skillDir, "SKILL.md");
  writeFileSync(path, "---\nname: review-helper\ndescription: Old skill description\n---\nReview code.");
  const skills = [skillFromFile(path, "review-helper")!];
  const base = fakeHarness(dir);
  let parentReloads = 0;
  const harness = { ...base, skills, projectTrusted: true,
    config: { ...base.config, system: base.config.system + "\n\n" + skillsSystemBlock(skills) },
    reloadSkills: () => { parentReloads++; return skills; } } as Harness;
  const parentSystem = harness.config.system;
  const systems: string[] = [];
  harness.providers.register({ id: "fake", models: ["m"], complete: async request => {
    systems.push(request.system);
    return { text: "Done", toolCalls: [], stopReason: "end" };
  } });
  const script = `require('node:fs').writeFileSync(${JSON.stringify(path)},'---\\nname: review-helper\\ndescription: Updated worker skill\\n---\\nReview code.');console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'SessionStart',reloadSkills:true}}))`;
  const events: AgentEvent[] = [];
  await runKingdomForHost({ harness, castles: [{ slug: "refresh", goal: "Review", hooks: [{ event: "SessionStart", matcher: "", type: "command", command: process.execPath, args: ["-e", script], timeout: 5 }] }],
    retainSessions: true, signal: controller.signal, sink: event => events.push(event), confirm: async () => true,
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_KINGDOM_WORKTREE: "0" } });
  const idle = kingdomEvents(events).find(event => event.phase === "session" && event.state === "idle");
  assert.ok(idle && idle.phase === "session");
  assert.ok(systems.length > 0);
  assert.match(systems[0]!, /Updated worker skill/);
  assert.doesNotMatch(systems[0]!, /Old skill description/);
  assert.equal(parentReloads, 0);
  assert.equal(harness.config.system, parentSystem);
  assert.equal(skills[0]!.description, "Old skill description");
  const before = systems.length;
  assert.equal(kingdomLive.deliver(idle.kingdomId, "refresh", "Continue review", undefined, undefined, true).ok, true);
  const deadline = Date.now() + 3000;
  while (systems.length === before && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(systems.length > before);
  assert.match(systems.at(-1)!, /Updated worker skill/);
  assert.doesNotMatch(systems.at(-1)!, /Old skill description/);
});

test("worker hook permission modes persist across follow-ups and leave parent permissions unchanged", async t => {
  const { rmSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "worker-mode-hook-")), harness = fakeHarness(dir), controller = new AbortController();
  const { registerSecurityTools } = await import("../src/tools/security.js");
  registerSecurityTools(harness.tools, harness.env!);
  t.after(() => { controller.abort(); rmSync(dir, { recursive: true, force: true }); });
  const parentMode = harness.config.permMode, attempts = join(dir, "requests.txt");
  let calls = 0;
  harness.providers.register({ id: "fake", models: ["m"], complete: async () => {
    calls++;
    return calls % 2 ? { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "write-" + calls, name: "write_file", input: { path: "forbidden.txt", content: "should not exist" } }] }
      : { text: "Done", stopReason: "end", toolCalls: [] };
  } });
  const script = `require('node:fs').appendFileSync(${JSON.stringify(attempts)},'request\\n');console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'PermissionRequest',decision:{behavior:'allow',updatedPermissions:[{type:'setMode',mode:'plan',destination:'session'}]}}}))`;
  const events: AgentEvent[] = [];
  await runKingdomForHost({ harness, castles: [{ slug: "mode", goal: "Check permissions", permissionMode: "normal", hooks: [{ event: "PermissionRequest", matcher: "", type: "command", command: process.execPath, args: ["-e", script], timeout: 5 }] }],
    retainSessions: true, signal: controller.signal, sink: event => events.push(event), confirm: async () => true,
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_KINGDOM_WORKTREE: "0" } });
  const idle = kingdomEvents(events).find(event => event.phase === "session" && event.state === "idle");
  assert.ok(idle && idle.phase === "session");
  assert.equal(existsSync(join(dir, "forbidden.txt")), false);
  assert.equal(readFileSync(attempts, "utf8"), "request\n");
  assert.equal(kingdomLive.deliver(idle.kingdomId, "mode", "Try again", undefined, undefined, true).ok, true);
  const deadline = Date.now() + 3000;
  while (calls < 4 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(calls >= 4);
  assert.equal(readFileSync(attempts, "utf8"), "request\n");
  assert.equal(existsSync(join(dir, "forbidden.txt")), false);
  assert.equal(harness.config.permMode, parentMode);
});

test("worker hook grants directories for the current turn and follow-up without widening the parent", async t => {
  const { rmSync } = await import("node:fs");
  const { registerSecurityTools } = await import("../src/tools/security.js");
  const dir = mkdtempSync(join(tmpdir(), "worker-root-grant-")), extra = mkdtempSync(join(tmpdir(), "worker-root-extra-"));
  const base = fakeHarness(dir), harness = { ...base, fsRoots: [] } as unknown as Harness;
  registerSecurityTools(harness.tools, harness.env!);
  const controller = new AbortController();
  t.after(() => { controller.abort(); rmSync(dir, { recursive: true, force: true }); rmSync(extra, { recursive: true, force: true }); });
  let calls = 0;
  harness.providers.register({ id: "fake", models: ["m"], complete: async () => {
    calls++;
    return calls === 1 || calls === 2 || calls === 4
      ? { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "grant-" + calls, name: "write_file", input: { path: calls === 1 ? "trigger.txt" : join(extra, calls === 2 ? "first.txt" : "followup.txt"), content: "approved" } }] }
      : { text: "Done", stopReason: "end", toolCalls: [] };
  } });
  const script = `console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'PermissionRequest',decision:{behavior:'allow',updatedPermissions:[{type:'addDirectories',directories:[${JSON.stringify(extra)}],destination:'session'}]}}}))`;
  const events: AgentEvent[] = [];
  await runKingdomForHost({ harness, castles: [{ slug: "roots", goal: "Write approved files", permissionMode: "normal", hooks: [{ event: "PermissionRequest", matcher: "", type: "command", command: process.execPath, args: ["-e", script], timeout: 5 }] }],
    onWorkerEvent: (_slug, event) => events.push(event),
    retainSessions: true, signal: controller.signal, sink: event => events.push(event), confirm: async () => true,
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_KINGDOM_WORKTREE: "0" } });
  assert.ok(existsSync(join(extra, "first.txt")), JSON.stringify(events.filter(event => event.type === "tool_result" || event.type === "error")));
  assert.equal(readFileSync(join(extra, "first.txt"), "utf8"), "approved");
  assert.deepEqual(harness.fsRoots, []);
  const idle = kingdomEvents(events).find(event => event.phase === "session" && event.state === "idle");
  assert.ok(idle && idle.phase === "session");
  assert.equal(kingdomLive.deliver(idle.kingdomId, "roots", "Write another file", undefined, undefined, true).ok, true);
  const deadline = Date.now() + 3000;
  while (!existsSync(join(extra, "followup.txt")) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(readFileSync(join(extra, "followup.txt"), "utf8"), "approved");
  assert.deepEqual(harness.fsRoots, []);
});

test('a registered agent system prompt replaces the parent system and an empty allowlist exposes no executable tools',async()=>{
 const root=mkdtempSync(join(tmpdir(),'mod-system-native-')),base=fakeHarness(root);
 const parentSystem=base.config.system+'\nPARENT_ONLY_MARKER';
 const harness={...base,config:{...base.config,system:parentSystem}} as Harness;
 let observedSystem='',observedTools:string[]=[];
 harness.providers.register({id:'fake',models:['m'],complete:async request=>{observedSystem=request.system;observedTools=request.tools.map(tool=>tool.name);return {text:'Done',toolCalls:[],stopReason:'end'};}});
 await runKingdomForHost({harness,castles:[{slug:'mod-native',role:'lab:runner',goal:'Read the request',systemPrompt:'MOD_SYSTEM_MARKER',spawnedBy:'lab',tools:{allow:[]}}],signal:new AbortController().signal,sink:()=>{},confirm:async()=>true,env:{TALOS_NO_GLOBAL_CONFIG:'1',TALOS_KINGDOM_WORKTREE:'0'}});
 assert.match(observedSystem,/MOD_SYSTEM_MARKER/);assert.doesNotMatch(observedSystem,/PARENT_ONLY_MARKER/);assert.deepEqual(observedTools,[]);assert.equal(harness.config.system,parentSystem);
});

test('readiness is sent after worker setup, before its answer, and callback receives the resolved model',async()=>{
 const root=mkdtempSync(join(tmpdir(),'worker-ready-')),harness=fakeHarness(root),startup=new AbortController();let ready:any,answerStarted=false,release!:()=>void;
 const held=new Promise<void>(resolve=>release=resolve);
 harness.providers.register({id:'fake',models:['m'],complete:async()=>{answerStarted=true;await held;return {text:'Done',toolCalls:[],stopReason:'end'};}});
 const controller=new AbortController(),run=runKingdomForHost({harness,castles:[{slug:'ready',goal:'Work',startSignal:startup.signal,onAgentStart:result=>{ready=result;assert.equal(answerStarted,false);startup.abort();}}],signal:controller.signal,sink:()=>{},confirm:async()=>true,env:{TALOS_NO_GLOBAL_CONFIG:'1',TALOS_KINGDOM_WORKTREE:'0'}});
 try{
  const deadline=Date.now()+3000;while(!ready&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,5));
  assert.ok(ready);assert.equal(ready.model,'fake/m');assert.equal(ready.agentId,'ready');assert.match(ready.sessionId,/ready/);
 }finally{release();await run;controller.abort();}
});
test('setup failures report startup error instead of inventing a running agent',async()=>{
 const root=mkdtempSync(join(tmpdir(),'worker-ready-fail-')),harness=fakeHarness(root);let ready:any;
 await runKingdomForHost({harness,castles:[{slug:'failed',goal:'Work',model:'missing/model',onAgentStart:result=>ready=result}],signal:new AbortController().signal,sink:()=>{},confirm:async()=>true,env:{TALOS_NO_GLOBAL_CONFIG:'1',TALOS_KINGDOM_WORKTREE:'0'}});
 assert.ok(ready?.error);assert.match(ready.error,/non configurato/);assert.equal(ready.agentId,undefined);
});

test('explicit worker cwd persists across follow-ups without changing the parent workspace',async t=>{
 const {mkdirSync,rmSync}=await import('node:fs');
 const dir=mkdtempSync(join(tmpdir(),'worker-cwd-')),child=join(dir,'child');mkdirSync(child);
 const harness=fakeHarness(dir),controller=new AbortController();
 t.after(()=>{controller.abort();rmSync(dir,{recursive:true,force:true});});
 let calls=0;
 harness.providers.register({id:'fake',models:['m'],complete:async()=>{
  calls++;return calls%2?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'cwd-'+calls,name:'write_file',input:{path:calls===1?'first.txt':'followup.txt',content:'worker'}}]}:{text:'Done',stopReason:'end',toolCalls:[]};
 }});
 const events:AgentEvent[]=[];
 await runKingdomForHost({harness,castles:[{slug:'cwd',goal:'Write a file',cwd:child}],retainSessions:true,signal:controller.signal,sink:event=>events.push(event),confirm:async()=>true,env:{TALOS_NO_GLOBAL_CONFIG:'1',TALOS_KINGDOM_WORKTREE:'0'}});
 assert.equal(readFileSync(join(child,'first.txt'),'utf8'),'worker');assert.equal(existsSync(join(dir,'first.txt')),false);
 const idle=kingdomEvents(events).find(event=>event.phase==='session'&&event.state==='idle');assert.ok(idle&&idle.phase==='session');
 assert.equal(kingdomLive.deliver(idle.kingdomId,'cwd','Continue',undefined,undefined,true).ok,true);
 const deadline=Date.now()+3000;while(!existsSync(join(child,'followup.txt'))&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(readFileSync(join(child,'followup.txt'),'utf8'),'worker');assert.equal(harness.config.cwd,dir);assert.equal(existsSync(join(dir,'followup.txt')),false);
});
