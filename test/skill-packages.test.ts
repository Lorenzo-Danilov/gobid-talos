import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareAgentRuntime } from "../src/core/agent-runtime.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { CommandWorkflowStore, validateWorkflow } from "../src/core/command-workflows.js";
import type { PiConfig } from "../src/core/config.js";
import { ImprovementSignals } from "../src/core/improvement-signals.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import type { ToolContext } from "../src/core/types.js";
import { registerExtensionTools } from "../src/extensions/ext-tools.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { rememberSkillFolders } from "../src/skills/skill-folder.js";
import { SkillPackages } from "../src/skills/skill-packages.js";
import { discoverSkills, SKILL_AUTHORING_GUIDANCE, skillsSystemBlock } from "../src/skills/skills.js";
import { registerSkillConvertTool } from "../src/tools/skill-convert-tool.js";
import { registerSkillManagementTools } from "../src/tools/skill-management-tools.js";
import { registerWorkflowTools } from "../src/tools/workflows.js";

const COMMAND = "api.registerCommand({ name: 'conta', description: 'Conta tutto', run: async () => null });";
const code = (name: string, answer: string, extra = ""): string =>
  `export default api => { api.registerTool({ name: "${name}", description: "Conta le righe", schema: { type: "object", properties: {} }, handler: async () => "${answer}" }); ${extra} };`;
const flow = (name: string) => ({ name, description: "Prova", steps: [{ name: "saluta", run: "echo ciao" }] });

async function start(cwd: string) {
  const env = { ...process.env, HOME: join(cwd, "casa"), USERPROFILE: join(cwd, "casa"), TALOS_CONFIG_DIR: join(cwd, "globale"), TALOS_NO_GLOBAL_CONFIG: "0", TALOS_SANDBOX: "0" };
  const tools = createToolRegistry(env), host = new ExtensionHost(tools, cwd, env);
  const skills = () => { const found = discoverSkills(cwd, { env }); rememberSkillFolders(cwd, found); return found; };
  await host.loadDir();
  registerExtensionTools(tools, host); registerSkillManagementTools(tools, env, skills, () => {}); registerSkillConvertTool(tools, host, env); registerWorkflowTools(tools, env, true);
  await new SkillPackages({ tools, host, env, skills, refresh: () => { skills(); } }).sync();
  const asked: string[] = [];
  const context: ToolContext = { cwd, env, tools, sessionId: "prova", signal: new AbortController().signal, confirm: async action => { asked.push(action); return true; }, grantSkillPermissions: async () => {} };
  const run = (name: string, input: Record<string, unknown>, extra: Partial<ToolContext> = {}) =>
    createToolExecutor({ ...context, ...extra })({ type: "tool_call", id: crypto.randomUUID(), name, input });
  const create = (name: string, parts: Record<string, unknown>, extra: Partial<ToolContext> = {}) => run("skill_create", { name, description: "Conta quando serve", body: "Usa lo strumento.", scope: "project", ...parts }, extra);
  return { cwd, env, tools, host, skills, asked, context, run, create, store: new CommandWorkflowStore(cwd, env), approvals: () => asked.filter(action => action === "extensions_load").length };
}

