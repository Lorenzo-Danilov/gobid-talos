import { test } from "node:test";
import assert from "node:assert/strict";
import { GenerationProgressTracker, generationTokenLabel } from "../../../src/tui/generation-progress.js";
import { ProgramPreparation } from "../../../src/tui/program-preparation.js";
import { AgentSessions } from "../../../src/tui/agent-sessions.js";

const td = (index: number, name: string, delta: string, id = "c" + index) => ({ type: "tool_delta", index, name, delta, id }) as any;
const ev = (e: any) => e as any;
function rng(seed: number): () => number { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

test("tool_delta con JSON malformato / troncato / non-JSON: nessun throw, token contati", () => {
  for (const opts of [{ parseArguments: true }, { parseArguments: false }]) {
    const t = new GenerationProgressTracker(opts);
    t.observe(ev({ type: "turn_start" }));
    for (const d of ['{"path":"a', '\\"', '","content":"', '{{{{', '}}}}]]]', '"\\u12', '"\\ud83d', 'null', '', '\u0000', '"path":"\\uZZZZ"']) {
      assert.doesNotThrow(() => t.observe(td(0, "write_file", d)));
    }
    const s = t.observe(ev({ type: "turn_end" }))!;
    assert.ok(s.tokens >= 0);
  }
});

test("tool_delta senza nome (name undefined) non deve far crollare il tracker", () => {
  const t = new GenerationProgressTracker();
  t.observe(ev({ type: "turn_start" }));
  assert.doesNotThrow(() => t.observe(td(0, undefined as any, '{"a":1}')));
});

test("tool_delta con indici fuori ordine / negativi / enormi / NaN / frazionari", () => {
  const t = new GenerationProgressTracker();
  t.observe(ev({ type: "turn_start" }));
  for (const i of [5, 0, -1, 2 ** 40, NaN, 0.5, 3, 3, 1]) assert.doesNotThrow(() => t.observe(td(i, "write_file", '{"path":"f' + i + '.txt"}')));
  const s = t.observe(td(7, "write_file", "x"))!;
  assert.ok((s.files?.length ?? 0) <= 64);
});

test("oltre 32 indici distinti: la mappa resta limitata e i file riportati <= 32", () => {
  const t = new GenerationProgressTracker();
  t.observe(ev({ type: "turn_start" }));
  let last: any;
  for (let i = 0; i < 500; i++) last = t.observe(td(i, "write_file", `{"path":"f${i}.txt"}`));
  assert.ok(last.files.length <= 32, String(last.files.length));
});

test("delta enorme (20 MB) di write_file: tempo ragionevole e path corretto", () => {
  const t = new GenerationProgressTracker();
  t.observe(ev({ type: "turn_start" }));
  const t0 = Date.now();
  t.observe(td(0, "write_file", '{"path":"grande.txt","content":"'));
  let last: any;
  for (let i = 0; i < 20; i++) last = t.observe(td(0, "write_file", "x".repeat(1_000_000)));
  assert.equal(last.files[0].path, "grande.txt");
  assert.ok(Date.now() - t0 < 4000, `lento: ${Date.now() - t0}ms`);
});

test("un singolo delta da 50 MB non e' quadratico", () => {
  const t = new GenerationProgressTracker();
  t.observe(ev({ type: "turn_start" }));
  const t0 = Date.now();
  t.observe(td(0, "execute", '{"mode":"program","code":"' + "a".repeat(50_000_000) + '"}'));
  assert.ok(Date.now() - t0 < 6000, `lento: ${Date.now() - t0}ms`);
});

test("migliaia di delta piccoli (200k) su un write_file: tempo lineare", () => {
  const t = new GenerationProgressTracker();
  t.observe(ev({ type: "turn_start" }));
  const t0 = Date.now();
  t.observe(td(0, "write_file", '{"path":"p.txt","content":"'));
  for (let i = 0; i < 200_000; i++) t.observe(td(0, "write_file", "abcdefghij"));
  assert.ok(Date.now() - t0 < 5000, `lento: ${Date.now() - t0}ms`);
});

test("il path in fondo al JSON (content prima) viene trovato anche con content > 4 KB", () => {
  const t = new GenerationProgressTracker();
  t.observe(ev({ type: "turn_start" }));
  t.observe(td(0, "write_file", '{"content":"' + "x".repeat(10_000) + '",'));
  const s = t.observe(td(0, "write_file", '"path":"fondo.txt"}'))!;
  assert.equal(s.files?.[0]?.path, "fondo.txt");
});

test("path spezzato in due delta nel tracker con parseArguments:false (finestra di 4 KB)", () => {
  const t = new GenerationProgressTracker({ parseArguments: false });
  t.observe(ev({ type: "turn_start" }));
  t.observe(td(0, "write_file", '{"pa'));
  const s = t.observe(td(0, "write_file", 'th":"a/b.txt","content":"zz'))!;
  assert.equal(s.files?.[0]?.path, "a/b.txt");
});

test("parseArguments:false: path che compare dopo i primi 4 KB (content prima) non viene mai trovato (accettabile) ma non crasha", () => {
  const t = new GenerationProgressTracker({ parseArguments: false });
  t.observe(ev({ type: "turn_start" }));
  t.observe(td(0, "write_file", '{"content":"' + "x".repeat(10_000) + '","path":"fine.txt"}'));
  assert.ok(true);
});

test("token: turn_end con usage poi senza usage: somma coerente, mai NaN/negativo", () => {
  const t = new GenerationProgressTracker();
  t.observe(ev({ type: "turn_start" }));
  t.observe(ev({ type: "text", delta: "abcd".repeat(10) }));
  let s = t.observe(ev({ type: "turn_end", usage: { outputTokens: 7 } }))!;
  assert.equal(s.tokens, 7);
  t.observe(ev({ type: "turn_start" }));
  t.observe(ev({ type: "text", delta: "abcd" }));
  s = t.observe(ev({ type: "turn_end" }))!;
  assert.equal(s.tokens, 8);
  s = t.observe(ev({ type: "turn_end", usage: { outputTokens: NaN } }))!;
  assert.ok(Number.isFinite(s.tokens), `tokens=${s.tokens}`);
  assert.doesNotThrow(() => generationTokenLabel(s));
});

test("turn_end senza turn_start / done dopo error / eventi dopo done", () => {
  const t = new GenerationProgressTracker();
  assert.doesNotThrow(() => t.observe(ev({ type: "turn_end" })));
  t.observe(ev({ type: "turn_start" }));
  t.observe(td(0, "write_file", '{"path":"x"}'));
  assert.equal(t.observe(ev({ type: "error", message: "e" })), null);
  const s = t.observe(ev({ type: "text", delta: "tardivo" }))!;
  assert.equal(s.active, true);
});

test("fuzz: sequenze casuali di eventi non lanciano mai", () => {
  const names = ["write_file", "edit_file", "execute", "run_program", "tool_invoke", "bash", "", "functions.write_file", "tools.execute"];
  const bits = ['{"path":"', '"', '\\', '\\u00', '"mode":"program"', '"code":"tools.write_file({path:\\"a.ts\\"', '\\")', '}', '{', '[', ',', ':', '"data":{"path":"x"}', '\u{1F600}', '\ud83d', 'tools.edit_file(tools.$data)', '"args":{'];
  for (let seed = 1; seed < 400; seed++) {
    const r = rng(seed);
    for (const opts of [{ parseArguments: true }, { parseArguments: false }]) {
      const t = new GenerationProgressTracker(opts);
      for (let k = 0; k < 60; k++) {
        const x = r();
        const e = x < 0.1 ? { type: "turn_start" } : x < 0.18 ? { type: "turn_end", usage: r() < 0.5 ? { outputTokens: Math.floor(r() * 100) } : undefined }
          : x < 0.25 ? { type: "text", delta: "ab" } : x < 0.3 ? { type: "tool_call", call: { name: "x", input: {} } } : x < 0.33 ? { type: "done" } : td(Math.floor(r() * 40) - 3, names[Math.floor(r() * names.length)]!, bits[Math.floor(r() * bits.length)]!);
        assert.doesNotThrow(() => t.observe(ev(e)), `seed ${seed} k ${k}`);
      }
    }
  }
});

test("ProgramPreparation: 128 livelli di annidamento e oltre, 1 MB di '[': nessun crash", () => {
  const p = new ProgramPreparation();
  assert.doesNotThrow(() => { p.push("[".repeat(1_000_000)); p.push('"x"'); });
  const q = new ProgramPreparation(true);
  assert.doesNotThrow(() => q.push('{"args":{"code":"tools.write_file({path:\\"a\\"})"}}'));
});

test("ProgramPreparation: ReDoS su context di 512 caratteri (const a=a.a.a... senza ';')", () => {
  const p = new ProgramPreparation();
  const t0 = Date.now();
  p.push('{"code":"' + ("const a = a" + ".a".repeat(250) + " ").repeat(300) + ')"}');
  p.push('{"code":"' + ("tools.write_file(" + "a".repeat(400) + " ").repeat(300) + ')"}');
  assert.ok(Date.now() - t0 < 3000, `lento: ${Date.now() - t0}ms`);
});

test("ProgramPreparation: stringa JS con path contenente ${ non e' riportata (dynamic)", () => {
  const p = new ProgramPreparation();
  p.push('{"mode":"program","code":"await tools.write_file({path:`/tmp/${x}/a.txt`,content:\\"\\"})"}');
  assert.deepEqual(p.files, []);
});

test("ProgramPreparation: il path e' riportato se la scrittura sta in un commento o in una stringa (falso positivo?)", () => {
  const p = new ProgramPreparation();
  p.push('{"code":"// tools.write_file({path:\\"commento.txt\\"})\\nconst s = \'tools.write_file({path:\\"stringa.txt\\"})\';"}');
  assert.deepEqual(p.files.map(f => f.path), []);
});

test("ProgramPreparation: file con path ENORME (1 MB) non viene accumulato", () => {
  const p = new ProgramPreparation();
  p.push('{"code":"tools.write_file({path:\\"' + "a".repeat(1_000_000) + '\\"})"}');
  assert.ok(p.files.every(f => f.path.length <= 4096));
});

const spawn = (s: AgentSessions, id: string, slug = id) => s.record({ type: "kingdom", phase: "session", kingdomId: "k", sessionId: id, slug, state: "spawned", at: 1, goal: "g" } as any);
const despawn = (s: AgentSessions, id: string, slug = id) => s.record({ type: "kingdom", phase: "session", kingdomId: "k", sessionId: id, slug, state: "despawned", at: 2, goal: "g" } as any);

test("AgentSessions: l'ultimo stato di un worker non visibile e' sempre quello letto (nessuna perdita)", () => {
  const s = new AgentSessions();
  spawn(s, "w");
  let calls = 0; s.subscribe(() => calls++);
  for (let i = 0; i < 1000; i++) s.record({ type: "text", delta: `d${i} ` } as any, 3, "w");
  assert.equal(calls, 1000);
  assert.ok(s.get("w")!.transcript.join("").includes("d999 "));
});

test("BUG?: evento tardivo dopo 'despawned' (sessione non viva) la fa risultare di nuovo viva/in corso", () => {
  const s = new AgentSessions();
  spawn(s, "w");
  despawn(s, "w");
  assert.equal(s.get("w")?.live, false);
  s.record({ type: "turn_start" } as any, 5, "w");
  assert.equal(s.get("w")?.live, false, "una sessione despawnata non deve risorgere per un evento in coda");
  assert.equal(s.list().some(x => x.id === "w"), false);
});

test("BUG?: testo tardivo dopo despawn sostituisce l'attivita' 'Concluso' con 'Scrive la risposta' e crea un tracker orfano", () => {
  const s = new AgentSessions();
  spawn(s, "w");
  despawn(s, "w");
  s.record({ type: "text", delta: "tardivo" } as any, 5, "w");
  const g = s.get("w")!;
  assert.equal(g.generation?.active ?? false, false, "generation attiva su sessione despawnata");
});

test("AgentSessions: despawn con generation attiva azzera generation", () => {
  const s = new AgentSessions();
  spawn(s, "w");
  s.record({ type: "turn_start" } as any, 3, "w");
  s.record(td(0, "write_file", '{"path":"a"}'), 3, "w");
  despawn(s, "w");
  assert.equal(s.get("w")!.generation, null);
});

test("AgentSessions: delete mentre arrivano eventi: nessun throw, nessuna risurrezione", () => {
  const s = new AgentSessions();
  spawn(s, "w");
  s.record({ type: "text", delta: "a" } as any, 3, "w");
  assert.equal(s.delete("w"), true);
  assert.doesNotThrow(() => s.record({ type: "text", delta: "b" } as any, 3, "w"));
  assert.equal(s.get("w"), undefined);
  spawn(s, "w");
  assert.equal(s.get("w"), undefined, "deleted: spawn ignorato");
});

test("AgentSessions: listener che lancia blocca gli altri e rompe record() a meta'", () => {
  const s = new AgentSessions();
  spawn(s, "w");
  const seen: number[] = [];
  s.subscribe(() => { throw new Error("ui"); });
  s.subscribe(() => seen.push(1));
  assert.doesNotThrow(() => s.record({ type: "text", delta: "x" } as any, 3, "w"));
  assert.equal(seen.length, 1);
});

test("AgentSessions: due worker con lo stesso slug: gli eventi vanno all'ultimo spawnato", () => {
  const s = new AgentSessions();
  spawn(s, "one", "dup");
  spawn(s, "two", "dup");
  s.record({ type: "text", delta: "PER-CHI" } as any, 3, "dup");
  const one = s.get("one")!.transcript.join(""), two = s.get("two")!.transcript.join("");
  assert.ok(one.includes("PER-CHI") !== two.includes("PER-CHI"));
});

test("AgentSessions: usage duplicato non raddoppia; usage senza sessione nota", () => {
  const s = new AgentSessions();
  const rec = { id: "u1", sessionId: "main", usage: { inputTokens: 5, outputTokens: 5 } } as any;
  s.record({ type: "usage", record: rec } as any);
  s.record({ type: "usage", record: rec } as any);
  assert.equal(s.get("main")!.outputTokens, 5);
  assert.doesNotThrow(() => s.record({ type: "usage", record: { id: "u2", sessionId: "nope", actor: "nope", usage: { inputTokens: 1, outputTokens: 1 } } } as any));
});

test("AgentSessions: testo con ANSI/controllo/surrogati spaiati nel transcript", () => {
  const s = new AgentSessions();
  spawn(s, "w");
  s.record({ type: "text", delta: "\x1b[2J\x1b]0;titolo\x07rosso\x1b[31m\ud83d" } as any, 3, "w");
  const t = s.get("w")!.transcript.join("");
  assert.equal(/\x1b/.test(t), false, JSON.stringify(t));
});

test("AgentSessions: 100k eventi text su un worker: memoria limitata (<=64k) e tempo", () => {
  const s = new AgentSessions();
  spawn(s, "w");
  const t0 = Date.now();
  for (let i = 0; i < 100_000; i++) s.record({ type: "text", delta: "0123456789\n" } as any, 3, "w");
  assert.ok(s.get("w")!.transcript.join("").length <= 64_000 + 12_000);
  assert.ok(Date.now() - t0 < 8000, `lento: ${Date.now() - t0}ms`);
});

test("REGRESSIONE?: worker (non main) che prepara file via run_program: la scheda 'Prepara N file' non li vede piu' (parseArguments:false per ogni worker, anche se aperto a schermo)", () => {
  const s = new AgentSessions();
  spawn(s, "w");
  s.record({ type: "turn_start" } as any, 3, "w");
  const code = 'await tools.write_file({path:"a.ts",content:"x"}); await tools.write_file({path:"b.ts",content:"y"});';
  s.record(td(0, "run_program", JSON.stringify({ code })), 3, "w");
  assert.equal(s.get("w")!.generation?.files?.length, 2);
});

test("REGRESSIONE?: worker write_file con 'content' prima di 'path' oltre i 4 KB: il path non viene mai mostrato", () => {
  const s = new AgentSessions();
  spawn(s, "w");
  s.record({ type: "turn_start" } as any, 3, "w");
  s.record(td(0, "write_file", '{"content":"' + "x".repeat(9000)), 3, "w");
  s.record(td(0, "write_file", '","path":"fondo.txt"}'), 3, "w");
  assert.equal(s.get("w")!.generation?.files?.[0]?.path, "fondo.txt");
});

test("costo per delta: 20k delta da 3 caratteri su write_file < 1s (main)", () => {
  const t = new GenerationProgressTracker();
  t.observe(ev({ type: "turn_start" }));
  t.observe(td(0, "write_file", '{"path":"p.txt","content":"'));
  const t0 = Date.now();
  for (let i = 0; i < 20_000; i++) t.observe(td(0, "write_file", "abc"));
  assert.ok(Date.now() - t0 < 1000, `lento: ${Date.now() - t0}ms`);
});
