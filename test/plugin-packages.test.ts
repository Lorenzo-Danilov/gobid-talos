import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { taggedPluginSource } from "../src/plugins/dependency-tags.js";
import { pluginDigest } from "../src/plugins/files.js";
import { installPluginPlan } from "../src/plugins/install-plan.js";
import { PluginLsp } from "../src/plugins/lsp.js";
import { refreshMarketplace } from "../src/plugins/marketplaces.js";
import { sessionPluginDirs } from "../src/plugins/session-plugin-dirs.js";
import { preparePluginSource } from "../src/plugins/sources.js";
import { installedPluginRoot } from "../src/plugins/store.js";
import { inspectPlugin } from "../src/plugins/manifest.js";

function zip(files: Readonly<Record<string, string>>, mode = 0o100644): Buffer {
  const locals: Buffer[] = [], index: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const title = Buffer.from(name), plain = Buffer.from(text), packed = deflateRawSync(plain), local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(title.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(plain.length, 24); entry.writeUInt16LE(title.length, 28);
    entry.writeUInt32LE((mode << 16) >>> 0, 38); entry.writeUInt32LE(offset, 42);
    locals.push(local, title, packed); index.push(entry, title); offset += 30 + title.length + packed.length;
  }
  const end = Buffer.alloc(22), size = Buffer.concat(index).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...index, end]);
}

function place(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "talos-pacchetti-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path: string, value: string | Buffer, mode?: number) => { const file = join(root, path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, value, mode ? { mode } : {}); return file; };
  const plugin = (path: string, name: string, extra: object = {}) => { put(`${path}/.claude-plugin/plugin.json`, JSON.stringify({ name, version: "1.0.0", description: "x", ...extra })); return join(root, path); };
  const env = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "0", TALOS_PLUGIN_DIRS: "" } as NodeJS.ProcessEnv;
  return { root, put, plugin, env, ctx: { cwd: root, env, signal: new AbortController().signal, confirm: async () => true } };
}

test("a plugin comes from a .zip file and unsafe archives are refused", async t => {
  const { root, put, env } = place(t), manifest = JSON.stringify({ name: "zippato", version: "1.0.0", description: "x" });
  put("buono.zip", zip({ "zippato-main/.claude-plugin/plugin.json": manifest, "zippato-main/skills/uno/SKILL.md": "---\nname: uno\ndescription: x\n---\nx" }));
  const prepared = await preparePluginSource("buono.zip", root, env);
  assert.deepEqual([inspectPlugin(prepared.path).name, inspectPlugin(prepared.path).skills.length], ["zippato", 1]);
  prepared.cleanup(); assert.equal(existsSync(prepared.path), false);
  const session = await sessionPluginDirs(["buono.zip"], [], root, env);
  assert.equal(inspectPlugin(session.value!).name, "zippato"); session.cleanup();
  put("fuori.zip", zip({ "../fuori.txt": "x" })); put("link.zip", zip({ "link": "/etc/passwd" }, 0o120777)); put("rotto.zip", "non sono un archivio, solo un testo");
  await assert.rejects(preparePluginSource("fuori.zip", root, env), /percorso non ammesso/);
  await assert.rejects(preparePluginSource("link.zip", root, env), /collegamento non ammesso/);
  await assert.rejects(preparePluginSource("rotto.zip", root, env), /Archivio .zip non valido/);
  assert.equal(existsSync(join(root, "..", "fuori.txt")), false);
});

test("the packages of a plugin are installed with it and count in its fingerprint", { skip: process.platform === "win32" }, async t => {
  const { root, put, plugin, env, ctx } = place(t), source = plugin("p", "p");
  put("p/node_modules/dato/index.js", "module.exports = 1"); mkdirSync(join(source, "node_modules/.bin")); symlinkSync("../dato/index.js", join(source, "node_modules/.bin/dato"));
  const before = pluginDigest(source);
  await installPluginPlan(env, source, true, "Cartella", ctx);
  const installed = installedPluginRoot(env, "p");
  assert.equal(readFileSync(join(installed, "node_modules/dato/index.js"), "utf8"), "module.exports = 1");
  assert.equal(existsSync(join(installed, "node_modules/.bin")), false);
  put("p/node_modules/dato/index.js", "module.exports = 2");
  assert.notEqual(pluginDigest(source), before);
  const log = put("npm.log", "");
  put("bin/npm", `#!/bin/sh\necho "$@" >> '${log}'\n[ "$1" = pack ] || exit 0\nmkdir package\necho '{"dependencies":{"dato":"1"}}' > package/package.json\ntar -czf a.tgz package\nrm -r package\n`, 0o755);
  (await preparePluginSource("npm:acme", root, { ...env, PATH: join(root, "bin") + ":" + process.env["PATH"] })).cleanup();
  assert.match(readFileSync(log, "utf8"), /install --omit=dev --ignore-scripts/);
});

