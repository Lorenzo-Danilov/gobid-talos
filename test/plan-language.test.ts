import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildConfig } from "../src/core/config.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";
import { PERM_CYCLE } from "../src/tui/perm-mode.js";
import { parseTeamMembers } from "../src/tools/team-input.js";
import type { ToolContext } from "../src/core/types.js";
import { BUILTIN_COMMANDS, visibleBuiltinNames } from "../src/tui/commands.js";
import { outputEntry } from "../src/tui/command-output-registry.js";
import { RoomMemory, formatRoomRecord, formatRollupRecord } from "../src/gobidgroup/room-memory.js";

test("removed permission mode migrates to auto and never forces notation", () => {
  const dir = mkdtempSync(join(tmpdir(), "plan-language-"));
  try {
    const config = buildConfig({ cwd: dir, env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_PERM_MODE: "autoDanilov", TALOS_HOST_PROFILE: "danilov" } });
    assert.equal(config.permMode, "auto");
    assert.deepEqual(PERM_CYCLE, ["normal", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"]);
    assert.doesNotMatch(config.system, /COMUNICHI in notazione|metodo Danilov/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("plan group contract preserves legacy data and old input aliases", async () => {
  const dir = mkdtempSync(join(tmpdir(), "plan-language-"));
  try {
    const registry = createToolRegistry({});
    const ctx: ToolContext = { cwd: dir, sessionDir: dir, sessionId: "owner", signal: new AbortController().signal, confirm: async () => true };
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await registry.get(name)!.handler(args, ctx);
      if (typeof result === "string") return result;
      assert.notEqual(result.isError, true, result.output);
      return result.output;
    };
    await call("gobidgroup_plan", { group: "api", tasks: ["Implementa", "Verifica"] });
    await call("gobidgroup_mark", { group: "api", task: "T01", status: "running" });
    assert.equal(GobidGroupPlanStore.open(dir, "owner").castle("api")!.tasks[0]!.status, "running");
    await call("gobidgroup_addrooms", { castle: "api", tasks: ["Documenta"] });
    const status = JSON.parse(await call("gobidgroup_status", { group: "api" }));
    assert.equal(status.summary.groups, 1);
    assert.equal(status.summary.total, 3);
    assert.ok("group_notes" in status.tasks[0]);
    const schema = registry.get("gobidgroup_plan")!.inputSchema as { properties: Record<string, unknown> };
    assert.ok(schema.properties.group);
    assert.equal(schema.properties.castle, undefined);
    assert.equal(registry.get("gobidgroup_addrooms")!.name, "gobidgroup_addtasks");
    const members = parseTeamMembers([{ slug: "worker", group: "api" }], ctx);
    assert.equal(members[0]!.castle, "api");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("todo e suggerimenti usano attivita; i comandi precedenti aprono la stessa lista", () => {
  assert.ok(visibleBuiltinNames().includes("todo"));
  assert.doesNotMatch(visibleBuiltinNames().join(" "), /castell|regno|kingdom|warm/i);
  const command = BUILTIN_COMMANDS.find((item) => item.name === "todo")!;
  assert.match(command.desc, /da fare, in corso, completate e fallite/);
  for (const alias of ["todo", "tasks", "attivita", "piano", "regno", "castello", "castelli"]) {
    assert.equal(outputEntry(alias)?.name, "todo");
  }
});

test("gli archivi usano attivita, gruppi e liste anche dopo la riapertura", () => {
  const dir = mkdtempSync(join(tmpdir(), "todo-memory-"));
  try {
    const task = formatRoomRecord("R1", [{ role: "user", content: [{ type: "text", text: "Sistema il login" }] }], 1);
    const group = formatRollupRecord("C1", 1, [task], 2);
    const list = formatRollupRecord("K1", 2, [group], 3);
    writeFileSync(join(dir, "todo.rooms.jsonl"), [task, group, list].map(row => JSON.stringify(row)).join("\n"));
    const memory = RoomMemory.open(dir, "todo");
    const text = memory.indexBlock() + memory.expandRooms(["K1"]).map(row => row.body).join("\n");
    assert.match(text, /ATTIVITA_ARCHIVIATE/);
    assert.match(text, /RIEPILOGO_GRUPPO C1/);
    assert.match(text, /RIEPILOGO_LISTA K1/);
    assert.match(text, /@attivita\[R1\]/);
    assert.doesNotMatch(text, /castell|stanz[ae]|regn[oi]|vassall|kingdom/i);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("gli archivi precedenti aggiornano le etichette senza cambiare ID, prove o parole dell'utente", () => {
  const dir = mkdtempSync(join(tmpdir(), "todo-legacy-"));
  try {
    const original = {
      room: "C1", level: 1, title: "codice · 2 stanza", terms: ["login"], children: ["R1"], parent: null, createdAt: 1,
      body: 'INDICE_CASTELLO C1\nCastello chiuso: 2 stanza archiviati. Per il dettaglio\nStanza\n@stanza[R1]: "Visita al castello"\nOUTPUT: indice del castello; scendi di livello col tool recall.',
    };
    const file = join(dir, "old.rooms.jsonl");
    writeFileSync(file, JSON.stringify(original) + "\n");
    const record = RoomMemory.open(dir, "old").byRooms(["C1"])[0]!;
    assert.equal(record.room, original.room);
    assert.deepEqual(record.children, original.children);
    assert.equal(record.title, "codice · 2 attivita");
    assert.match(record.body, /RIEPILOGO_GRUPPO C1/);
    assert.match(record.body, /@attivita\[R1\]: "Visita al castello"/);
    assert.doesNotMatch(record.body, /INDICE_CASTELLO|Castello chiuso|@stanza|indice del castello/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("il titolo dell'attivita riconosce sia il nuovo incarico sia quelli salvati", () => {
  for (const marker of ["OBIETTIVO_ATTIVITA", "OBIETTIVO_CASTELLO"]) {
    const record = formatRoomRecord("R1", [{ role: "user", content: [{ type: "text",
      text: `[COLLABORATORE api]\nIstruzioni interne\n${marker}\nCorreggi il login`,
    }] }], 1);
    assert.equal(record.title, "Correggi il login");
  }
});
