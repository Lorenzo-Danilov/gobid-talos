import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EMPTY_TOOL_SPACE, ToolSpaceError, angleDeg, applyUpdate, cosine, loadToolSpace, radar, toolSpacePath, updateToolSpace,
} from "../src/core/tool-space.js";
import { DEFAULT_AXES, DEFAULT_COORDS, autoCoords, composeToolSpace } from "../src/core/tool-space-defaults.js";
import { toolSpaceSetTool } from "../src/tools/tool-space-tools.js";
import { resolveTool } from "../src/tools/resolve.js";
import { BUILTIN_CAPABILITIES } from "../src/tools/capabilities.js";
import { builtinTools } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { invokeToolCall } from "../src/core/tool-executor.js";
import type { ToolContext, ToolHandlerOutput } from "../src/core/types.js";

const AXES = ["lettura", "scrittura", "shell", "rete"];
const POINTS = [
  { tool: "read_file", coords: { lettura: 1 }, note: "aprire un file" },
  { tool: "grep", coords: { lettura: 0.9, shell: 0.2 } },
  { tool: "edit_file", coords: { scrittura: 1, lettura: 0.2 } },
  { tool: "bash", coords: { shell: 1, scrittura: 0.3 } },
  { tool: "web_fetch", coords: { rete: 1, lettura: 0.4 } },
];
const EXTENSION_TOOLS = [
  { name: "jira_create_issue", description: "Crea un ticket nel tracker" },
  { name: "mcp__db__query", description: "Esegue una query SQL sul database remoto" },
];

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "talos-tool-space-"));
  const tools = new ToolRegistry();
  tools.register(resolveTool);
  for (const name of ["read_file", "grep", "edit_file", "bash", "web_fetch", "glob"]) {
    tools.register({ name, description: name, schema: { type: "object", properties: { path: { type: "string" } } }, handler: async () => "ok" });
  }
  for (const tool of EXTENSION_TOOLS) tools.register({ ...tool, schema: { type: "object", properties: {} }, handler: async () => "ok" });
  const ctx: ToolContext = {
    cwd: root, env: { TALOS_CONFIG_DIR: join(root, "config") }, tools, sessionId: "tool-space",
    signal: new AbortController().signal, confirm: async () => true,
  };
  const set = async (input: Record<string, unknown>) => {
    const result = await toolSpaceSetTool.handler(input, ctx) as ToolHandlerOutput;
    return { result, data: result.structuredContent as Record<string, any> };
  };
  const resolve = async (input: Record<string, unknown>) => {
    const result = await invokeToolCall({ type: "tool_call", id: "radar", name: "resolve", input }, ctx);
    return { result, data: JSON.parse(result.output) as Record<string, any> };
  };
  return { ctx, set, resolve, path: toolSpacePath(root, ctx.env!) };
}

const names = (hits: readonly { tool: string }[]) => hits.map((hit) => hit.tool);
const contractNames = (contracts: readonly { name: string }[]) => contracts.map((contract) => contract.name);

test("tool-space: coseno e angolo sui casi noti", () => {
  assert.equal(cosine({ a: 1 }, { a: 0.3 }), 1);
  assert.equal(cosine({ a: 1 }, { b: 1 }), 0);
  assert.equal(cosine({ a: 1 }, { a: -1 }), -1);
  assert.equal(cosine({ a: 1 }, {}), 0);
  assert.ok(Math.abs(angleDeg(cosine({ a: 1 }, { a: 1, b: 1 })) - 45) < 1e-9);
  assert.equal(angleDeg(1), 0);
  assert.ok(Math.abs(angleDeg(0) - 90) < 1e-9);
  assert.ok(Math.abs(angleDeg(-1) - 180) < 1e-9);
  assert.equal(angleDeg(1.0000001), 0);
});

