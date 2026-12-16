import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { inspectEnvironmentDeclarations } from "../src/plugins/mod-environment-source.js";

test("native Node transforms reviewed TS/MTS/CTS helpers, confines resolution and releases its hooks", t => {
  const supported = execFileSync("node", ["--input-type=module", "-e", "import * as m from 'node:module';process.stdout.write(String(Boolean(m.registerHooks&&m.stripTypeScriptTypes)))"], { encoding: "utf8" }).trim();
  if (supported !== "true") { t.skip("Native module hooks require Node 22.15 or later"); return; }
  const root = mkdtempSync(join(tmpdir(), "mod-native-ts-")), owned = join(root, "owned"), outside = join(root, "outside");
  mkdirSync(owned); mkdirSync(outside); t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(owned, "helper.mts"), "export enum Value { Ready = 7 }; export const value: Value = Value.Ready;");
  writeFileSync(join(owned, "entry.cts"), "import {value} from './helper.mjs'; export const answer: number = value;");
  writeFileSync(join(owned, "later.ts"), "export enum Later { Ready = 8 };");
  writeFileSync(join(outside, "helper.mts"), "export enum Outside { Ready = 9 };");
  const output = execFileSync("node", ["--input-type=module", "-e", `
    import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';import {join} from 'node:path';
    const {installModModuleLoader}=await import(process.argv[2]);const owned=process.argv[1];
    const release=installModModuleLoader(owned);const entry=await import(pathToFileURL(join(owned,'entry.cts')).href);
    assert.equal(entry.answer,7);
    await assert.rejects(import(pathToFileURL(join(owned,'../outside/helper.mjs')).href),/Cannot find module/);
    release();await assert.rejects(import(pathToFileURL(join(owned,'later.js')).href),/Cannot find module/);
    console.log('NATIVE_TS_LOADER_OK');
  `, owned, new URL("../src/plugins/mod-module-loader.ts", import.meta.url).href], { encoding: "utf8", timeout: 10000 });
  assert.match(output, /NATIVE_TS_LOADER_OK/);
});

test("environment declarations cover MTS and CTS helpers before module activation", t => {
  const root = mkdtempSync(join(tmpdir(), "mod-ts-environment-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "read.mts"), "export const read=($:any)=>$.env.get('MTS_FIXTURE');");
  writeFileSync(join(root, "write.cts"), "export const write=($:any)=>$.env.set('CTS_FIXTURE','value');");
  assert.deepEqual(inspectEnvironmentDeclarations(root), { get: ["MTS_FIXTURE"], set: ["CTS_FIXTURE"] });
});

test("loading TypeScript mods does not print the stripTypeScriptTypes experimental warning", t => {
  const supported = execFileSync("node", ["--input-type=module", "-e", "import * as m from 'node:module';process.stdout.write(String(Boolean(m.registerHooks&&m.stripTypeScriptTypes)))"], { encoding: "utf8" }).trim();
  if (supported !== "true") { t.skip("Native module hooks require Node 22.15 or later"); return; }
  const root = mkdtempSync(join(tmpdir(), "mod-strip-warning-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "entry.ts"), "export const answer: number = 4;");
  const run = spawnSync("node", ["--input-type=module", "-e", `
    import {pathToFileURL} from 'node:url';import {join} from 'node:path';
    const {installModModuleLoader}=await import(process.argv[2]);const root=process.argv[1];
    installModModuleLoader(root);const entry=await import(pathToFileURL(join(root,'entry.ts')).href);
    process.emitWarning('other warning stays visible');
    console.log('ANSWER', entry.answer);
  `, root, new URL("../src/plugins/mod-module-loader.ts", import.meta.url).href], { encoding: "utf8", timeout: 10000 });
  assert.match(run.stdout, /ANSWER 4/);
  assert.doesNotMatch(run.stderr, /stripTypeScriptTypes|ExperimentalWarning/);
  assert.match(run.stderr, /other warning stays visible/);
});