test("the version of a dependency is found among the tags, never past a fixed commit", { skip: process.platform === "win32" }, async t => {
  const market = { source: "acme/catalogo", path: "/cache/catalogo" }, signal = new AbortController().signal;
  const tags = async () => ["base--v1.2.0", "base--v1.10.0", "base--v2.0.0", "altro--v1.99.0", "v1.50.0"];
  const find = (range: string, candidate: string) => taggedPluginSource("base", range, candidate, market, {}, signal, tags);
  assert.equal(await find("^1.0.0", "/cache/catalogo/plugins/base"), "https://github.com/acme/catalogo.git#base--v1.10.0&path=plugins/base");
  assert.equal(await find("^1.11.0", "https://github.com/acme/base.git"), "https://github.com/acme/base.git#v1.50.0");
  assert.equal(await find("^3.0.0", "/cache/catalogo/plugins/base"), undefined);
  assert.equal(await find("^1.0.0", "https://github.com/acme/base.git#commit=abcdef1"), undefined);
  const { root, put, plugin, env, ctx } = place(t);
  put("bin/git", `#!/bin/sh\nfor last; do :; done\nversion=2.0.0\ncase "$*" in *base--v1.4.0*) version=1.4.0;; esac\nmkdir -p "$last/base/.claude-plugin" "$last/.claude-plugin"\necho "{\\"name\\":\\"base\\",\\"version\\":\\"$version\\",\\"description\\":\\"x\\"}" > "$last/base/.claude-plugin/plugin.json"\necho '{"name":"catalogo","plugins":[{"name":"base","source":"./base"}]}' > "$last/.claude-plugin/marketplace.json"\n`, 0o755);
  const tools = { ...env, PATH: join(root, "bin") + ":" + process.env["PATH"] };
  await refreshMarketplace(tools, "acme/catalogo", signal, undefined, root);
  await installPluginPlan(tools, plugin("app", "app", { dependencies: [{ name: "base", version: "^1.0.0" }] }), true, "Cartella", { ...ctx, env: tools }, false, undefined, true, async () => ["base--v1.4.0", "base--v2.0.0"]);
  assert.equal(inspectPlugin(installedPluginRoot(tools, "base")).version, "1.4.0");
});

test("a language server gets its own settings and folder, late reports are awaited and crashes are explained", async t => {
  const { root, put } = place(t), signal = new AbortController().signal, file = put("progetto/a.py", "x");
  const server = put("server.mjs", `let data = Buffer.alloc(0), folder;
const say = message => { const body = JSON.stringify({ jsonrpc: "2.0", ...message }); process.stdout.write("Content-Length: " + Buffer.byteLength(body) + "\\r\\n\\r\\n" + body); };
let uri;
process.stdin.on("data", chunk => { data = Buffer.concat([data, chunk]); for (;;) { const at = data.indexOf("\\r\\n\\r\\n"); if (at < 0) return; const size = Number(/(\\d+)/.exec(data.subarray(0, at))[1]); if (data.length < at + 4 + size) return;
  const message = JSON.parse(data.subarray(at + 4, at + 4 + size)); data = data.subarray(at + 4 + size);
  if (message.method === "initialize") { folder = message.params.rootUri; say({ id: message.id, result: { capabilities: {} } }); }
  if (message.method === "textDocument/didOpen") { uri = message.params.textDocument.uri; say({ id: "c", method: "workspace/configuration", params: { items: [{ section: "python.analysis" }, { section: "assente" }, {}] } }); }
  if (message.id === "c") setTimeout(() => say({ method: "textDocument/publishDiagnostics", params: { uri, diagnostics: [{ message: JSON.stringify([message.result, folder, process.cwd()]) }] } }), 200);
} });`);
  const settings = { python: { analysis: { mode: "strict" } } }, client = new PluginLsp({ command: process.execPath, args: [server], settings, workspaceFolder: "progetto", startupTimeout: 15000 }, root, process.env);
  const report = await client.query("diagnostics", file, 1, 1, "", signal) as { diagnostics: { message: string }[]; pending: boolean };
  client.close();
  const [answers, folder, cwd] = JSON.parse(report.diagnostics[0]!.message);
  assert.deepEqual([answers, report.pending], [[{ mode: "strict" }, null, settings], false]);
  assert.ok(folder.endsWith("/progetto") && cwd.endsWith("progetto"));
  const broken = new PluginLsp({ command: process.execPath, args: ["-e", "console.error('manca la licenza'); process.exit(1)"], maxRestarts: 1 }, root, process.env);
  for (let at = 0; at < 2; at++) await assert.rejects(broken.connect(signal), /manca la licenza/);
  await assert.rejects(broken.connect(signal), /si e' chiuso 2 volte/);
  await assert.rejects(new PluginLsp({ command: "talos-server-assente" }, root, process.env).connect(signal), /programma non trovato/);
  assert.throws(() => new PluginLsp({ command: "x", startupTimeout: "presto" }, root, process.env), /startupTimeout/);
});
