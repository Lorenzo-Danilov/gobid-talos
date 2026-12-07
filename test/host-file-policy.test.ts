import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, symlinkSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { bootstrap } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import type { AgentEvent, HostFilePolicy, Provider, ToolContext } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { architectureMapTool, editTool, globTool, grepTool, lsTool, readTool, writeTool } from "../src/tools/builtin.js";

const hidden = (path: string) => basename(path).startsWith(".env") || basename(path) === "private.md";
const policy: HostFilePolicy = {
  visible: path => !hidden(path),
  access: (path) => { if (hidden(path)) throw new Error(`file escluso dall'host: ${basename(path)}`); },
};

function workspace() {
  const cwd = mkdtempSync(join(tmpdir(), "talos-host-file-policy-"));
  writeFileSync(join(cwd, ".env"), "API_KEY=segreto-123\n");
  writeFileSync(join(cwd, ".env.local"), "API_KEY=segreto-456\n");
  writeFileSync(join(cwd, "private.md"), "API_KEY nota privata\n");
  mkdirSync(join(cwd, "src"));
  writeFileSync(join(cwd, "src", "app.ts"), "export const API_KEY = process.env.API_KEY;\n");
  return cwd;
}

const ctx = (cwd: string, filePolicy?: HostFilePolicy): ToolContext => ({
  cwd, signal: new AbortController().signal, confirm: async () => true, ...(filePolicy ? { filePolicy } : {}),
});
const text = (value: unknown) => typeof value === "string" ? value : String((value as { output?: string }).output ?? "");

test("la policy protegge anche file e antenati risolti tramite symlink", async t => {
  const cwd = workspace();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  try { symlinkSync(join(cwd, "private.md"), join(cwd, "alias.md")); }
  catch (error) { if (process.platform === "win32" && (error as NodeJS.ErrnoException).code === "EPERM") { t.skip("Symlink privilege unavailable"); return; } throw error; }
  for (const fsRoots of [undefined, [cwd]]) {
    const context = { ...ctx(cwd, policy), ...(fsRoots ? { fsRoots } : {}) };
    assert.match(text(await readTool.handler({ path: "alias.md" }, context)), /file escluso/);
    assert.match(text(await writeTool.handler({ path: "alias.md", content: "changed" }, context)), /file escluso/);
    assert.match(text(await editTool.handler({ path: "alias.md", old_string: "nota", new_string: "changed" }, context)), /file escluso/);
  }
  assert.equal(readFileSync(join(cwd, "private.md"), "utf8"), "API_KEY nota privata\n");
  mkdirSync(join(cwd, "blocked"));
  symlinkSync(join(cwd, "blocked"), join(cwd, "alias-dir"), "junction");
  const context = ctx(cwd, { access: path => { if (path.startsWith(join(cwd, "blocked"))) throw new Error("file escluso"); } });
  assert.match(text(await writeTool.handler({ path: "alias-dir/new.txt", content: "changed" }, context)), /file escluso/);
  assert.equal(existsSync(join(cwd, "blocked", "new.txt")), false);
});

test("la policy dell'host nega lettura e scrittura dei file esclusi", async (t) => {
  const cwd = workspace();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const read = await readTool.handler({ path: ".env" }, ctx(cwd, policy));
  assert.match(text(read), /file escluso dall'host: \.env/);
  assert.doesNotMatch(text(read), /segreto/);

  assert.match(text(await writeTool.handler({ path: ".env.production", content: "X=1" }, ctx(cwd, policy))), /file escluso/);
  assert.equal(existsSync(join(cwd, ".env.production")), false);
  assert.match(text(await editTool.handler({ path: "private.md", old_string: "nota", new_string: "x" }, ctx(cwd, policy))), /file escluso/);
});

test("grep, glob, list_dir e la mappa non mostrano i file nascosti dall'host", async (t) => {
  const cwd = workspace();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const grep = text(await grepTool.handler({ pattern: "API_KEY" }, ctx(cwd, policy)));
  assert.match(grep, /src\/app\.ts:1/);
  assert.doesNotMatch(grep, /segreto|nota privata|private\.md/);
  assert.match(text(await grepTool.handler({ pattern: "API_KEY", path: ".env" }, ctx(cwd, policy))), /file escluso/);

  const glob = text(await globTool.handler({ pattern: "*.md" }, ctx(cwd, policy)));
  assert.doesNotMatch(glob, /private\.md/);

  const list = text(await lsTool.handler({ path: "." }, ctx(cwd, policy)));
  assert.match(list, /src\//);
  assert.doesNotMatch(list, /\.env|private\.md/);

  const map = text(await architectureMapTool.handler({}, ctx(cwd, { visible: path => !path.endsWith("app.ts") })));
  assert.doesNotMatch(map, /app\.ts/);
});

test("senza policy i tool file si comportano come prima", async (t) => {
  const cwd = workspace();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  assert.match(text(await readTool.handler({ path: "private.md" }, ctx(cwd))), /nota privata/);
  assert.match(text(await lsTool.handler({ path: "." }, ctx(cwd))), /\.env[\s\S]*private\.md/);
  assert.match(text(await grepTool.handler({ pattern: "API_KEY" }, ctx(cwd))), /private\.md/);
});

test("la policy passata al bootstrap arriva ai tool durante un turno", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "talos-host-file-policy-turn-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = workspace();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const home = join(root, "home");
  mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, TALOS_CONFIG_DIR: join(root, "config"), TALOS_DEFAULT_TRUST: "deny",
    TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0", TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0" };
  const harness = await bootstrap({ cwd, env, filePolicy: policy });
  t.after(() => harness.dispose?.());
  assert.equal(harness.filePolicy, policy);
  const deps = harness.deps(async () => true);
  assert.equal(deps.filePolicy, policy);

  const tools = new ToolRegistry();
  tools.register(grepTool);
  let requests = 0, seen = "";
  const provider: Provider = { id: "test", models: ["test"], complete: async request => {
    requests += 1;
    if (requests === 1) return { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "grep-1", name: "grep", input: { pattern: "API_KEY" } }] };
    const result = request.messages.at(-1)!.content[0]!;
    seen = result.type === "tool_result" ? result.output : "";
    return { text: "Fatto.", stopReason: "end", toolCalls: [] };
  } };
  const events: AgentEvent[] = [];
  await runTurn({ ...deps, tools, provider }, "Cerca API_KEY", event => events.push(event), new AbortController().signal);
  assert.match(seen, /src\/app\.ts:1/);
  assert.doesNotMatch(seen, /segreto|private\.md/);
});

