import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recallTool } from "../src/tools/builtin.js";
import { teamSayTool } from "../src/tools/team-tools.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";
import { createVision, GobidGroupVisionStore } from "../src/gobidgroup/vision.js";

test("memory-integration: plan, note e skill emettono eventi cross-domain", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-int-"));
  const plan = GobidGroupPlanStore.open(dir, "s1");

  plan.setCastle("auth", "Autenticazione", ["Login OAuth", "Sessioni sicure"]);
  plan.mark("auth", "T01", "completed");
  plan.addNote("auth", "T01", "decisione: usare OAuth PKCE per login esterno");
  plan.bindSkills("auth", "T02", ["security-review"]);

  const events = MemoryStore.open(dir, "s1").all();
  assert.deepEqual(events.map((e) => e.type), ["plan.castle.set", "plan.task.marked", "note.added", "skill.bound"]);
  assert.equal(events[0]?.domain, "plan");
  assert.equal(events[2]?.domain, "notes");
  assert.equal(events[3]?.domain, "skills");
  assert.deepEqual(events[2]?.links.map((l) => l.target), ["auth/T01"]);
});

test("memory-integration: VisionStore emette evento vision.updated", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-int-"));
  const vision = createVision({
    taskId: "T42",
    goal: "Spedire Memory OS cross-domain",
    value: "Talos ricorda decisioni, piano e stanze come un sistema unico",
    features: [{ title: "Recall cross-domain", priority: "core" }],
  });

  GobidGroupVisionStore.open(dir, "s1").set(vision);

  const events = MemoryStore.open(dir, "s1").query({ domain: "vision" });
  assert.equal(events.length, 1);
  assert.equal(events[0]?.type, "vision.updated");
  assert.equal(events[0]?.subject, "T42");
  assert.match(events[0]?.body ?? "", /Recall cross-domain/);
});

test("memory-integration: recall cerca note e vision anche senza stanze", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-int-"));
  const signal = new AbortController().signal;
  const plan = GobidGroupPlanStore.open(dir, "s1");
  plan.setCastle("auth", "Autenticazione", ["Login OAuth"]);
  plan.addNote("auth", "T01", "root cause: callback OAuth perde state su redirect");

  const out = await recallTool.handler(
    { query: "callback OAuth state", domains: ["notes"], mode: "evidence" },
    { cwd: dir, signal, confirm: async () => true, sessionId: "s1", sessionDir: dir },
  );

  assert.match(out, /MEMORIA_EVENTO/);
  assert.match(out, /note\.added/);
  assert.match(out, /callback OAuth perde state/);
});

test("memory-integration: recall in nuova sessione cerca eventi recenti di progetto", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-int-"));
  const signal = new AbortController().signal;
  const old = GobidGroupPlanStore.open(dir, "old-session");
  old.setCastle("crm", "Restyling CRM", ["Localizza workspace"]);
  old.addNote("crm", "T01", "scoperta: localhost:3000/workspace appartiene al CRM, non altrove");

  const out = await recallTool.handler(
    { query: "localhost workspace CRM", domains: ["notes"], mode: "evidence" },
    { cwd: dir, signal, confirm: async () => true, sessionId: "new-session", sessionDir: dir },
  );

  assert.match(out, /old-session/);
  assert.match(out, /workspace appartiene al CRM/);
});

test("memory-integration: team_say persiste i messaggi nel MemoryStore", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-int-"));
  const signal = new AbortController().signal;
  const ctx = {
    cwd: dir,
    signal,
    confirm: async () => true,
    sessionDir: dir,
    sessionId: "auth-session",
    roomStoreId: "kw1",
    kingdom: { id: "kw1", self: "auth" },
  };

  const sent = await teamSayTool.handler({ text: "schema DB completato: tabella users pronta" }, ctx);
  assert.match(sent, /^detto auth -> tutti:/);

  const events = MemoryStore.open(dir, "kw1").query({ domain: "kingdom" });
  assert.equal(events.length, 1);
  assert.equal(events[0]?.type, "team.message");

  const recalled = await recallTool.handler({ query: "tabella users", domains: ["kingdom"] }, ctx);
  assert.match(recalled, /team\.message/);
  assert.match(recalled, /tabella users pronta/);
});
