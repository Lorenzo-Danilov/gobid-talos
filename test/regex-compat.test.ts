import { test } from "node:test";
import assert from "node:assert/strict";
import { compileSearchPattern, PatternError } from "../src/tools/regex-compat.js";

test("regex-compat: (?i) in testa diventa la flag i, non un errore", () => {
  const compiled = compileSearchPattern("(?i)(api[_-]?key|password|secret)");
  assert.equal(compiled.regex.flags, "i");
  assert.ok(compiled.regex.test("API_KEY = 1"));
  assert.match(compiled.notes.join(" "), /flag inline/);
});

test("regex-compat: piu' gruppi di flag e negazione", () => {
  assert.equal(compileSearchPattern("(?i)(?s)foo.bar").regex.flags, "is");
  assert.equal(compileSearchPattern("(?im)^x").regex.flags, "im");
  assert.equal(compileSearchPattern("(?i)(?-i)Foo").regex.flags, "");
  assert.equal(compileSearchPattern("(?i-s)Foo").regex.flags, "i");
});

test("regex-compat: ignore_case del tool si somma alle flag inline", () => {
  assert.equal(compileSearchPattern("foo", { ignoreCase: true }).regex.flags, "i");
  assert.equal(compileSearchPattern("(?s)foo", { ignoreCase: true }).regex.flags, "is");
});

test("regex-compat: gruppi con nome e ancore in stile Rust", () => {
  const named = compileSearchPattern("(?P<chiave>[a-z]+)=");
  assert.ok(named.regex.test("token="));
  assert.match(named.notes.join(" "), /\(\?P<nome>\)/);
  const anchored = compileSearchPattern("\\Ainizio");
  assert.equal(anchored.regex.source, "^inizio");
  assert.ok(anchored.regex.test("inizio riga"));
});

test("regex-compat: cio' che non e' traducibile lo dice, invece di fallire oscuro", () => {
  assert.throws(() => compileSearchPattern("(?x) foo bar"), (err) => {
    assert.ok(err instanceof PatternError);
    assert.match(String(err.message), /non supportate/);
    assert.match(String(err.message), /ignore_case/);
    return true;
  });
  assert.throws(() => compileSearchPattern("foo(?i)bar"), (err) => {
    assert.match(String(err.message), /in mezzo al pattern/);
    return true;
  });
});

test("regex-compat: un pattern normale resta identico", () => {
  const compiled = compileSearchPattern("export function \\w+");
  assert.equal(compiled.regex.source, "export function \\w+");
  assert.equal(compiled.regex.flags, "");
  assert.deepEqual([...compiled.notes], []);
});

test("regex-compat: una regex davvero rotta riporta il messaggio del motore", () => {
  assert.throws(() => compileSearchPattern("("), (err) => {
    assert.ok(err instanceof PatternError);
    assert.match(String(err.message), /group|parenthes|Invalid/i);
    return true;
  });
  assert.throws(() => compileSearchPattern(""), /pattern vuoto/);
});
