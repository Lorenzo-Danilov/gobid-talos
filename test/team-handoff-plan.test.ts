import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { SpawnAgentSpec, SpawnKingdomOptions, ToolContext, ToolHandlerOutput } from "../src/core/types.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { forgetTeam, registerTeam, teamByKingdom } from "../src/gobidgroup/team-session.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "talos-handoff-"));
  const sessionId = basename(dir);
  const registry = createToolRegistry({});
  const spawned: { specs: readonly SpawnAgentSpec[]; opts?: SpawnKingdomOptions }[] = [];
  const ctx: ToolContext = { cwd: dir, sessionDir: dir, sessionId, signal: new AbortController().signal, confirm: async () => true, tools: registry,
    spawnKingdom: async (specs: readonly SpawnAgentSpec[], opts?: SpawnKingdomOptions) => {
      spawned.push({ specs, ...(opts ? { opts } : {}) });
      registerTeam({ id: opts!.kingdomId!, sessionId, merge: true, at: Date.now(), work: new Promise(() => {}),
        members: specs.map((s) => ({ slug: s.slug, role: s.role ?? "", mandate: s.goal, ...(s.castle ? { castle: s.castle } : {}), ...(s.tasks ? { tasks: s.tasks } : {}) })) });
      return "Squadra al lavoro";
    } } as ToolContext;
  const store = GobidGroupPlanStore.open(dir, sessionId, { strict: true });
  store.setCastle("stile", "Stile", ["Palette"]);
  store.mark("stile", "T01", "completed", "src/a.ts test ok");
  store.setCastle("marketing", "Marketing", ["Pagina"]);
  store.mark("marketing", "T01", "running");
  store.setCastle("grafica", "Grafica", ["Logo", "Icone"], "marketing");
  store.setCastle("extra", "Extra", ["Nota"]);
  store.setCastle("altro", "Altro", ["X", "Y"]);
  registerTeam({ id: sessionId, sessionId, at: Date.now(), work: new Promise(() => {}), members: [
    { slug: "stile", role: "ui", mandate: "stile", castle: "stile", tasks: ["T01"], status: "completed" },
    { slug: "marketing", role: "ui", mandate: "mkt", castle: "marketing", status: "running" },
    { slug: "terzo", role: "ui", mandate: "altro", status: "completed" },
  ] });
  t.after(() => { forgetTeam(sessionId, sessionId); rmSync(dir, { recursive: true, force: true }); });
  const call = async (args: Record<string, unknown>): Promise<ToolHandlerOutput> => {
    const result = await registry.get("team_say")!.handler(args, ctx);
    return typeof result === "string" ? { output: result } : result as ToolHandlerOutput;
  };
  return { dir, id: sessionId, spawned, call, plan: () => GobidGroupPlanStore.open(dir, sessionId, { strict: true }), member: (slug: string) => teamByKingdom(sessionId)!.members.find((m) => m.slug === slug)! };
}

test("handoff: chi ha finito il gruppo riceve un nuovo gruppo/task e il vecchio incarico si libera", async (t) => {
  const h = setup(t);
  const result = await h.call({ to: "stile", text: "ora fai la nota", group: "extra", tasks: ["T01"] });
  assert.notEqual(result.isError, true, result.output);
  assert.match(result.output!, /ripreso con il suo contesto/);
  assert.match(result.output!, /extra\/T01/);
  const spec = h.spawned[0]!.specs[0]!;
  assert.equal(spec.castle, "extra");
  assert.deepEqual(spec.tasks, ["T01"]);
  assert.deepEqual(h.spawned[0]!.opts?.resumeSessions, { stile: `${h.id}-stile` });
  assert.equal(h.member("stile").castle, "extra");
  assert.deepEqual(h.member("stile").tasks, ["T01"]);
});

test("team_say senza incarico a chi ha il gruppo completo non fallisce: conversazione libera", async (t) => {
  const h = setup(t);
  const result = await h.call({ to: "stile", text: "grazie, hai una domanda?" });
  assert.notEqual(result.isError, true, result.output);
  const spec = h.spawned[0]!.specs[0]!;
  assert.equal(spec.castle, undefined);
  assert.equal(spec.tasks, undefined);
  assert.equal(spec.goal, "grazie, hai una domanda?");
  assert.equal(h.member("stile").castle, undefined);
});

test("handoff: prerequisito aperto = errore esplicito con chi lo sta facendo; force parte e lo traccia nel piano", async (t) => {
  const h = setup(t);
  const refused = await h.call({ to: "stile", text: "logo", group: "grafica" });
  assert.equal(refused.isError, true);
  assert.match(refused.output!, /grafica attende marketing \(T01 in corso da marketing\)/);
  assert.match(refused.output!, /force=true/);
  assert.equal(h.spawned.length, 0);
  assert.equal(h.plan().castle("grafica")!.after, "marketing");

  const forced = await h.call({ to: "stile", text: "logo subito", group: "grafica", force: true });
  assert.notEqual(forced.isError, true, forced.output);
  assert.match(forced.output!, /force: dipendenza ignorata/);
  assert.equal(h.spawned[0]!.specs[0]!.castle, "grafica");
  const castle = h.plan().castle("grafica")!;
  assert.equal(castle.after, undefined);
  assert.match((castle.notes ?? []).join("\n"), /force: dipendenza da marketing ignorata.*stile/);
});

test("handoff: piu' attivita' dello stesso gruppo insieme", async (t) => {
  const h = setup(t);
  const result = await h.call({ to: "stile", text: "logo e icone", group: "altro", tasks: ["T01", "T02"] });
  assert.notEqual(result.isError, true, result.output);
  assert.deepEqual(h.spawned[0]!.specs[0]!.tasks, ["T01", "T02"]);
  assert.deepEqual(h.member("stile").tasks, ["T01", "T02"]);
});

test("handoff: un task non ha due proprietari contemporanei", async (t) => {
  const h = setup(t);
  assert.notEqual((await h.call({ to: "stile", text: "tieni", group: "altro", tasks: ["T01"] })).isError, true);
  const second = await h.call({ to: "terzo", text: "anche io", group: "altro", tasks: ["T01", "T02"] });
  assert.equal(second.isError, true);
  assert.match(second.output!, /altro\/T01 e' gia' assegnato a stile/);
  assert.equal(h.spawned.length, 1);
  assert.notEqual((await h.call({ to: "terzo", text: "solo T02", group: "altro", tasks: ["T02"] })).isError, true);
});

test("handoff: errori chiari per gruppo completato, collaboratore al lavoro e tasks senza group", async (t) => {
  const h = setup(t);
  assert.match((await h.call({ to: "terzo", text: "x", group: "stile" })).output!, /nessun task aperto in stile/);
  const busy = await h.call({ to: "marketing", text: "x", group: "extra" });
  assert.equal(busy.isError, true);
  assert.match(busy.output!, /sta ancora lavorando/);
  assert.match((await h.call({ to: "terzo", text: "x", tasks: ["T01"] })).output!, /tasks richiede group/);
  assert.match((await h.call({ to: "terzo", text: "x", group: "nessuno" })).output!, /gruppo non trovato/);
  assert.equal(h.spawned.length, 0);
});
