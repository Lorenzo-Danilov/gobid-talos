import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildContextFabric,
  contextFramePath,
  contextProjectKey,
  goalHistory,
  loadContextFrame,
  resetContextFrame,
  updateContextPins,
} from "../src/gobidgroup/context-fabric.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { compileContext } from "../src/gobidgroup/context-window-compiler.js";
import { clampToBudget } from "../src/gobidgroup/budget-allocator.js";

function workspace(): { dir: string; sessions: string } {
  const dir = mkdtempSync(join(tmpdir(), "talos-fabric-"));
  const sessions = join(dir, ".talos", "sessions");
  mkdirSync(sessions, { recursive: true });
  return { dir, sessions };
}

test("context fabric: continua mantiene mission epoch e query originale", () => {
  const { dir, sessions } = workspace();
  const first = buildContextFabric({
    sessionDir: sessions,
    frameId: "s1",
    memoryScopeId: "s1",
    cwd: dir,
    selection: "auto",
    userText: "Correggi il parser OAuth e aggiungi il regression test sul refresh token",
    now: 1_000,
  });
  const next = buildContextFabric({
    sessionDir: sessions,
    frameId: "s1",
    memoryScopeId: "s1",
    cwd: dir,
    selection: "auto",
    userText: "continua",
    now: 2_000,
  });
  assert.equal(next.frame.epoch, first.frame.epoch);
  assert.equal(next.frame.mission, first.frame.mission);
  assert.equal(next.frame.activeMode, first.frame.activeMode);
  assert.match(next.compile.retrievalQuery, /parser OAuth/i);
  assert.notEqual(next.compile.goal, "continua");
});

test("context fabric: le correzioni utente diventano un contratto persistente", () => {
  const { dir, sessions } = workspace();
  buildContextFabric({
    sessionDir: sessions, frameId: "s1", memoryScopeId: "s1", cwd: dir,
    selection: "auto", userText: "Crea la collaborazione Team in una nuova chat", now: 1_000,
  });
  const corrected = buildContextFabric({
    sessionDir: sessions, frameId: "s1", memoryScopeId: "s1", cwd: dir,
    selection: "auto", userText: "No, non deve esserci una chat separata: deve funzionare nella stessa chat", now: 2_000,
  });
  const continued = buildContextFabric({
    sessionDir: sessions, frameId: "s1", memoryScopeId: "s1", cwd: dir,
    selection: "auto", userText: "continua", now: 10_000,
  });
  assert.equal(corrected.frame.epoch, continued.frame.epoch);
  assert.match(continued.compile.goal, /stessa chat/i);
  assert.ok(continued.frame.contract?.constraints.some((constraint) => /non deve esserci una chat separata/i.test(constraint)));
  assert.match(continued.systemBlock, /TALOS_GOAL_CONTRACT/);
});

test("context fabric: una richiesta breve ma nuova apre un epoch", () => {
  const { dir, sessions } = workspace();
  const first = buildContextFabric({
    sessionDir: sessions,
    frameId: "s1",
    memoryScopeId: "s1",
    cwd: dir,
    selection: "auto",
    userText: "Correggi il bug del login",
    now: 1_000,
  });
  const unrelated = buildContextFabric({
    sessionDir: sessions,
    frameId: "s1",
    memoryScopeId: "s1",
    cwd: dir,
    selection: "auto",
    userText: "Aggiungi il tema scuro alla UI",
    now: 2_000,
  });
  assert.equal(unrelated.frame.epoch, first.frame.epoch + 1);
  assert.match(unrelated.frame.mission, /tema scuro/i);
  assert.doesNotMatch(unrelated.compile.retrievalQuery, /bug del login/i);
});

