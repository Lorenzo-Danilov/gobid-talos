import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { modThemeSpec, validateModThemeColors, type ModThemeColors } from "../src/tui/mod-theme.js";
import { audioPlayer, createModThemeAudio, speechCommand } from "../src/plugins/mod-theme-audio.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

test("theme colors map Talos tokens and design-system names for the active mode", () => {
  const colors: ModThemeColors = { v: 1, label: "Ocean", inputs: { dark: { background: "#001122", claude: "#33aaff", "bg-user-message": "#102030", nope: "#ffffff" }, light: { background: "#ffffff" } } };
  const { spec, applied } = modThemeSpec(GOBIDGROUP_DARK, colors);
  assert.equal(spec.mode, "dark"); assert.equal(spec.name, "mod:Ocean");
  assert.equal(spec.colors.background, "#001122"); assert.equal(spec.colors.accent, "#33aaff"); assert.equal(spec.colors.borderAccent, "#33aaff");
  assert.equal(spec.colors.userMessageBg, "#102030"); assert.equal(spec.colors.text, GOBIDGROUP_DARK.colors.text);
  assert.equal(applied, 4);
  assert.equal(modThemeSpec(GOBIDGROUP_DARK, colors, "light").spec.colors.background, "#ffffff");
  assert.throws(() => validateModThemeColors({ v: 1, label: "x", inputs: { dark: { text: "red" } } }), /Colore non valido/);
  assert.throws(() => validateModThemeColors({ v: 2, label: "x", inputs: {} }), /v:1/);
});

test("$.theme.set recolors through the host, other attributes are refused on the terminal, clear restores", async t => {
  const root = mkdtempSync(join(tmpdir(), "mod-theme-")), life = new AbortController();
  t.after(() => { life.abort(); rmSync(root, { recursive: true, force: true }); });
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"painter"}'); writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){on('session.start',async($,e,next)=>{
 const a=await $.theme.set({colors:{v:1,label:'Sea',inputs:{dark:{accent:'#00aaff'}}}});const b=await $.theme.set({backdrop:{color:'#000000'}});const c=await $.theme.clear();
 let d;try{await $.theme.set({backdrop:{image:'x.png'}})}catch(error){d=String(error.message)}
 $.ui.notify(JSON.stringify([a.isDrawn,b.isDrawn,b.reason,c.isDrawn,d]));return next(e);});}`);
  const calls: string[] = [], notices: string[] = [];
  const host = new ExtensionHost(new ToolRegistry(), root);
  host.bind({ mode: "tui", modTheme: { set: colors => { calls.push("set:" + colors.label); return { applied: 1 }; }, clear: () => { calls.push("clear"); } },
    ui: { confirm: async () => false, input: async () => null, select: async () => null, notify: text => notices.push(text), setStatus() {}, setWidget() {} } });
  await host.setBundle("painter", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: "s" }), life.signal));
  await host.emit("session_start", { reason: "startup" });
  assert.deepEqual(JSON.parse(notices.at(-1)!), [true, false, "il terminale disegna solo colors", true, "backdrop { image } rifiutato: ridisegna l'immagine come SVG"]);
  assert.deepEqual(calls, ["set:Sea", "clear", "clear"]);
});

test("audio plays plugin assets and base64 clips with the system player, speech is queued", async t => {
  const dir = mkdtempSync(join(tmpdir(), "mod-audio-")), life = new AbortController();
  t.after(() => { life.abort(); rmSync(dir, { recursive: true, force: true }); });
  const bin = join(dir, "bin"); mkdirSync(bin); for (const name of ["paplay", "spd-say"]) { writeFileSync(join(bin, name), "#!/bin/sh\n"); chmodSync(join(bin, name), 0o755); }
  writeFileSync(join(dir, "ding.wav"), "RIFF");
  const env = { PATH: bin };
  const ran: string[][] = [];
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  const audio = createModThemeAudio({ ctx: {} as never, pluginRoot: dir, env: () => env, lifetime: life.signal,
    run: async argv => { ran.push([...argv]); if (argv[0] === "spd-say" && argv.at(-1) === "first") await gate; return { exitCode: 0, stderr: "" }; } }).audio;
  if (process.platform === "linux") {
    await audio.play({ asset: "ding.wav" }, { gain: 0.5 });
    assert.deepEqual(ran[0], ["paplay", "--volume=32768", join(dir, "ding.wav")]);
    await audio.play({ base64: Buffer.from("RIFF").toString("base64"), mime: "audio/wav" });
    assert.match(ran[1]!.at(-1)!, /clip\.wav$/);
    const first = audio.speak("first"), second = audio.speak("second", { voice: "it" });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(ran.filter(argv => argv[0] === "spd-say").length, 1);
    release();
    assert.deepEqual(await first, { via: "system" }); await second;
    assert.deepEqual(ran.at(-1), ["spd-say", "-w", "-y", "it", "second"]);
  }
  await assert.rejects(audio.play({ asset: "../outside.wav" }), /cartella del plugin/);
  await assert.rejects(audio.play({ url: "https://example.com/a.wav" }), /URL non supportata/);
  await assert.rejects(audio.play({ base64: "AA==", mime: "audio/midi" }), /MIME audio non supportato/);
});

test("audio and speech pick each platform's own tools", () => {
  assert.deepEqual(audioPlayer("/a.wav", 0.5, {}, "darwin"), ["afplay", "-v", "0.5", "/a.wav"]);
  assert.equal(audioPlayer("/a.wav", undefined, { PATH: "" }, "linux"), null);
  assert.deepEqual(speechCommand("ciao", "Alice", {}, "darwin"), ["say", "-v", "Alice", "ciao"]);
  assert.equal(speechCommand("ciao", undefined, { PATH: "" }, "linux"), null);
  assert.equal(speechCommand("hi", undefined, {}, "win32")![0], "powershell");
});
