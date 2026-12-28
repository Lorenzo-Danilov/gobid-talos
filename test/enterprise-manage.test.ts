import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createAdminServer } from "../src/backend/admin-server.js";
import { createBackend } from "../src/backend/server.js";
import { Enterprise, TalosError, type MemoryEvent } from "../src/client/index.js";
import { withoutEnterpriseTokens } from "../src/core/enterprise-tokens.js";
import { defaultSessionDir, projectStateDir } from "../src/core/env-paths.js";
import { loadPermissionRules } from "../src/core/permission-rules.js";
import { rememberProjectFolder } from "../src/core/project-folders.js";
import { saveSessionUsage } from "../src/core/session-usage.js";
import { Session } from "../src/core/session.js";
import { withHiddenValues, withRestoredValues } from "../src/enterprise/hidden-values.js";
import { normalizeCandidate } from "../src/gobidgroup/context-candidate.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { openTalosMem } from "../src/gobidgroup/talosmem-store.js";
import { scaffoldPlugin } from "../src/plugins/store.js";
import { discoverSkills } from "../src/skills/skills.js";

const READ = "read-test-only-token-with-32-characters", MANAGE = "manage-test-only-token-with-32-chars";
const COMPANY = { deniedModels: ["vietato/*"], telemetryEndpoint: "https://raccolta.example.com", permissions: { deny: ["Bash(rm *)"] }, hooks: { controllo: { event: "PreToolUse", command: "controlla", description: "Controllo" } } };

