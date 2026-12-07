import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { SpawnAgentSpec, SpawnKingdomOptions, ToolContext, ToolHandlerOutput } from "../../../src/core/types.js";
import { createToolRegistry } from "../../../src/core/bootstrap.js";
import { forgetTeam, registerTeam } from "../../../src/gobidgroup/team-session.js";
import { GobidGroupPlanStore } from "../../../src/gobidgroup/plan-store.js";

function setup(t: TestContext, spawn: "ok" | "errore" | "assente" = "ok") {
  const dir = mkdtempSync(join(tmpdir(), "adv-handoff-"));
  const sessionId = basename(dir);
  const registry = createToolRegistry({});
  const spawned: SpawnAgentSpec[][] = [];
  const ctx = { cwd: dir, sessionDir: dir, sessionId, signal: new AbortController().signal, confirm: async () => true, tools: registry,
    ...(spawn === "assente" ? {} : { spawnKingdom: async (specs: readonly SpawnAgentSpec[], _o?: SpawnKingdomOptions) => {
      spawned.push([...specs]);
      return spawn === "errore" ? "errore: avvio fallito" : "Squadra al lavoro";
    } }) } as ToolContext;
  const store = GobidGroupPlanStore.open(dir, sessionId, { strict: true });
  store.setCastle("base", "Base", ["Fondamenta"]);
  store.setCastle("tetto", "Tetto", ["Tegole", "Travi"], "base");
  store.setCastle("ciclo-a", "A", ["x"], "ciclo-b");
  store.setCastle("ciclo-b", "B", ["y"], "ciclo-a");
  registerTeam({ id: sessionId, sessionId, at: Date.now(), work: new Promise(() => {}), members: [
    { slug: "libero", role: "ui", mandate: "m", status: "completed" },
  ] });
  t.after(() => { forgetTeam(sessionId, sessionId); rmSync(dir, { recursive: true, force: true }); });
  const call = async (args: Record<string, unknown>): Promise<ToolHandlerOutput> => {
    const result = await registry.get("team_say")!.handler(args, ctx);
    return typeof result === "string" ? { output: result } : result as ToolHandlerOutput;
  };
  return { dir, spawned, call, plan: () => GobidGroupPlanStore.open(dir, sessionId, { strict: true }) };
}

test("BUG: handoff con force che FALLISCE (spawn non riesce) lascia comunque la dipendenza tolta dal piano e la nota", async t => {
  for (const mode of ["errore", "assente"] as const) {
    const h = setup(t, mode);
    const r = await h.call({ to: "libero", text: "vai", group: "tetto", force: true });
    assert.equal(r.isError, true, `${mode}: il passaggio doveva fallire: ${r.output}`);
    assert.equal(h.plan().castle("tetto")!.after, "base", `${mode}: dipendenza persa su un passaggio fallito`);
    assert.equal((h.plan().castle("tetto")!.notes ?? []).length, 0, `${mode}: nota 'force' scritta per un passaggio mai avvenuto`);
  }
});

test("force su dipendenze circolari: rifiutato con motivo chiaro, piano intatto", async t => {
  const h = setup(t);
  const r = await h.call({ to: "libero", text: "vai", group: "ciclo-a", force: true });
  assert.equal(r.isError, true);
  assert.match(r.output!, /cycle|ciclo|inutilizzabile/);
  assert.equal(h.plan().castle("ciclo-a")!.after, "ciclo-b");
  assert.equal(h.spawned.length, 0);
});

test("tasks duplicati / maiuscole / bit numerico: nessun doppio incarico dello stesso task", async t => {
  const h = setup(t);
  const r = await h.call({ to: "libero", text: "vai", group: "base", tasks: ["T01", "t01", "0"] });
  assert.notEqual(r.isError, true, r.output);
  assert.deepEqual(h.spawned[0]![0]!.tasks, ["T01"], "lo stesso task richiesto 3 volte deve comparire una sola volta");
});

test("group con maiuscole/spazi: trovato oppure errore chiaro, mai un gruppo creato", async t => {
  const h = setup(t);
  const r = await h.call({ to: "libero", text: "vai", group: "  base  " });
  assert.notEqual(r.isError, true, r.output);
  const r2 = await h.call({ to: "libero", text: "vai", group: "BASE" });
  assert.equal(r2.isError, true);
  assert.equal(h.plan().castles().length, 4);
});

test("gruppo inesistente e tasks vuoti con group: errori chiari, nessuno spawn", async t => {
  const h = setup(t);
  assert.match((await h.call({ to: "libero", text: "x", group: "nessuno" })).output!, /gruppo non trovato/);
  const empty = await h.call({ to: "libero", text: "x", group: "base", tasks: [] });
  assert.notEqual(empty.isError, true, empty.output);
  assert.equal(h.spawned.length, 1);
});
