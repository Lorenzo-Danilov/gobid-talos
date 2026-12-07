import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { browserCommand, openUrl } from "../src/providers/open-browser.js";

const URL = "https://openrouter.ai/auth?callback_url=http://localhost:8976/cb&code_challenge=abc&code_challenge_method=S256";

function fakeChild(): EventEmitter & { unref: () => void } {
  const ee = new EventEmitter() as EventEmitter & { unref: () => void };
  ee.unref = () => {};
  return ee;
}


test("browserCommand: macOS usa open", () => {
  const { cmd, args } = browserCommand("darwin", URL);
  assert.equal(cmd, "open");
  assert.deepEqual(args, [URL]);
});

test("browserCommand: Linux usa xdg-open", () => {
  const { cmd, args } = browserCommand("linux", URL);
  assert.equal(cmd, "xdg-open");
  assert.deepEqual(args, [URL]);
});

test("browserCommand: Windows usa explorer.exe e preserva la query PKCE", () => {
  const { cmd, args } = browserCommand("win32", URL);
  assert.equal(cmd, "explorer.exe");
  assert.deepEqual(args, [URL]);
  assert.match(args[0] ?? "", /&code_challenge_method=S256$/);
});

test("browserCommand: piattaforma sconosciuta ricade su xdg-open", () => {
  const { cmd } = browserCommand("freebsd" as NodeJS.Platform, URL);
  assert.equal(cmd, "xdg-open");
});


test("openUrl: spawn senza errori => opened, niente stampa", async () => {
  let printed = false;
  let spawnedCmd = "";
  let spawnedArgs: readonly string[] = [];
  const spawnImpl = ((cmd: string, args: readonly string[]) => {
    spawnedCmd = cmd;
    spawnedArgs = args;
    return fakeChild();
  }) as unknown as typeof import("node:child_process").spawn;

  const res = await openUrl(URL, {
    platform: "darwin",
    spawnImpl,
    print: () => { printed = true; },
    settleMs: 5,
  });

  assert.equal(res.opened, true);
  assert.equal(res.printed, false);
  assert.equal(res.command, "open");
  assert.equal(spawnedCmd, "open");
  assert.deepEqual(spawnedArgs, [URL]);
  assert.equal(printed, false);
});


test("openUrl: evento error => fallback a stampa del link", async () => {
  let printedText = "";
  const child = fakeChild();
  const spawnImpl = (() => {
    setImmediate(() => child.emit("error", new Error("spawn xdg-open ENOENT")));
    return child;
  }) as unknown as typeof import("node:child_process").spawn;

  const res = await openUrl(URL, {
    platform: "linux",
    spawnImpl,
    print: (t) => { printedText = t; },
    settleMs: 1000,
  });

  assert.equal(res.opened, false);
  assert.equal(res.printed, true);
  assert.equal(res.command, "xdg-open");
  assert.match(res.error ?? "", /ENOENT/);
  assert.match(printedText, /openrouter\.ai\/auth/);
});


test("openUrl: eccezione sincrona di spawn => fallback a stampa", async () => {
  let printedText = "";
  const spawnImpl = (() => {
    throw new Error("EACCES");
  }) as unknown as typeof import("node:child_process").spawn;

  const res = await openUrl(URL, {
    platform: "darwin",
    spawnImpl,
    print: (t) => { printedText = t; },
  });

  assert.equal(res.opened, false);
  assert.equal(res.printed, true);
  assert.match(res.error ?? "", /EACCES/);
  assert.match(printedText, /Apri questo URL/);
});


test("openUrl: forcePrint stampa subito senza spawnare", async () => {
  let spawned = false;
  let printedText = "";
  const spawnImpl = (() => {
    spawned = true;
    return fakeChild();
  }) as unknown as typeof import("node:child_process").spawn;

  const res = await openUrl(URL, {
    platform: "linux",
    spawnImpl,
    print: (t) => { printedText = t; },
    forcePrint: true,
  });

  assert.equal(res.opened, false);
  assert.equal(res.printed, true);
  assert.equal(spawned, false);
  assert.match(printedText, /openrouter\.ai/);
});


test("openUrl: URL non http/https => fallback a stampa con errore", async () => {
  let spawned = false;
  const spawnImpl = (() => {
    spawned = true;
    return fakeChild();
  }) as unknown as typeof import("node:child_process").spawn;

  const res = await openUrl("file:///etc/passwd", {
    platform: "darwin",
    spawnImpl,
    print: () => {},
  });

  assert.equal(res.opened, false);
  assert.equal(res.printed, true);
  assert.equal(spawned, false);
  assert.match(res.error ?? "", /non valido/);
});