test("tool-space: applyUpdate crea un nuovo spazio e valida le coordinate", () => {
  const { space, placed } = applyUpdate(EMPTY_TOOL_SPACE, { axes: AXES, points: POINTS });
  assert.deepEqual(EMPTY_TOOL_SPACE, { version: 1, axes: [], points: {} });
  assert.deepEqual(space.axes, AXES);
  assert.equal(placed.length, 5);
  assert.deepEqual(space.points["grep"]!.coords, { lettura: 0.9, shell: 0.2 });
  assert.equal(space.points["read_file"]!.note, "aprire un file");
  assert.throws(() => applyUpdate(space, { points: [{ tool: "x", coords: { ignoto: 1 } }] }), ToolSpaceError);
  assert.throws(() => applyUpdate(space, { points: [{ tool: "x", coords: { lettura: 2 } }] }), ToolSpaceError);
  assert.throws(() => applyUpdate(space, { points: [{ tool: "x", coords: { lettura: 0 } }] }), ToolSpaceError);
  assert.throws(() => applyUpdate(space, { points: [{ tool: "x", coords: [1, 0] }] }), ToolSpaceError);
  assert.throws(() => applyUpdate(space, { axes: ["Asse Non Valido"] }), ToolSpaceError);
});

test("tool-space: togliere un asse fa uscire i punti rimasti senza coordinate", () => {
  const { space } = applyUpdate(EMPTY_TOOL_SPACE, { axes: AXES, points: POINTS });
  const change = applyUpdate(space, { removeAxes: ["lettura"], remove: ["bash"] });
  assert.deepEqual(change.dropped, ["read_file"]);
  assert.deepEqual(change.removed, ["bash"]);
  assert.deepEqual(change.space.points["grep"]!.coords, { shell: 0.2 });
  assert.ok("read_file" in space.points, "lo spazio di partenza non cambia");
});

test("tool-space: il radar ordina per coseno e taglia all'apertura", () => {
  const { space } = applyUpdate(EMPTY_TOOL_SPACE, { axes: AXES, points: POINTS });
  const hits = radar(space, { lettura: 1 }, { maxAngle: 30 });
  assert.deepEqual(names(hits), ["read_file", "grep"]);
  assert.equal(hits[0]!.angle, 0);
  assert.ok(hits[1]!.angle > 12 && hits[1]!.angle < 13);
  assert.deepEqual(radar(space, { lettura: 1 }, { maxAngle: 180, limit: 3 }).length, 3);
  assert.deepEqual(names(radar(space, { rete: 1 }, { maxAngle: 30 })), ["web_fetch"]);
  assert.deepEqual(names(radar(space, space.points["read_file"]!.coords, { maxAngle: 30, exclude: "read_file" })), ["grep"]);
});

test("tool-space: la mappa resta su file e si rilegge uguale", () => {
  const { path } = fixture();
  assert.deepEqual(loadToolSpace(path), EMPTY_TOOL_SPACE);
  const { space } = updateToolSpace(path, { axes: AXES, points: POINTS });
  assert.ok(existsSync(path));
  assert.deepEqual(loadToolSpace(path), space);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).version, 1);
  updateToolSpace(path, { points: [{ tool: "glob", coords: { lettura: 0.8 } }] });
  assert.equal(Object.keys(loadToolSpace(path).points).length, 6);
  writeFileSync(path, "{ non json", "utf8");
  assert.throws(() => loadToolSpace(path), ToolSpaceError);
});

test("tool-space: le posizioni predefinite sono valide e coprono tutti i builtin", () => {
  const points = Object.entries(DEFAULT_COORDS).map(([tool, coords]) => ({ tool, coords }));
  const { space } = applyUpdate(EMPTY_TOOL_SPACE, { axes: DEFAULT_AXES, points });
  assert.equal(Object.keys(space.points).length, points.length);
  const missing = builtinTools.map((tool) => tool.name).filter((name) => !(name in DEFAULT_COORDS));
  assert.deepEqual(missing, []);
});

test("tool-space: uno strumento senza coordinate viene posizionato da capability, nome e descrizione", () => {
  assert.deepEqual(autoCoords(EXTENSION_TOOLS[0]!), { piano: 1, scrittura: 1 });
  const query = autoCoords(EXTENSION_TOOLS[1]!);
  assert.equal(query["ricerca"], 1);
  assert.ok((query["rete"] ?? 0) > 0, "uno strumento MCP sta anche sull'asse rete");
  assert.deepEqual(autoCoords({ name: "x", capabilities: ["files.read"] }), { file: 1, lettura: 0.5 });
  assert.deepEqual(autoCoords({ name: "zzz" }), { estensioni: 1 });
  assert.deepEqual(autoCoords({ name: "settings" }), { estensioni: 1 });
  const auto = [...EXTENSION_TOOLS, { name: "deploy_app", description: "Deploy su server" }].map((tool) => ({ tool: tool.name, coords: autoCoords(tool) }));
  assert.doesNotThrow(() => applyUpdate(EMPTY_TOOL_SPACE, { axes: DEFAULT_AXES, points: auto }));
});

