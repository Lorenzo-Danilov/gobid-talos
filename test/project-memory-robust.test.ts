import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  MemoryError, readMemory, readMemoryIndex, reconcileIndex, repairMemoryIndex, saveMemory, deleteMemory,
} from "../src/core/project-memory.js";
import { MemoryBusyError, withMemoryLock } from "../src/core/memory-lock.js";
import { searchMemories } from "../src/core/memory-search.js";
import { memorySystemBlock } from "../src/core/memory-prompt.js";
import { memoryDeleteTool, memoryReadTool, memorySaveTool } from "../src/tools/memory-tools.js";
import type { ToolContext } from "../src/core/types.js";

function withDir(fn: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "talos-memoria-robusta-"));
  return Promise.resolve(fn(dir)).finally(() => rmSync(dir, { recursive: true, force: true }));
}

const note = (name: string, description: string, body = "corpo della memoria") => ({ name, description, type: "reference", body });
const ctxOf = (memoryDir: string) => ({ cwd: memoryDir, memoryDir } as unknown as ToolContext);
const data = (out: unknown) => (out as { structuredContent?: Record<string, unknown> }).structuredContent ?? {};

test("indice: una scrittura interrotta fra file e MEMORY.md si ricostruisce", () => withDir((dir) => {
  saveMemory(dir, note("server-staging", "dove sta lo staging"));
  saveMemory(dir, note("dashboard-grafana", "URL della dashboard"));
  writeFileSync(join(dir, "MEMORY.md"), "- [Server staging](server-staging.md) — dove sta lo staging\n- [Sparita](sparita.md) — non esiste piu'\n");
  const fixed = reconcileIndex(dir, readMemoryIndex(dir));
  assert.match(fixed, /\(dashboard-grafana\.md\)/);
  assert.doesNotMatch(fixed, /sparita/);
  assert.match(memorySystemBlock(dir), /dashboard-grafana\.md/, "il prompt vede la memoria anche prima della riparazione");
  assert.equal(repairMemoryIndex(dir), true);
  assert.equal(readMemoryIndex(dir), fixed);
  assert.equal(repairMemoryIndex(dir), false);
}));

test("blocco: due processi che salvano insieme non si cancellano le righe", () => withDir((dir) => {
  const script = (name: string) => `
    import { saveMemory } from ${JSON.stringify(join(process.cwd(), "src/core/project-memory.ts"))};
    for (let i = 0; i < 15; i++) saveMemory(${JSON.stringify(dir)}, { name: "${name}-" + i, description: "memoria " + i, type: "reference", body: "x" });
  `;
  const runs = ["alfa", "beta"].map((name) => spawnSync("sh", ["-c", `bun -e '${script(name).replace(/'/g, "'\\''")}' & bun -e '${script(name + "-bis").replace(/'/g, "'\\''")}' & wait`]));
  for (const run of runs) assert.equal(run.status, 0, run.stderr.toString());
  const index = readMemoryIndex(dir);
  for (const prefix of ["alfa", "alfa-bis", "beta", "beta-bis"]) {
    for (let i = 0; i < 15; i++) assert.ok(index.includes(`](${prefix}-${i}.md)`), `manca ${prefix}-${i}`);
  }
}));

test("blocco: un blocco di un processo morto si riprende, uno vivo fa attendere", () => withDir((dir) => {
  writeFileSync(join(dir, ".memory.lock"), "999999999");
  assert.equal(withMemoryLock(dir, () => 42), 42);
  writeFileSync(join(dir, ".memory.lock"), String(process.ppid));
  const started = Date.now();
  assert.throws(() => withMemoryLock(dir, () => 0), MemoryBusyError);
  assert.ok(Date.now() - started >= 2_000);
  unlinkSync(join(dir, ".memory.lock"));
}));

test("segreti: controllati in tutti i campi salvati, anche titolo, gancio e fonte", () => withDir((dir) => {
  const key = "sk-ant-" + "a".repeat(30);
  for (const field of ["title", "hook", "source"] as const) {
    assert.throws(() => saveMemory(dir, { ...note("chiave", "una chiave"), [field]: `vedi ${key}` }),
      (err: unknown) => err instanceof MemoryError && err.message.includes(`campo ${field}`));
  }
  assert.equal(readMemory(dir, "chiave"), undefined);
}));

