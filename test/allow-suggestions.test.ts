import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acceptAllowSuggestion, allowSuggestions, suggestedAllowRules } from "../src/core/allow-suggestions.js";
import { loadPermissionRules, permissionDecision } from "../src/core/permission-rules.js";

const used = (command: string, times = 3, extra: Readonly<Record<string, unknown>> = {}) => Array.from({ length: times }, (_, index) => ({ session: `s${index % 2}`, tool: "bash", input: { command, ...extra }, isError: false, pending: false }));
const suggest = (actions: Parameters<typeof suggestedAllowRules>[0], decide = () => "none") => suggestedAllowRules(actions, { env: {}, cwd: "/" }, decide).map(item => item.rule);

test("only frequent read-only commands are proposed, most used first", () => {
  assert.deepEqual(suggestedAllowRules([...used("git status", 4), ...used("ls -la src", 6), ...used("git diff --stat", 2)], { env: {}, cwd: "/" }, () => "none"),
    [{ rule: "Bash(ls -la src)", uses: 6, chats: 2 }, { rule: "Bash(git status)", uses: 4, chats: 2 }]);
});

test("nothing that writes, runs code, joins commands or could match more than itself", () => {
  for (const command of ["npm test", "python x.py", "node -v", "bash -c ls", "sudo ls", "git push", "git log --output=x", "find . -delete", "ls; rm x", "ls | wc", "ls $HOME", "ls *.ts", "cat a?b", "ls > x", "rg 'a --pre sh' x", "FOO=1 git status", "cat .env", "env", "printenv", "printenv HOME", "cat ~/.ssh/id_rsa", "cat /home/me/.ssh/id_rsa", "cat /proc/self/environ", "cat .ssh/id_rsa", "grep -r key ../other", "cat ..", "rg --file=/etc/hosts x", "cat /home/me/.aws/credentials", "head /home/me/.talos/credentials.json"])
    assert.deepEqual(suggest(used(command)), [], command);
  assert.deepEqual(suggest(used("git status", 3, { unsandboxed: true })), []);
  assert.deepEqual(suggest(used("git status").map(action => ({ ...action, isError: true }))), []);
});

test("commands that already have a rule are left out", () => {
  for (const decision of ["allow", "ask", "deny"]) assert.deepEqual(suggest(used("git status"), () => decision), [], decision);
});

test("past chats are read, one accepted rule covers exactly that command and disappears from the list", t => {
  const root = mkdtempSync(join(tmpdir(), "allow-suggestions-")), config = join(root, "config"), sessionDir = join(root, "sessions"), managed = join(root, "managed.json");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(config); mkdirSync(sessionDir);
  const rows = Array.from({ length: 3 }, (_, index) => [
    { id: `a${index}`, ts: index + 1, message: { role: "assistant", content: [{ type: "tool_call", id: `c${index}`, name: "execute", input: { mode: "call", tool: "bash", args: { command: "git status" } } }] } },
    { id: `b${index}`, ts: index + 1, message: { role: "tool", content: [{ type: "tool_result", callId: `c${index}`, output: "clean", isError: false }] } },
  ]).flat();
  writeFileSync(join(sessionDir, "one.jsonl"), rows.map(row => JSON.stringify(row)).join("\n") + "\n");
  writeFileSync(join(config, "permissions.json"), JSON.stringify({ deny: ["Bash(rm *)"] }));
  const env: NodeJS.ProcessEnv = { HOME: root, TALOS_CONFIG_DIR: config, TALOS_MANAGED_PERMISSIONS: managed }, scope = { env, cwd: root, trusted: false, sessionDir };
  assert.deepEqual(allowSuggestions(scope), [{ rule: "Bash(git status)", uses: 3, chats: 1 }]);
  acceptAllowSuggestion(env, "Bash(git status)");
  const rules = loadPermissionRules(env, root), decide = (command: string) => permissionDecision(rules, { type: "tool_call", id: "1", name: "bash", input: { command } }, root, env);
  assert.deepEqual(rules, { allow: ["Bash(git status)"], ask: [], deny: ["Bash(rm *)"] });
  assert.deepEqual(["git status", "git status -s", "git status; ls", "git status; rm a"].map(decide), ["allow", "none", "none", "deny"]);
  assert.deepEqual(allowSuggestions(scope), []);
  writeFileSync(join(config, "permissions.json"), "{}");
  writeFileSync(managed, JSON.stringify({ allowManagedPermissionRulesOnly: true }));
  assert.deepEqual(allowSuggestions(scope), []);
});
