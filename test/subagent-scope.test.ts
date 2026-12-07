import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import type { Harness } from "../src/core/bootstrap.js";
import type { ModelTurn, Provider, SpawnAgentSpec, ToolContext } from "../src/core/types.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { builtinTools } from "../src/tools/builtin.js";
import { parseTeamMembers } from "../src/tools/team-input.js";
import { runKingdomForHost } from "../src/gobidgroup/kingdom-run.js";
import { workerToolScope, WORKER_PROTOCOL_TOOLS } from "../src/gobidgroup/worker-tools.js";

test("un sub agent non legge il proprio prompt come richiesta di delega dell'utente", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-worker-prompt-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const seen: string[] = [];
  const provider: Provider = { id: "worker-prompt", models: [], async complete(req): Promise<ModelTurn> {
    seen.push(JSON.stringify(req.messages));
    return { text: "Fatto: modulo scritto e test passati", toolCalls: [], stopReason: "end" };
  } };
  const config = { ...buildConfig({ cwd, env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_HOST_PROFILE: "chat" } as NodeJS.ProcessEnv }),
    workerModelPool: ["other/specialist-model"] };
  const tools = new ToolRegistry();
  for (const tool of builtinTools) tools.register(tool);
  const spawned: SpawnAgentSpec[][] = [];
  await runTurn({
    provider, tools, config, confirm: async () => true,
    session: Session.create(config.sessionDir, "worker-prompt"),
    kingdom: { id: "k1", self: "csv", peers: ["duration"] },
    spawnKingdom: async (castles) => { spawned.push([...castles]); return "non dovrebbe partire"; },
  }, "[COLLABORATORE csv] coopera con gli altri collaboratori; se serve usa team_engage per delegare", () => {},
  new AbortController().signal);
  assert.equal(spawned.length, 0, "nessun team formato dal sub agent");
  assert.equal(seen.length, 1, "nessun secondo giro forzato dalla guardia di delega");
  assert.doesNotMatch(seen.join("\n"), /TALOS_DELEGATION_GUARD/);
});

test("tools allow/deny con nomi inventati viene rifiutato con l'elenco dei nomi validi", () => {
  const registry = new ToolRegistry();
  for (const tool of builtinTools) registry.register(tool);
  const ctx = { tools: registry } as unknown as ToolContext;
  assert.throws(() => parseTeamMembers([{ slug: "csv", mandate: "m", tools: { allow: ["file tools", "bash"] } }], ctx),
    /tools\.allow: strumenti inesistenti "file tools"\. .*Disponibili: .*read_file/);
  assert.throws(() => parseTeamMembers([{ slug: "csv", mandate: "m", tools: { deny: ["network"] } }], ctx), /tools\.deny: strumenti inesistenti "network"/);
  const [member] = parseTeamMembers([{ slug: "csv", mandate: "m", tools: { allow: ["read_file", "bash"] } }], ctx);
  assert.deepEqual(member!.tools, { allow: ["read_file", "bash"] });
});

test("workerToolScope aggiunge il protocollo solo a un allow e lascia il deny", () => {
  assert.equal(workerToolScope(undefined), undefined);
  assert.deepEqual(workerToolScope({ deny: ["bash"] }), { deny: ["bash"] });
  const scoped = workerToolScope({ allow: ["read_file"], deny: ["team_wait"] })!;
  for (const name of ["read_file", ...WORKER_PROTOCOL_TOOLS]) assert.ok(scoped.allow!.includes(name), name);
  assert.deepEqual(scoped.deny, ["team_wait"]);
});

test("un sub agent che non finisce mai si ferma al tetto di passi di base", async t => {
  const dir = mkdtempSync(join(tmpdir(), "talos-worker-cap-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let calls = 0;
  const provider: Provider = { id: "fake", models: ["m"], async complete(): Promise<ModelTurn> {
    calls += 1;
    if (calls > 50) throw new Error("il tetto non ha fermato il sub agent");
    return { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: `c${calls}`, name: "list_dir", input: { path: "." } }] };
  } };
  const providers = new ProviderRegistry();
  providers.register(provider);
  const tools = new ToolRegistry();
  for (const tool of builtinTools) tools.register(tool);
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_KINGDOM_MAX_STEPS: "4" } as NodeJS.ProcessEnv;
  const harness = { providers, tools, config: buildConfig({ cwd: dir, model: "fake/m", env }), env, session: { id: "s-host" } } as unknown as Harness;
  await runKingdomForHost({ harness, signal: new AbortController().signal, sink: () => {}, confirm: async () => true,
    castles: [{ slug: "loop", goal: "elenca la cartella" }] });
  assert.equal(calls, 4, "fermato dopo 4 chiamate al modello");
});

test("un allow ristretto non toglie al sub agent gli strumenti del suo protocollo", async t => {
  const dir = mkdtempSync(join(tmpdir(), "talos-worker-tools-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const offered: string[][] = [];
  const provider: Provider = { id: "fake", models: ["m"], async complete(req): Promise<ModelTurn> {
    offered.push(req.tools.map((tool) => tool.name));
    return { text: "fatto", stopReason: "end", toolCalls: [] };
  } };
  const providers = new ProviderRegistry();
  providers.register(provider);
  const tools = new ToolRegistry();
  for (const tool of builtinTools) tools.register(tool);
  const env = { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv;
  const harness = { providers, tools, config: buildConfig({ cwd: dir, model: "fake/m", env }), env, session: { id: "s-host" } } as unknown as Harness;
  await runKingdomForHost({ harness, signal: new AbortController().signal, sink: () => {}, confirm: async () => true,
    castles: [{ slug: "csv", goal: "scrivi csv", tools: { allow: ["read_file", "bash"], deny: ["team_wait"] } }] });
  const names = new Set(offered.flat());
  for (const name of ["read_file", "bash", "gobidgroup_mark", "team_say", "team_inbox"]) assert.ok(names.has(name), `manca ${name}`);
  assert.ok(!names.has("write_file"), "allow resta un filtro sulle capacita'");
  assert.ok(!names.has("team_wait"), "il deny esplicito resta valido");
});
