import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findAgentType, loadAgentTypes, parseAgentFile } from "../src/core/agent-types.js";
import { Session } from "../src/core/session.js";
import { WorkspaceSession, watchWorkspaceInbox, workspaceMessageText } from "../src/core/workspace-sessions.js";
import { builtinTools } from "../src/tools/builtin.js";
import { AGENT_ASSIGNMENT, registerTeam, teamForSession, __resetTeams } from "../src/gobidgroup/team-session.js";
import { agentNotification } from "../src/gobidgroup/kingdom-run.js";
import type { SpawnAgentSpec, SpawnKingdomOptions, Tool, ToolContext } from "../src/core/types.js";

function tool(name: string): Tool {
  const found = builtinTools.find((t) => t.name === name);
  assert.ok(found, `tool ${name} non registrato`);
  return found;
}

async function run(name: string, input: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  const out = await tool(name).handler(input, ctx);
  return typeof out === "string" ? out : JSON.stringify(out);
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "talos-agent-tools-"));
  const env = { HOME: join(root, "home"), TALOS_CONFIG_DIR: join(root, "talos"), TALOS_SESSION_BUS_DIR: join(root, "bus") };
  mkdirSync(env.HOME, { recursive: true });
  return { root, env };
}

test("agenti: file in formato Claude Code con strumenti tradotti, istruzioni e modello", () => {
  const type = parseAgentFile("---\nname: reviewer\ndescription: Rivede il codice\ntools: Read, Grep, Bash\nmodel: sonnet\n---\nSei un revisore severo.\n", "x", "project")!;
  assert.equal(type.name, "reviewer");
  assert.deepEqual(type.tools, { allow: ["read_file", "grep", "bash", "bash_output"] });
  assert.equal(type.instructions, "Sei un revisore severo.");
  assert.equal(type.model, "sonnet", "gli alias vengono risolti dal catalogo del provider");
  const listed = parseAgentFile("---\nname: tester\ntools:\n  - Read\n  - Edit\nmodel: anthropic/claude-sonnet\n---\n", "x", "user")!;
  assert.deepEqual(listed.tools, { allow: ["read_file", "edit_file"] });
  assert.equal(listed.model, "anthropic/claude-sonnet");
  assert.equal(parseAgentFile("senza frontmatter", "x", "user"), null);
});

