import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runConfigDoctor } from "../src/core/config-doctor.js";
import { permissionDecision, type PermissionRules } from "../src/core/permission-rules.js";
import { inItalian } from "../src/core/translator.js";
import { currentUnreachableRules, unreachableRules, unreachableRuleText } from "../src/core/unreachable-rules.js";

const rules = (over: Partial<PermissionRules>): PermissionRules => ({ allow: [], ask: [], deny: [], ...over });
const found = (over: Partial<PermissionRules>) => unreachableRules(rules(over)).map(item => [item.rule, item.reason, item.by?.rule]);

test("a stronger rule that covers a weaker one is named", () => {
  assert.deepEqual(found({ allow: ["Bash(git push origin)", "Bash(git status)"], deny: ["Bash(git push:*)"] }), [["Bash(git push origin)", "covered", "Bash(git push:*)"]]);
  assert.deepEqual(found({ allow: ["Bash(npm test *)"], ask: ["bash"] }), [["Bash(npm test *)", "covered", "bash"]]);
  assert.deepEqual(found({ ask: ["Read(./.env)"], deny: ["Read(./.env)"] }), [["Read(./.env)", "covered", "Read(./.env)"]]);
  assert.deepEqual(found({ allow: ["WebFetch"], ask: ["*"] }), [["WebFetch", "covered", "*"]]);
});

test("rules that can still apply are left alone", () => {
  assert.deepEqual(found({ allow: ["Bash(git *)", "Read(src/**)", "Bash"], ask: ["Bash(git push *)"], deny: ["Read(src/*)", "Bash(rm ?)"] }), []);
  assert.deepEqual(found({ allow: ["Edit"], deny: ["Write"], ask: ["mcp__lab__*"] }), []);
});

test("every reported rule really loses in the permission check", () => {
  const set = rules({ allow: ["Bash(git push origin)", "Bash(ls | wc)", "Bash(sudo ls)"], deny: ["Bash(git push:*)"] });
  assert.equal(unreachableRules(set).length, 3);
  for (const command of ["git push origin", "ls | wc", "sudo ls"])
    assert.notEqual(permissionDecision(set, { type: "tool_call", id: "1", name: "bash", input: { command } }, "/", {}), "allow", command);
});

test("personal permissions a company ignores are explained, also in the check of Talos", t => {
  const root = mkdtempSync(join(tmpdir(), "unreachable-")), config = join(root, "config"), managed = join(root, "managed.json");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(config);
  writeFileSync(join(config, "permissions.json"), JSON.stringify({ allow: ["Bash(git status)"] }));
  const env: NodeJS.ProcessEnv = { HOME: root, TALOS_CONFIG_DIR: config, TALOS_MANAGED_PERMISSIONS: managed };
  assert.deepEqual(currentUnreachableRules(env, root, false), []);
  writeFileSync(managed, JSON.stringify({ allowManagedPermissionRulesOnly: true }));
  const lines = currentUnreachableRules(env, root, false).map(item => unreachableRuleText(item, inItalian));
  assert.match(lines[0]!, /git status.*azienda/);
  const report = runConfigDoctor({ cwd: root, model: "a/b", providerConfigured: true, hookErrors: [], hookCount: 0, skills: [], instructionFiles: [], unreachableRules: lines });
  assert.ok(report.some(row => row.area === "permessi" && row.level === "warn" && row.message === lines[0]));
});
