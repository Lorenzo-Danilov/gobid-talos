import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const keys = require("../src/vendor/computer-use/computer-keys.js") as {
  resolveKey(name: string): number | null;
  keyChords(value: unknown): number[][];
  unknownKeys(value: unknown): string[];
  keySuggestions(name: string): string[];
  keyCatalog(): Record<string, string[]>;
  EXTENDED_VK: Set<number>;
};
const observe = require("../src/vendor/computer-use/computer-observe.js") as {
  cleanWindow(value: unknown): Record<string, unknown> | null;
};
const desktop = require("../src/vendor/computer-use/computer-desktop.js") as {
  mergeProcessWindows(windows: unknown[], processes: unknown[]): { windowId: string }[];
};
type Tool = { name: string; handler: (input: Record<string, unknown>, ctx: unknown) => Promise<unknown> };
const host = require("../src/vendor/computer-use/computer-tools.js") as {
  computerUseTools(options: Record<string, unknown>): readonly Tool[];
};

test("i nomi dei tasti si risolvono in modo tollerante: sinonimi, VK_, codici e simboli", () => {
  const mute = 0xAD;
  for (const name of ["MUTE", "VOLUMEMUTE", "volume_mute", "Volume Mute", "VK_VOLUME_MUTE", "AudioMute", "0xAD", "mute key"]) {
    assert.equal(keys.resolveKey(name), mute, name);
  }
  assert.equal(keys.resolveKey("AUDIO_VOLUME_UP"), 0xAF);
  assert.equal(keys.resolveKey("MediaPlayPause"), 0xB3);
  assert.equal(keys.resolveKey("VK_RETURN"), 0x0D);
  assert.equal(keys.resolveKey("VK_NEXT"), 0x22);
  assert.equal(keys.resolveKey("BrowserBack"), 0xA6);
  assert.equal(keys.resolveKey("F24"), 0x87);
  assert.equal(keys.resolveKey("num7"), 0x67);
  assert.equal(keys.resolveKey(";"), 0xBA);
  assert.equal(keys.resolveKey("q"), 0x51);
  assert.equal(keys.resolveKey("0x00"), null);
  assert.equal(keys.resolveKey("VOLUMEBOOM"), null);
  assert.ok(keys.EXTENDED_VK.has(0xA6));
});

test("le combinazioni restano compatibili e i tasti sconosciuti portano suggerimenti", () => {
  assert.deepEqual(keys.keyChords(["CTRL+A", "DELETE"]), [[0x11, 0x41], [0x2E]]);
  assert.deepEqual(keys.keyChords(["CTRL", "SHIFT", "ESC"]), [[0x11, 0x10, 0x1B]]);
  assert.deepEqual(keys.keyChords(["VOLUME_MUTE"]), [[0xAD]]);
  assert.deepEqual(keys.keyChords(["CTRL+VOLUMBOOM"]), []);
  assert.deepEqual(keys.unknownKeys(["CTRL+VOLUMBOOM", "ENTER"]), ["VOLUMBOOM"]);
  assert.ok(keys.keySuggestions("VOLUMUP").includes("VOLUMEUP"));
  assert.ok(keys.keySuggestions("MEDIAPLAI").includes("MEDIAPLAY"));
  assert.ok(keys.keySuggestions("VOLUMBOOM").some((name) => name.startsWith("VOLUME")));
  assert.deepEqual(keys.keySuggestions("ZZZZQQQQ"), []);
  assert.ok(keys.keyCatalog()["multimediali"]!.includes("MUTE"));
});

test("computer_key senza keys restituisce il catalogo e con un nome sconosciuto i suggerimenti, senza premere nulla", async () => {
  const actions: string[] = [];
  const tools = host.computerUseTools({ captureDesktop: async () => ({}), listWindows: async () => [], desktopInfo: async () => ({}),
    inspectUI: async () => [], uiAction: async () => ({ ok: true }),
    performAction: async (action: string) => { actions.push(action); return { ok: true }; } });
  const key = tools.find((tool) => tool.name === "computer_key")!;
  const ctx = { signal: new AbortController().signal, confirm: async () => true };
  const catalog = JSON.parse(String(await key.handler({}, ctx)));
  assert.equal(catalog.ok, true);
  assert.ok(catalog.catalog.multimediali.includes("VOLUMEUP"));
  const unknown = JSON.parse(String(await key.handler({ keys: ["VOLUMUP"] }, ctx)));
  assert.equal(unknown.ok, false);
  assert.deepEqual(unknown.unknownKeys, ["VOLUMUP"]);
  assert.ok(unknown.suggestions.VOLUMUP.includes("VOLUMEUP"));
  assert.deepEqual(actions, []);
  const sent = JSON.parse(String(await key.handler({ keys: ["VOLUME_MUTE"], verify: "none" }, ctx)));
  assert.equal(sent.ok, true);
  assert.deepEqual(actions, ["key"]);
  const batch = JSON.parse(String(await tools.find((tool) => tool.name === "computer_batch")!.handler({
    steps: [{ action: "key", keys: ["SPEGNI"] }] }, ctx)));
  assert.deepEqual(batch.unknownKeys, ["SPEGNI"]);
});

test("le superfici della shell senza titolo diventano finestre riconoscibili e la finestra in primo piano viene prima", () => {
  const taskbar = observe.cleanWindow({ windowId: "196880", processId: 10, process: "explorer", title: "",
    className: "Shell_TrayWnd", bounds: { x: 0, y: 1032, width: 1536, height: 48 } });
  assert.equal(taskbar?.["title"], "Barra delle applicazioni");
  assert.equal(taskbar?.["className"], "Shell_TrayWnd");
  const quick = observe.cleanWindow({ windowId: "65768", processId: 11, process: "ShellHost", title: "Impostazioni rapide",
    className: "ControlCenterWindow", foreground: true, bounds: { x: 1152, y: 0, width: 384, height: 816 } });
  assert.equal(quick?.["foreground"], true);
  const other = observe.cleanWindow({ windowId: "1", processId: 12, process: "code", title: "Editor",
    bounds: { x: 0, y: 0, width: 800, height: 600 } });
  assert.equal(other?.["className"], undefined);
  const merged = desktop.mergeProcessWindows([other, taskbar, quick], []);
  assert.equal(merged[0]!.windowId, "65768");
});
