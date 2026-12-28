import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { permissionDecision, type PermissionRules } from "../src/core/permission-rules.js";
import { resolveSandboxNetworkAddresses, normalizeSandboxNetworkRules } from "../src/core/sandbox-network-policy.js";
import { sandboxBackend, sandboxProcess } from "../src/core/sandbox.js";
import type { ToolContext } from "../src/core/types.js";
import { structuredHttpRequest } from "../src/tools/http-request.js";
import { buildConfig } from "../src/core/config.js";
import { resourcesRequiringTrust } from "../src/core/trust.js";
import { globToRegExp } from "../src/tools/name-glob.js";
import { editTool, writeTool } from "../src/tools/builtin.js";
import { autoApproves } from "../src/tui/perm-mode.js";

function folder(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), "talos-guardrail-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
const decide = (rules: Partial<PermissionRules>, name: string, input: Record<string, unknown>, cwd = "/tmp/progetto") => permissionDecision({ allow: [], ask: [], deny: [], ...rules }, { type: "tool_call", id: "x", name, input }, cwd, {});

test("naming an MCP server covers all its tools and no other server", () => {
  assert.equal(decide({ deny: ["mcp__github"] }, "mcp__github__crea", {}), "deny");
  assert.equal(decide({ deny: ["mcp__github"] }, "mcp__github_altro__crea", {}), "none");
  assert.equal(decide({ deny: ["mcp__github__crea"] }, "mcp__github__crea_tutto", {}), "none");
});

test("files that run code later are not covered by a general permission", t => {
  const root = folder(t), rules = { allow: ["Edit", "Write", "Edit(**)"] };
  mkdirSync(join(root, ".git", "hooks"), { recursive: true }); symlinkSync(join(root, ".git"), join(root, "innocuo"));
  for (const path of [".git/hooks/pre-commit", ".npmrc", ".bashrc", "sotto/.husky/pre-push", ".talos/hooks.json", "innocuo/config", join(root, ".git/config")]) assert.equal(decide(rules, "write_file", { path }, root), "none", path);
  for (const path of ["src/a.ts", ".gitignore", ".github/workflows/ci.yml", ".talos/skills/a/SKILL.md"]) assert.equal(decide(rules, "write_file", { path }, root), "allow", path);
  assert.equal(decide({ allow: ["Edit(.npmrc)"] }, "edit_file", { path: ".npmrc" }, root), "allow");
  assert.equal(autoApproves("acceptEdits", "write_file", "append .git/hooks/pre-commit"), false);
  assert.equal(autoApproves("acceptEdits", "write_file", "src/a.ts"), true);
});

test("a ban on one command leaves ordinary chains free and still finds it inside them", { skip: process.platform === "win32" }, () => {
  const verdict = (command: string) => decide({ deny: ["Bash(git push *)"] }, "bash", { command });
  for (const command of ["ls | wc -l", "cd a && ls", "echo a > b.txt", "npm test 2>&1 | tail -5", "ls; pwd", "ls &> out"]) assert.equal(verdict(command), "none", command);
  for (const command of ["ls && git push", "ls; git push origin", "ls | git push x", "echo git push | sh", "echo 'git push' | at now", "trap 'git push' EXIT; ls", "hash -p /usr/bin/git ls; ls push", "PATH=/x; ls", "A=git; $A push", "ls && sh x",
    "ls && (git push)", "echo x | sed 's/x/git push/e'", "cd a && {git,push}", "ls\ngit push", "ls > a; g\\it push", "alias x='git push'; x", "git push > a", "> a git push", "2>&1 git push"]) assert.equal(verdict(command), "deny", command);
});

test("an isolated command cannot leave a hook or setting that git would run outside", { skip: process.platform !== "linux" || !sandboxBackend() }, t => {
  const root = folder(t), cwd = join(root, "progetto"), env = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, ".talos") };
  mkdirSync(cwd); mkdirSync(join(root, ".talos"));
  assert.equal(spawnSync("git", ["init", "-q", cwd]).status, 0);
  rmSync(join(cwd, ".git", "hooks"), { recursive: true, force: true });
  writeFileSync(join(root, ".talos", "sandbox.json"), '{"enabled":true,"network":false}', { mode: 0o600 });
  const run = (script: string) => { const box = sandboxProcess("sh", ["-c", script], { cwd, env }); try { return spawnSync(box.command, box.args, { cwd, env: box.env, encoding: "utf8" }); } finally { box.cleanup(); } };
  const config = readFileSync(join(cwd, ".git", "config"), "utf8");
  assert.notEqual(run("echo x > .git/hooks/pre-commit").status, 0);
  assert.notEqual(run("git config core.hooksPath altrove").status, 0);
  assert.notEqual(run("mv .git vecchia").status, 0);
  assert.equal(existsSync(join(cwd, ".git", "hooks", "pre-commit")), false);
  assert.equal(readFileSync(join(cwd, ".git", "config"), "utf8"), config);
  const commit = run("echo a > a && git add a && git -c user.name=t -c user.email=t@example.com commit -qm prova");
  assert.equal(commit.status, 0, commit.stderr);
});

