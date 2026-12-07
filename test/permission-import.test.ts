import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { previewPermissionImport, applyPermissionImport } from "../src/core/permission-import.js";
import { loadPermissionRules, permissionDecision } from "../src/core/permission-rules.js";
import { registerSecurityTools } from "../src/tools/security.js";
import { ToolRegistry } from "../src/tools/registry.js";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "permissions-import-")), cwd = join(root, "project"); mkdirSync(join(root, ".claude")); mkdirSync(join(cwd, ".claude"), { recursive: true });
  return { root, cwd, env: { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "0" } };
}
test("Claude permission import maps scopes without copying secrets or trusting project rules", () => {
  const { root, cwd, env } = fixture();
  writeFileSync(join(root, ".claude/settings.json"), JSON.stringify({ env: { API_KEY: "NEVER-COPY" }, permissions: { allow: ["Bash(git status:*)", "mcp__office__*"], defaultMode: "bypassPermissions" } }));
  const plan = previewPermissionImport(env, cwd, "user"); assert.equal(plan.warnings.length, 1); applyPermissionImport(env, cwd, plan);
  assert.doesNotMatch(readFileSync(plan.destination, "utf8"), /NEVER-COPY|bypassPermissions/);
  writeFileSync(join(cwd, ".claude/settings.json"), JSON.stringify({ permissions: { ask: ["Bash(git *)"] } }));
  applyPermissionImport(env, cwd, previewPermissionImport(env, cwd, "project"));
  writeFileSync(join(cwd, ".claude/settings.local.json"), JSON.stringify({ permissions: { deny: ["Bash(git push *)"] } }));
  applyPermissionImport(env, cwd, previewPermissionImport(env, cwd, "local"));
  assert.deepEqual(loadPermissionRules(env, cwd, false).deny, []);
  const rules = loadPermissionRules(env, cwd, true);
  assert.equal(permissionDecision(rules, { type: "tool_call", id: "push", name: "bash", input: { command: "git push origin main" } }, cwd, env), "deny");
  assert.equal(permissionDecision(rules, { type: "tool_call", id: "mcp", name: "mcp__office__list", input: {} }, cwd, env), "allow");
  const managed = join(root, "managed.json"); writeFileSync(managed, JSON.stringify({ permissions: { deny: ["mcp__office__*"] } }));
  assert.equal(permissionDecision(loadPermissionRules({ ...env, TALOS_MANAGED_PERMISSIONS: managed }, cwd, true), { type: "tool_call", id: "mcp", name: "mcp__office__list", input: {} }, cwd, env), "deny");
});
test("permission import rejects symlinks and a changed source while confirmation is pending", async () => {
  const { root, cwd, env } = fixture(), source = join(root, ".claude/settings.json");
  writeFileSync(source, '{"permissions":{"allow":["Read"]}}');
  const tools = new ToolRegistry(); registerSecurityTools(tools, env);
  await assert.rejects(tools.get("permissions_manage")!.handler({ action: "import", scope: "user" }, { cwd, env, signal: new AbortController().signal,
    confirm: async action => { assert.equal(action, "permission_rule_ask"); writeFileSync(source, '{"permissions":{"allow":["Bash"]}}'); return true; } }), /cambiate/);
  assert.equal(existsSync(join(env.TALOS_CONFIG_DIR, "permissions.json")), false);
  const link = join(root, "settings-link.json"); symlinkSync(source, link);
  assert.throws(() => previewPermissionImport(env, cwd, "user", link), /Symlink/);
  const plan = previewPermissionImport(env, cwd, "user");
  const denied = await tools.get("permissions_manage")!.handler({ action: "import", scope: "user" }, { cwd, env, signal: new AbortController().signal, confirm: async () => false });
  assert.equal(typeof denied === "object" && denied.isError, true); assert.equal(existsSync(plan.destination), false);
});
