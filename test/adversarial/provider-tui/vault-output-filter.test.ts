import { test } from "node:test";
import assert from "node:assert/strict";
import { VaultOutputFilter, maskVault, vaultRedactions } from "../../../src/core/project-vault.js";

const R = "<vault:redacted>";

function run(values: string[], chunks: string[], final = true): string {
  const f = new VaultOutputFilter(values);
  let out = "";
  for (const c of chunks) out += f.push(c);
  if (final) out += f.push("", true);
  return out;
}
function split(s: string, cuts: number[]): string[] {
  const parts: string[] = []; let prev = 0;
  for (const c of [...cuts].sort((a, b) => a - b)) { if (c > prev && c < s.length) { parts.push(s.slice(prev, c)); prev = c; } }
  parts.push(s.slice(prev));
  return parts;
}
function rng(seed: number): () => number { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }
function leaks(out: string, values: string[]): string[] { return vaultRedactions(values).filter((v) => v.length >= 4 && out.includes(v)); }

test("segreto semplice in un chunk", () => {
  assert.equal(run(["s3cr3t"], ["a s3cr3t b"]), `a ${R} b`);
});

test("segreto spezzato in ogni posizione possibile (2 e 3 chunk)", () => {
  const v = "sk-live-ABCDEF123456";
  const text = `x ${v} y`;
  for (let i = 1; i < text.length; i++) {
    assert.equal(run([v], split(text, [i])), `x ${R} y`, `taglio ${i}`);
    for (let j = i + 1; j < text.length; j += 3) assert.equal(run([v], split(text, [i, j])), `x ${R} y`, `tagli ${i},${j}`);
  }
});

test("segreto un carattere per chunk", () => {
  const v = "tok_9f8e7d";
  assert.equal(run([v], [...`pre ${v} post\n`]), `pre ${R} post\n`);
});

test("property: nessuna forma del segreto passa in chiaro con tagli casuali (raw/JSON/url/base64)", () => {
  const values = ["pa$$w0rd/+=", 'q"uote\\back\nline', "ключ-секрет", "a.b*c?d[e](f){g}|h^$"];
  for (let seed = 1; seed < 300; seed++) {
    const r = rng(seed);
    const forms = vaultRedactions(values);
    let text = "";
    for (let k = 0; k < 6; k++) text += (r() < 0.5 ? "noise " : "") + forms[Math.floor(r() * forms.length)]! + (r() < 0.5 ? "\n" : " ");
    const cuts = Array.from({ length: Math.floor(r() * 15) }, () => Math.floor(r() * text.length));
    const out = run(values, split(text, cuts));
    assert.deepEqual(leaks(out, values), [], `seed ${seed} out=${JSON.stringify(out)}`);
  }
});

test("property: l'output spezzato e' identico a maskVault sul testo intero (valori senza sovrapposizioni)", () => {
  const values = ["alpha-SECRET-1", "beta/SECRET/2", "gamma SECRET 3"];
  for (let seed = 1; seed < 300; seed++) {
    const r = rng(seed);
    let text = "";
    for (let k = 0; k < 8; k++) text += ["x", "alpha-SECRET", "alpha-SECRET-1", "beta/SECRET/2", "gamma SECRET 3", "\r\n", "é", "\u{1F600}"][Math.floor(r() * 8)];
    text += "\n";
    const cuts = Array.from({ length: Math.floor(r() * 12) }, () => Math.floor(r() * text.length));
    assert.equal(run(values, split(text, cuts)), maskVault(text, values), `seed ${seed}`);
  }
});

test("BUG: un segreto prefisso di un altro, a fine chunk: il resto del segreto lungo passa in chiaro", () => {
  const values = ["pass", "password-LUNGA-9999"];
  const whole = run(values, ["x password-LUNGA-9999 y"]);
  assert.equal(whole, `x ${R} y`);
  const chunked = run(values, ["x pass", "word-LUNGA-9999 y"]);
  assert.equal(chunked.includes("LUNGA-9999"), false, `perdita: ${JSON.stringify(chunked)}`);
});

test("BUG: stesso caso con chunk '...pass' a fine stream poi resto (due push)", () => {
  const f = new VaultOutputFilter(["abc", "abcdef-SEGRETO"]);
  const out = f.push("abc") + f.push("def-SEGRETO") + f.push("", true);
  assert.equal(out.includes("def-SEGRETO"), false, JSON.stringify(out));
});

test("LIMITE: segreti sovrapposti (suffisso di A = prefisso di B): la coda di B resta in chiaro", () => {
  const values = ["abcd-1234", "1234-wxyz"];
  const out = run(values, ["abcd-1234-wxyz"]);
  assert.deepEqual(leaks(out, values), []);
  assert.equal(out.includes("wxyz"), false, `coda del secondo segreto in chiaro: ${JSON.stringify(out)}`);
});

test("segreto a fine flusso con final=true: parziale oscurato, completo oscurato", () => {
  const f = new VaultOutputFilter(["SECRETVALUE"]);
  assert.equal(f.push("fine SECRETVALUE") + f.push("", true), `fine ${R}`);
  const g = new VaultOutputFilter(["SECRETVALUE"]);
  assert.equal(g.push("fine SECRET") + g.push("", true), `fine ${R}`);
});

