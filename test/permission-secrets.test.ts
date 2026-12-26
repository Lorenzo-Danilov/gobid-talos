import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ruleHasSecret } from "../src/core/permission-secrets.js";
import { loadPermissionRules, sessionPermissionRules } from "../src/core/permission-rules.js";
import { applyHookPermissionUpdates } from "../src/hooks/permission-updates.js";
import { registerSecurityTools } from "../src/tools/security.js";
import { ToolRegistry } from "../src/tools/registry.js";

const FAKE = ["Finto", "Valore", "123456"].join("X"), LIVE = ["ambiente", "FINTO", "987654"].join("Z");
const SECRET_RULE = "Bash(curl --token " + FAKE + " https://example.test)";

function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "talos-permission-secrets-")), cwd = join(root, "p"); mkdirSync(cwd);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), DEMO_TOKEN: LIVE }, tools = new ToolRegistry();
  registerSecurityTools(tools, env);
  return { root, cwd, env, tool: tools.get("permissions_manage")!, session: { id: "s", history: () => [] }, signal: new AbortController().signal, file: join(root, "config", "permissions.json") };
}
const text = (value: unknown) => typeof value === "string" ? value : String((value as { output?: string }).output ?? "");

test("riconosce i segreti noti, quelli dell'ambiente e le assegnazioni, non le regole comuni", () => {
  const env = { DEMO_TOKEN: LIVE };
  for (const rule of [SECRET_RULE, "Bash(x " + LIVE + ")", "Bash(API_KEY=" + FAKE + " npm run x)", "Bash(git clone https://u:" + FAKE + "@example.test/r)", "Bash(x gh" + "p_" + "a1B2".repeat(9) + ")"]) assert.equal(ruleHasSecret(rule, env), true, rule);
  for (const rule of ["Bash(npm run test:*)", "Bash(TOKEN=$TOKEN npm x)", "Read(~/.ssh/**)", "mcp__a__b(secret_name:produzione)", "Bash(npm config set token *)", "WebFetch(domain:example.test)"]) assert.equal(ruleHasSecret(rule, env), false, rule);
});

test("una regola con un segreto vale in sessione, non finisce su disco e l'utente lo sa", async t => {
  const { cwd, env, tool, session, signal, file } = fixture(t);
  let shown = "";
  const out = text(await tool.handler({ action: "set", rules: { allow: ["Read"], deny: [SECRET_RULE] } }, { cwd, env, signal, liveSession: () => session, confirm: async (_action, detail) => { shown = detail; return true; } }));
  assert.ok(!readFileSync(file, "utf8").includes(FAKE));
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).allow, ["Read"]);
  assert.deepEqual(sessionPermissionRules(session).deny, [SECRET_RULE]);
  assert.ok(loadPermissionRules(env, cwd, false, session).deny.includes(SECRET_RULE));
  assert.match(shown, /solo in questa sessione/); assert.match(out, /solo in questa sessione/); assert.ok(!out.includes(FAKE));
});

test("senza una sessione il divieto con segreto non sparisce in silenzio", async t => {
  const { cwd, env, tool, signal, file } = fixture(t);
  const out = await tool.handler({ action: "set", rules: { deny: [SECRET_RULE] } }, { cwd, env, signal, confirm: async () => true });
  assert.equal((out as { isError?: boolean }).isError, true); assert.match(text(out), /non vengono salvate/); assert.equal(existsSync(file), false);
});

test("importazione e aggiornamenti degli hook seguono la stessa regola", async t => {
  const { root, cwd, env, tool, session, signal, file } = fixture(t);
  mkdirSync(join(root, ".claude")); writeFileSync(join(root, ".claude", "settings.json"), JSON.stringify({ permissions: { allow: ["Bash(git status)", SECRET_RULE] } }));
  const base = { cwd, env, signal, liveSession: () => session, confirm: async () => true };
  await tool.handler({ action: "import", scope: "user" }, base);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).allow, ["Bash(git status)"]);
  assert.deepEqual(sessionPermissionRules(session).allow, [SECRET_RULE]);
  const other = {};
  await applyHookPermissionUpdates({ env, cwd, trusted: true, session: other, signal, confirm: async () => true,
    values: [{ type: "addRules", destination: "localSettings", behavior: "ask", rules: [{ toolName: "Bash", ruleContent: "echo " + LIVE }, { toolName: "Write" }] }] });
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, ".talos", "permissions.local.json"), "utf8")).ask, ["Write"]);
  assert.deepEqual(sessionPermissionRules(other).ask, ["Bash(echo " + LIVE + ")"]);
});
