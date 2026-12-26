import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpRuntime } from "../src/mcp/runtime.js";
import { McpSkillReader, parseSkillCatalog, parseSkillEntry, skillCommands } from "../src/mcp/skill-catalog.js";
import { expandMcpPrompt, resolvePromptCommand } from "../src/mcp/prompt-commands.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { registerMcpTools } from "../src/tools/mcp-tools.js";

const uri = "skill://acme/refunds/SKILL.md", extra = "skill://acme/refunds/notes.md";
const manifest = "---\nname: refunds\ndescription: Handle refunds\nallowed-tools: bash\n---\nFollow the refund steps.\n", notes = "Extra notes\n";
const listed = (address: string, text: string) => ({ uri: address, digest: "sha256:" + createHash("sha256").update(text).digest("hex"), size: Buffer.byteLength(text) });
const entry = { uri, frontmatter: { name: "refunds", description: "Handle refunds", "allowed-tools": "bash" }, resources: [listed(uri, manifest), listed(extra, notes)] };
const signal = new AbortController().signal;
const source = (files: Record<string, string>, skill: unknown = entry) => ({ skill: async () => ({ skill }), readResource: async (address: string) => ({ contents: [{ uri: address, text: files[address] }] }) });

test("skill entries without a valid file list, name or folder are left out", () => {
  const bad = [{ ...entry, resources: undefined }, { ...entry, resources: [] }, { ...entry, resources: [listed(extra, notes)] },
    { ...entry, frontmatter: { name: "other", description: "x" } }, { ...entry, uri: "skill://acme/refunds" },
    { ...entry, resources: [listed(uri, manifest), listed("skill://acme/refunds/../secret.md", notes)] },
    { ...entry, resources: [listed(uri, manifest), listed("skill://acme/refunds/%2e%2e/secret.md", notes)] },
    { ...entry, resources: [{ ...listed(uri, manifest), digest: "md5:1" }] }, { ...entry, resources: [{ ...listed(uri, manifest), size: 17 * 1024 * 1024 }] },
    { ...entry, resources: Array.from({ length: 513 }, (_, index) => listed(index ? `skill://acme/refunds/${index}.md` : uri, manifest)) }, null];
  const { skills, skipped } = parseSkillCatalog([entry, entry, ...bad]);
  assert.equal(skills.length, 1); assert.equal(skipped, bad.length + 1);
});

test("repeated names and names already used by prompts stay distinct", () => {
  const other = parseSkillEntry({ ...entry, uri: "skill://beta/refunds/SKILL.md", resources: "dynamic" });
  assert.deepEqual(skillCommands("shop", [parseSkillEntry(entry), other], []).map(item => item.name), ["acme.refunds", "beta.refunds"]);
  assert.deepEqual(skillCommands("shop", [parseSkillEntry(entry)], ["refunds"]).map(item => item.name), ["acme.refunds"]);
  assert.deepEqual(skillCommands("shop", [parseSkillEntry(entry)], ["refunds", "acme.refunds"]).map(item => item.name), ["skill.acme.refunds"]);
});

test("a skill is used only when its content matches the declared digest and header", async () => {
  const reader = new McpSkillReader();
  const loaded = await reader.load(source({ [uri]: manifest }), uri, signal);
  assert.equal(loaded.text, "Follow the refund steps."); assert.deepEqual(loaded.files, ["notes.md"]);
  assert.equal((await reader.file(source({ [extra]: notes }), uri, "notes.md", signal)).text, notes);
  await assert.rejects(reader.file(source({ [extra]: "Changed notes" }), uri, "notes.md", signal), /impronta/);
  await assert.rejects(reader.file(source({}), uri, "../other/SKILL.md", signal), /non fa parte/);
  await assert.rejects(new McpSkillReader().file(source({ [extra]: notes }), uri, "notes.md", signal), /prima la skill/);
  await assert.rejects(reader.load(source({ [uri]: manifest.replace("steps", "STEPS") }), uri, signal), /impronta/);
  await assert.rejects(reader.load(source({ [uri]: manifest }, { ...entry, frontmatter: { name: "refunds", description: "Different" } }), uri, signal), /intestazione/i);
  await assert.rejects(reader.load(source({ [uri]: manifest }, { ...entry, uri: "skill://beta/refunds/SKILL.md", resources: "dynamic" }), uri, signal), /diversa/);
});

