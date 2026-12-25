import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseRegistryQuery, readRegistryPolicy, registryPolicy, useRegistryReader, type RegistryAnswer, type RegistryReader } from "../src/core/registry-policy.js";
import { loadPermissionRules, permissionDecision } from "../src/core/permission-rules.js";
import { managedConnectorDecision } from "../src/core/connector-policy.js";
import { hiddenProblems } from "../src/core/doctor-problems.js";
import { runConfigDoctor } from "../src/core/config-doctor.js";
import { pluginPolicy } from "../src/plugins/plugin-policy.js";
import type { ToolContext } from "../src/core/types.js";

const SEP = String.fromCharCode(92), path = (...parts: string[]) => parts.join(SEP);
const BASE = path("SOFTWARE", "Policies"), PRODUCT = path(BASE, "GobidGroup", "Talos");
const key = (keys: string[], values: Record<string, [string, string]> = {}): RegistryAnswer => ({ kind: "key", keys, values: new Map(Object.entries(values).map(([name, [type, data]]) => [name, { type, data }])) });
const reader = (answers: Record<string, RegistryAnswer>): RegistryReader => name => answers[name] ?? { kind: "refused" };
const hive = (name: string, product: RegistryAnswer): Record<string, RegistryAnswer> => ({ [path(name, BASE)]: key(["GobidGroup"]), [path(name, BASE, "GobidGroup")]: key(["Talos"]), [path(name, PRODUCT)]: product });
const NONE = { [path("HKLM", BASE)]: key(["Altro"]), [path("HKCU", BASE)]: key([]) };
const json = (value: unknown) => key([], { settings: ["REG_SZ", JSON.stringify(value)] });
const call = (name: string, input: Record<string, unknown> = {}) => ({ type: "tool_call" as const, id: "x", name, input });

test("legge l'uscita di reg.exe senza dipendere dalla lingua", () => {
  const text = ["", path("HKEY_LOCAL_MACHINE", PRODUCT), "    (Predefinito)    REG_SZ    (valore non impostato)", '    Settings    REG_SZ    {"deny":["Bash(rm *)"]}', "    Vuoto    REG_SZ    ", "", path("HKEY_LOCAL_MACHINE", PRODUCT, "Figlia"), ""].join("\r\n");
  const answer = parseRegistryQuery(text, path("HKLM", PRODUCT));
  assert.equal(answer.kind, "key"); if (answer.kind !== "key") return;
  assert.deepEqual(answer.keys, ["Figlia"]); assert.equal(answer.values.get("settings")?.data, '{"deny":["Bash(rm *)"]}'); assert.equal(answer.values.get("vuoto")?.data, "");
});

test("la chiave del computer vince su quella dell'utente; assente, vietata e guasta sono casi diversi", () => {
  const both = reader({ ...hive("HKLM", json({ deny: ["Bash"] })), ...hive("HKCU", json({ deny: ["Read"] })) });
  const first = readRegistryPolicy(both); assert.equal(first?.state, "ready"); assert.match(first!.source, /^HKLM/);
  const user = readRegistryPolicy(reader({ ...NONE, ...hive("HKCU", json({ deny: ["Read"] })) })); assert.match(user!.source, /^HKCU/);
  assert.equal(readRegistryPolicy(reader(NONE)), undefined);
  assert.equal(readRegistryPolicy(reader({ [path("HKLM", BASE)]: key([]) })), undefined);
  assert.equal(readRegistryPolicy(reader({ ...NONE, [path("HKLM", BASE)]: key(["GobidGroup"]), [path("HKLM", BASE, "GobidGroup")]: key(["Talos"]) }))?.state, "unreadable");
  assert.equal(readRegistryPolicy(() => ({ kind: "failed", reason: "ENOENT" }))?.state, "unknown");
  for (const product of [key([], { settings: ["REG_SZ", "{rotto"] }), key([], { settings: ["REG_DWORD", "0x1"] }), key([], { altro: ["REG_SZ", "x"] }), key([], { settingsfile: ["REG_SZ", "/percorso/assente.json"] })]) assert.equal(readRegistryPolicy(reader({ ...NONE, ...hive("HKLM", product) }))?.state, "unreadable");
});

test("le regole valgono ovunque e, se illeggibili, bloccano invece di sparire", t => {
  const root = mkdtempSync(join(tmpdir(), "talos-policy-")), env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), CARTELLA: root }; let restore = () => {};
  t.after(() => { restore(); rmSync(root, { recursive: true, force: true }); });
  const install = (product: RegistryAnswer) => { restore(); restore = useRegistryReader({ platform: "win32", read: reader({ ...NONE, ...hive("HKLM", product) }) }); };
  const decide = (name: string, input?: Record<string, unknown>) => permissionDecision(loadPermissionRules(env, root), call(name, input), root, env);
  const connector = { cwd: root, env, tools: { get: () => ({ connector: { server: "s", tool: "t" } }) } } as unknown as ToolContext;
  install(json({ permissions: { deny: ["mcp__s__t", "Bash(npm publish *)"], ask: ["Write"] }, allowManagedModsOnly: true }));
  assert.equal(decide("bash", { command: "npm publish x" }), "deny"); assert.equal(decide("write_file", { path: "a" }), "ask"); assert.equal(decide("read_file", { path: "a" }), "none");
  assert.equal(managedConnectorDecision(connector, call("mcp__s__t")), "deny"); assert.equal(pluginPolicy(env, root).managedOnly, true); assert.equal(hiddenProblems(env).policyProblem, undefined);
  writeFileSync(join(root, "p.json"), JSON.stringify({ deny: ["Edit"] })); install(key([], { settingsfile: ["REG_EXPAND_SZ", "%cartella%/p.json"] })); assert.equal(decide("edit_file", { path: "a" }), "deny");
  for (const broken of [key([], { settings: ["REG_SZ", "{rotto"] }), json({ deny: "Bash" })]) {
    install(broken); assert.equal(decide("read_file", { path: "a" }), "deny"); assert.equal(managedConnectorDecision(connector, call("mcp__s__t")), "deny");
    const problem = hiddenProblems(env).policyProblem; assert.match(problem ?? "", /blocca ogni azione/);
    assert.ok(runConfigDoctor({ cwd: root, model: "m", providerConfigured: true, hookErrors: [], hookCount: 0, skills: [], instructionFiles: [], policyProblem: problem }).some(item => item.level === "error" && item.area === "permessi"));
  }
  restore(); restore = useRegistryReader({ platform: "win32", read: () => ({ kind: "failed", reason: "ETIMEDOUT" }) }); assert.equal(decide("read_file", { path: "a" }), "ask");
});

test("fuori da Windows non legge nulla e su Windows non rilegge a ogni azione", t => {
  let reads = 0, now = 0; const read: RegistryReader = () => { reads++; return key([]); };
  let restore = useRegistryReader({ platform: "linux", read }); t.after(() => restore());
  assert.equal(registryPolicy({}), undefined); assert.equal(reads, 0);
  restore(); restore = useRegistryReader({ platform: "win32", read, now: () => now });
  registryPolicy({}); const once = reads; registryPolicy({}); assert.equal(reads, once); now = 60_001; registryPolicy({}); assert.equal(reads, once * 2);
});
