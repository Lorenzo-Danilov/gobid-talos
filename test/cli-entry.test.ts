import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { enableNodeCompileCache, fastCliRequest } from "../src/core/cli-entry.js";
import { cliHelp } from "../src/core/cli-help.js";
import { cliHelp as reexportedHelp } from "../src/core/cli-args.js";
import { TALOS_VERSION } from "../src/core/version.js";

const entry = resolve(import.meta.dirname, "../src/index.ts");

test("fast path riconosce solo help e version come unico argomento", () => {
  assert.equal(fastCliRequest(["--version"]), "version");
  assert.equal(fastCliRequest(["-V"]), "version");
  assert.equal(fastCliRequest(["--help"]), "help");
  assert.equal(fastCliRequest(["-h"]), "help");
  assert.equal(fastCliRequest([]), undefined);
  assert.equal(fastCliRequest(["-m", "x", "--help"]), undefined);
  assert.equal(fastCliRequest(["--help", "--version"]), undefined);
  assert.equal(fastCliRequest(["toString"]), undefined);
  assert.equal(fastCliRequest(["__proto__"]), undefined);
});

test("cli-args riesporta lo stesso testo di help", () => {
  assert.equal(reexportedHelp, cliHelp);
});

test("cache di compilazione solo su Node con API disponibile", () => {
  let calls = 0;
  const api = { enableCompileCache: () => { calls += 1; } };
  assert.equal(enableNodeCompileCache({ node: "24.0.0" } as NodeJS.ProcessVersions, {}, api), true);
  assert.equal(enableNodeCompileCache({ node: "24.0.0", bun: "1.4.2" } as unknown as NodeJS.ProcessVersions, {}, api), false);
  assert.equal(enableNodeCompileCache({ node: "24.0.0" } as NodeJS.ProcessVersions, { NODE_DISABLE_COMPILE_CACHE: "1" }, api), false);
  assert.equal(enableNodeCompileCache({ node: "20.0.0" } as NodeJS.ProcessVersions, {}, {}), false);
  assert.equal(enableNodeCompileCache({ node: "24.0.0" } as NodeJS.ProcessVersions, {}, { enableCompileCache: () => { throw new Error("x"); } }), false);
  assert.equal(calls, 1);
});

test("l'ingresso stampa versione e help dal fast path", () => {
  const version = spawnSync(process.execPath, [entry, "--version"], { encoding: "utf8" });
  assert.equal(version.status, 0);
  assert.equal(version.stdout, `Talos ${TALOS_VERSION}\n`);
  const help = spawnSync(process.execPath, [entry, "-h"], { encoding: "utf8", env: { ...process.env, TALOS_LANGUAGE: "en" } });
  assert.equal(help.status, 0);
  assert.equal(help.stdout, cliHelp("en") + "\n");
});

test("l'aiuto elenca le stesse opzioni in ogni lingua e sta in 100 colonne", () => {
  const flags = (text: string) => [...text.matchAll(/--[a-z][a-z-]*/g)].map(match => match[0]).filter(flag => !/^--(?:nome|name|nombre)$/.test(flag)).sort();
  for (const language of ["en", "es", "de"] as const) assert.deepEqual(flags(cliHelp(language)), flags(cliHelp("it")));
  for (const language of ["it", "en", "es", "de"] as const) {
    for (const line of cliHelp(language).split("\n")) assert.ok(line.length <= 100, line);
    assert.doesNotMatch(cliHelp(language), /bootstrap|registry|lease|AgentEvent|discovery/i);
  }
});

test("un'opzione sbagliata viene spiegata nella lingua scelta", () => {
  const wrong = spawnSync(process.execPath, [entry, "--boh"], { encoding: "utf8", env: { ...process.env, TALOS_LANGUAGE: "de" } });
  assert.equal(wrong.status, 2);
  assert.match(wrong.stderr, /^Fehler: unbekannte Option: --boh\nGib 'talos --help' ein/);
});