test("context fabric: task brevi separati da continuita' semantica, non dal mode", () => {
  const { dir, sessions } = workspace();
  const first = buildContextFabric({
    sessionDir: sessions,
    frameId: "s1",
    memoryScopeId: "s1",
    cwd: dir,
    selection: "auto",
    userText: "Correggi il parser OAuth e aggiungi test di regressione",
    now: 1_000,
  });
  const followup = buildContextFabric({
    sessionDir: sessions,
    frameId: "s1",
    memoryScopeId: "s1",
    cwd: dir,
    selection: "auto",
    userText: "aggiungi test",
    now: 2_000,
  });
  assert.equal(followup.frame.epoch, first.frame.epoch);
  assert.equal(followup.frame.mission, first.frame.mission);

  const newTask = buildContextFabric({
    sessionDir: sessions,
    frameId: "s1",
    memoryScopeId: "s1",
    cwd: dir,
    selection: "auto",
    userText: "Aggiorna README",
    now: 3_000,
  });
  assert.equal(newTask.frame.epoch, first.frame.epoch + 1);
  assert.equal(newTask.frame.mission, "Aggiorna README");
});

test("context fabric: un nuovo epoch non eredita la lente auto precedente", () => {
  const { dir, sessions } = workspace();
  buildContextFabric({
    sessionDir: sessions,
    frameId: "s1",
    memoryScopeId: "s1",
    cwd: dir,
    selection: "auto",
    userText: "Debug del crash nel parser OAuth",
    now: 1_000,
  });
  const next = buildContextFabric({
    sessionDir: sessions,
    frameId: "s1",
    memoryScopeId: "s1",
    cwd: dir,
    selection: "auto",
    userText: "Nuovo task: rinomina il campo cliente",
    now: 2_000,
  });
  assert.equal(next.frame.activeMode, "classic");
});

test("context fabric: nuova sessione eredita focus solo su follow-up deittico", () => {
  const { dir, sessions } = workspace();
  const first = buildContextFabric({
    sessionDir: sessions,
    frameId: "old-session",
    memoryScopeId: "old-session",
    cwd: dir,
    selection: "debug",
    userText: "Trova la race nel writer JSONL e conserva NEXT_ACTION lock atomico",
    now: 1_000,
  });
  const resumed = buildContextFabric({
    sessionDir: sessions,
    frameId: "new-session",
    memoryScopeId: "new-session",
    cwd: dir,
    selection: "auto",
    userText: "riprendi",
    now: 2_000,
  });
  assert.equal(resumed.frame.epoch, first.frame.epoch);
  assert.equal(resumed.frame.mission, first.frame.mission);
  assert.equal(resumed.frame.receipt?.inherited, true);
  assert.match(resumed.compile.retrievalQuery, /writer JSONL/i);

  const unrelated = buildContextFabric({
    sessionDir: sessions,
    frameId: "third-session",
    memoryScopeId: "third-session",
    cwd: dir,
    selection: "auto",
    userText: "Crea una nuova pagina profilo responsive per il portale clienti",
    now: 3_000,
  });
  assert.ok(unrelated.frame.epoch > resumed.frame.epoch);
  assert.match(unrelated.frame.mission, /pagina profilo/i);
});

test("context fabric: pin non scade e reset apre una barriera di epoch", () => {
  const { dir, sessions } = workspace();
  buildContextFabric({
    sessionDir: sessions,
    frameId: "s1",
    memoryScopeId: "s1",
    cwd: dir,
    selection: "flow",
    userText: "Implementa la rotta utenti",
    now: 1_000,
  });
  const pinned = updateContextPins({
    sessionDir: sessions,
    frameId: "s1",
    cwd: dir,
    add: ["src/backend/users.ts"],
    now: 1_500,
  });
  assert.ok(pinned?.leases.some((lease) => lease.source === "pinned" && lease.term.includes("src/backend/users.ts")));
  const reset = resetContextFrame({ sessionDir: sessions, frameId: "s1", cwd: dir, now: 2_000 });
  assert.equal(reset.reset, true);
  assert.equal(reset.mission, "");
  assert.ok(reset.leases.every((lease) => lease.source === "pinned"));

  const clean = resetContextFrame({
    sessionDir: sessions,
    frameId: "new-session",
    cwd: dir,
    preservePins: false,
    now: 3_000,
  });
  assert.deepEqual(clean.leases, []);
});