test("tool-space: la mappa effettiva unisce predefiniti, automatici e correzioni del progetto", () => {
  const catalog = [{ name: "read_file" }, { name: "glob" }, { name: "browser_open" }, { name: "browser_read" }, ...EXTENSION_TOOLS];
  const empty = composeToolSpace(EMPTY_TOOL_SPACE, catalog);
  assert.equal(Object.keys(empty.space.points).length, catalog.length);
  assert.equal(empty.sources.get("read_file"), "default");
  assert.equal(empty.sources.get("jira_create_issue"), "auto");
  assert.equal(names(radar(empty.space, { lettura: 1, file: 0.8 }, { limit: 1 }))[0], "read_file");
  assert.deepEqual(names(radar(empty.space, { browser: 1 }, { maxAngle: 40 })).sort(), ["browser_open", "browser_read"]);

  const stored = applyUpdate(EMPTY_TOOL_SPACE, {
    axes: [...DEFAULT_AXES, "deploy"], points: [{ tool: "read_file", coords: { deploy: 1 } }, { tool: "fuori_catalogo", coords: { rete: 1 } }],
  }).space;
  const mixed = composeToolSpace(stored, catalog);
  assert.ok(mixed.space.axes.includes("deploy") && mixed.space.axes.includes("lettura"));
  assert.deepEqual(mixed.space.points["read_file"]!.coords, { deploy: 1 });
  assert.equal(mixed.sources.get("read_file"), "project");
  assert.equal(mixed.sources.get("glob"), "default");
  assert.equal(Object.keys(composeToolSpace(EMPTY_TOOL_SPACE).space.points).length, Object.keys(DEFAULT_COORDS).length);
});

test("resolve radar: riepilogo della mappa senza aver scritto nulla", async () => {
  const f = fixture();
  const map = await f.resolve({ radar: {} });
  assert.equal(map.result.isError, false, map.result.output);
  assert.equal(map.data.status, "map");
  assert.equal(map.data.total, 8);
  assert.equal(map.data.defaults, 6);
  assert.deepEqual(map.data.auto, ["jira_create_issue", "mcp__db__query"]);
  assert.equal(map.data.auto_total, 2);
  assert.deepEqual(map.data.project, []);
  assert.ok(map.data.axes.includes("codice"));
  assert.equal(existsSync(f.path), false);
});

test("resolve radar: i colpi arrivano ordinati per angolo insieme ai loro contratti", async () => {
  const f = fixture();
  const found = await f.resolve({ radar: { query: { ricerca: 1, file: 0.6 }, limit: 3 } });
  assert.equal(found.result.isError, false, found.result.output);
  assert.equal(found.data.status, "ready");
  assert.deepEqual(names(found.data.radar.hits).slice(0, 2), ["glob", "grep"]);
  assert.deepEqual(contractNames(found.data.contracts), names(found.data.radar.hits));
  assert.ok(found.data.contracts[0].inputSchema.properties.path, "il contratto e' completo");
  const [first] = found.data.radar.hits;
  assert.equal(first.source, "default");
  assert.ok(first.cos > 0.99 && first.angle < 8);
  assert.equal(found.data.radar.max_angle, 60);

  const ticket = await f.resolve({ radar: { query: { piano: 1, scrittura: 1 }, limit: 1 } });
  assert.deepEqual(contractNames(ticket.data.contracts), ["jira_create_issue"]);
  assert.equal(ticket.data.radar.hits[0].source, "auto");

  const near = await f.resolve({ radar: { near: "glob", limit: 1 } });
  assert.deepEqual(contractNames(near.data.contracts), ["grep"]);

  const mixed = await f.resolve({ radar: { query: { shell: 1 }, limit: 1 }, names: ["read_file", "bash"] });
  assert.deepEqual(contractNames(mixed.data.contracts), ["bash", "read_file"]);

  const none = await f.resolve({ radar: { query: { desktop: 1 }, max_angle: 10 } });
  assert.equal(none.result.isError, false);
  assert.deepEqual(none.data.contracts, []);
  assert.match(none.data.radar.hint, /max_angle/);
});

