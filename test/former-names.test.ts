import { requestedAutomationFlow } from "../src/acp/translate.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { currentCall, currentMessage, currentThemeName, currentToolName, currentToolPattern } from "../src/core/former-names.js";
import { permissionDecision } from "../src/core/permission-rules.js";
import { readRegistryPolicy, type RegistryAnswer } from "../src/core/registry-policy.js";
import { matchesSkillGrant } from "../src/skills/skill-permissions.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { Session } from "../src/core/session.js";
import { BUILTIN_THEMES, findTheme } from "../src/tui/theme.js";
import { visibleUserText } from "../src/tui/session-replay.js";

const call = (name: string, input: Record<string, unknown> = {}) => ({ type: "tool_call" as const, id: "x", name, input });

test("i nomi salvati prima del cambio di marchio diventano quelli attuali", () => {
  assert.equal(currentToolName("gobidgroup_mark"), "danilov_mark");
  assert.equal(currentToolName("gobidgroup*"), "danilov*");
  assert.equal(currentToolName("mcp__gobidgroup_x"), "mcp__gobidgroup_x");
  assert.equal(currentThemeName("gobidgroup-dark-blue"), "danilov-dark-blue");
  assert.equal(currentThemeName("gobidgroup-mio"), "gobidgroup-mio");
  assert.equal(findTheme(BUILTIN_THEMES, "gobidgroup-white")?.name, "danilov-white");
});

test("una regola scritta col vecchio nome vale ancora, e il vecchio nome non aggira una regola nuova", () => {
  const decide = (deny: string, name: string) => permissionDecision({ allow: [], ask: [], deny: [deny] }, call(name), "/tmp", {});
  for (const rule of ["gobidgroup_mark", "gobidgroup_*", "danilov_mark"]) for (const name of ["danilov_mark", "gobidgroup_mark"]) assert.equal(decide(rule, name), "deny", rule + " " + name);
  assert.equal(decide("gobidgroup_plan", "danilov_mark"), "none");
  assert.equal(matchesSkillGrant(["gobidgroup_plan"], "danilov_plan", ""), true);
  for (const matcher of ["^gobidgroup_mark$", "gobidgroup_.*"]) assert.equal(new RegExp(currentToolPattern(matcher)).test("danilov_mark"), true);
});

test("strumenti esclusi e ambiti ristretti riconoscono il vecchio nome", () => {
  const tools = createToolRegistry({ TALOS_EXCLUDE_TOOLS: "gobidgroup_note" });
  assert.equal(tools.get("danilov_note"), undefined);
  assert.equal(tools.get("gobidgroup_plan")?.name, "danilov_plan");
  assert.equal(tools.scoped({ deny: ["gobidgroup_plan"] }).get("danilov_plan"), undefined);
});

test("una chat vecchia si riapre coi nomi attuali senza toccare i testi", t => {
  const old = { role: "assistant" as const, content: [{ type: "text" as const, text: "uso gobidgroup_mark" }, call("gobidgroup_mark", { task: "T01" }),
    call("execute", { mode: "program", code: "await tools.gobidgroup_mark({})" }), call("write_file", { content: "gobidgroup_mark" })] };
  const next = currentMessage(old);
  assert.equal((next.content[0] as { text: string }).text, "uso gobidgroup_mark");
  assert.equal((next.content[1] as { name: string }).name, "danilov_mark");
  assert.deepEqual((next.content[2] as { input: unknown }).input, { mode: "program", code: "await tools.danilov_mark({})" });
  assert.equal(next.content[3], old.content[3]);
  const plain = call("bash", { command: "ls" });
  assert.equal(currentCall(plain), plain);
  const dir = mkdtempSync(join(tmpdir(), "talos-former-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "s1.jsonl"), JSON.stringify({ id: "n1", parentId: null, message: old, ts: 1 }) + "\n");
  assert.ok(JSON.stringify(Session.load(dir, "s1").history()).includes('"name":"danilov_mark"'));
  assert.equal(visibleUserText("[GOBIDGROUP_GOAL]\nINPUT_UTENTE\nciao"), "ciao");
});

test("un'app che indica il flusso con la vecchia chiave viene ancora ascoltata", () => {
  assert.equal(requestedAutomationFlow({ "gobidgroup.com/automationFlow": "a" }), "a");
  assert.equal(requestedAutomationFlow({ "gobidgroup.com/automationFlow": "a", "vascend.it/automationFlow": "b" }), "b");
});

test("i criteri di gruppo sotto la vecchia chiave restano validi, la nuova ha la precedenza", () => {
  const base = "HKLM\\SOFTWARE\\Policies";
  const key = (keys: string[], settings?: string): RegistryAnswer => ({ kind: "key", keys, values: new Map(settings ? [["settings", { type: "REG_SZ", data: settings }]] : []) });
  const read = (vendors: string[]) => readRegistryPolicy(name => {
    if (name === base) return key(vendors);
    const vendor = vendors.find(item => name.startsWith(base + "\\" + item));
    return !vendor ? key([]) : name.endsWith("Talos") ? key([], JSON.stringify({ deny: [vendor] })) : key(["Talos"]);
  });
  assert.match(read(["GobidGroup"])!.source, /GobidGroup/);
  assert.match(read(["GobidGroup", "Danilov"])!.source, /Danilov/);
});

test("nel codice il vecchio marchio resta solo dove serve alla compatibilita' o a un indirizzo", () => {
  const rows = execFileSync("git", ["grep", "-nIi", "gobidgroup", "--", "src", "schemas", "templates", "action.yml", "packages/python/talos"], { encoding: "utf8" }).split("\n").filter(Boolean);
  const kept = /gobidgroup-talos|gobidgroup\.(?:com|dev|talos)|gobidgroup\/computer-use|io\.gobidgroup\.mcp/i, places = /^src\/(?:core\/former-names|plugins\/native-secrets|tui\/session-replay|danilov\/session-search)\.ts:|gobidgroup-clear/;
  assert.deepEqual(rows.filter(row => !kept.test(row) && !places.test(row)), []);
});
