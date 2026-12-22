import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const macros = createRequire(import.meta.url)("../src/vendor/computer-use/computer-macros.js");

const rows = [
  { windowId: "1", process: "chrome", title: "", minimized: false, bounds: { width: 300, height: 40 } },
  { windowId: "2", process: "chrome", title: "Docs - Google Chrome", minimized: true, bounds: { width: 159, height: 27 } },
  { windowId: "3", process: "chrome", title: "Mail - Google Chrome", minimized: false, bounds: { width: 1200, height: 800 } },
  { windowId: "4", process: "claude", title: "Claude", minimized: false, bounds: { width: 1500, height: 900 } },
];

function harness(output: string | ((script: string, input: string) => { ok: boolean; output?: string; error?: string })) {
  const runs: { script: string; input: string }[] = [];
  let invalidated = 0;
  const tools = macros.macroTools({
    desktop: { invalidate: () => { invalidated++; }, windowsNow: async () => rows },
    authorized: async () => true,
    denied: (what: string) => ({ ok: false, code: "NOT_AUTHORIZED", error: what }),
    runPowerShell: async (script: string, options: { input: string }) => {
      runs.push({ script, input: options.input });
      return typeof output === "function" ? output(script, options.input) : { ok: true, output };
    },
  });
  const call = async (name: string, input: Record<string, unknown>) => JSON.parse(await tools.find((tool: { name: string }) => tool.name === name).handler(input, {}));
  return { call, runs, invalidated: () => invalidated };
}

test("monitor and position names are understood in English and Italian", () => {
  assert.equal(macros.monitorNumber(2), 2);
  assert.equal(macros.monitorNumber("secondario"), 2);
  assert.equal(macros.monitorNumber("primary"), 1);
  assert.equal(macros.monitorNumber(undefined), 0);
  assert.equal(macros.monitorNumber("lunare"), -1);
  assert.equal(macros.positionName("sinistra"), "left");
  assert.equal(macros.positionName("top right"), "top-right");
  assert.equal(macros.positionName("diagonale"), "");
});

test("window choice prefers the titled, restored and largest window of the exact process", () => {
  assert.equal(macros.pickWindow(rows, { app: "chrome.exe" }).windowId, "3");
  assert.equal(macros.pickWindow(rows, { app: "Claude" }).windowId, "4");
  assert.equal(macros.pickWindow(rows, { window_id: "2" }).windowId, "2");
  assert.equal(macros.pickWindow(rows, { app: "spotify" }), null);
});

test("tiling several windows is one native call with verified rectangles", async () => {
  const h = harness(JSON.stringify({ monitors: [{ monitor: 1 }, { monitor: 2 }], results: [
    { windowId: "4", ok: true, monitor: 2, position: "left" }, { windowId: "3", ok: true, monitor: 2, position: "right" }] }));
  const result = await h.call("computer_window_place", { windows: [{ app: "Claude", monitor: 2, position: "left" }, { app: "chrome", monitor: "secondary", position: "destra" }] });
  assert.equal(result.status, "success");
  assert.equal(h.runs.length, 1);
  assert.match(h.runs[0]!.script, /SetWindowPos/);
  assert.deepEqual(JSON.parse(h.runs[0]!.input).items.map((item: { windowId: string; monitor: number; position: string }) => [item.windowId, item.monitor, item.position]),
    [["4", 2, "left"], ["3", 2, "right"]]);
  assert.ok(h.invalidated() >= 2);
});

test("placement reports bad input, missing windows and unreached rectangles", async () => {
  const h = harness(JSON.stringify({ monitors: [], results: [{ windowId: "4", ok: false, error: "Monitor 3 inesistente" }] }));
  assert.equal((await h.call("computer_window_place", { app: "Claude", position: "diagonale" })).code, "BAD_INPUT");
  assert.equal((await h.call("computer_window_place", { app: "Spotify", position: "left" })).code, "NOT_FOUND");
  assert.equal(h.runs.length, 0);
  const partial = await h.call("computer_window_place", { app: "Claude", monitor: 3, position: "left" });
  assert.equal(partial.status, "warning");
  assert.match(partial.summary, /Monitor 3 inesistente/);
});

test("volume is read and set natively with validated input", async () => {
  const h = harness((_script, input) => ({ ok: true, output: JSON.stringify({ mutedBefore: false, muted: JSON.parse(input).action === "mute", level: 43 }) }));
  const muted = await h.call("computer_volume", { action: "mute" });
  assert.equal(muted.muted, true);
  assert.match(muted.summary, /spento/);
  assert.match(h.runs[0]!.script, /IAudioEndpointVolume|GobidGroupAudio/);
  assert.equal((await h.call("computer_volume", { action: "set", level: 140 })).code, "BAD_INPUT");
  assert.equal((await h.call("computer_volume", { action: "shout" })).code, "BAD_INPUT");
  const failing = harness(() => ({ ok: false, error: "COM non disponibile" }));
  assert.equal((await failing.call("computer_volume", {})).code, "NATIVE_ERROR");
});
