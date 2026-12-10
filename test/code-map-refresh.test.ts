import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolContext } from "../src/core/types.js";
import { codeMapTool } from "../src/tools/builtin.js";
import { closeCodeWikiCapsules } from "../src/gobidgroup/code-wiki-store.js";
import { applyBuild, buildCodeMap, emptyState, stampsOf } from "../src/gobidgroup/code-wiki-model.js";
import { refreshState } from "../src/gobidgroup/code-wiki-refresh.js";

function project(t: { after: (fn: () => void) => void }) {
  const cwd = mkdtempSync(join(tmpdir(), "code-map-refresh-"));
  const config = mkdtempSync(join(tmpdir(), "code-map-refresh-cfg-"));
  t.after(() => { closeCodeWikiCapsules(); rmSync(cwd, { recursive: true, force: true }); rmSync(config, { recursive: true, force: true }); });
  let tick = Date.now() / 1000 - 1000;
  const put = (path: string, source: string) => {
    mkdirSync(join(cwd, path, ".."), { recursive: true });
    writeFileSync(join(cwd, path), source);
    tick += 10;
    utimesSync(join(cwd, path), tick, tick);
  };
  const ctx: ToolContext = { cwd, signal: new AbortController().signal, confirm: async () => true, env: { ...process.env, TALOS_CONFIG_DIR: config } };
  const run = async (input: Record<string, unknown>) => {
    const out = await codeMapTool.handler(input, ctx);
    return typeof out === "string" ? { output: out, isError: false } : { output: String(out.output ?? ""), isError: Boolean(out.isError) };
  };
  return { cwd, put, run };
}

test("code_map si aggiorna da sola: file modificato, nuovo e cancellato senza build", async (t) => {
  const { cwd, put, run } = project(t);
  put("src/auth.ts", "export function login(): void {}\n");
  put("src/util.ts", "export function hash(): string { return ''; }\n");
  assert.equal((await run({ action: "build" })).isError, false);

  const quiet = await run({ action: "status" });
  assert.doesNotMatch(quiet.output, /aggiornata da sola/, "nessun cambiamento, nessun aggiornamento");

  put("src/auth.ts", "export function login(): void {}\nexport function logout(): void {}\n");
  const changed = await run({ action: "node", id: "src/auth.ts#logout" });
  assert.equal(changed.isError, false, changed.output);
  assert.match(changed.output, /mappa aggiornata da sola: file 1 cambiati \(src\/auth\.ts\)/);

  put("src/billing.ts", "import { hash } from './util.js';\nexport class Invoice {}\n");
  const added = await run({ action: "node", id: "src/billing.ts" });
  assert.equal(added.isError, false, added.output);
  assert.match(added.output, /1 nuovi/);
  assert.match(added.output, /src\/util\.ts/, "l'import del file nuovo diventa un arco");

  unlinkSync(join(cwd, "src/util.ts"));
  const removed = await run({ action: "status" });
  assert.match(removed.output, /1 tolti/);
  assert.match(removed.output, /aggiornata da sola/);
  assert.equal((await run({ action: "node", id: "src/util.ts#hash" })).isError, true, "il simbolo del file cancellato sparisce");
  assert.doesNotMatch((await run({ action: "status" })).output, /mappa aggiornata da sola:/, "il secondo passaggio non trova altro");
});

test("code_map: una mappa costruita con query non si allarga ai file nuovi ma aggiorna quelli che ha", async (t) => {
  const { put, run } = project(t);
  put("src/token.ts", "export function verifyToken(): boolean { return true; }\n");
  put("src/invoice.ts", "export class Invoice {}\n");
  assert.equal((await run({ action: "build", query: "verifyToken" })).isError, false);
  put("src/nuovo.ts", "export const nuovo = 1;\n");
  put("src/token.ts", "export function verifyToken(): boolean { return true; }\nexport function refreshToken(): void {}\n");
  const view = await run({ action: "node", id: "src/token.ts#refreshToken" });
  assert.equal(view.isError, false, view.output);
  assert.doesNotMatch(view.output, /nuovi/);
  assert.equal((await run({ action: "node", id: "src/nuovo.ts" })).isError, true);
  assert.equal((await run({ action: "node", id: "src/invoice.ts" })).isError, true);
});

test("refreshState mantiene il modo dei simboli scelto al build e le note", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "code-map-refresh-state-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/a.ts"), "export function a() {}\nfunction interno() {}\n");
  utimesSync(join(dir, "src/a.ts"), 1000, 1000);
  const files = [{ path: "src/a.ts", source: "export function a() {}\nfunction interno() {}\n", stamp: { mtime: 1000000, size: 44 } }];
  const state = applyBuild(emptyState("m", dir, 0), buildCodeMap(files, { symbols: "all" }), { root: "", merge: false, query: "", truncated: false, now: 1, stamps: stampsOf(files), symbols: "all" });
  writeFileSync(join(dir, "src/a.ts"), "export function a() {}\nfunction altro() {}\n");
  const result = refreshState(state, { now: 2 })!;
  const ids = result.state.nodes.map((node) => node.id);
  assert.ok(ids.includes("src/a.ts#altro"), "anche i simboli interni restano letti");
  assert.ok(!ids.includes("src/a.ts#interno"));
  assert.equal(result.state.builtAt, 1, "il build originale resta");
  assert.equal(result.state.refreshedAt, 2);
  assert.equal(refreshState(result.state, { now: 3 }), undefined, "le impronte nuove sono salvate");
});
