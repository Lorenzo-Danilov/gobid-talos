import { test } from "node:test";
import assert from "node:assert/strict";
import { BackgroundManager } from "../../../src/core/background.js";

const MAX = 50_000;

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
function chunkOf(r: () => number): string {
  const k = r();
  const len = k < 0.5 ? Math.floor(r() * 20) : k < 0.8 ? Math.floor(r() * 3000) : k < 0.95 ? Math.floor(r() * 60_000) : MAX + Math.floor(r() * 3) - 1;
  const alphabet = ["a", "b", "\n", "\r", "\u{1F600}", "\u00e8", "\ud83d"];
  let s = "";
  for (let i = 0; i < len; i++) s += alphabet[Math.floor(r() * alphabet.length)];
  return s;
}

test("property: output identico a slice(-50000) per sequenze casuali (lettura a ogni passo)", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = rng(seed);
    const m = new BackgroundManager();
    const t = m.createTask("x");
    let ref = "";
    const n = 1 + Math.floor(r() * 40);
    for (let i = 0; i < n; i++) {
      const c = chunkOf(r);
      m.appendOutput(t.id, c);
      ref = (ref + c).slice(-MAX);
      if (r() < 0.5) assert.equal(t.output === ref, true, `seed ${seed} passo ${i}`);
    }
    assert.equal(t.output === ref, true, `seed ${seed} finale`);
    assert.ok(t.output.length <= MAX);
  }
});

test("property: lettura solo alla fine (nessuna lettura intermedia)", () => {
  for (let seed = 100; seed < 120; seed++) {
    const r = rng(seed);
    const m = new BackgroundManager();
    const t = m.createTask("x");
    let ref = "";
    for (let i = 0; i < 120; i++) { const c = chunkOf(r); m.appendOutput(t.id, c); ref = (ref + c).slice(-MAX); }
    assert.equal(t.output === ref, true, `seed ${seed}`);
  }
});

test("confine esatto: 49999/50000/50001/99999/100000/100001 caratteri in chunk singoli e spezzati", () => {
  for (const total of [49_999, 50_000, 50_001, 99_999, 100_000, 100_001, 150_000]) {
    for (const step of [1, 7, 4999, 25_000, 50_000, total]) {
      const m = new BackgroundManager();
      const t = m.createTask("x");
      let ref = ""; let i = 0;
      const big = Array.from({ length: total }, (_, k) => String.fromCharCode(97 + (k % 26))).join("");
      for (let o = 0; o < total; o += step) { const c = big.slice(o, o + step); m.appendOutput(t.id, c); ref = (ref + c).slice(-MAX); i++; if (i > 3000) break; }
      if (i > 3000) continue;
      assert.equal(t.output === ref, true, `total=${total} step=${step}`);
    }
  }
});

test("coppia surrogata spezzata fra due chunk: stesso risultato del riferimento", () => {
  const m = new BackgroundManager();
  const t = m.createTask("x");
  const emoji = "\u{1F600}";
  m.appendOutput(t.id, "a".repeat(MAX - 1) + emoji[0]);
  m.appendOutput(t.id, emoji[1]! + "b");
  const ref = ("a".repeat(MAX - 1) + emoji + "b").slice(-MAX);
  assert.equal(t.output === ref, true);
});

test("chunk enorme (10 MB) seguito da piccoli", () => {
  const m = new BackgroundManager();
  const t = m.createTask("x");
  const huge = "z".repeat(10_000_000);
  m.appendOutput(t.id, huge);
  m.appendOutput(t.id, "fine");
  assert.equal(t.output, (huge + "fine").slice(-MAX));
});

test("memoria: dopo molti chunk piccoli senza lettura il buffer non cresce senza limite", () => {
  const m = new BackgroundManager();
  const t = m.createTask("x");
  for (let i = 0; i < 300_000; i++) m.appendOutput(t.id, "0123456789");
  assert.equal(t.output.length, MAX);
});

