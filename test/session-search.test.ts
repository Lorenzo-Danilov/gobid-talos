import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  formatSessionHits,
  normalizeTerms,
  pickObjective,
  refreshSessionIndex,
  searchSessions,
  sessionDirsFor,
  describeWhen,
} from "../src/gobidgroup/session-search.js";
import { formatUserProfile, forgetUserFact, persistNudge, persistenceActivity, readUserProfile, rememberUserFact } from "../src/gobidgroup/user-profile.js";
import type { Message } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { toolSearchTool, userProfileTool } from "../src/tools/builtin.js";
import type { Tool } from "../src/core/types.js";

function writeSession(dir: string, id: string, turns: readonly { readonly role: string; readonly text: string }[], ts = Date.now()): void {
  const lines = turns.map((turn, index) => JSON.stringify({
    id: `${id}-${index}`,
    parentId: index ? `${id}-${index - 1}` : null,
    message: { role: turn.role, content: [{ type: "text", text: turn.text }] },
    ts: ts + index * 1000,
  }));
  writeFileSync(join(dir, `${id}.jsonl`), lines.join("\n") + "\n", "utf8");
}

test("l'indice delle sessioni si costruisce una volta e poi si riusa", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-sessions-"));
  try {
    writeSession(dir, "s-uno", [
      { role: "user", text: "il fill di computer use non scrive dentro spotify" },
      { role: "assistant", text: "il campo resta invariato: UI Automation prende il fuoco della finestra, non quello del DOM" },
    ]);
    writeSession(dir, "s-due", [
      { role: "user", text: "aggiungi la paginazione agli output lunghi" },
      { role: "assistant", text: "meglio paginare che troncare: nessuna perdita di informazione" },
    ]);
    const first = refreshSessionIndex(dir);
    assert.equal(first.entries.length, 2);
    assert.equal(first.entries[0]!.turns, 2);
    const second = refreshSessionIndex(dir);
    assert.deepEqual(second.entries.map((e) => [e.id, e.turns]), first.entries.map((e) => [e.id, e.turns]));
    assert.deepEqual(refreshSessionIndex(dir, { skipId: "s-uno" }).entries.map((e) => e.id), ["s-due"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("la ricerca trova la conversazione giusta e ne ritaglia un estratto", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-sessions-"));
  try {
    writeSession(dir, "s-spotify", [
      { role: "user", text: "apri spotify e cerca montagem rugada" },
      { role: "assistant", text: "il campo di ricerca non riceve il testo: ExpandCollapse chiude il pannello" },
    ]);
    writeSession(dir, "s-altro", [
      { role: "user", text: "sistemiamo il deploy su dokploy" },
      { role: "assistant", text: "il branch va pushato prima" },
    ]);
    const hits = searchSessions(dir, "spotify campo ricerca", { limit: 3 });
    assert.equal(hits.length, 1);
    assert.equal(hits[0]!.id, "s-spotify");
    assert.equal(hits[0]!.objective, "apri spotify e cerca montagem rugada");
    assert.ok(hits[0]!.snippets.length >= 1);
    assert.match(hits[0]!.snippets.join(" "), /ExpandCollapse|montagem/);
    const block = formatSessionHits(hits);
    assert.match(block, /SESSIONI PRECEDENTI/);
    assert.match(block, /s-spotify/);
    assert.deepEqual(searchSessions(dir, "e per", { limit: 3 }), []);
    assert.deepEqual(searchSessions(dir, "argomento mai discusso qui", { limit: 3 }), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("i tool result enormi non entrano nell indice", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-sessions-"));
  try {
    const huge = "immagine".repeat(30_000);
    const lines = [
      JSON.stringify({ id: "a", message: { role: "user", content: [{ type: "text", text: "cerca il brano" }] }, ts: Date.now() }),
      JSON.stringify({ id: "b", message: { role: "user", content: [{ type: "tool_result", text: huge }] }, ts: Date.now() }),
    ];
    writeFileSync(join(dir, "s-grande.jsonl"), lines.join("\n"), "utf8");
    const index = refreshSessionIndex(dir);
    assert.equal(index.entries.length, 1);
    assert.equal(index.entries[0]!.turns, 1, "solo il turno di testo viene indicizzato");
    assert.ok(!Object.keys(index.entries[0]!.terms).includes("immagine"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("con workspace effimeri per run si cerca anche nelle cartelle sorelle", () => {
  const base = mkdtempSync(join(tmpdir(), "talos-runs-"));
  try {
    const mine = join(base, "run-corrente", ".talos", "sessions");
    const other = join(base, "run-precedente", ".talos", "sessions");
    mkdirSync(mine, { recursive: true });
    mkdirSync(other, { recursive: true });
    writeSession(mine, "s-ora", [{ role: "user", text: "riprendiamo il lavoro" }]);
    writeSession(other, "s-prima", [
      { role: "user", text: "apri spotify desktop e fai partire montagem" },
      { role: "assistant", text: "collegato alla finestra, il campo di ricerca e una ComboBox" },
    ]);
    assert.equal(sessionDirsFor(mine).length, 2, "la cartella del run vede anche le sorelle");
    const hits = searchSessions(mine, "spotify montagem combobox", { limit: 3 });
    assert.deepEqual(hits.map((hit) => hit.id), ["s-prima"]);
    assert.ok(hits[0]!.snippets.length >= 1, "gli estratti arrivano dal file dell altro run");
    const project = mkdtempSync(join(tmpdir(), "talos-project-"));
    try {
      assert.equal(sessionDirsFor(project).length, 1);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("l obiettivo della sessione non e' il boilerplate del brief", () => {
  assert.equal(pickObjective(["[VASSALLO x] INDICE 1 = ruolo 2 = dipendenze", "sistema il fill"]), "sistema il fill");
  assert.equal(
    pickObjective(["[GOBIDGROUP_GOAL] GOAL: apri spotify e cerca montagem MODE: sticky CHECKPOINT: vecchio"]),
    "apri spotify e cerca montagem",
  );
  assert.equal(pickObjective([]), "");
  assert.deepEqual(normalizeTerms("Perché il Fill NON scrive?"), ["fill", "scrive"]);
  assert.match(describeWhen(Date.now() - 3 * 60_000), /min fa/);
  assert.match(describeWhen(Date.now() - 26 * 3600_000), /ieri|giorni fa/);
});

test("il profilo utente ricorda, rinforza, dimentica e finisce nel prompt", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-profile-"));
  try {
    assert.equal(readUserProfile(dir).facts.length, 0);
    const first = rememberUserFact(dir, "  Risposte concise, zero emoji  ");
    assert.equal(first.ok, true);
    assert.equal(first.reinforced, false);
    const again = rememberUserFact(dir, "risposte CONCISE, zero emoji");
    assert.equal(again.reinforced, true, "lo stesso fatto non si duplica: si rinforza");
    assert.equal(again.profile.facts.length, 1);
    assert.equal(again.profile.facts[0]!.hits, 2);
    rememberUserFact(dir, "Il browser interno resta una superficie condivisa", "decision");
    const block = formatUserProfile(readUserProfile(dir));
    assert.match(block, /Chi hai davanti/);
    assert.match(block, /zero emoji/);
    assert.ok(block.indexOf("zero emoji") < block.indexOf("superficie condivisa"));
    assert.equal(forgetUserFact(dir, "superficie").removed, 1);
    assert.equal(readUserProfile(dir).facts.length, 1);
    assert.equal(rememberUserFact(dir, "   ").ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("il nudge parla solo quando c'e' stato lavoro e nessuna scrittura", () => {
  assert.equal(persistNudge({ memoryWrites: 2, editedFiles: 5, turns: 20 }), "", "chi ha scritto non va disturbato");
  assert.equal(persistNudge({ memoryWrites: 0, editedFiles: 0, turns: 3 }), "", "una chiacchierata breve non e' lavoro");
  const nudge = persistNudge({ memoryWrites: 0, editedFiles: 4, turns: 4 });
  assert.match(nudge, /4 file/);
  assert.match(nudge, /gobidgroup_note/);
  assert.match(nudge, /user_profile/);
  assert.match(persistNudge({ memoryWrites: 0, editedFiles: 0, turns: 9 }), /superato 8 turni/);
  assert.equal(persistNudge({ memoryWrites: 0, editedFiles: 0, turns: 5 }), persistNudge({ memoryWrites: 0, editedFiles: 0, turns: 7 }), "il testo resta uguale fra due soglie");
  assert.match(nudge, /memory_save/);
  assert.match(persistNudge({ memoryWrites: 0, editedFiles: 0, turns: 4 }), /superato 4 turni/, "scatta al quarto turno, non al sesto");
});

test("il nudge legge la cronologia: conta richieste vere, file modificati e salvataggi espliciti", () => {
  const user = (text: string, extra: Partial<Message> = {}): Message => ({ role: "user", content: [{ type: "text", text }], ...extra });
  const calls = (...parts: { name: string; input: Record<string, unknown> }[]): Message => ({ role: "assistant",
    content: parts.map((part, i) => ({ type: "tool_call" as const, id: `c${i}-${part.name}`, ...part })) });
  const result: Message = { role: "user", content: [{ type: "tool_result", id: "c0", output: "ok" }] };
  const history: Message[] = [
    user("correggi il login"),
    calls({ name: "execute", input: { mode: "call", tool: "edit_file", args: { path: "src/a.ts" } } },
      { name: "edit_file", input: { path: "src/a.ts" } }, { name: "write_file", input: { path: "src/b.ts" } }),
    result,
    user("evento di sistema", { isMeta: true }),
    user("avviso dell'host", { origin: { kind: "system" } as Message["origin"] }),
    calls({ name: "execute", input: { mode: "program", code: "await tools.edit_file({path:'src/c.ts'})" } }),
    result,
  ];
  assert.deepEqual(persistenceActivity(history), { memoryWrites: 0, editedFiles: 3, turns: 1 });
  assert.match(persistNudge(persistenceActivity(history)), /3 file/, "basta un file modificato, anche al primo turno");
  for (const save of [
    { name: "execute", input: { mode: "call", tool: "memory_save", args: {} } }, { name: "user_profile", input: {} },
    { name: "gobidgroup_note", input: {} }, { name: "execute", input: { mode: "program", code: "await tools.memory_save({})" } },
  ]) {
    const saved = persistenceActivity([...history, calls(save)]);
    assert.equal(saved.memoryWrites, 1, save.name);
    assert.equal(persistNudge(saved), "", "chi ha salvato non va disturbato");
  }
  assert.equal(persistNudge(persistenceActivity([user("ciao"), user("come va")])), "");
});

test("tool_search consegna firme compatte e rende i tool chiamabili", async () => {
  const registry = new ToolRegistry({ directTools: new Set(["read_file"]) });
  const fake = (name: string, description: string, properties: Record<string, unknown>, required?: string[]): Tool => ({
    name,
    description,
    schema: { type: "object", properties, required },
    handler: async () => "",
  });
  registry.register(fake("computer_fill", "Scrive in un campo di computer_inspect: prende il focus e digita. I testi lunghi passano dagli appunti.",
    { target_id: { type: "string" }, text: { type: "string" }, submit: { type: "boolean" } }, ["target_id", "text"]));
  registry.register(fake("browser_open", "Apre un indirizzo nel browser interno e attende il caricamento.",
    { url: { type: "string" } }, ["url"]));
  assert.equal(registry.isDeferred("computer_fill"), true);

  const byName = String(await toolSearchTool.handler(
    { names: ["computer_fill", "non_esiste"] },
    { tools: registry } as never,
  ));
  assert.match(byName, /computer_fill\(target_id, text, submit\?\)/);
  assert.doesNotMatch(byName, /inputSchema/, "lo schema non va incollato nella conversazione");
  assert.match(byName, /Nomi non trovati: non_esiste/);
  assert.ok(byName.length < 500, `la risposta resta compatta (${byName.length} caratteri)`);
  assert.equal(registry.isDeferred("computer_fill"), false, "dopo la ricerca il tool e' chiamabile direttamente");

  const byQuery = String(await toolSearchTool.handler({ query: "indirizzo browser" }, { tools: registry } as never));
  assert.match(byQuery, /browser_open\(url\)/);
  assert.equal(registry.isDeferred("browser_open"), false);
  const empty = String(await toolSearchTool.handler({}, { tools: registry } as never));
  assert.deepEqual(JSON.parse(empty), {
    total: 2, tools: ["browser_open", "computer_fill"], truncated: false,
  });
});

test("user_profile e' un tool del catalogo con le tre azioni", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-profile-tool-"));
  try {
    const ctx = { sessionDir: dir } as never;
    assert.match(String(await userProfileTool.handler({ action: "list" }, ctx)), /nessun fatto/);
    assert.match(String(await userProfileTool.handler({ fact: "Lavora in italiano" }, ctx)), /ricordato/);
    assert.match(String(await userProfileTool.handler({ action: "list" }, ctx)), /Lavora in italiano/);
    assert.match(String(await userProfileTool.handler({ action: "forget", match: "italiano" }, ctx)), /dimenticato/);
    assert.match(String(await userProfileTool.handler({ action: "remember" }, ctx)), /indica/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