test("context fabric: un pin Windows resta un path atomico normalizzato", () => {
  const { dir, sessions } = workspace();
  buildContextFabric({
    sessionDir: sessions,
    frameId: "s1",
    memoryScopeId: "s1",
    cwd: dir,
    selection: "flow",
    userText: "Lavora sul parser",
    now: 1_000,
  });
  const pinned = updateContextPins({
    sessionDir: sessions,
    frameId: "s1",
    cwd: dir,
    add: ["C:\\Repo\\src\\Foo.ts"],
    now: 2_000,
  });
  assert.deepEqual(
    pinned?.leases.filter((lease) => lease.source === "pinned").map((lease) => lease.term),
    ["c:/repo/src/foo.ts"],
  );
});

test("context fabric: una sessione legacy popolata non eredita altre missioni", () => {
  const { dir, sessions } = workspace();
  buildContextFabric({
    sessionDir: sessions,
    frameId: "other",
    memoryScopeId: "other",
    cwd: dir,
    selection: "debug",
    userText: "Correggi il login OAuth della sessione precedente",
    now: 1_000,
  });
  const legacy = buildContextFabric({
    sessionDir: sessions,
    frameId: "legacy-with-history",
    memoryScopeId: "legacy-with-history",
    cwd: dir,
    selection: "auto",
    userText: "continua",
    inheritProjectFrame: false,
    now: 2_000,
  });
  assert.equal(legacy.frame.receipt?.inherited, false);
  assert.doesNotMatch(legacy.compile.retrievalQuery, /login OAuth/i);
});

test("context fabric: project key non collide per repo omonimi", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-fabric-roots-"));
  const a = join(root, "a", "app");
  const b = join(root, "b", "app");
  mkdirSync(a, { recursive: true });
  mkdirSync(b, { recursive: true });
  assert.notEqual(contextProjectKey(a), contextProjectKey(b));
});

test("context fabric + compiler: continua recupera evidenza tramite retrievalQuery", () => {
  const { dir, sessions } = workspace();
  const memory = MemoryStore.open(sessions, "scope");
  memory.append({
    domain: "notes",
    type: "note.added",
    subject: "oauth-refresh",
    summary: "Il refresh token fallisce per una race sul lock atomico",
    body: "NEXT_ACTION: serializzare il writer prima di aggiornare il token",
    terms: ["oauth", "refresh", "race", "lock", "atomico"],
    createdAt: 900,
  });
  buildContextFabric({
    sessionDir: sessions,
    frameId: "s1",
    memoryScopeId: "scope",
    cwd: dir,
    selection: "debug",
    userText: "Correggi la race OAuth del refresh token con lock atomico",
    now: 1_000,
  });
  const continued = buildContextFabric({
    sessionDir: sessions,
    frameId: "s1",
    memoryScopeId: "scope",
    cwd: dir,
    selection: "debug",
    userText: "continua",
    now: 2_000,
  });
  const compiled = compileContext({
    sessionDir: sessions,
    scopeId: "scope",
    userText: "continua",
    retrievalQuery: continued.compile.retrievalQuery,
    totalTokens: 2_000,
    now: 2_000,
    proofChains: true,
  });
  assert.ok(compiled.selected.some((item) => item.candidate.subject === "oauth-refresh"));
  assert.match(compiled.pack, /oauth-refresh|refresh token/i);
});

test("context compiler: hard ceiling e output post-lint", () => {
  const { sessions } = workspace();
  const compiled = compileContext({
    sessionDir: sessions,
    scopeId: "empty",
    userText: "x".repeat(20_000),
    totalTokens: 100,
    now: 1_000,
  });
  assert.ok(compiled.tokensUsed <= 100, `usati ${compiled.tokensUsed}`);
  const frame = loadContextFrame(sessions, "missing", "none", false);
  assert.equal(frame, null);
  assert.ok(clampToBudget("x".repeat(1_000), 10).length <= 40);
});

