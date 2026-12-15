import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../src/core/session.js";
import { saveMemory } from "../src/core/project-memory.js";
import { findPromptMemories, promptMemoryIndex, readPromptMemories } from "../src/core/prompt-memories.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { pickObjective } from "../src/gobidgroup/session-search.js";
import { recallTool } from "../src/tools/builtin.js";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "talos-prompt-memory-"));
  const session = Session.create(dir, "current");
  session.append({ role: "user", content: [{ type: "text", text: "Task project mi serve per vedere i task del team" }] });
  const old = Session.create(dir, "previous");
  old.append({ role: "user", content: [{ type: "text", text: "Task project, la dashboard per i task del team" }] });
  old.append({ role: "assistant", content: [{ type: "text", text: "SESSION-BODY: implementata la vista del team" }] });
  const store = MemoryStore.open(dir, "previous");
  store.append({ type: "task.updated", domain: "plan", subject: "task project", summary: "Dashboard task del team",
    body: "TASK-BODY: da completare la vista settimanale", terms: ["task", "project", "team"], links: [{ rel: "touches", target: "src/tasks.ts" }] });
  const memoryDir = join(dir, "memory");
  saveMemory(memoryDir, { name: "task-project", type: "project", description: "Task project gestisce il team", body: "MEMORY-BODY: riferimento del progetto" });
  return { sessionDir: dir, sessionId: "current", memoryDir };
}

test("prompt candidates find current/history, tasks and project memories without injecting bodies", () => {
  const ctx = fixture();
  const candidates = findPromptMemories(ctx, "task project");
  assert.ok(candidates.some(row => row.ref === "s:current"));
  assert.ok(candidates.some(row => row.ref === "s:previous"));
  assert.ok(candidates.some(row => row.kind === "task"));
  assert.ok(candidates.some(row => row.ref === "p:task-project"));
  const index = promptMemoryIndex("task project", candidates);
  assert.doesNotMatch(index, /TASK-BODY|SESSION-BODY|MEMORY-BODY/);
  assert.match(index, /recall\(\{query, references/);
  assert.match(index, /touches: src\/tasks.ts/);
  assert.equal(promptMemoryIndex("other", []), "");
});

test("only explicitly selected references load their bodies; unrelated paths and forged references do not", async () => {
  const ctx = fixture();
  const result = await readPromptMemories(ctx, "task project", ["p:task-project"]);
  assert.match(result, /MEMORY-BODY/);
  assert.doesNotMatch(result, /TASK-BODY|SESSION-BODY/);
  const task = findPromptMemories(ctx, "task project").find(row => row.kind === "task")!;
  assert.match(await readPromptMemories(ctx, "task project", [task.ref]), /TASK-BODY/);
  assert.match(await readPromptMemories(ctx, "task project", ["s:previous"]), /SESSION-BODY/);
  assert.doesNotMatch(await readPromptMemories(ctx, "task project", ["p:../../etc/passwd"]), /root:/);
  assert.deepEqual(findPromptMemories(ctx, "a e i"), []);
  assert.ok(findPromptMemories(ctx, "task project", 2).length <= 2);
});

test("recall exposes candidate discovery and selected-reference retrieval through the existing tool", async () => {
  const ctx = { ...fixture(), cwd: process.cwd(), signal: new AbortController().signal, confirm: async () => true };
  const index = await recallTool.handler({ query: "task project", candidates: true }, ctx);
  assert.equal(typeof index, "string");
  assert.match(String(index), /p:task-project/); assert.doesNotMatch(String(index), /MEMORY-BODY/);
  const selected = await recallTool.handler({ query: "task project", references: ["p:task-project"] }, ctx);
  assert.match(typeof selected === "string" ? selected : JSON.stringify(selected), /MEMORY-BODY/);
});

const FAKE_TOKEN = "FAKE-v1_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6";

test("a secret typed in an old session never reaches the titles sent to the model", () => {
  const ctx = fixture();
  const leak = Session.create(ctx.sessionDir, "leak");
  leak.append({ role: "user", content: [{ type: "text",
    text: `task project: prova con curl --header 'Authorization: Bearer ${FAKE_TOKEN}' sul team` }] });
  saveMemory(ctx.memoryDir, { name: "task-project-api", type: "reference",
    description: "Task project API del team", body: "riferimento" });
  const candidates = findPromptMemories(ctx, "task project", 24);
  const session = candidates.find(row => row.ref === "s:leak");
  assert.ok(session, "la sessione resta trovabile");
  assert.match(session.title, /Authorization: Bearer <segreto: \d+ caratteri/);
  const index = promptMemoryIndex("task project", candidates);
  assert.doesNotMatch(index, new RegExp(FAKE_TOKEN));
  assert.doesNotMatch(index, /a1B2c3D4e5F6/);
});

test("a session objective is redacted before it is cut, so a split token cannot slip through", () => {
  const padding = "x".repeat(170);
  const objective = pickObjective([`${padding} Bearer ${FAKE_TOKEN}`]);
  assert.ok(objective.length <= 200);
  assert.doesNotMatch(objective, /a1B2c3D4/);
  assert.equal(pickObjective(["sistema il login del gestionale"]), "sistema il login del gestionale");
});

test("a long request does not surface references that share a single word with it", () => {
  const ctx = fixture();
  const greeting = Session.create(ctx.sessionDir, "greeting");
  greeting.append({ role: "user", content: [{ type: "text", text: "ciao" }] });
  greeting.append({ role: "assistant", content: [{ type: "text", text: "ciao, il team e' pronto: team al completo" }] });
  saveMemory(ctx.memoryDir, { name: "ferie-team", type: "reference", description: "Calendario ferie del team", body: "riferimento" });
  const refs = findPromptMemories(ctx, "correggi la dashboard settimanale del task project per il team", 24).map(row => row.ref);
  assert.ok(refs.includes("p:task-project"), "la memoria che parla della richiesta resta");
  assert.ok(refs.includes("s:previous"), "la sessione che parla della richiesta resta");
  assert.ok(!refs.includes("s:greeting"), "una parola ripetuta nel testo non basta");
  assert.ok(!refs.includes("p:ferie-team"), "una parola nel titolo non basta");
  assert.ok(findPromptMemories(ctx, "ferie", 24).some(row => row.ref === "p:ferie-team"));
  assert.ok(findPromptMemories(ctx, "team", 24).some(row => row.ref === "s:greeting"));
});

test("rooms of the session in progress are not offered again as related references", () => {
  const ctx = fixture();
  const room = (scope: string) => MemoryStore.open(ctx.sessionDir, scope).append({ type: "room.closed", domain: "rooms",
    subject: "R1", summary: "task project del team", terms: ["task", "project", "team"] });
  const own = room("current");
  const other = room("previous");
  const refs = findPromptMemories(ctx, "task project", 24).map(row => row.ref);
  assert.ok(!refs.includes(`e:current:${own.id}`), "gia' nel contesto del turno");
  assert.ok(refs.includes(`e:previous:${other.id}`), "le stanze di altre sessioni restano utili");
});
