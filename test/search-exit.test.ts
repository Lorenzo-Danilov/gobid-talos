import { test } from "node:test";
import assert from "node:assert/strict";
import { isNoMatchExit, lastSimpleCommand } from "../src/tools/search-exit.js";

test("l'ultimo comando semplice ignora i separatori dentro le virgolette", () => {
  assert.equal(lastSimpleCommand("cd src && rg -n 'a|b;c' tools"), "rg -n 'a|b;c' tools");
  assert.equal(lastSimpleCommand("rg -n \"x || y\" src | head -5"), "head -5");
  assert.equal(lastSimpleCommand("echo a; grep -c z f"), "grep -c z f");
  assert.equal(lastSimpleCommand("cat f |& grep z"), "grep z");
  assert.equal(lastSimpleCommand("rg a\\|b src"), "rg a\\|b src");
});

test("una ricerca senza risultati non e' un errore", () => {
  for (const command of ["rg -n 'a|b' src", "cd x && grep -r foo .", "git grep -n bar", "LC_ALL=C grep x f", "command rg x", "/usr/bin/rg x", "\\rg x", "rg -l x test 2>/dev/null"]) {
    assert.equal(isNoMatchExit(command, 1, false), true, command);
  }
});

test("errori veri e altri comandi restano errori", () => {
  assert.equal(isNoMatchExit("rg x missing", 2, true), false);
  assert.equal(isNoMatchExit("rg x missing", 1, true), false);
  assert.equal(isNoMatchExit("rg x src", 0, false), false);
  assert.equal(isNoMatchExit("rg x src", null, false), false);
  assert.equal(isNoMatchExit("rg x src && npm test", 1, false), false);
  assert.equal(isNoMatchExit("npm test", 1, false), false);
  assert.equal(isNoMatchExit("git status", 1, false), false);
  assert.equal(isNoMatchExit("rg x src | wc -l", 1, false), false);
});
