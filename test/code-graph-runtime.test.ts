import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolContext } from "../src/core/types.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { editTool, readTool, toolInvokeTool, writeTool } from "../src/tools/builtin.js";
import {
  flushCodeGraphObservations,
  installCodeGraphRuntime,
  observeCodeGraphToolResult,
  pendingCodeGraphObservations,
  resetCodeGraphRuntimes,
  scheduleCodeGraphObservation,
} from "../src/gobidgroup/code-graph-runtime.js";
import { CodeGraphMemory } from "../src/gobidgroup/code-graph-memory.js";
import { MemoryStoreCodeEventSink } from "../src/gobidgroup/code-events.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { collectCandidates } from "../src/gobidgroup/candidate-collector.js";

function fixture(): { readonly root: string; readonly sessions: string } {
  const root = mkdtempSync(join(tmpdir(), "talos-code-runtime-"));
  const sessions = join(root, ".sessions");
  mkdirSync(sessions, { recursive: true });
  return { root, sessions };
}

function context(root: string, sessions: string, registry?: ToolRegistry): ToolContext {
  return {
    cwd: root,
    signal: new AbortController().signal,
    confirm: async () => true,
    sessionId: "session-a",
    sessionDir: sessions,
    ...(registry ? { tools: registry } : {}),
  };
}

test("code graph runtime: read_file alimenta il MemoryStore ed evita duplicati", async () => {
  resetCodeGraphRuntimes();
  const { root, sessions } = fixture();
  try {
    writeFileSync(join(root, "auth.ts"), "export function callback(code: string): string { return code; }\n", "utf8");
    const registry = new ToolRegistry();
    registry.register(readTool, true);
    new ExtensionHost(registry, root);
    installCodeGraphRuntime(registry);

    assert.equal(registry.isDeferred("read_file"), true, "il wrapper deve preservare direct/deferred");
    const wrapped = registry.get("read_file");
    assert.ok(wrapped);
    await wrapped.handler({ path: "auth.ts" }, context(root, sessions, registry));
    flushCodeGraphObservations();
    const firstCount = MemoryStore.open(sessions, "session-a").query({ domain: "code" }).length;
    assert.ok(firstCount >= 3, `attesi eventi file/simbolo/contratto, ricevuti ${firstCount}`);

    await wrapped.handler({ path: "auth.ts" }, context(root, sessions, registry));
    flushCodeGraphObservations();
    const secondCount = MemoryStore.open(sessions, "session-a").query({ domain: "code" }).length;
    assert.equal(secondCount, firstCount, "una lettura invariata non deve gonfiare il graph log");

    const candidates = collectCandidates({ sessionDir: sessions, scopeId: "session-a" });
    assert.ok(candidates.some((candidate) => candidate.domain === "code" && /callback/i.test(candidate.body)));
  } finally {
    rmSync(root, { recursive: true, force: true });
    resetCodeGraphRuntimes();
  }
});