async function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-gestione-"))), managed = join(root, "managed.json"), folder = join(root, "progetto");
  mkdirSync(folder);
  writeFileSync(managed, JSON.stringify(COMPANY));
  chmodSync(managed, 0o644);
  const env: NodeJS.ProcessEnv = { HOME: root, TALOS_CONFIG_DIR: join(root, ".talos"), TALOS_MANAGED_PERMISSIONS: managed, TALOS_BACKEND_ADMIN_TOKEN: READ, TALOS_BACKEND_MANAGE_TOKEN: MANAGE };
  const admin = createAdminServer(env);
  await new Promise<void>(resolve => admin.server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { await admin.close(); rmSync(root, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${(admin.server.address() as { port: number }).port}`;
  return { root, managed, folder, env, url, talos: new Enterprise({ url, token: MANAGE }) };
}

const code = (expected: string) => (error: unknown) => error instanceof TalosError && error.code === expected;

test("only the management token can change things, and only on the company endpoints", async t => {
  const { url, env, talos } = await fixture(t), reader = new Enterprise({ url, token: READ });
  await assert.rejects(reader.call("rules.read"), code("unauthorized"));
  await assert.rejects(reader.operations(), code("unauthorized"));
  await assert.rejects(talos.call("rules.write"), code("not_found"));
  await assert.rejects(talos.call("rules.read", { percorso: "/etc" }), code("invalid"));
  assert.ok((await talos.operations()).length > 30);
  assert.throws(() => createAdminServer({ ...env, TALOS_BACKEND_ADMIN_TOKEN: MANAGE }), /different/);
  assert.throws(() => new Enterprise({ url: "http://talos.example.com", token: MANAGE }), code("INSECURE"));
  const backend = createBackend({ ...env, TALOS_BACKEND_DATA_DIR: join(env["HOME"]!, "dati") });
  await new Promise<void>(resolve => backend.server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { const closed = backend.close(); backend.server.closeAllConnections(); await closed; });
  await assert.rejects(new Enterprise({ url: `http://127.0.0.1:${(backend.server.address() as { port: number }).port}`, token: MANAGE }).call("rules.read"), code("not_found"));
});

test("an application changes the company rules field by field, and a wrong change leaves the file as it was", async t => {
  const { managed, folder, env, talos } = await fixture(t);
  const before = await talos.call<{ revision: string; rules: typeof COMPANY }>("company.read");
  assert.deepEqual(before.rules, COMPANY);
  const saved = await talos.call<{ revision: string }>("company.set", { revision: before.revision, set: { permissions: { deny: ["Bash(rm *)", "Bash(shutdown *)"] } } });
  assert.deepEqual(JSON.parse(readFileSync(managed, "utf8")), { ...COMPANY, permissions: { deny: ["Bash(rm *)", "Bash(shutdown *)"] } });
  assert.ok(loadPermissionRules(env, folder).deny.includes("Bash(shutdown *)"));
  if (process.platform !== "win32") assert.equal(statSync(managed).mode & 0o777, 0o644);
  const flow = await talos.call<{ revision: string }>("flows.save", { name: "schede", rules: { limits: { costUsd: 2 } }, revision: saved.revision });
  const text = readFileSync(managed, "utf8");
  await assert.rejects(talos.call("company.set", { revision: before.revision, set: {} }), code("conflict"));
  for (const set of [{ permissions: { deny: ["non valida ("] } }, { regolaInventata: true }, { limits: { costUsd: -1 } }, { hooks: { x: { event: "Inventato", command: "y" } } }, { automationFlows: { "Nome Sbagliato": {} } }])
    await assert.rejects(talos.call("company.set", { revision: flow.revision, set }), code("invalid"), JSON.stringify(set));
  assert.equal(readFileSync(managed, "utf8"), text);
  await assert.rejects(talos.call("company.set", { revision: flow.revision, set: {}, source: join(folder, "altro.json") }), code("not_found"));
  await talos.call("flows.remove", { name: "schede", revision: flow.revision });
  assert.deepEqual(JSON.parse(readFileSync(managed, "utf8")).automationFlows, {});
  const { changes } = await talos.call<{ changes: { operation: string; done: boolean }[] }>("changes.list");
  assert.deepEqual([changes[0]!.operation, changes[0]!.done], ["flows.remove", true]);
  assert.ok(changes.some(change => !change.done));
});

test("company rules that this account cannot write stay as they are", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async t => {
  const { root, env } = await fixture(t), locked = join(root, "bloccata"), managed = join(locked, "managed.json");
  mkdirSync(locked);
  writeFileSync(managed, JSON.stringify(COMPANY));
  chmodSync(locked, 0o555);
  const { runEnterpriseOperation } = await import("../src/enterprise/catalog.js"), own = { ...env, TALOS_MANAGED_PERMISSIONS: managed };
  try {
    const { revision } = await runEnterpriseOperation(own, { operation: "company.read" }) as { revision: string };
    await assert.rejects(runEnterpriseOperation(own, { operation: "company.set", revision, set: {} }), /non puo' scrivere/);
  } finally { chmodSync(locked, 0o755); }
});

test("personal rules, tools and settings are managed without showing saved keys", async t => {
  const { env, talos, folder } = await fixture(t), list = await talos.call<{ revision: string; tools: { name: string; rule: string }[] }>("tools.list");
  assert.equal(list.tools.find(tool => tool.name === "bash")!.rule, "default");
  const { revision } = await talos.call<{ revision: string }>("tools.set", { name: "bash", rule: "deny", revision: list.revision });
  assert.ok(loadPermissionRules(env, folder).deny.includes("bash"));
  await talos.call("rules.save", { revision, permissions: { ask: ["Bash(git push *)"] } });
  assert.deepEqual((await talos.call<{ permissions: unknown }>("rules.read")).permissions, { allow: [], ask: ["Bash(git push *)"], deny: [] });
  const config = join(env["TALOS_CONFIG_DIR"]!, "config.json");
  writeFileSync(config, JSON.stringify({ model: "uno/a", providers: { uno: { apiKey: "chiave-di-prova", baseUrl: "https://uno.example.com" } } }));
  const shown = await talos.call<{ revision: string; settings: { providers: Record<string, Record<string, string>> } }>("settings.read");
  assert.doesNotMatch(JSON.stringify(shown), /chiave-di-prova/);
  await talos.call("settings.set", { revision: shown.revision, set: { model: "uno/b", providers: { uno: { ...shown.settings.providers["uno"], baseUrl: "https://due.example.com" } } } });
  assert.deepEqual(JSON.parse(readFileSync(config, "utf8")), { model: "uno/b", providers: { uno: { apiKey: "chiave-di-prova", baseUrl: "https://due.example.com" } } });
  const latest = await talos.call<{ revision: string }>("settings.read");
  await assert.rejects(talos.call("settings.set", { revision: latest.revision, set: { inventata: 1 } }), code("invalid"));
  await assert.rejects(talos.call("settings.set", { revision: latest.revision, set: { cleanupPeriodDays: "tanti" } }), code("invalid"));
});

test("hooks, MCP servers, skills and files are created, read, replaced and removed", async t => {
  const { root, env, talos, folder } = await fixture(t);
  await talos.call("mcp.save", { name: "crm", server: { command: "crm-server", env: { CHIAVE: "valore-privato", ALTRA: "${ALTRA}" } } });
  const { servers } = await talos.call<{ servers: { crm: { env: Record<string, string> } } }>("mcp.list");
  assert.deepEqual(servers.crm.env, { CHIAVE: "<nascosto>", ALTRA: "${ALTRA}" });
  await talos.call("mcp.save", { name: "crm", server: { ...servers.crm, command: "crm-nuovo" } });
  await talos.call("mcp.enable", { name: "crm", enabled: false });
  const stored = JSON.parse(readFileSync(join(env["TALOS_CONFIG_DIR"]!, "mcp.json"), "utf8")).mcpServers.crm;
  assert.deepEqual([stored.command, stored.env.CHIAVE, stored.enabled], ["crm-nuovo", "valore-privato", false]);
  await talos.call("mcp.remove", { name: "crm" });
  await assert.rejects(talos.call("mcp.remove", { name: "crm" }), code("not_found"));
  await talos.call("hooks.save", { id: "avviso", hook: { event: "Stop", command: "avvisa", env: { CHIAVE: "valore-privato" } } });
  const hooks = await talos.call<{ company: { id: string }[]; hooks: { id: string }[] }>("hooks.list");
  assert.deepEqual([hooks.company[0]!.id, hooks.hooks[0]!.id], ["controllo", "avviso"]);
  assert.doesNotMatch(JSON.stringify(hooks), /valore-privato/);
  await talos.call("hooks.remove", { id: "avviso" });
  const skill = { name: "scrivi-schede", description: "Quando serve una scheda", body: "Scrivi la scheda." };
  await talos.call("skills.save", { ...skill, files: { "modelli/base.txt": "modello" } });
  assert.ok(discoverSkills(folder, { env, projectTrusted: false }).some(item => item.name === skill.name));
  await assert.rejects(talos.call("skills.save", skill), code("invalid"));
  assert.deepEqual((await talos.call<{ files: string[] }>("skills.read", { name: skill.name })).files.toSorted(), ["SKILL.md", "modelli/base.txt"]);
  writeFileSync(join(root, ".talos/skills/scrivi-schede/SKILL.md"), "---\nname: scrivi-schede\ndescription: x\nmodel: uno/a\n---\nTesto");
  await assert.rejects(talos.call("skills.save", { ...skill, overwrite: true }), code("conflict"));
  for (const path of ["../fuori.txt", "/tmp/fuori.txt"]) await assert.rejects(talos.call("skills.save", { ...skill, name: "altra", files: { [path]: "x" } }), code("invalid"), path);
  await talos.call("skills.remove", { name: skill.name });
  assert.equal(existsSync(join(root, ".talos/skills/scrivi-schede")), false);
  const agent = { kind: "agents", name: "revisore.md" };
  await talos.call("files.save", { ...agent, content: "---\nname: revisore\ndescription: Controlla\n---\nControlla." });
  await assert.rejects(talos.call("files.save", { ...agent, content: "altro" }), code("conflict"));
  assert.deepEqual((await talos.call<{ files: string[] }>("files.list", { kind: "agents" })).files, ["revisore.md"]);
  assert.match((await talos.call<{ content: string }>("files.read", agent)).content, /Controlla/);
  for (const name of ["../config.json", "config.json", ".nascosto.md"]) await assert.rejects(talos.call("files.read", { kind: "agents", name }), code("invalid"), name);
  await talos.call("files.remove", agent);
  assert.deepEqual((await talos.call<{ plugins: unknown[] }>("plugins.list")).plugins, []);
});

test("plugins and catalogs follow the company rules and ask before adding dependencies", async t => {
  const { root, managed, env, talos } = await fixture(t), catalog = join(root, "catalogo"), source = join(catalog, "plugins/report");
  mkdirSync(catalog);
  scaffoldPlugin(source, "report", "Fa i report", "Fai il report");
  scaffoldPlugin(join(catalog, "plugins/base"), "base", "Base", "Base");
  mkdirSync(join(catalog, ".claude-plugin"));
  writeFileSync(join(catalog, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "azienda", plugins: [{ name: "report", source: "./plugins/report" }, { name: "base", source: "./plugins/base" }] }));
  await talos.call("plugins.install", { source });
  const listed = async () => (await talos.call<{ plugins: { name: string; enabled: boolean }[] }>("plugins.list")).plugins.map(({ name, enabled }) => [name, enabled]);
  assert.deepEqual(await listed(), [["report", true]]);
  await assert.rejects(talos.call("plugins.enable", { name: "report" }), code("invalid"));
  await talos.call("plugins.enable", { name: "report", enabled: false });
  assert.deepEqual(await listed(), [["report", false]]);
  await talos.call("plugins.enable", { name: "report", enabled: true });
  await talos.call("plugins.remove", { name: "report" });
  assert.deepEqual(await listed(), []);

  await talos.call("catalogs.save", { source: catalog, autoUpdate: false });
  assert.deepEqual((await talos.call<{ plugins: { name: string }[] }>("catalogs.list")).plugins.map(({ name }) => name).toSorted(), ["base", "report"]);
  for (const file of ["plugin.json", ".claude-plugin/plugin.json"]) {
    const path = join(source, file), manifest = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(path, JSON.stringify({ ...manifest, dependencies: [{ name: "base", marketplace: "azienda" }] }));
  }
  await assert.rejects(talos.call("plugins.install", { source: catalog, plugin: "report" }), code("conflict"));
  assert.deepEqual(await listed(), []);
  await talos.call("plugins.install", { source: catalog, plugin: "report", confirm: true });
  assert.deepEqual((await listed()).toSorted(), [["base", true], ["report", true]]);
  await talos.call("plugins.remove", { name: "report" });
  await talos.call("catalogs.remove", { name: "azienda" });

  writeFileSync(managed, JSON.stringify({ allowedMarketplaces: ["https://github.com/gobidgroup/*"] }));
  await assert.rejects(talos.call("plugins.install", { source }), /regole aziendali/);
  await assert.rejects(talos.call("catalogs.save", { source: catalog }), /regole aziendali/);
  assert.equal(existsSync(join(env["TALOS_CONFIG_DIR"]!, "plugins/report")), false);
});

test("a project keeps its own skills, hooks and files, and links outside it are refused", async t => {
  const { root, env, talos, folder } = await fixture(t), project = basename(projectStateDir(folder, env)), sessions = defaultSessionDir(folder, env);
  mkdirSync(sessions, { recursive: true });
  rememberProjectFolder({ cwd: folder, sessionDir: sessions }, env);
  const skill = { project, name: "del-progetto", description: "Quando serve", body: "Testo." }, names = async () => (await talos.call<{ skills: { name: string }[] }>("skills.list", { project })).skills.map(({ name }) => name);
  await talos.call("skills.save", skill);
  await talos.call("hooks.save", { project, id: "avviso", hook: { event: "Stop", command: "avvisa" } });
  await talos.call("files.save", { project, kind: "agents", name: "revisore.md", content: "Controlla." });
  for (const path of ["skills/del-progetto/SKILL.md", "hooks.json", "agents/revisore.md"]) assert.ok(existsSync(join(folder, ".talos", path)), path);
  assert.equal(existsSync(join(root, ".talos/skills/del-progetto")), false);
  assert.deepEqual(await names(), []);
  await talos.call("projects.trust", { project, trusted: true });
  assert.deepEqual(await names(), ["del-progetto"]);
  rmSync(join(folder, ".talos"), { recursive: true });
  const outside = join(root, "fuori");
  mkdirSync(outside);
  symlinkSync(outside, join(folder, ".talos"), "junction");
  for (const [operation, fields] of [["skills.save", skill], ["files.save", { project, kind: "agents", name: "revisore.md", content: "x" }], ["hooks.save", { project, id: "avviso", hook: { event: "Stop", command: "avvisa" } }]] as const) await assert.rejects(talos.call(operation, fields), code("invalid"), operation);
  assert.deepEqual(readdirSync(outside), []);
});

test("a hidden value never moves to another entry", () => {
  const saved = { args: ["--chiave", "sk-ant-api03-" + "a".repeat(40)], headers: { "X-Accesso": "abc" } }, shown = withHiddenValues(saved);
  assert.doesNotMatch(JSON.stringify(shown), /sk-ant|abc/);
  assert.deepEqual(withRestoredValues(shown, saved), saved);
  assert.throws(() => withRestoredValues({ args: ["<nascosto>", "--chiave"] }, saved), /per intero/);
  assert.throws(() => withRestoredValues({ headers: { Altro: "<nascosto>" } }, saved), /per intero/);
});

test("every company field can be saved back unchanged", async t => {
  const { managed, talos } = await fixture(t);
  const rules = { $schema: "./managed.schema.json", permissionModes: ["normal"], allowedModels: ["anthropic/*"], deniedModels: ["vietato/*"], maxEffort: "high", minimumVersion: "0.1.0", allowedMcpServers: ["crm", { name: "erp", command: ["erp"] }],
    allowedMarketplaces: ["gobidgroup/*"], allow: ["Bash(git status)"], deny: ["Bash(rm *)"], allowManagedPermissionRulesOnly: true, allowManagedHooksOnly: true, allowManagedModsOnly: true, hooks: COMPANY.hooks,
    sandbox: { enabled: true, network: true, protectCredentials: true, allowedDomains: ["gobidgroup.com"], denyReadPaths: ["/segreti"] }, network: { systemCa: true }, telemetryEndpoint: "https://raccolta.example.com", limits: { turns: 10, costUsd: 2 },
    prependPlugins: ["report"], appendPlugins: ["base"], pluginConfigs: { report: { options: { lingua: "it" } } }, automationFlows: { schede: { description: "Schede", limits: { costUsd: 1 }, permissions: { ask: ["Bash(git push *)"] } } } };
  writeFileSync(managed, JSON.stringify(rules));
  const { revision } = await talos.call<{ revision: string }>("company.read");
  await talos.call("company.set", { revision, set: {} });
  assert.deepEqual(JSON.parse(readFileSync(managed, "utf8")), rules);
});

test("memories are read as a graph, changed and followed live", async t => {
  const { env, talos, folder } = await fixture(t), sessions = defaultSessionDir(folder, env), project = basename(projectStateDir(folder, env));
  mkdirSync(sessions, { recursive: true });
  rememberProjectFolder({ cwd: folder, sessionDir: sessions }, env);
  const note = { project, description: "Come lavora", type: "reference" };
  await talos.call("memory.save", { ...note, name: "lotti", body: "I lotti." });
  await talos.call("memory.save", { ...note, name: "aste", body: "Vedi [[lotti]]." });
  const notes = await talos.graph(project);
  assert.deepEqual([notes.nodes.length, notes.edges], [2, [{ from: "aste", to: "lotti", kind: "linked" }]]);
  await assert.rejects(talos.call("memory.save", { ...note, name: "chiave", body: "AKIA" + "IOSFODNN7EXAMPLE" }), code("invalid"));
  await talos.call("memory.remove", { project, name: "aste" });
  assert.deepEqual((await talos.call<{ projects: { id: string; memories: number }[] }>("memory.projects")).projects.map(({ id, memories }) => [id, memories]), [[project, 1]]);

  const session = Session.create(sessions);
  session.append({ role: "user", content: [{ type: "text", text: "Prepara la scheda" }] });
  const chat = session.id;
  MemoryStore.open(sessions, chat).append({ type: "app.note", domain: "notes", subject: "avvio", summary: "Primo ricordo" });
  assert.ok((await talos.call<{ chats: { id: string }[] }>("chats.list", { project })).chats.some(({ id }) => id === chat));
  assert.equal((await talos.graph(project, chat)).nodes[0]!.label, "Primo ricordo");
  const seen: MemoryEvent[] = [], stop = new AbortController();
  for await (const event of talos.follow(project, chat, { signal: stop.signal })) {
    seen.push(event);
    if (seen.length === 1) await talos.call("chats.remember", { project, chat, app: "gestionale", subject: "lotto", summary: "Lotto venduto", links: [event.id] });
    else stop.abort();
  }
  assert.deepEqual(seen.map(event => event.summary), ["Primo ricordo", "Lotto venduto"]);
  assert.deepEqual(seen[1]!.links, [{ rel: "linked", target: seen[0]!.id }]);
  assert.deepEqual((await talos.call<{ events: MemoryEvent[] }>("chats.memory", { project, chat, after: seen[0]!.id })).events.map(event => event.id), [seen[1]!.id]);

  await talos.call("chats.rename", { project, chat, name: "Scheda  lotto" });
  const transcript = await talos.call<{ name: string; entries: { kind: string; text: string }[] }>("chats.read", { project, chat });
  assert.deepEqual([transcript.name, transcript.entries], ["Scheda lotto", [{ kind: "user", text: "Prepara la scheda" }]]);
  for (const archived of [true, false]) {
    await talos.call("chats.archive", { project, chat, archived });
    assert.equal((await talos.call<{ chats: { archived?: boolean }[] }>("chats.list", { project })).chats[0]!.archived === true, archived);
  }
  assert.ok(saveSessionUsage(sessions, chat, { id: "u1", sessionId: chat, model: "uno/a", providerId: "uno", at: Date.now(), usage: { inputTokens: 7, outputTokens: 2, costUsd: 0.5 } }));
  const usage = await talos.call<{ calls: number; tokens: number; models: Record<string, number>; reportedCostUsd: number }>("usage.read", { project });
  assert.deepEqual([usage.calls, usage.tokens, usage.models, usage.reportedCostUsd], [1, 9, { "uno/a": 9 }, 0.5]);

  const path = join(sessions, chat, "memoria-0123456789.talosmem");
  mkdirSync(join(sessions, chat), { recursive: true });
  const memory = openTalosMem(path)!, nodes = ["A", "B", "C"].map((id, index) => normalizeCandidate({ id, kind: "note", subject: "lotto " + id, summary: "Nodo " + id, body: "contenuto " + id, links: id === "A" ? ["B"] : [], createdAt: Date.now() + index }));
  memory.sync(nodes, "prova");
  const size = statSync(path).size, graph = await talos.graph(project, chat);
  assert.deepEqual(graph.nodes.map(node => node.id).toSorted(), ["A", "B", "C"]);
  assert.ok(graph.edges.some(edge => [edge.from, edge.to].toSorted().join() === "A,B"));
  assert.ok(graph.groups.length > 0);
  assert.equal(statSync(path).size, size);
  memory.close();
  const page = await talos.call<{ nodes: unknown[]; next: number; total: number }>("memory.graph", { project, chat, limit: 2 });
  assert.deepEqual([page.nodes.length, page.next, page.total], [2, 2, 3]);
  for (const wrong of ["../" + project, "manca"]) await assert.rejects(talos.call("memory.list", { project: wrong }), code("not_found"));
  await assert.rejects(talos.call("chats.memory", { project, chat: "../../altro" }), code("not_found"));
});

test("the agent never receives the tokens of the company endpoints", async t => {
  const { env, folder } = await fixture(t);
  assert.equal(withoutEnterpriseTokens(env)["TALOS_BACKEND_MANAGE_TOKEN"], undefined);
  const talos = spawn(process.execPath, [fileURLToPath(new URL("../src/index.ts", import.meta.url)), "--rpc", "--cwd", folder], { env: { ...process.env, ...env, TALOS_MODELS_DEV: "0", TALOS_DEFAULT_TRUST: "deny" } });
  for (const request of [{ id: "0", type: "configure", permissions: "allow" }, { id: "1", type: "bash", command: "echo inizio-$TALOS_BACKEND_MANAGE_TOKEN$TALOS_BACKEND_ADMIN_TOKEN-fine; env | grep TALOS_BACKEND || true" }]) talos.stdin.write(JSON.stringify(request) + "\n");
  let output = "";
  for await (const chunk of talos.stdout) {
    output += String(chunk);
    if (output.includes('{"id":"1","event":{"type":"done"}}')) talos.stdin.end();
  }
  assert.match(output, /inizio--fine/);
  assert.doesNotMatch(output, /test-only-token/);
});
