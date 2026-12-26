import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BackgroundManager } from "../src/core/background.js";
import { bashTool, bashOutputTool } from "../src/tools/builtin.js";
import { modProcessRun } from "../src/tools/mod-process.js";
import type { ToolContext } from "../src/core/types.js";

const text = (value: unknown) => typeof value === "string" ? value : String((value as { output?: string }).output ?? "");
const context = (cwd: string) => ({ cwd, env: { ...process.env, GIT_PAGER: undefined, GIT_TERMINAL_PROMPT: undefined }, signal: new AbortController().signal, confirm: async () => true }) as unknown as ToolContext;

test("l'uscita lunga conserva l'inizio nel risultato e solo la fine nella vista dal vivo", () => {
  const manager = new BackgroundManager(), task = manager.createTask("x");
  manager.appendOutput(task.id, "INIZIO\n"); assert.equal(manager.outputEnds(task.id), "INIZIO\n");
  for (let i = 0; i < 300; i++) manager.appendOutput(task.id, "r".repeat(999) + "\n");
  manager.appendOutput(task.id, "FINE");
  assert.equal(task.output.length, 50_000); assert.ok(!task.output.includes("INIZIO"));
  const ends = manager.outputEnds(task.id); assert.ok(ends.startsWith("INIZIO")); assert.ok(ends.endsWith("FINE"));
  assert.equal(Number(/centro omesso: (\d+)/.exec(ends)![1]) + 50_000, 7 + 300_000 + 4);
  const exact = manager.createTask("y"), all = "a".repeat(30_000) + "b".repeat(35_000); manager.appendOutput(exact.id, all.slice(0, 40_000)); manager.appendOutput(exact.id, all.slice(40_000));
  const joined = manager.outputEnds(exact.id); assert.equal(joined.replace(/\n\.\.\.\[centro omesso: 15000 caratteri\]\.\.\.\n/, "").length, 50_000);
});

test("bash mostra la prima riga anche con oltre 100000 caratteri e non aspetta input", { skip: process.platform === "win32" }, async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-ends-")); t.after(() => rmSync(cwd, { recursive: true, force: true })); const ctx = context(cwd);
  const out = text(await bashTool.handler({ command: "echo PRIMA; head -c 300000 /dev/zero | tr '\\0' x; echo; echo ULTIMA" }, ctx));
  assert.match(out, /^PRIMA/); assert.match(out, /ULTIMA/);
  const started = Date.now(); assert.match(text(await bashTool.handler({ command: "cat; echo finito", timeout_seconds: 8 }, ctx)), /finito/); assert.ok(Date.now() - started < 5000);
  const background = text(await bashTool.handler({ command: "echo PRIMA; head -c 300000 /dev/zero | tr '\\0' x; echo ULTIMA", background: true, yield_time_ms: 0 }, ctx));
  const read = text(await bashOutputTool.handler({ id: /\[(shell\d+)\]/.exec(background)![1] }, ctx)); assert.match(read, /PRIMA\n/); assert.match(read, /ULTIMA/);
});

test("i processi dei mod non si fermano ad aspettare domande nel terminale", { skip: process.platform === "win32" }, async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-mod-env-")); t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const print = [process.execPath, "-e", "process.stdout.write([process.env.GIT_TERMINAL_PROMPT,process.env.GIT_PAGER].join())"];
  const result = await modProcessRun.handler({ argv: print }, context(cwd)) as { structuredContent: { stdout: string } }; assert.equal(result.structuredContent.stdout, "0,cat");
  const chosen = await modProcessRun.handler({ argv: print, env: { GIT_PAGER: "less" } }, context(cwd)) as { structuredContent: { stdout: string } }; assert.equal(chosen.structuredContent.stdout, "0,less");
});
