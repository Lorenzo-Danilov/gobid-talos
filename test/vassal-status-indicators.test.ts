import { test } from "node:test";
import assert from "node:assert/strict";
import {
  castleStatus,
  vassalIndicator,
  pctDone,
  gobidgroupFooterLine,
  renderGobidGroupStatus,
  type TuiTheme,
} from "../src/tui/branding.js";
import type { GobidGroupState, GobidGroupTaskStatus } from "../src/gobidgroup/runtime.js";

const plain: TuiTheme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

function state(castles: GobidGroupState["kingdom"]["castles"]): GobidGroupState {
  return { mode: "sticky", goal: "g", kingdom: { castles } };
}

const castle = (slug: string, title: string, statuses: GobidGroupTaskStatus[]) => ({
  slug,
  title,
  maskTarget: "0x0001",
  tasks: statuses.map((s, i) => ({ id: `T0${i + 1}`, bit: i, mask: "0x0001", title: `task ${i}`, status: s })),
});

const tasksOf = (...s: GobidGroupTaskStatus[]) => s.map((status) => ({ status }));


test("castleStatus: tutte completate -> completato", () => {
  assert.equal(castleStatus(tasksOf("completed", "completed")), "completato");
});

test("castleStatus: una in corso -> attivo", () => {
  assert.equal(castleStatus(tasksOf("completed", "running", "pending")), "attivo");
});

test("castleStatus: una fallita -> errore (priorita' massima)", () => {
  assert.equal(castleStatus(tasksOf("running", "failed", "completed")), "errore");
});

test("castleStatus: solo pending -> in_attesa", () => {
  assert.equal(castleStatus(tasksOf("pending", "pending")), "in_attesa");
});

test("castleStatus: nessuna stanza -> in_attesa", () => {
  assert.equal(castleStatus([]), "in_attesa");
});

test("castleStatus: errore vince su attivo e completato", () => {
  assert.equal(castleStatus(tasksOf("completed", "running", "failed")), "errore");
});


test("vassalIndicator: glyph corretto per ogni stato", () => {
  assert.match(vassalIndicator(castle("a", "A", ["completed"]), plain), /✦ a/);
  assert.match(vassalIndicator(castle("b", "B", ["running"]), plain), /▸ b/);
  assert.match(vassalIndicator(castle("c", "C", ["failed"]), plain), /✗ c/);
  assert.match(vassalIndicator(castle("d", "D", ["pending"]), plain), /· d/);
});


test("footer collassato: con piu' vassalli mostra una riga di indicatori per-vassallo", () => {
  const line = gobidgroupFooterLine(
    state([
      castle("alpha", "Alpha", ["completed"]),
      castle("beta", "Beta", ["running"]),
      castle("gamma", "Gamma", ["failed"]),
    ]),
    plain,
    120,
  );
  assert.match(line, /3 gruppi/);
  const lines = line.split("\n");
  assert.equal(lines.length, 2, "footer ha sommario + riga indicatori");
  assert.match(lines[1]!, /✦ alpha/);
  assert.match(lines[1]!, /▸ beta/);
  assert.match(lines[1]!, /✗ gamma/);
});

test("footer collassato: con un solo vassallo NON aggiunge la riga indicatori", () => {
  const line = gobidgroupFooterLine(state([castle("solo", "Solo", ["running"])]), plain, 120);
  assert.equal(line.includes("\n"), false, "una sola riga per singolo castello");
});


test("status box compatto: ogni vassallo ha il glyph di stato", () => {
  const box = renderGobidGroupStatus(
    state([
      castle("alpha", "Alpha", ["completed", "completed"]),
      castle("beta", "Beta", ["pending", "pending"]),
    ]),
    plain,
    100,
  );
  assert.match(box, /✦ alpha/);
  assert.match(box, /· beta/);
});


test("pctDone: nessuna stanza -> 0", () => {
  assert.equal(pctDone([]), 0);
});

test("pctDone: meta' completate -> 50", () => {
  assert.equal(pctDone(tasksOf("completed", "pending")), 50);
});

test("pctDone: tutte completate -> 100", () => {
  assert.equal(pctDone(tasksOf("completed", "completed", "completed")), 100);
});

test("pctDone: arrotonda (1 su 3 -> 33)", () => {
  assert.equal(pctDone(tasksOf("completed", "pending", "pending")), 33);
});

test("vassalIndicator: mostra la percentuale quando c'e' progresso", () => {
  assert.match(vassalIndicator(castle("a", "A", ["completed", "pending"]), plain), /50%/);
});

test("vassalIndicator: vassallo in attesa a 0% NON mostra la percentuale", () => {
  const ind = vassalIndicator(castle("z", "Z", ["pending", "pending"]), plain);
  assert.equal(ind.includes("%"), false);
});

test("footer collassato: include la percentuale globale del regno", () => {
  const line = gobidgroupFooterLine(
    state([
      castle("alpha", "Alpha", ["completed", "completed"]),
      castle("beta", "Beta", ["pending", "pending"]),
    ]),
    plain,
    120,
  );
  assert.match(line, /50%/);
});