test("agenti: il progetto prevale sull'utente, che prevale sugli integrati", () => {
  const f = fixture();
  try {
    const cwd = join(f.root, "progetto");
    mkdirSync(join(cwd, ".talos", "agents"), { recursive: true });
    mkdirSync(join(f.env.HOME, ".claude", "agents"), { recursive: true });
    writeFileSync(join(f.env.HOME, ".claude", "agents", "Explore.md"), "---\nname: Explore\ndescription: mia ricerca\n---\n");
    writeFileSync(join(cwd, ".talos", "agents", "docs.md"), "---\ndescription: scrive documentazione\n---\nScrivi in italiano.");
    const types = loadAgentTypes(cwd, f.env);
    assert.equal(findAgentType(types, "explore")?.description, "mia ricerca");
    assert.equal(findAgentType(types, "docs")?.instructions, "Scrivi in italiano.");
    assert.equal(findAgentType(types, undefined)?.name, "general-purpose");
    assert.ok(findAgentType(types, "Plan")?.tools?.deny?.includes("write_file"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("agent: avvia in background con notifica, nome unico e permessi del tipo", async () => {
  __resetTeams();
  const f = fixture();
  try {
    const calls: { specs: readonly SpawnAgentSpec[]; opts?: SpawnKingdomOptions }[] = [];
    const ctx = {
      cwd: f.root, signal: new AbortController().signal, confirm: async () => true, sessionId: "capo", sessionDir: f.root,
      spawnKingdom: async (specs: readonly SpawnAgentSpec[], opts?: SpawnKingdomOptions) => {
        calls.push({ specs, ...(opts ? { opts } : {}) });
        registerTeam({ id: opts!.kingdomId!, sessionId: "capo", merge: true, at: Date.now(), work: new Promise<string>(() => {}),
          members: specs.map((spec) => ({ slug: spec.slug, role: spec.role ?? "", mandate: spec.goal })) });
        return "Squadra al lavoro";
      },
    } as unknown as ToolContext;
    const first = await run("agent", { description: "Cerca i test", prompt: "Trova i test lenti", subagent_type: "Explore" }, ctx);
    assert.match(first, /avviato in background/);
    const second = await run("agent", { description: "Cerca i test", prompt: "Altro", subagent_type: "Explore" }, ctx);
    assert.equal(calls.length, 2);
    assert.equal(calls[0]!.specs[0]!.slug, "explore-cerca-test");
    assert.equal(calls[1]!.specs[0]!.slug, "explore-cerca-test-2");
    assert.match(second, /explore-cerca-test-2/);
    assert.equal(calls[0]!.opts?.notify, true);
    assert.equal(calls[0]!.opts?.detach, true);
    assert.equal(calls[1]!.opts?.kingdomId, calls[0]!.opts?.kingdomId, "gli agenti della sessione stanno nella stessa squadra");
    assert.ok(calls[0]!.specs[0]!.tools?.deny?.includes("edit_file"));
    assert.equal(teamForSession("capo")?.members.length, 2);
    const listed = JSON.parse(await run("list_agents", {}, ctx));
    assert.deepEqual(listed.agents.map((agent: { name: string }) => agent.name), ["explore-cerca-test", "explore-cerca-test-2"]);
    const unknown = await tool("agent").handler({ description: "x", prompt: "y", subagent_type: "nessuno" }, ctx);
    assert.match(JSON.stringify(unknown), /tipo di agente sconosciuto/);
    const nested = await tool("agent").handler({ description: "x", prompt: "y" }, { ...ctx, kingdom: { id: "k", self: "a" } } as ToolContext);
    assert.match(JSON.stringify(nested), /non supporta la delega annidata/);
  } finally { __resetTeams(); rmSync(f.root, { recursive: true, force: true }); }
});

test("agent fork: parte dalla conversazione senza la chiamata ancora aperta", async () => {
  __resetTeams();
  const f = fixture();
  try {
    const parent = Session.create(f.root, "capo");
    parent.append({ role: "user", content: [{ type: "text", text: "contesto importante" }] });
    parent.append({ role: "assistant", content: [{ type: "tool_call", id: "c1", name: "agent", input: {} }] });
    let opts: SpawnKingdomOptions | undefined;
    const ctx = { cwd: f.root, signal: new AbortController().signal, confirm: async () => true, sessionId: "capo", sessionDir: f.root,
      spawnKingdom: async (_specs: readonly SpawnAgentSpec[], o?: SpawnKingdomOptions) => { opts = o; return "ok"; } } as unknown as ToolContext;
    await run("agent", { description: "Prova fork", prompt: "continua da qui", subagent_type: "fork" }, ctx);
    const [slug, id] = Object.entries(opts!.resumeSessions!)[0]!;
    assert.equal(slug, "fork-prova-fork");
    const history = Session.load(f.root, id).history();
    assert.equal(history.length, 1);
    assert.match(JSON.stringify(history), /contesto importante/);
  } finally { __resetTeams(); rmSync(f.root, { recursive: true, force: true }); }
});

test("squadra: un agente aggiunto dopo non viene chiuso da chi finisce prima", async () => {
  __resetTeams();
  let finishFirst!: (v: string) => void;
  registerTeam({ id: "t", sessionId: "s", at: 1, members: [{ slug: "a", role: "", mandate: "" }],
    work: new Promise<string>((resolve) => { finishFirst = resolve; }) });
  let finishSecond!: (v: string) => void;
  registerTeam({ id: "t", sessionId: "s", at: 2, merge: true, members: [{ slug: "b", role: "", mandate: "" }],
    work: new Promise<string>((resolve) => { finishSecond = resolve; }) });
  finishSecond("b fatto");
  await new Promise((resolve) => setImmediate(resolve));
  let team = teamForSession("s")!;
  assert.equal(team.done, false);
  assert.equal(team.members.find((m) => m.slug === "a")?.status, "queued");
  assert.equal(team.members.find((m) => m.slug === "b")?.status, "completed");
  finishFirst("a fatto");
  await team.work;
  team = teamForSession("s")!;
  assert.equal(team.done, true);
  assert.deepEqual(team.members.map((m) => m.status), ["completed", "completed"]);
  __resetTeams();
});

test("notifica: l'esito del sub agent arriva nella casella e sveglia senza contare nel tetto dei peer", async () => {
  const f = fixture();
  const cwd = join(f.root, "p");
  mkdirSync(cwd);
  const me = new WorkspaceSession({ cwd, sessionId: "capo", env: f.env });
  const wakes: string[] = [];
  const watch = watchWorkspaceInbox({ channel: () => me, busy: () => false, intervalMs: 10, maxWakes: 0,
    wake: (prompt, messages) => { wakes.push(prompt); for (const m of messages) me.acknowledge(m.id); } });
  try {
    me.notify("explore-1", agentNotification("explore-1", { ok: true, summary: "trovati 3 test lenti" }));
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(wakes.length, 1, "maxWakes=0 vale solo per i peer");
    assert.match(wakes[0]!, /sub agent explore-1 ha finito/);
    me.notify("explore-1", agentNotification("explore-1", { ok: false, summary: "", error: "timeout" }));
    const [message] = me.pending();
    assert.equal(message?.kind, "agent");
    assert.match(workspaceMessageText(message!), /<status>failed<\/status>[\s\S]*timeout[\s\S]*send_message to="explore-1"/);
  } finally { watch.dispose(); me.close(); rmSync(f.root, { recursive: true, force: true }); }
});

test("agent_stop: ferma un agente mentre riparte dopo send_message (Claude Code 2.1.329)", async () => {
  __resetTeams();
  const f = fixture();
  try {
    registerTeam({ id: "t-ripresa", sessionId: "capo", at: 1, members: [{ slug: "lento", role: "", mandate: "" }],
      work: Promise.resolve("fatto") });
    await teamForSession("capo")!.work;
    const specs: SpawnAgentSpec[] = [];
    const ctx = { cwd: f.root, signal: new AbortController().signal, confirm: async () => true, sessionId: "capo", sessionDir: f.root,
      spawnKingdom: async (list: readonly SpawnAgentSpec[]) => { specs.push(...list); return "ok"; } } as unknown as ToolContext;
    const resumed = await run("send_message", { to: "lento", message: "ancora una cosa" }, ctx);
    assert.match(resumed, /ripreso/);
    const spec = specs[0]!;
    assert.ok(spec.startSignal, "la ripresa deve poter essere annullata");
    assert.equal(spec.startSignal!.aborted, false);
    assert.match(await run("send_message", { to: "lento", message: "doppio" }, ctx), /gia' ripartendo/);
    assert.equal(await run("agent_stop", { name: "lento" }, ctx), "lento fermato");
    assert.equal(spec.startSignal!.aborted, true, "lo stop annulla l'avvio invece di perdersi");
    assert.match(await run("agent_stop", { name: "lento" }, ctx), /ha gia' finito/);
    await run("send_message", { to: "lento", message: "riprova" }, ctx);
    specs[1]!.onAgentStart?.({ agentId: "lento", sessionId: "x", model: "m" });
    assert.match(await run("agent_stop", { name: "lento" }, ctx), /ha gia' finito/);
  } finally { __resetTeams(); rmSync(f.root, { recursive: true, force: true }); }
});

test("agent: salva il modello effettivo del chiamante quando non c'è modello esplicito (CC 2.1.327)", async () => {
  __resetTeams();
  const f = fixture();
  try {
    const calls: { specs: readonly SpawnAgentSpec[] }[] = [];
    const ctx = {
      cwd: f.root, signal: new AbortController().signal, confirm: async () => true,
      sessionId: "capo", sessionDir: f.root,
      modelContext: { model: "claude-sonnet-4-5", system: "", messages: [] },
      spawnKingdom: async (specs: readonly SpawnAgentSpec[], opts?: SpawnKingdomOptions) => {
        calls.push({ specs });
        registerTeam({ id: opts!.kingdomId!, sessionId: "capo", merge: true, at: Date.now(),
          work: new Promise<string>(() => {}),
          members: specs.map((s) => ({ slug: s.slug, role: s.role ?? "", mandate: s.goal ?? "" })) });
        return "Squadra al lavoro";
      },
    } as unknown as ToolContext;
    await run("agent", { description: "analisi", prompt: "Analizza", subagent_type: "general-purpose" }, ctx);
    assert.equal(calls[0]!.specs[0]!.model, "claude-sonnet-4-5",
      "il modello del chiamante viene salvato nell'assegnazione anche senza modello esplicito");
  } finally { __resetTeams(); rmSync(f.root, { recursive: true, force: true }); }
});

test("send_message: la ripresa usa il modello originale del sub agent, non quello corrente del chiamante (CC 2.1.327)", async () => {
  __resetTeams();
  const f = fixture();
  try {
    registerTeam({
      id: "t-modello", sessionId: "capo", at: 1,
      members: [{
        slug: "analista", role: "Analista", mandate: "Analisi",
        [AGENT_ASSIGNMENT]: { slug: "analista", role: "Analista", goal: "Analisi", model: "claude-sonnet-4-5" } as SpawnAgentSpec,
      }],
      work: Promise.resolve("fatto"),
    });
    await teamForSession("capo")!.work;
    const specs: SpawnAgentSpec[] = [];
    const ctx = {
      cwd: f.root, signal: new AbortController().signal, sessionId: "capo", sessionDir: f.root,
      modelContext: { model: "claude-haiku-4-5", system: "", messages: [] },
      spawnKingdom: async (list: readonly SpawnAgentSpec[]) => { specs.push(...list); return "ok"; },
    } as unknown as ToolContext;
    const result = await run("send_message", { to: "analista", message: "nuova analisi" }, ctx);
    assert.match(result, /ripreso/, "il sub agent deve essere ripreso");
    assert.equal(specs[0]!.model, "claude-sonnet-4-5",
      "la ripresa deve usare il modello originale del sub agent");
    assert.notEqual(specs[0]!.model, "claude-haiku-4-5",
      "la ripresa non deve ereditare il modello corrente del chiamante");
  } finally { __resetTeams(); rmSync(f.root, { recursive: true, force: true }); }
});