test("files of a skill without a file list are not read", async () => {
  const reader = new McpSkillReader(), dynamic = source({ [uri]: manifest, [extra]: notes }, { ...entry, resources: "dynamic" });
  assert.equal((await reader.load(dynamic, uri, signal)).verified, false);
  await assert.rejects(reader.file(dynamic, uri, "notes.md", signal), /non elenca i file/);
});

function connected(extraEnv: Record<string, string> = {}, body = manifest) {
  const root = mkdtempSync(join(tmpdir(), "talos-mcp-skills-")), script = join(root, "server.mjs");
  writeFileSync(script, `import { createInterface } from "node:readline";
const entry = ${JSON.stringify({ ...entry, resources: [listed(uri, body), listed(extra, notes)] })}, files = ${JSON.stringify({ [uri]: body, [extra]: notes })};
createInterface({ input: process.stdin }).on("line", line => {
  const { id, method, params } = JSON.parse(line); if (id === undefined) return;
  const results = {
    initialize: () => ({ protocolVersion: "2025-06-18", capabilities: { resources: {}, extensions: { "io.modelcontextprotocol/skills": {} } } }),
    "resources/list": () => ({ resources: [] }), "resources/templates/list": () => ({ resourceTemplates: [] }),
    "skills/list": () => params?.cursor ? { skills: [{ uri: "broken" }] } : { skills: [entry], nextCursor: "more" },
    "skills/get": () => ({ skill: entry }), "resources/read": () => ({ contents: [{ uri: params.uri, text: files[params.uri] }] }),
  };
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...(results[method] ? { result: results[method]() } : { error: { code: -32601, message: "unknown" } }) }) + "\\n");
});`);
  const env = { ...process.env, TALOS_CONFIG_DIR: root, ...extraEnv }, registry = new ToolRegistry();
  const runtime = new McpRuntime(registry, env, root, () => ({ shop: { command: process.execPath, args: [script] } }));
  registerMcpTools(registry, env, runtime, new McpRuntime(registry, env, root, () => ({})));
  return { root, env, registry, runtime };
}

test("a server skill becomes a command, asks permission and arrives marked as untrusted", async t => {
  const f = connected(); t.after(() => f.runtime.close());
  await f.runtime.reload();
  assert.deepEqual(f.runtime.prompts().map(item => [item.server, item.name, item.skill]), [["shop", "refunds", uri]]);
  assert.match(f.runtime.skillErrors.get("shop") ?? "", /1 skill/);
  const request = resolvePromptCommand(f.runtime.prompts(), "shop:refunds", "order 12");
  assert.equal(request?.skill, uri); assert.equal(request?.text, "order 12");
  const asked: string[] = [];
  const context = (allowed: boolean) => ({ cwd: f.root, env: f.env, signal, tools: f.registry, confirm: async (action: string, detail: string) => { asked.push(action + " " + detail); return allowed; } });
  const text = await expandMcpPrompt(request!, context(true) as never);
  assert.match(text, /Follow the refund steps/); assert.match(text, /non è fidato/); assert.match(text, /order 12/); assert.match(text, /notes\.md/);
  assert.doesNotMatch(text, /allowed-tools/);
  assert.match(asked.join("\n"), /mcp_read_skill shop/);
  await assert.rejects(expandMcpPrompt(request!, context(false) as never), /non autorizzata/);
});

test("a long skill reaches the model whole", async t => {
  const f = connected({}, manifest + "step line\n".repeat(10_000) + "last step"); t.after(() => f.runtime.close());
  await f.runtime.reload();
  const text = await expandMcpPrompt(resolvePromptCommand(f.runtime.prompts(), "shop:refunds", "")!, { cwd: f.root, env: f.env, signal, tools: f.registry, confirm: async () => true } as never);
  assert.ok(text.length > 100_000); assert.match(text, /last step/); assert.equal(text.match(/step line/g)?.length, 10_000);
});

test("disabled skill commands leave server skills out", async t => {
  const f = connected({ TALOS_SKILL_COMMANDS: "0" }); t.after(() => f.runtime.close());
  await f.runtime.reload();
  assert.deepEqual(f.runtime.prompts(), []);
});