test("context fabric: frame corrotto o con mode sconosciuta viene ignorato", () => {
  const { dir, sessions } = workspace();
  const path = contextFramePath(sessions, "bad");
  mkdirSync(join(sessions, "context-fabric"), { recursive: true });
  writeFileSync(path, JSON.stringify({
    version: 1,
    owner: "bad",
    projectKey: contextProjectKey(dir),
    epoch: 1,
    turn: 1,
    selection: "auto",
    activeMode: "future-mode",
    mission: "non deve essere caricata",
    leases: [],
    createdAt: 1,
    updatedAt: 1,
    reset: false,
    receipt: null,
  }));
  assert.equal(loadContextFrame(sessions, "bad", contextProjectKey(dir), false), null);
  assert.doesNotThrow(() => buildContextFabric({
    sessionDir: sessions,
    frameId: "bad",
    memoryScopeId: "bad",
    cwd: dir,
    selection: "auto",
    userText: "Continua il nuovo parser",
    now: 2,
  }));
});

test("context fabric: frame nel file unico, vecchio context-fabric/<id>.json letto e migrato", async () => {
  const { existsSync, readFileSync, rmSync } = await import("node:fs");
  const { listContextMemoryScopes } = await import("../src/gobidgroup/context-fabric.js");
  const { clearContextScopeIndexes } = await import("../src/gobidgroup/context-scope-index.js");
  const { dir, sessions } = workspace();
  const key = contextProjectKey(dir);
  const base = { sessionDir: sessions, cwd: dir, selection: "debug" as const };
  const built = buildContextFabric({ ...base, frameId: "vecchia", memoryScopeId: "vecchia",
    userText: "Sistema il parser YAML dei manifest", now: 1_000 });
  assert.equal(existsSync(contextFramePath(sessions, "vecchia")), false, "nessun JSON riscritto a ogni turno");
  rmSync(join(sessions, "vecchia.jsonl"));
  rmSync(join(sessions, ".context-frames.jsonl"));
  mkdirSync(join(sessions, "context-fabric"));
  writeFileSync(contextFramePath(sessions, "vecchia"), JSON.stringify(built.frame));
  clearContextScopeIndexes();
  assert.deepEqual(loadContextFrame(sessions, "vecchia", key, false), built.frame);
  assert.deepEqual(listContextMemoryScopes(sessions, key), ["vecchia"]);
  const next = buildContextFabric({ ...base, frameId: "vecchia", memoryScopeId: "vecchia", userText: "continua", now: 2_000 });
  assert.equal(next.frame.turn, 2);
  assert.equal(existsSync(contextFramePath(sessions, "vecchia")), false);
  const rows = readFileSync(join(sessions, "vecchia.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { type: string });
  assert.deepEqual(rows.map((r) => r.type), ["context_frame", "migration", "context_frame"]);
  const other = buildContextFabric({ ...base, frameId: "nuova", memoryScopeId: "nuova", selection: "auto", userText: "riprendi", now: 3_000 });
  assert.equal(other.frame.receipt?.inherited, true);
  assert.equal(other.frame.mission, next.frame.mission);
  assert.deepEqual([...listContextMemoryScopes(sessions, key)].sort(), ["nuova", "vecchia"]);
});

test("context fabric: una richiesta di una riga non viene ripetuta come vincolo in ogni blocco", () => {
  const { dir, sessions } = workspace();
  const base = { sessionDir: sessions, frameId: "s1", memoryScopeId: "s1", cwd: dir, selection: "auto" as const };
  buildContextFabric({ ...base, userText: "Elenca i problemi dei prompt di Talos", now: 1_000 });
  const followup = "puoi correggere tutti i problemi, perche i prompt non hanno seguito Talos";
  const next = buildContextFabric({ ...base, userText: followup, now: 2_000 });
  assert.equal(next.frame.epoch, 1);
  assert.match(next.frame.mission, /Elenca i problemi/, "la missione dell'epoch resta quella iniziale");
  const occurrences = next.systemBlock.split(followup).length - 1;
  assert.equal(occurrences, 0, "il testo del turno resta solo nel messaggio dell'utente");
  assert.match(next.systemBlock, /@richiesta\[ultima\]: \w+: l'ultimo messaggio dell'utente/);
  assert.doesNotMatch(next.systemBlock, /@vincolo\[user-/);
  assert.ok(!next.compile.constraints.includes(followup));
  assert.match(next.compile.goal, /rev2: puoi correggere/);
  const real = buildContextFabric({ ...base, userText: "Correggi i prompt di Talos. Non toccare develop.", now: 3_000 });
  assert.match(real.systemBlock, /@vincolo\[user-\d+\]: Non toccare develop\./);
  assert.ok(real.compile.constraints.includes("Non toccare develop."));
});

test("context fabric: verifiche e correzioni di tiro restano nell'epoch, i compiti nuovi no", () => {
  const { dir, sessions } = workspace();
  const base = { sessionDir: sessions, frameId: "s1", memoryScopeId: "s1", cwd: dir, selection: "auto" as const };
  const first = buildContextFabric({ ...base, userText: "Elenca i problemi visti dall'interno", now: 1_000 });
  for (const [index, followup] of [
    "ora dovresti stare nel ambiente fixato controlla",
    "in verità punterei a ottimizzare la cache del modello",
    "riavviato il servizio, verifica",
  ].entries()) {
    const next = buildContextFabric({ ...base, userText: followup, now: 2_000 + index });
    assert.equal(next.frame.epoch, first.frame.epoch, followup);
    assert.equal(next.frame.mission, first.frame.mission, followup);
    assert.ok(next.frame.contract?.revisions.some((revision) => revision.text === followup), "entra come revisione");
  }
  const unrelated = buildContextFabric({ ...base, userText: "Aggiungi il tema scuro alla UI", now: 9_000 });
  assert.equal(unrelated.frame.epoch, first.frame.epoch + 1);
  const withObject = buildContextFabric({ ...base, userText: "Verifica il deploy del gestionale", now: 10_000 });
  assert.equal(withObject.frame.epoch, unrelated.frame.epoch + 1, "una verifica con un oggetto nuovo e' un compito nuovo");
});

test("context fabric: il contratto mostra solo l'ultima richiesta con l'indice e lo storico resta leggibile", () => {
  const { dir, sessions } = workspace();
  const base = { sessionDir: sessions, frameId: "s-goal", memoryScopeId: "s-goal", cwd: dir, selection: "auto" as const };
  buildContextFabric({ ...base, userText: "Ottimizza la cache di Talos", now: 1_000 });
  const asks = ["ottimizza la cache di Talos misurando contro OpenCode", "ottimizza la cache di Talos e scrivi i risultati nel README", "ottimizza la cache di Talos riducendo le note del turno"];
  let last = buildContextFabric({ ...base, userText: asks[0]!, now: 2_000 });
  for (const [index, ask] of asks.slice(1).entries()) last = buildContextFabric({ ...base, userText: ask, now: 3_000 + index });
  assert.equal(last.frame.epoch, 1);
  assert.match(last.systemBlock, /@richiesta\[ultima\]: clarification: l'ultimo messaggio dell'utente \(storico: recall goal=true\)/);
  assert.doesNotMatch(last.systemBlock, /misurando contro OpenCode|scrivi i risultati nel README|riducendo le note/);
  const resumed = buildContextFabric({ ...base, userText: "continua", now: 9_000 });
  assert.match(resumed.systemBlock, /@richiesta\[ultima\]: t4\/clarification: ottimizza la cache di Talos riducendo le note del turno/, "in un turno successivo il testo torna esplicito");
  const history = goalHistory(sessions, "s-goal");
  assert.match(history, /Ottimizza la cache di Talos/);
  for (const ask of asks) assert.match(history, new RegExp(ask));
  assert.match(goalHistory(sessions, "assente"), /Nessuna missione/);
});

test("context fabric: il focus mostrato non cambia con i follow-up della stessa missione", () => {
  const { dir, sessions } = workspace();
  const base = { sessionDir: sessions, frameId: "s1", memoryScopeId: "s1", cwd: dir, selection: "auto" as const };
  const fabricOf = (systemBlock: string) => systemBlock.slice(systemBlock.indexOf("[CONTEXT_FABRIC]"), systemBlock.indexOf("[TALOS_GOAL_CONTRACT]"));
  const first = buildContextFabric({ ...base, userText: "Correggi il parser OAuth e aggiungi il regression test sul refresh token", now: 1_000 });
  const next = buildContextFabric({ ...base, userText: "continua, controlla anche la scadenza del refresh", now: 2_000 });
  assert.equal(next.frame.epoch, first.frame.epoch);
  assert.equal(fabricOf(next.systemBlock), fabricOf(first.systemBlock));
  assert.match(fabricOf(first.systemBlock), /@lane\[working\]: focus="correggi, pars, oauth, /);
  assert.doesNotMatch(fabricOf(next.systemBlock), /scadenza/);
  assert.match(next.compile.retrievalQuery, /scadenza/);
  assert.match(fabricOf(first.systemBlock), /@epoch\[1\]: missione== @obiettivo\[corrente\], owner=/);
  assert.equal(first.systemBlock.match(/Correggi il parser OAuth/g)?.length, 1);
});

test("context fabric: il focus segue l'ordine del testo e scarta le parole di servizio", () => {
  const { dir, sessions } = workspace();
  const result = buildContextFabric({ sessionDir: sessions, frameId: "s1", memoryScopeId: "s1", cwd: dir, selection: "auto",
    userText: "Because every change before was wrong, clean the scheduler and exactly keep retry; adesso anche questa cache", now: 1_000 });
  assert.match(result.systemBlock, /@lane\[working\]: focus="wrong, clean, schedul, retry, cache/);
});

test("context fabric: un vincolo gia' scritto nell'obiettivo non viene ripetuto", () => {
  const { dir, sessions } = workspace();
  const result = buildContextFabric({ sessionDir: sessions, frameId: "s1", memoryScopeId: "s1", cwd: dir, selection: "auto", userText: "Correggi il parser OAuth del login. Non toccare develop.", now: 1_000 });
  assert.match(result.systemBlock, /@obiettivo\[corrente\]: Correggi il parser OAuth del login\. Non toccare develop\./);
  assert.doesNotMatch(result.systemBlock, /@vincolo\[user-\d+\]: Non toccare develop/);
  assert.deepEqual(result.frame.contract?.constraints, ["Non toccare develop."]);
});

test("context fabric: il goal contract resta uguale tra follow-up dello stesso tipo", () => {
  const { dir, sessions } = workspace();
  const base = { sessionDir: sessions, frameId: "s1", memoryScopeId: "s1", cwd: dir, selection: "auto" as const };
  const contractOf = (systemBlock: string) => systemBlock.slice(systemBlock.indexOf("[TALOS_GOAL_CONTRACT]"));
  buildContextFabric({ ...base, userText: "Correggi il parser OAuth e aggiungi il regression test sul refresh token", now: 1_000 });
  const second = buildContextFabric({ ...base, userText: "continua, controlla anche la scadenza del refresh token", now: 2_000 });
  const third = buildContextFabric({ ...base, userText: "continua, controlla anche il refresh token scaduto", now: 3_000 });
  assert.equal(third.frame.epoch, second.frame.epoch);
  assert.equal(third.frame.contract?.revisions.at(-1)?.kind, second.frame.contract?.revisions.at(-1)?.kind);
  assert.equal(contractOf(third.systemBlock), contractOf(second.systemBlock));
});