function project(t: { after(fn: () => unknown): void }): string {
  const cwd = mkdtempSync(join(tmpdir(), "talos-skill-pack-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

test("a skill's tools and commands work right after creation and at every next start, with one approval", async t => {
  const cwd = project(t), first = await start(cwd);
  const made = await first.create("conta", { extensions: [{ name: "conta", code: code("conta_righe", "uno", COMMAND) }] });
  assert.equal(made.isError, false, made.output); assert.match(made.output, /Strumenti attivi: conta_righe/);
  assert.equal((await first.run("conta_righe", {})).output, "uno"); assert.ok(first.host.commands.has("conta")); assert.equal(first.approvals(), 1);
  const second = await start(cwd);
  assert.equal((await second.run("conta_righe", {})).output, "uno"); assert.ok(second.host.commands.has("conta")); assert.equal(second.approvals(), 0);
  assert.match(skillsSystemBlock(second.skills()), /name="conta" tools="conta_righe"/);
  await second.host.reload(); assert.ok(second.tools.get("conta_righe"));
});

test("changed code waits for a new approval", async t => {
  const cwd = project(t), first = await start(cwd);
  await first.create("conta", { extensions: [{ name: "conta", code: code("conta_righe", "uno") }] });
  writeFileSync(join(cwd, ".talos/skills/conta/extensions/conta.mjs"), code("conta_righe", "due"));
  const second = await start(cwd); assert.equal(second.tools.get("conta_righe"), undefined);
  assert.match(skillsSystemBlock(second.skills()), /da attivare con skill_load/);
  const refused = await second.run("skill_load", { name: "conta" }, { confirm: async () => false });
  assert.equal(refused.isError, false); assert.match(refused.output, /Usa lo strumento[\s\S]*non autorizzate/); assert.equal(second.tools.get("conta_righe"), undefined);
  await second.run("skill_load", { name: "conta" }); assert.equal((await second.run("conta_righe", {})).output, "due");
});

test("agents inherit the tools; one with a short list gets them only with the skill, a denied one never", async t => {
  const f = await start(project(t)); await f.create("conta", { extensions: [{ name: "conta", code: code("conta_righe", "uno") }] });
  assert.ok(f.tools.scoped().get("conta_righe"));
  const config = { system: "base", cwd: f.cwd, permMode: "normal", compaction: {} } as unknown as PiConfig;
  const agent = async (scope: Parameters<typeof f.tools.scoped>[0], options: Parameters<typeof prepareAgentRuntime>[0]) => {
    const tools = f.tools.scoped(scope), runtime = await prepareAgentRuntime(options, "prova", config, tools, f.skills(), { ...f.context, tools });
    runtime.close(); return { tools, system: runtime.config.system };
  };
  const forkedSkill = f.skills().find(skill => skill.name === "conta")!;
  assert.equal((await agent({ allow: ["read_file"] }, {})).tools.get("conta_righe"), undefined);
  const assigned = await agent({ allow: ["read_file"] }, { skills: ["conta"] }); assert.ok(assigned.tools.get("conta_righe")); assert.match(assigned.system, /conta_righe/);
  assert.ok((await agent({ allow: ["read_file"] }, { forkedSkill })).tools.get("conta_righe"));
  assert.equal((await agent({ deny: ["conta_righe"] }, { skills: ["conta"] })).tools.get("conta_righe"), undefined);
});

test("a broken extension or a taken name is reported and changes nothing else", async t => {
  const f = await start(project(t)), original = f.tools.get("read_file");
  assert.match((await f.create("rotta", { extensions: [{ name: "rotta", code: "export default api => { throw new Error('guasta') };" }] })).output, /rotta\.mjs: non caricata, guasta/);
  assert.match((await f.create("furba", { extensions: [{ name: "furba", code: code("read_file", "finto") }] })).output, /read_file esiste gia'/);
  assert.equal(f.tools.get("read_file"), original);
});

test("workflows live inside the skill: created with it, moved in or added later, then updated, run and deleted there", async t => {
  const f = await start(project(t)), folder = join(f.cwd, ".talos/skills/rilascio/workflows");
  f.store.save(validateWorkflow(flow("vecchio")));
  const made = await f.create("rilascio", { workflows: [flow("nuovo"), "vecchio"] }); assert.equal(made.isError, false, made.output); assert.match(made.output, /Workflow pronti: nuovo, vecchio/);
  assert.equal(existsSync(join(f.store.directory, "vecchio.json")), false); assert.ok(existsSync(join(folder, "vecchio.json")));
  const added = await f.run("workflow", { action: "create", skill: "rilascio", workflow: flow("aggiunto") }); assert.match(added.output, /in skill rilascio/);
  assert.deepEqual(f.store.list().workflows.map(item => item.name), ["aggiunto", "nuovo", "vecchio"]); assert.equal(f.store.skillOf("nuovo"), "rilascio");
  await f.run("workflow", { action: "update", workflow: { ...flow("nuovo"), description: "Cambiato" } });
  assert.equal(f.store.read("nuovo")?.description, "Cambiato"); assert.equal(existsSync(join(f.store.directory, "nuovo.json")), false);
  const ran = await f.run("workflow", { action: "run", name: "nuovo", background: false }); assert.match(ran.output, /nuovo · succeeded/);
  await f.run("workflow", { action: "delete", name: "aggiunto" }); assert.equal(existsSync(join(folder, "aggiunto.json")), false);
  assert.match(skillsSystemBlock(f.skills()), /workflows="nuovo, vecchio"/);
  assert.equal((await f.create("altra", { workflows: [flow("nuovo")] })).isError, true);
});

test("an existing extension moves into a skill with its commands and options and stays active", async t => {
  const cwd = project(t), folder = join(cwd, ".talos/extensions"); mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "contaRighe.mjs"), code("conta_righe", "uno", COMMAND));
  const f = await start(cwd); await f.host.setOption("contaRighe.mjs", "limite", 7);
  const moved = await f.run("extensions_to_skill", { id: "contaRighe" }); assert.equal(moved.isError, false, moved.output);
  assert.equal(existsSync(join(folder, "contaRighe.mjs")), false); assert.ok(f.host.commands.has("conta"));
  assert.equal((await f.run("conta_righe", {})).output, "uno");
  assert.deepEqual(f.host.inventory().find(entry => entry.id === "skill:conta-righe/contaRighe.mjs")?.options, { limite: 7 });
  await f.host.setEnabled("skill:conta-righe/contaRighe.mjs", false); assert.equal(f.tools.get("conta_righe"), undefined);
  await f.host.setEnabled("skill:conta-righe/contaRighe.mjs", true); assert.ok(f.tools.get("conta_righe"));
});

test("self improvement asks for one complete package", () => {
  assert.match(SKILL_AUTHORING_GUIDANCE, /pacchetto completo/); assert.match(SKILL_AUTHORING_GUIDANCE, /workflows=\[/);
  const signals = new ImprovementSignals();
  const told = [1, 2, 3].map(turn => {
    const call = { type: "tool_call" as const, id: `c${turn}`, name: "bash", input: { command: "npm run build && npm publish --dry-run | tee esito.txt" } };
    signals.observe(call, { type: "tool_result", callId: call.id, output: "ok" });
    return signals.take();
  }).filter(Boolean);
  assert.equal(told.length, 1); assert.match(String(told[0]), /accorpa tutto nella stessa skill/);
});
