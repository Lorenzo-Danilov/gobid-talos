import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  registerTeam,
  teamForSession,
  pendingMembers,
  __resetTeams,
} from "../src/gobidgroup/team-session.js";
import { builtinTools } from "../src/tools/builtin.js";
import type { SpawnAgentSpec, Tool, ToolContext } from "../src/core/types.js";

function tool(name: string): Tool {
  const found = builtinTools.find((t) => t.name === name);
  assert.ok(found, `tool ${name} non registrato`);
  return found;
}

async function run(name: string, input: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  const esito = await tool(name).handler(input, ctx);
  return typeof esito === "string" ? esito : JSON.stringify(esito);
}

function rubinetto(): { promise: Promise<string>; apri: (value: string) => void } {
  let apri: (value: string) => void = () => {};
  const promise = new Promise<string>((resolve) => { apri = resolve; });
  return { promise, apri };
}

function ctx(dir: string, over: Partial<ToolContext> = {}): ToolContext {
  return {
    cwd: dir,
    signal: new AbortController().signal,
    confirm: async () => true,
    sessionId: "sess-capo",
    sessionDir: dir,
    ...over,
  } as ToolContext;
}

function spawnStaccato(sessionId: string, work: Promise<string>): ToolContext["spawnKingdom"] {
  return async (members: readonly SpawnAgentSpec[]) => {
    registerTeam({
      id: "team-1",
      sessionId,
      members: members.map((m) => ({ slug: m.slug, role: String(m.role ?? ""), mandate: m.goal ?? "" })),
      work,
      at: Date.now(),
    });
    return `Squadra al lavoro: ${members.map((m) => m.slug).join(", ")}.`;
  };
}

