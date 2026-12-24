import test from "node:test";
import assert from "node:assert/strict";
import { ReviewStore } from "../src/tui/review-store.js";
import { teamEntries } from "../src/tui/review-team.js";
import { ReviewScreen, reviewText } from "../src/tui/review-screen.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import type { TuiTheme } from "../src/tui/branding.js";
const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
function fixture() {
  const store = new ReviewStore();
  store.begin("Team");
  for (const slug of ["frontend", "backend"]) {
    store.record({ type: "kingdom", phase: "vassal", slug, state: "active", goal: `Incarico ${slug}` });
    store.record({ type: "kingdom", phase: "tool", slug, callId: "same", tool: "bash", state: "start", command: `test ${slug}`, at: 10 });
  }
  return store;
}
const ctx = () => ({ cwd: "/project", model: "test", permissions: "normale", sessionId: "test" });
test("team: una riga per agente, chiamate concorrenti e stati indipendenti", () => {
  const store = fixture();
  assert.equal(teamEntries(store).length, 2);
  store.record({ type: "kingdom", phase: "tool", slug: "backend", callId: "same", tool: "bash", state: "error", output: "errore backend", at: 20 });
  const rows = teamEntries(store);
  assert.match(rows[0]!.output!, /1 strumenti in uso/);
  assert.match(rows[1]!.output!, /0 strumenti in uso.*1 problemi/);
  store.finish();
  assert.equal(teamEntries(store)[0]!.state, "running");
  store.record({ type: "kingdom", phase: "end", reports: [{ slug: "backend", ok: false, rooms: 0, summary: "fallito" }] });
  assert.equal(teamEntries(store)[1]!.state, "error");
});
test("team: drilldown isolato, filtro, dettaglio e ritorno stabile", () => {
  const store = fixture();
  const screen = new ReviewScreen(store, () => theme, ctx, "team");
  const frame = () => plainText(screen.render(100, 24).join("\n"));
  assert.match(frame(), /Collaboratori · 2/);
  screen.key("", { name: "down" }); frame();
  screen.key("", { name: "return" });
  assert.match(frame(), /Team > backend/);
  assert.doesNotMatch(frame(), /test frontend/);
  screen.key("f", {}); assert.match(frame(), /filtro: attivi/);
  screen.key("", { name: "return" }); frame();
  screen.key("", { name: "escape" });
  screen.key("", { name: "escape" }); frame();
  screen.key("", { name: "return" });
  assert.match(frame(), /Team > backend/);
});
test("team: streaming e status visibili senza alterare stato principale", () => {
  const store = fixture();
  store.recordActor("frontend", { type: "status", label: "In attesa di conferma" });
  assert.match(teamEntries(store)[0]!.target, /In attesa di conferma|test frontend/);
  store.recordActor("frontend", { type: "text", delta: "prima" });
  store.recordActor("frontend", { type: "text", delta: " seconda" });
  assert.ok(store.entries().some(e => e.output === "prima seconda"));
  store.recordActor("frontend", { type: "done" });
  assert.ok(store.entries().some(e => e.title === "Aggiornamento" && e.output === "prima seconda"));
});
test("team: viewport stretti e molti collaboratori", () => {
  const store = fixture();
  for (let i = 0; i < 20; i++) store.record({ type: "kingdom", phase: "vassal", slug: `agente-${i}`, state: "active", goal: "你好 ".repeat(40) });
  for (const width of [16, 32, 48, 80, 120]) for (const height of [5, 12, 24]) {
    const screen = new ReviewScreen(store, () => theme, ctx, "team");
    for (let step = 0; step < 3; step++) {
      const rows = screen.render(width, height);
      assert.equal(rows.length, height);
      assert.ok(rows.every(row => terminalWidth(row) < width));
      screen.key("", { name: step === 0 ? "end" : "return" });
    }
  }
});

test("team: coda dipendenze, stato aggiornato e selezione stabili durante eventi", () => {
  const store = fixture();
  store.record({ type: "kingdom", phase: "start", kingdomId: "k", concurrency: 1, worktree: false,
    castles: [{ slug: "qa", goal: "Validazione finale", after: ["backend"] }] });
  assert.match(teamEntries(store).find(e => e.actor === "qa")!.target, /in coda/);
  const screen = new ReviewScreen(store, () => theme, ctx, "team");
  screen.render(100, 24); screen.key("", { name: "down" }); screen.render(100, 24);
  store.record({ type: "kingdom", phase: "vassal", slug: "nuovo", goal: "Nuovo", state: "active" });
  store.recordActor("frontend", { type: "status", label: "In attesa di conferma" });
  assert.match(teamEntries(store)[0]!.target, /In attesa di conferma/);
  screen.render(100, 24); screen.key("", { name: "return" });
  assert.match(plainText(screen.render(100, 24).join("\n")), /Team > backend/);
});

test("team: fallback e filtri non mischiano file o problemi tra agenti", () => {
  const store = fixture();
  store.record({ type: "kingdom", phase: "tool", slug: "backend", callId: "same", tool: "bash", state: "error", output: "BACKEND-ERROR", at: 20 });
  store.record({ type: "kingdom", phase: "file", slug: "frontend", path: "frontend.ts", operation: "edit" });
  const listing = reviewText(store, ctx(), theme, 100, "team");
  assert.match(listing, /\/review team frontend/);
  const backend = reviewText(store, ctx(), theme, 100, "team backend");
  assert.match(backend, /test backend/);
  assert.doesNotMatch(backend, /frontend.ts/);
  const screen = new ReviewScreen(store, () => theme, ctx, "team");
  screen.render(100, 24); screen.key("", { name: "down" }); screen.render(100, 24);
  screen.key("", { name: "return" }); screen.render(100, 24);
  screen.key("f", {}); screen.key("f", {});
  const errors = plainText(screen.render(100, 24).join("\n"));
  assert.match(errors, /filtro: problemi/); assert.match(errors, /test backend/);
  screen.key("f", {});
  assert.doesNotMatch(plainText(screen.render(100, 24).join("\n")), /frontend.ts/);
});
