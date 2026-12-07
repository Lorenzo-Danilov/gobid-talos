import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import type { ToolContext } from "../src/core/types.js";
import { lsTool, readTool, writeTool } from "../src/tools/builtin.js";

interface Box {
  readonly root: string;
  readonly cwd: string;
  readonly granted: string;
  readonly sibling: string;
}

function box(): Box {
  const root = mkdtempSync(join(tmpdir(), "talos-fs-roots-"));
  const cwd = join(root, "workspace");
  const granted = join(root, "Desktop", "Fabric");
  const sibling = join(root, "Desktop", "Private");
  mkdirSync(cwd, { recursive: true });
  mkdirSync(granted, { recursive: true });
  mkdirSync(sibling, { recursive: true });
  writeFileSync(join(granted, "frame.json"), "granted-frame", "utf8");
  writeFileSync(join(sibling, "secret.txt"), "not-authorized", "utf8");
  return { root, cwd, granted, sibling };
}

function ctx(cwd: string, fsRoots: readonly string[]): ToolContext {
  return {
    cwd,
    fsRoots,
    signal: new AbortController().signal,
    confirm: async () => true,
  };
}

test("fsRoots per-turn consente read/list/write e file nuovi sotto la root concessa", async (t) => {
  const b = box();
  t.after(() => rmSync(b.root, { recursive: true, force: true }));
  const turn = ctx(b.cwd, [b.granted]);

  assert.match(await readTool.handler({ path: join(b.granted, "frame.json") }, turn), /granted-frame/);
  assert.match(await lsTool.handler({ path: b.granted }, turn), /frame\.json/);

  const created = join(b.granted, "viewer", "index.html");
  assert.match(await writeTool.handler({ path: created, content: "<main>Fabric</main>" }, turn), /scritto/);
  assert.equal(readFileSync(created, "utf8"), "<main>Fabric</main>");
});

test("fsRoots rifiuta una directory sibling della root concessa", async (t) => {
  const b = box();
  t.after(() => rmSync(b.root, { recursive: true, force: true }));

  const out = await readTool.handler({ path: join(b.sibling, "secret.txt") }, ctx(b.cwd, [b.granted]));
  assert.match(errorText(out), /fuori dalle radici consentite/);
  assert.doesNotMatch(errorText(out), /not-authorized/);
});

test("fsRoots blocca l'escape attraverso un symlink dentro la root", async (t) => {
  const b = box();
  t.after(() => rmSync(b.root, { recursive: true, force: true }));
  const link = join(b.granted, "outside-link");
  try {
    symlinkSync(b.sibling, link, process.platform === "win32" ? "junction" : "dir");
  } catch {
    return;
  }

  const out = await readTool.handler({ path: join(link, "secret.txt") }, ctx(b.cwd, [b.granted]));
  assert.match(errorText(out), /fuori dalle radici consentite/);
  assert.doesNotMatch(errorText(out), /not-authorized/);
});

test("fsRoots blocca anche una scrittura tramite symlink con target nuovo", async (t) => {
  const b = box();
  t.after(() => rmSync(b.root, { recursive: true, force: true }));
  const outsideTarget = join(b.sibling, "created-through-link.txt");
  const link = join(b.granted, "outside-dir-link");
  try {
    symlinkSync(b.sibling, link, process.platform === "win32" ? "junction" : "dir");
  } catch {
    return;
  }

  const out = await writeTool.handler(
    { path: join(link, "created-through-link.txt"), content: "escape" },
    ctx(b.cwd, [b.granted]),
  );
  assert.match(errorText(out), /fuori dalle radici consentite/);
  assert.equal(existsSync(outsideTarget), false);
});

test("la allowlist e' isolata tra turni e resta aggiornabile dopo conferma host", async (t) => {
  const b = box();
  t.after(() => rmSync(b.root, { recursive: true, force: true }));
  const mutableRoots: string[] = [];
  const firstTurn = ctx(b.cwd, mutableRoots);
  const target = join(b.granted, "frame.json");

  assert.match(errorText(await readTool.handler({ path: target }, firstTurn)), /fuori dalle radici consentite/);
  mutableRoots.push(b.granted);
  assert.match(await readTool.handler({ path: target }, firstTurn), /granted-frame/);

  const nextTurn = ctx(b.cwd, []);
  assert.match(errorText(await readTool.handler({ path: target }, nextTurn)), /fuori dalle radici consentite/);
});

test("i path ~/... vengono espansi prima della verifica della root", async (t) => {
  const granted = mkdtempSync(join(homedir(), ".talos-fs-roots-"));
  t.after(() => rmSync(granted, { recursive: true, force: true }));
  writeFileSync(join(granted, "home.txt"), "home-granted", "utf8");
  const cwd = mkdtempSync(join(tmpdir(), "talos-fs-cwd-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const out = await readTool.handler(
    { path: `~/${basename(granted)}/home.txt` },
    ctx(cwd, [granted]),
  );
  assert.match(out, /home-granted/);
});
function errorText(value: unknown): string {
  const result = normalizeMcpToolResult(value);
  assert.equal(result.isError, true);
  return textFromMcpToolResult(result);
}