test("chunk vuoto non emette 'output' ne' altera il testo (ma emette change?)", () => {
  const m = new BackgroundManager();
  const t = m.createTask("x");
  m.appendOutput(t.id, "ab");
  m.appendOutput(t.id, "");
  assert.equal(t.output, "ab");
});

test("scrittura diretta task.output = ... poi append", () => {
  const m = new BackgroundManager();
  const t = m.createTask("x");
  m.appendOutput(t.id, "abc");
  t.output = "zzz";
  m.appendOutput(t.id, "d");
  assert.equal(t.output, "zzzd");
  t.output = "";
  assert.equal(t.output, "");
  t.output += "q";
  assert.equal(t.output, "q");
});

test("onOutput che lancia: il testo e' comunque accodato e onChange('output') parte", () => {
  const m = new BackgroundManager();
  const t = m.createTask("x");
  const reasons: string[] = [];
  m.onOutput(() => { throw new Error("boom"); });
  m.onChange((r) => reasons.push(r));
  m.appendOutput(t.id, "ciao");
  assert.equal(t.output, "ciao");
  assert.deepEqual(reasons, ["output"]);
});

test("onOutput riceve il chunk originale (non troncato) anche per chunk > 50000", () => {
  const m = new BackgroundManager();
  const t = m.createTask("x");
  let got = 0;
  m.onOutput((_t, c) => { got = c.length; });
  m.appendOutput(t.id, "a".repeat(70_000));
  assert.equal(got, 70_000);
});

test("BUG?: onChange che lancia in appendOutput: l'eccezione risale al chiamante (stdout handler) e blocca gli altri onChange", () => {
  const m = new BackgroundManager();
  const t = m.createTask("x");
  const seen: string[] = [];
  m.onChange(() => { throw new Error("ui rotta"); });
  m.onChange((r) => seen.push(r));
  assert.doesNotThrow(() => m.appendOutput(t.id, "x"));
  assert.deepEqual(seen, ["output"]);
});

test("finishTask durante output: stato 'state' emesso, output precedente intatto, output tardivo ancora accodato", () => {
  const m = new BackgroundManager();
  const t = m.createTask("x");
  const ev: string[] = [];
  m.onChange((r) => ev.push(r));
  m.appendOutput(t.id, "uno");
  m.finishTask(t.id, "done", 0);
  m.appendOutput(t.id, "due");
  assert.equal(t.output, "unodue");
  assert.deepEqual(ev, ["output", "state", "output"]);
});

test("lettura a meta' flusso durante onOutput (rientranza) vede il chunk gia' accodato", () => {
  const m = new BackgroundManager();
  const t = m.createTask("x");
  let seen = "";
  m.onOutput((tt) => { seen = tt.output; });
  m.appendOutput(t.id, "abc");
  assert.equal(seen, "abc");
  m.onOutput((tt, c) => { if (c === "R") m.appendOutput(t.id, "nested"); });
  m.appendOutput(t.id, "R");
  assert.equal(t.output.endsWith("nested"), true);
});

test("snapshots: output e' una stringa copiata (non un getter vivo) e non si perde", () => {
  const m = new BackgroundManager();
  const t = m.createTask("x");
  m.appendOutput(t.id, "abc");
  const snap = m.snapshots()[0]!;
  m.appendOutput(t.id, "def");
  assert.equal(snap.output, "abc");
  assert.equal(typeof snap.output, "string");
  assert.equal(JSON.parse(JSON.stringify(snap)).output, "abc");
});

test("task.output e' enumerabile e serializzabile (JSON.stringify(task), structuredClone)", () => {
  const m = new BackgroundManager();
  const t = m.createTask("x");
  m.appendOutput(t.id, "abc");
  assert.equal(JSON.parse(JSON.stringify(t)).output, "abc");
  assert.equal(structuredClone({ ...t }).output, "abc");
});

test("id sconosciuto / task rimosso: nessun throw, nessun evento", () => {
  const m = new BackgroundManager();
  const ev: string[] = [];
  m.onChange((r) => ev.push(r));
  m.appendOutput("nope", "x");
  assert.deepEqual(ev, []);
});