test("resolve radar: le correzioni del progetto vincono e si possono togliere", async () => {
  const f = fixture();
  const set = await f.set({
    axes: ["deploy"],
    points: [
      { tool: "bash", coords: { deploy: 1, shell: 0.5 }, note: "script di rilascio" },
      { tool: "strumento_assente", coords: { rete: 1 } },
    ],
  });
  assert.equal(set.result.isError, undefined, set.result.output);
  assert.deepEqual(set.data.project, ["bash", "strumento_assente"]);
  assert.deepEqual(set.data.unknown, ["strumento_assente"]);
  assert.ok(set.data.axes.includes("deploy"));

  const deploy = await f.resolve({ radar: { query: { deploy: 1 }, limit: 1 } });
  assert.deepEqual(contractNames(deploy.data.contracts), ["bash"]);
  assert.equal(deploy.data.radar.hits[0].source, "project");
  assert.equal(deploy.data.radar.hits[0].note, "script di rilascio");

  const absent = await f.resolve({ radar: { query: { rete: 1 }, max_angle: 5 } });
  assert.deepEqual(absent.data.radar.hits, []);

  const reset = await f.set({ remove: ["bash"] });
  assert.deepEqual(reset.data.removed, ["bash"]);
  const shell = await f.resolve({ radar: { query: { shell: 1 }, limit: 1 } });
  assert.deepEqual(contractNames(shell.data.contracts), ["bash"]);
  assert.equal(shell.data.radar.hits[0].source, "default");
});

test("resolve radar: le sole parole bastano, anche per uno strumento lontano sulla mappa", async () => {
  const f = fixture();
  const alone = await f.resolve({ radar: { text: "grep cerca testo", limit: 2 } });
  assert.equal(alone.result.isError, false);
  assert.equal(alone.data.radar.hits[0].tool, "grep");
  assert.equal(alone.data.radar.hits[0].score, 1);
  assert.equal(alone.data.radar.hits[0].cos, undefined);
  assert.deepEqual(contractNames(alone.data.contracts), names(alone.data.radar.hits));
  const fused = await f.resolve({ radar: { text: "bash", query: { ricerca: 1, file: 0.6 }, max_angle: 20 } });
  assert.ok(names(fused.data.radar.hits).includes("bash"), "l'apertura limita i candidati per angolo, non quelli per parole");
  assert.equal(typeof fused.data.radar.hits[0].cos, "number");
  const near = await f.resolve({ radar: { near: "grep", text: "grep cerca" } });
  assert.ok(!names(near.data.radar.hits).includes("grep"));
});

test("resolve radar: gli errori sono espliciti e non avviano nulla", async () => {
  const f = fixture();
  for (const radar of [
    { near: "non_esiste" },
    { query: { ignoto: 1 } },
    { query: { lettura: 1 }, max_angle: 400 },
    { query: { lettura: 1 }, limit: 0 },
    { query: { lettura: 1 }, near: "grep" },
    ["lettura"],
  ]) {
    const reply = await f.resolve({ radar });
    assert.equal(reply.result.isError, true, JSON.stringify(radar));
    assert.equal(reply.data.status, "invalid_input", JSON.stringify(radar));
  }
  const nothing = await f.set({});
  assert.equal(nothing.result.isError, true);
  const badAxis = await f.set({ points: [{ tool: "read_file", coords: { ignoto: 1 } }] });
  assert.equal(badAxis.data.code, "invalid");
  assert.equal(existsSync(f.path), false);
});

test("tool-space: solo la scrittura resta uno strumento a parte", () => {
  const builtin = builtinTools.map((tool) => tool.name);
  assert.ok(builtin.includes("tool_space_set"));
  assert.ok(!builtin.includes("tool_space_radar"));
  assert.deepEqual(BUILTIN_CAPABILITIES["tool_space_set"], ["toolspace.set"]);
  assert.equal(BUILTIN_CAPABILITIES["tool_space_radar"], undefined);
  assert.ok("radar" in (resolveTool.schema as { properties: Record<string, unknown> }).properties);
});