test("code graph runtime: tool_invoke attraversa il wrapper del tool differito", async () => {
  resetCodeGraphRuntimes();
  const { root, sessions } = fixture();
  try {
    writeFileSync(join(root, "parser.ts"), "export const parse = (value: string) => value;\n", "utf8");
    const registry = new ToolRegistry();
    registry.register(readTool, true);
    registry.register(toolInvokeTool);
    installCodeGraphRuntime(registry);

    const output = await toolInvokeTool.handler(
      { name: "read_file", args: { path: "parser.ts" } },
      context(root, sessions, registry),
    );
    assert.match(typeof output === "string" ? output : output.output!, /export const parse/);
    flushCodeGraphObservations();
    assert.ok(MemoryStore.open(sessions, "session-a").query({ domain: "code" }).length > 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
    resetCodeGraphRuntimes();
  }
});

test("code graph runtime: edit_file produce il diff di contratto nello scope corretto", async () => {
  resetCodeGraphRuntimes();
  const { root, sessions } = fixture();
  try {
    writeFileSync(join(root, "service.ts"), "export function serve(a: string): string { return a; }\n", "utf8");
    const registry = new ToolRegistry();
    registry.register(readTool);
    registry.register(editTool);
    installCodeGraphRuntime(registry);
    const ctx = context(root, sessions, registry);

    await registry.get("read_file")!.handler({ path: "service.ts" }, ctx);
    flushCodeGraphObservations();
    await registry.get("edit_file")!.handler({
      path: "service.ts",
      old_string: "serve(a: string)",
      new_string: "serve(a: string, timeout = 30)",
    }, ctx);
    flushCodeGraphObservations();

    const current = MemoryStore.open(sessions, "session-a").query({ domain: "code" });
    assert.ok(current.some((event) => event.type === "code.contract.changed" && /timeout/.test(event.body)));
    assert.equal(MemoryStore.open(sessions, "session-b").query({ domain: "code" }).length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
    resetCodeGraphRuntimes();
  }
});

test("code graph runtime: fallimenti, file esterni e formati non sorgente sono ignorati", () => {
  resetCodeGraphRuntimes();
  const { root, sessions } = fixture();
  const outside = mkdtempSync(join(tmpdir(), "talos-code-outside-"));
  try {
    writeFileSync(join(root, "README.md"), "testo", "utf8");
    writeFileSync(join(outside, "secret.ts"), "export const secret = 1;", "utf8");
    const base = { cwd: root, sessionDir: sessions, scopeId: "session-a" } as const;

    assert.equal(observeCodeGraphToolResult({
      ...base, toolName: "read_file", input: { path: "README.md" }, output: "testo", isError: false,
    }).reason, "not-source");
    assert.equal(observeCodeGraphToolResult({
      ...base, toolName: "read_file", input: { path: join(outside, "secret.ts") }, output: "secret", isError: false,
    }).reason, "outside-project");
    assert.equal(observeCodeGraphToolResult({
      ...base, toolName: "write_file", input: { path: "missing.ts" }, output: "errore scrittura: denied", isError: false,
    }).reason, "tool-error");
    assert.equal(MemoryStore.open(sessions, "session-a").query({ domain: "code" }).length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
    resetCodeGraphRuntimes();
  }
});

test("code graph runtime: l'osservazione gira dopo la risposta del tool", async () => {
  resetCodeGraphRuntimes();
  const { root, sessions } = fixture();
  try {
    writeFileSync(join(root, "auth.ts"), "export function callback(code: string): string { return code; }\n", "utf8");
    const registry = new ToolRegistry();
    registry.register(readTool);
    installCodeGraphRuntime(registry);

    await registry.get("read_file")!.handler({ path: "auth.ts" }, context(root, sessions, registry));
    assert.equal(pendingCodeGraphObservations(), 1);
    assert.equal(MemoryStore.open(sessions, "session-a").query({ domain: "code" }).length, 0);

    await new Promise<void>((done) => setImmediate(done));
    assert.equal(pendingCodeGraphObservations(), 0);
    assert.ok(MemoryStore.open(sessions, "session-a").query({ domain: "code" }).length >= 3);
  } finally {
    rmSync(root, { recursive: true, force: true });
    resetCodeGraphRuntimes();
  }
});

test("code graph runtime: letture ripetute in coda diventano una sola osservazione", () => {
  resetCodeGraphRuntimes();
  const { root, sessions } = fixture();
  try {
    writeFileSync(join(root, "auth.ts"), "export const a = 1;\n", "utf8");
    writeFileSync(join(root, "notes.md"), "testo", "utf8");
    const base = { cwd: root, sessionDir: sessions, scopeId: "session-a", isError: false } as const;

    assert.equal(scheduleCodeGraphObservation({ ...base, toolName: "read_file", input: { path: "auth.ts" }, output: "x" }), true);
    assert.equal(scheduleCodeGraphObservation({ ...base, toolName: "read_file", input: { path: "auth.ts" }, output: "x" }), true);
    assert.equal(scheduleCodeGraphObservation({ ...base, toolName: "bash", input: { path: "auth.ts" }, output: "x" }), false);
    assert.equal(scheduleCodeGraphObservation({ ...base, toolName: "write_file", input: { path: "auth.ts" }, output: "errore scrittura" }), false);
    assert.equal(pendingCodeGraphObservations(), 1);

    flushCodeGraphObservations();
    assert.equal(pendingCodeGraphObservations(), 0);
    assert.ok(MemoryStore.open(sessions, "session-a").query({ domain: "code" }).length > 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
    resetCodeGraphRuntimes();
  }
});

test("code graph runtime: un runtime nuovo non riemette un file invariato", () => {
  resetCodeGraphRuntimes();
  const { root, sessions } = fixture();
  try {
    const lines: string[] = [`import { join } from "node:path";`];
    for (let i = 0; i < 30; i++) lines.push(`export function step${i}(value: string): string { return join(value, "${i}"); }`);
    writeFileSync(join(root, "steps.ts"), lines.join("\n"), "utf8");
    const observation = {
      toolName: "read_file", input: { path: "steps.ts" }, output: "ok", isError: false,
      cwd: root, sessionDir: sessions, scopeId: "session-a",
    } as const;

    const first = observeCodeGraphToolResult(observation);
    assert.equal(first.indexed, true);
    const count = MemoryStore.open(sessions, "session-a").count();
    assert.equal(count, first.events);

    for (let restart = 0; restart < 3; restart++) {
      resetCodeGraphRuntimes();
      assert.equal(observeCodeGraphToolResult(observation).reason, "unchanged");
    }
    assert.equal(MemoryStore.open(sessions, "session-a").count(), count);

    writeFileSync(join(root, "steps.ts"), lines.join("\n").replace("step7(value: string)", "step7(value: string, depth = 2)"), "utf8");
    resetCodeGraphRuntimes();
    const changed = observeCodeGraphToolResult(observation);
    assert.equal(changed.events, 3);
    const tail = MemoryStore.open(sessions, "session-a").all().slice(count);
    assert.deepEqual(tail.map((event) => event.type), ["code.file.touched", "code.symbol.changed", "code.contract.changed"]);
    assert.equal(tail[1]?.payload["change"], "modified");
    assert.match(tail[2]?.body ?? "", /@firma_precedente: "export function step7\(value: string\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
    resetCodeGraphRuntimes();
  }
});

test("code graph runtime: una sessione senza digest salvato aggiunge solo il tocco del file", () => {
  resetCodeGraphRuntimes();
  const { root, sessions } = fixture();
  try {
    const source = "export function legacy(a: string): string { return a; }\nexport const flag = true;\n";
    writeFileSync(join(root, "legacy.ts"), source, "utf8");
    const sink = MemoryStoreCodeEventSink.open(sessions, "session-a");
    for (let replay = 0; replay < 3; replay++) {
      new CodeGraphMemory({ sink: { emit: (event) => sink.emit(event) } }).indexFile("legacy.ts", source);
    }
    const before = MemoryStore.open(sessions, "session-a").all();
    assert.equal(before.filter((event) => event.type === "code.symbol.changed").length, 2);
    assert.equal(before.filter((event) => event.type === "code.file.touched").length, 3);

    const observation = {
      toolName: "read_file", input: { path: "legacy.ts" }, output: "ok", isError: false,
      cwd: root, sessionDir: sessions, scopeId: "session-a",
    } as const;
    assert.equal(observeCodeGraphToolResult(observation).events, 1);
    resetCodeGraphRuntimes();
    assert.equal(observeCodeGraphToolResult(observation).reason, "unchanged");

    const after = MemoryStore.open(sessions, "session-a").all();
    assert.equal(after.length, before.length + 1);
    assert.equal(typeof after[after.length - 1]?.payload["digest"], "string");
  } finally {
    rmSync(root, { recursive: true, force: true });
    resetCodeGraphRuntimes();
  }
});

test("code graph runtime: installazione completa conserva tutti i tool", () => {
  const registry = new ToolRegistry();
  registry.register(readTool);
  registry.register(writeTool);
  registry.register(editTool);
  installCodeGraphRuntime(registry);
  assert.deepEqual(
    ["read_file", "write_file", "edit_file"].map((name) => registry.get(name)?.name),
    ["read_file", "write_file", "edit_file"],
  );
});