test("final=false: il parziale trattenuto NON viene emesso (nessuna perdita) e non si perde con push vuoti", () => {
  const f = new VaultOutputFilter(["SECRETVALUE"]);
  assert.equal(f.push("ok SECR"), "ok ");
  assert.equal(f.push(""), "");
  assert.equal(f.push("ETVALUE!"), `${R}!`);
});

test("parziale che non diventa segreto viene rilasciato al chunk successivo", () => {
  const f = new VaultOutputFilter(["SECRETVALUE"]);
  assert.equal(f.push("a SECR"), "a ");
  assert.equal(f.push("ATCH done"), "SECRATCH done");
});

test("parziale ripetuto: 'SSSSECRETVALUE' non nasconde il segreto", () => {
  const f = new VaultOutputFilter(["SECRETVALUE"]);
  assert.equal(run(["SECRETVALUE"], ["SS", "SS", "ECRETVALUE"]), `SSS${R}`);
  assert.ok(f);
});

test("caratteri speciali di regex nel segreto", () => {
  for (const v of ["a.b", "(x)", "[abc]", "a|b", "a+b*c?", "^$\\d", "{1,2}", "\\", "a\\b"]) {
    if (v.length < 2) continue;
    assert.equal(run([v], [`<${v}>`]), `<${R}>`, v);
    assert.equal(run([v], ["<" + v.slice(0, 1), v.slice(1) + ">"]), `<${R}>`, v + " spezzato");
  }
});

test("segreto con \\r e \\r\\n dentro/intorno", () => {
  assert.equal(run(["ab\r\ncd"], ["x ab\r", "\ncd y"]), `x ${R} y`);
  assert.equal(run(["SEC"], ["\rSEC\r\nSEC\r"]), `\r${R}\r\n${R}\r`);
});

test("valore vuoto o stringa vuota nella lista: nessun crash, nessun oscuramento globale", () => {
  assert.equal(run(["", "abc"], ["zzabcz"]), `zz${R}z`);
  assert.equal(run([""], ["zz"]), "zz");
});

test("segreto con coppia surrogata (emoji) spezzata fra chunk", () => {
  const v = "k\u{1F600}k\u{1F600}";
  const text = `[${v}]`;
  for (let i = 1; i < text.length; i++) assert.equal(run([v], split(text, [i])), `[${R}]`, `taglio ${i}`);
});

test("performance: 8 MB di output con segreti e molti candidati parziali non e' quadratico", () => {
  const f = new VaultOutputFilter(["a".repeat(300) + "b", "aab"]);
  const t = Date.now();
  const big = "a".repeat(8_000_000);
  f.push(big.slice(0, 4_000_000)); f.push(big.slice(4_000_000)); f.push("", true);
  assert.ok(Date.now() - t < 5000, `lento: ${Date.now() - t}ms`);
});

test("performance: chunk da 5 MB senza match con 50 segreti", () => {
  const values = Array.from({ length: 50 }, (_, i) => `secret-${i}-` + "x".repeat(40));
  const f = new VaultOutputFilter(values);
  const t = Date.now();
  f.push(("s" + "e".repeat(30) + "\n").repeat(150_000), true);
  assert.ok(Date.now() - t < 5000, `lento: ${Date.now() - t}ms`);
});

test("LIMITE NOTO: `echo $SECRET | base64` (con newline) non e' coperto per lunghezze non multiple di 3", () => {
  const leakedLengths: number[] = [];
  for (const len of [9, 10, 11, 12, 13, 14]) {
    const v = "Zq".repeat(len).slice(0, len) + "7".repeat(0);
    const b64 = Buffer.from(v + "\n").toString("base64");
    const out = run([v], [b64]);
    if (out.includes(b64.slice(0, 8)) || !out.includes(R)) leakedLengths.push(len);
  }
  assert.deepEqual(leakedLengths, [], `lunghezze con output base64+newline in chiaro: ${leakedLengths}`);
});

test("LIMITE NOTO: base64url / hex del segreto", () => {
  const v = "super-secret-value?>~";
  const forms = [Buffer.from(v).toString("base64url"), Buffer.from(v).toString("hex"), Buffer.from(v).toString("hex").toUpperCase()];
  const leaked = forms.filter((f) => run([v], [`out: ${f}\n`]).includes(f));
  assert.deepEqual(leaked, []);
});

test("BUG: Basic auth `echo -n user:$PASS | base64` passa in chiaro", () => {
  const pass = "Tr0ub4dor&3-xyz";
  const header = Buffer.from("user:" + pass).toString("base64");
  const out = run([pass], [header + "\n"]);
  assert.ok(out.includes(R) || !out.includes(header), "il segreto e' recuperabile dall'output: " + out);
});

test("final partial: output legittimo che finisce con l'iniziale di un segreto viene alterato (sovra-oscuramento)", () => {
  assert.equal(run(["secret-xyz"], ["tutto ok, ripeti s"]), "tutto ok, ripeti s");
});
