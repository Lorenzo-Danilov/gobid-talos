import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bashTool } from "../src/tools/builtin.js";
import { modProcessRun } from "../src/tools/mod-process.js";
import { mentionedAskPaths } from "../src/tools/sandbox-read-request.js";
import { sandboxAskPaths, sandboxBackend, sandboxFingerprint, sandboxPolicy, saveSandboxPolicy } from "../src/core/sandbox.js";
import type { ToolContext } from "../src/core/types.js";

const VALUE = ["valore", "finto", "77"].join("-"), OTHER = ["altro", "finto", "88"].join("-");
const text = (value: unknown) => typeof value === "string" ? value : String((value as { output?: string }).output ?? "");

function fixture(t: { after(fn: () => void): void }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-ask-read-"))), cwd = join(root, "progetto"), aws = join(root, ".aws");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const path of [cwd, join(aws, "chiuso"), join(root, ".ssh"), join(root, "config")]) mkdirSync(path, { recursive: true });
  writeFileSync(join(aws, "config"), VALUE); writeFileSync(join(aws, "chiuso", "x"), OTHER); writeFileSync(join(root, ".ssh", "chiave"), OTHER); writeFileSync(join(root, "config", "interno"), OTHER);
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config") }; delete env["TALOS_NO_GLOBAL_CONFIG"]; delete env["TALOS_SANDBOX"];
  const base = { enabled: true, network: false, protectCredentials: true, writePaths: [], denyReadPaths: [join(aws, "chiuso")] };
  const asked: string[] = []; let answer = true;
  const ctx = { cwd, env, signal: new AbortController().signal, confirm: async (action: string, detail: string) => { if (action !== "permission_rule_ask") return true; asked.push(detail); return answer; } } as unknown as ToolContext;
  return { root, cwd, aws, env, base, asked, ctx, reply: (value: boolean) => { answer = value; } };
}

test("spenta di base, salvata solo se richiesta e mai sulla cartella di Talos", t => {
  const { root, cwd, aws, env, base } = fixture(t);
  saveSandboxPolicy(env, base); const before = sandboxFingerprint(env);
  assert.equal("askReadPaths" in sandboxPolicy(env), false); assert.equal("askReadPaths" in JSON.parse(readFileSync(join(root, "config", "sandbox.json"), "utf8")), false); assert.deepEqual(sandboxAskPaths(sandboxPolicy(env), cwd, env), []);
  symlinkSync(join(root, "config"), join(root, "scorciatoia"));
  saveSandboxPolicy(env, { ...base, askReadPaths: ["~/.aws", "~/config", "~/config/interno", "~/scorciatoia", "~", "/", "~/assente"] });
  assert.notEqual(sandboxFingerprint(env), before); assert.deepEqual(sandboxAskPaths(sandboxPolicy(env), cwd, env), [aws]);
});

test("riconosce il percorso scritto in modi diversi", t => {
  const { root, cwd, aws, env } = fixture(t), found = (command: string) => mentionedAskPaths(command, cwd, [aws], env).length === 1;
  for (const command of ["cat ~/.aws/config", "cat $HOME/.aws/config", "cat \"${HOME}/.aws/config\"", "cat " + aws + "/config", "cat ../.aws/config", "cd ~/.aws && cat config", "x --file=../.aws/config", "FILE=../.aws/config x", "cat < ~/.aws/config", "bash -c 'cat ../.aws/config'"]) assert.equal(found(command), true, command);
  for (const command of ["cat ~/.aws-altro/config", "ls", "cat ~/.ssh/chiave", "cat " + root + "/.awsome"]) assert.equal(found(command), false, command);
});

test("il percorso si apre solo dopo il consenso, in sola lettura e una volta; gli altri restano negati", { skip: !sandboxBackend() }, async t => {
  const { aws, env, base, asked, ctx, reply } = fixture(t), run = async (command: string) => text(await bashTool.handler({ command }, ctx));
  saveSandboxPolicy(env, base); assert.ok(!(await run("cat ~/.aws/config")).includes(VALUE)); assert.equal(asked.length, 0);
  saveSandboxPolicy(env, { ...base, askReadPaths: ["~/.aws"] });
  assert.ok((await run("cat ~/.aws/config")).includes(VALUE)); assert.equal(asked.length, 1); assert.ok(asked[0]!.includes(aws));
  assert.ok(!(await run("cat ~/.aws/chiuso/x")).includes(OTHER)); assert.ok(!(await run("cat ~/.ssh/chiave ~/config/interno")).includes(OTHER));
  await run("echo rotto > ~/.aws/config"); assert.equal(readFileSync(join(aws, "config"), "utf8"), VALUE);
  const count = asked.length; assert.ok(!(await run("d=.a; cat ~/${d}ws/config")).includes(VALUE)); assert.equal(asked.length, count);
  reply(false); assert.match(await run("cat ~/.aws/config"), /non autorizzata/);
  await assert.rejects(async () => modProcessRun.handler({ argv: ["cat", join(aws, "config")] }, ctx), /non autorizzata/);
  reply(true); assert.ok(text(await modProcessRun.handler({ argv: ["cat", join(aws, "config")] }, ctx)).includes(VALUE));
});