test("ingaggiare NON blocca: si torna prima che il lavoro finisca", async () => {
  __resetTeams();
  const dir = mkdtempSync(join(tmpdir(), "team-"));
  try {
    const lavoro = rubinetto();
    const capo = ctx(dir, { spawnKingdom: spawnStaccato("sess-capo", lavoro.promise) });

    const partito = Date.now();
    const esito = await run("team_engage", {
      members: [
        { slug: "ricerca", mandate: "mappa l'area", role: "analista" },
        { slug: "infra", mandate: "prepara il deploy", role: "infra" },
      ],
    }, capo);
    assert.ok(Date.now() - partito < 2000, "l'ingaggio deve tornare subito");
    assert.match(esito, /ricerca/);

    const team = teamForSession("sess-capo");
    assert.ok(team);
    assert.equal(team?.done, false, "la squadra sta ancora lavorando");
    assert.deepEqual(pendingMembers(team!), ["ricerca", "infra"]);

    lavoro.apri("finito tutto");
    await team!.work;
    assert.equal(teamForSession("sess-capo")?.done, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("i collaboratori partono insieme: nessuno aspetta il precedente", async () => {
  __resetTeams();
  const dir = mkdtempSync(join(tmpdir(), "team-"));
  try {
    const lavoro = rubinetto();
    let ricevuti: readonly SpawnAgentSpec[] = [];
    const capo = ctx(dir, {
      spawnKingdom: async (members) => {
        ricevuti = members;
        registerTeam({
          id: "team-1",
          sessionId: "sess-capo",
          members: members.map((m) => ({ slug: m.slug, role: "", mandate: m.goal ?? "" })),
          work: lavoro.promise,
          at: Date.now(),
        });
        return "ok";
      },
    });

    await run("team_engage", {
      members: [
        { slug: "a", mandate: "primo pezzo" },
        { slug: "b", mandate: "secondo pezzo" },
        { slug: "c", mandate: "terzo pezzo, dipende dal primo", after: ["a"] },
      ],
    }, capo);

    assert.equal(ricevuti.length, 3);
    assert.equal(ricevuti[0]?.after, undefined);
    assert.equal(ricevuti[1]?.after, undefined);
    assert.deepEqual(ricevuti[2]?.after, ["a"], "solo la dipendenza dichiarata mette in fila");
    lavoro.apri("");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("l'orchestratore parla con la squadra mentre lavora, e i collaboratori rispondono", async () => {
  __resetTeams();
  const dir = mkdtempSync(join(tmpdir(), "team-"));
  try {
    const lavoro = rubinetto();
    const capo = ctx(dir, { spawnKingdom: spawnStaccato("sess-capo", lavoro.promise) });
    await run("team_engage", { members: [{ slug: "ricerca", mandate: "aspetta istruzioni" }] }, capo);

    assert.match(
      await run("team_say", { to: "ricerca", text: "concentrati su lib/, il resto lo guardo io" }, capo),
      /orchestratore -> ricerca/,
    );

    const ricerca = ctx(dir, {
      sessionId: "sess-ricerca",
      kingdom: { id: "team-1", self: "ricerca" },
    });
    const arrivato = await run("team_inbox", {}, ricerca);
    assert.match(arrivato, /orchestratore -> ricerca: concentrati su lib\//);

    await run("team_say", { to: "orchestratore", text: "lib/ e' un wrapper: il codice vero sta in core/" }, ricerca);
    assert.match(await run("team_inbox", {}, capo), /ricerca -> orchestratore: lib\/ e' un wrapper/);

    assert.equal(await run("team_inbox", {}, capo), "niente di nuovo");
    lavoro.apri("");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("due collaboratori si parlano fra loro senza passare dal capo", async () => {
  __resetTeams();
  const dir = mkdtempSync(join(tmpdir(), "team-"));
  try {
    const lavoro = rubinetto();
    const capo = ctx(dir, { spawnKingdom: spawnStaccato("sess-capo", lavoro.promise) });
    await run("team_engage", {
      members: [{ slug: "a", mandate: "x" }, { slug: "b", mandate: "y" }],
    }, capo);

    const a = ctx(dir, { sessionId: "s-a", kingdom: { id: "team-1", self: "a" } });
    const b = ctx(dir, { sessionId: "s-b", kingdom: { id: "team-1", self: "b" } });

    await run("team_say", { to: "b", text: "lo schema e' pronto, puoi partire" }, a);
    assert.match(await run("team_inbox", {}, b), /a -> b: lo schema e' pronto/);
    assert.equal(await run("team_inbox", {}, capo), "niente di nuovo");
    lavoro.apri("");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("team_report non blocca di suo, e dice chi sta ancora lavorando", async () => {
  __resetTeams();
  const dir = mkdtempSync(join(tmpdir(), "team-"));
  try {
    const lavoro = rubinetto();
    const capo = ctx(dir, { spawnKingdom: spawnStaccato("sess-capo", lavoro.promise) });
    await run("team_engage", {
      members: [{ slug: "a", mandate: "x" }, { slug: "b", mandate: "y" }],
    }, capo);

    const subito = await run("team_report", {}, capo);
    assert.match(subito, /stanno ancora lavorando: a, b/);

    lavoro.apri("a: fatto. b: fatto.");
    await teamForSession("sess-capo")!.work;
    assert.match(await run("team_report", {}, capo), /a: fatto\. b: fatto\./);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("team_wait si sblocca quando la squadra finisce, non solo su un messaggio", async () => {
  __resetTeams();
  const dir = mkdtempSync(join(tmpdir(), "team-"));
  try {
    const lavoro = rubinetto();
    const capo = ctx(dir, { spawnKingdom: spawnStaccato("sess-capo", lavoro.promise) });
    await run("team_engage", { members: [{ slug: "a", mandate: "x" }] }, capo);

    const attesa = run("team_wait", { timeout_s: 20 }, capo);
    setTimeout(() => lavoro.apri("tutto fatto"), 50);
    assert.match(await attesa, /la squadra ha finito[\s\S]*tutto fatto/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("senza squadra i tool lo dicono invece di fingere", async () => {
  __resetTeams();
  const dir = mkdtempSync(join(tmpdir(), "team-"));
  try {
    const solo = ctx(dir, { sessionId: "sess-sola" });
    assert.match(await run("team_say", { text: "ciao" }, solo), /nessuna squadra al lavoro/);
    assert.match(await run("team_inbox", {}, solo), /nessuna squadra al lavoro/);
    assert.match(await run("team_report", {}, solo), /nessuna squadra al lavoro/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("i tool della squadra sono nel catalogo con inputSchema", () => {
  for (const nome of ["team_engage", "team_say", "team_inbox", "team_wait", "team_report"]) {
    const t = builtinTools.find((x) => x.name === nome);
    assert.ok(t, `${nome} manca dal catalogo`);
    assert.ok((t as { inputSchema?: unknown }).inputSchema, `${nome} senza inputSchema`);
  }
});

test("residenza: nel prompt solo le mosse che non si possono cercare", async () => {
  const { DEFERRED_TOOLS } = await import("../src/tools/builtin.js");
  for (const nome of ["team_engage", "team_say", "team_inbox", "ram_status"]) {
    assert.equal(DEFERRED_TOOLS.has(nome), false, `${nome} deve restare nel prompt`);
  }
  for (const nome of [
    "team_wait", "team_report", "ram_plan", "ram_take", "ram_submit",
    "ram_ask", "ram_judge", "ram_propose", "ram_decide", "ram_tell", "ram_hear",
  ]) {
    assert.equal(DEFERRED_TOOLS.has(nome), true, `${nome} non deve pesare sul prompt di ogni chat`);
  }
});

test("le aree disgiunte dicono che nessuno puo' sovrascrivere il lavoro di un altro", async () => {
  const { disjointAreas } = await import("../src/gobidgroup/kingdom.js");

  const senza = disjointAreas([{ slug: "a", goal: "x" }, { slug: "b", goal: "y" }]);
  assert.equal(senza.disjoint, false);
  assert.match(senza.detail, /senza area dichiarata: a, b/);

  const separate = disjointAreas([
    { slug: "a", goal: "x", area: ["src/api"] },
    { slug: "b", goal: "y", area: ["site/js", "site/css"] },
  ]);
  assert.equal(separate.disjoint, true);

  const dentro = disjointAreas([
    { slug: "a", goal: "x", area: ["src"] },
    { slug: "b", goal: "y", area: ["src/api"] },
  ]);
  assert.equal(dentro.disjoint, false);
  assert.match(dentro.detail, /b e a si contendono src/);

  const simili = disjointAreas([
    { slug: "a", goal: "x", area: ["src/app"] },
    { slug: "b", goal: "y", area: ["src/application"] },
  ]);
  assert.equal(simili.disjoint, true);

  const stessa = disjointAreas([
    { slug: "a", goal: "x", area: [`Src${String.fromCharCode(92)}Api`] },
    { slug: "b", goal: "y", area: ["src/api/"] },
  ]);
  assert.equal(stessa.disjoint, false);
});

test("team_say a un collaboratore che ha finito lo riprende con il messaggio come compito", async () => {
  __resetTeams();
  const dir = mkdtempSync(join(tmpdir(), "talos-team-resume-"));
  try {
    const calls: { members: readonly SpawnAgentSpec[]; opts: unknown }[] = [];
    registerTeam({ id: "team-1", sessionId: "sess-capo", members: [{ slug: "front", role: "frontend", mandate: "pagina", area: ["web"] }],
      work: Promise.resolve("fatto"), at: Date.now() });
    await teamForSession("sess-capo")!.work;
    await new Promise((resolve) => setImmediate(resolve));
    const c = ctx(dir, { spawnKingdom: async (members, opts) => { calls.push({ members, opts }); return "Squadra al lavoro: front."; } });
    const out = await run("team_say", { to: "front", text: "aggiungi il footer" }, c);
    assert.match(out, /ripreso/);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]!.members.map((m) => [m.slug, m.goal, m.area]), [["front", "aggiungi il footer", ["web"]]]);
    assert.deepEqual(calls[0]!.opts, { detach: true, kingdomId: "team-1", resumeSessions: { front: "team-1-front" } });
  } finally { __resetTeams(); rmSync(dir, { recursive: true, force: true }); }
});