test("denied sites stay closed for ordinary web reads and redirects", async t => {
  const root = folder(t), env = { HOME: root, TALOS_CONFIG_DIR: root }, ctx = { cwd: root, env, signal: new AbortController().signal } as unknown as ToolContext;
  writeFileSync(join(root, "sandbox.json"), JSON.stringify({ enabled: true, network: true, deniedDomains: ["vietato.example"] }), { mode: 0o600 });
  const original = globalThis.fetch, asked: string[] = [];
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (url: URL) => { asked.push(String(url)); return new Response("", { status: 302, headers: { location: "https://sotto.vietato.example/" } }); }) as unknown as typeof fetch;
  await assert.rejects(structuredHttpRequest({ url: "https://vietato.example/a" }, ctx), /vietato/);
  assert.deepEqual(asked, []);
  await assert.rejects(structuredHttpRequest({ url: "https://libero.example/" }, ctx), /vietato/);
  assert.deepEqual(asked, ["https://libero.example/"]);
});

test("opening the private network does not open the cloud credentials address", async () => {
  const rules = normalizeSandboxNetworkRules({ allowedDomains: ["interno.example", "169.254.169.254"], allowPrivateNetwork: true });
  const reach = (address: string) => resolveSandboxNetworkAddresses(rules, "interno.example", 443, async () => [{ address, family: address.includes(":") ? 6 : 4 }]);
  assert.deepEqual(await reach("10.0.0.5"), ["10.0.0.5"]);
  for (const address of ["169.254.169.254", "169.254.170.2", "::ffff:169.254.169.254", "fd00:ec2::254"]) await assert.rejects(reach(address), /non consentito/, address);
  await assert.rejects(resolveSandboxNetworkAddresses(rules, "169.254.169.254", 80), /non consentito/);
});

test("a project that is not trusted cannot loosen its own permissions", t => {
  const root = folder(t), env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config") }, cwd = join(root, "progetto");
  mkdirSync(join(cwd, ".talos"), { recursive: true });
  const written = (config: object) => writeFileSync(join(cwd, ".talos", "config.json"), JSON.stringify(config));
  written({ permMode: "bypassPermissions", bypassLevel: "all", statusLine: ["sh", "-c", "x"] });
  assert.deepEqual(resourcesRequiringTrust(cwd), [".talos/config.json"]);
  const closed = buildConfig({ cwd, env, projectTrusted: false });
  assert.deepEqual([closed.permMode, closed.bypassLevel, closed.statusLine], ["normal", "safe", undefined]);
  assert.equal(buildConfig({ cwd, env, projectTrusted: true }).permMode, "bypassPermissions");
  written({ permMode: "plan", model: "a/b" });
  assert.deepEqual(resourcesRequiringTrust(cwd), []);
  assert.equal(buildConfig({ cwd, env, projectTrusted: false }).permMode, "plan");
});

test("file name patterns take alternatives", () => {
  const found = (pattern: string) => ["a.json", "b.yaml", "src/c.json", "{x}.md"].filter(name => globToRegExp(pattern).test(name));
  assert.deepEqual(found("*.{json,yaml}"), ["a.json", "b.yaml"]);
  assert.deepEqual(found("{src/{c,d},a}.json"), ["a.json", "src/c.json"]);
  assert.deepEqual(found("{x}.md"), ["{x}.md"]);
  assert.deepEqual(found("{a.json"), []);
});

test("a file that is not UTF-8 is left as it was", async t => {
  const root = folder(t), path = join(root, "latin.txt"), bytes = Buffer.from([0x63, 0x69, 0x74, 0x74, 0xe0, 0x0a, 0x75, 0x6e, 0x6f, 0x0a]);
  writeFileSync(path, bytes);
  const ctx = { cwd: root, env: { HOME: root }, signal: new AbortController().signal, confirm: async () => true } as unknown as ToolContext;
  const text = (value: unknown) => typeof value === "string" ? value : JSON.stringify(value);
  assert.match(text(await editTool.handler({ path: "latin.txt", old_string: "uno", new_string: "due" }, ctx)), /UTF-8/);
  assert.match(text(await writeTool.handler({ path: "latin.txt", content: "è", append: true }, ctx)), /UTF-8/);
  assert.deepEqual(readFileSync(path), bytes);
});