test("provenienza: fonte, date e sostituzione; la vecchia esce dall'indice ma resta marcata", () => withDir((dir) => {
  saveMemory(dir, { ...note("porta-db", "porta del database", "porta 5433"), today: "2026-10-01", source: "utente" });
  saveMemory(dir, { ...note("porta-db", "porta del database", "porta 5433 confermata"), today: "2026-10-05" });
  const first = readMemory(dir, "porta-db")!;
  assert.deepEqual([first.created, first.updated, first.source], ["2026-10-01", "2026-10-05", "utente"]);
  const result = saveMemory(dir, { ...note("porta-db-nuova", "porta del database dopo la migrazione", "porta 5444"), supersedes: ["porta-db"], today: "2026-11-05" });
  assert.deepEqual(result.superseded, ["porta-db"]);
  assert.equal(readMemory(dir, "porta-db")!.supersededBy, "porta-db-nuova");
  assert.deepEqual(readMemory(dir, "porta-db-nuova")!.supersedes, ["porta-db"]);
  assert.doesNotMatch(readMemoryIndex(dir), /\(porta-db\.md\)/);
  assert.doesNotMatch(reconcileIndex(dir, readMemoryIndex(dir)), /\(porta-db\.md\)/, "la riparazione non la rimette");
  deleteMemory(dir, "porta-db-nuova");
  assert.ok(readMemory(dir, "porta-db"), "cancellare la nuova non tocca la vecchia");
}));

test("ricerca: trova le memorie oltre il taglio dell'indice e mette in fondo le sostituite", () => withDir((dir) => {
  for (let i = 0; i < 230; i++) saveMemory(dir, note(`nota-${i}`, `riempitivo numero ${i}`));
  saveMemory(dir, note("vpn-wireguard", "accesso al server interno", "il tunnel usa wireguard sulla porta 51820"));
  assert.doesNotMatch(memorySystemBlock(dir).split("troncato")[0]!, /vpn-wireguard/, "oltre le 200 righe dell'indice");
  assert.match(memorySystemBlock(dir), /memory_read e query/);
  assert.equal(searchMemories(dir, "wireguard tunnel")[0]?.entry.name, "vpn-wireguard");
  saveMemory(dir, note("vpn-wireguard-2", "accesso al server interno dopo il cambio", "il tunnel usa wireguard sulla 51821"), );
  saveMemory(dir, { ...note("vpn-wireguard-3", "accesso al server interno oggi", "tunnel wireguard su 443"), supersedes: ["vpn-wireguard"] });
  const names = searchMemories(dir, "wireguard tunnel").map((hit) => hit.entry.name);
  assert.equal(names.at(-1), "vpn-wireguard", "la sostituita scende in fondo");
}));

test("strumenti: esiti strutturati con status, code e dati", () => withDir(async (dir) => {
  const ctx = ctxOf(dir);
  const saved = await memorySaveTool.handler({ ...note("staging", "server di staging"), source: "sessione 2026-11-05" }, ctx);
  assert.deepEqual([data(saved)["status"], data(saved)["action"], data(saved)["name"]], ["ok", "created", "staging"]);
  const found = data(await memoryReadTool.handler({ query: "staging" }, ctx));
  assert.equal((found["results"] as { name: string }[])[0]?.name, "staging");
  const missing = await memoryReadTool.handler({ name: "assente" }, ctx);
  assert.deepEqual([data(missing)["status"], data(missing)["code"]], ["error", "not_found"]);
  const secret = await memorySaveTool.handler({ ...note("x", "y"), hook: "ghp_" + "a".repeat(36) }, ctx);
  assert.equal(data(secret)["code"], "secret");
  const invalid = await memorySaveTool.handler({ ...note("x", "y"), type: "boh" }, ctx);
  assert.equal(data(invalid)["code"], "invalid");
  assert.equal(data(await memoryDeleteTool.handler({ name: "staging" }, ctx))["action"], "deleted");
  assert.equal(data(await memorySaveTool.handler(note("z", "w"), ctxOf("")))["code"], "disabled");
  assert.ok(readFileSync(join(dir, "MEMORY.md"), "utf8").length >= 0);
}));
