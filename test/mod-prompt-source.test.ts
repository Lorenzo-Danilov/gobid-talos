import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { declaresPromptRead } from "../src/plugins/mod-prompt-source.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { BottomInput } from "../src/tui/bottom-input.js";

test("draft access requires a direct call in code, ignoring comments, strings, regexes and aliases", () => {
  for (const source of ['// $.prompt.read()', '"$.prompt.read()"', '`$.prompt.read()`', '/\\$\\.prompt\\.read\\(\\)/',
    'const read=$.prompt.read;read()', '$.prompt["read"]()', '$["prompt"].read()', 'other.$.prompt.read()']) assert.equal(declaresPromptRead(source), false, source);
  for (const source of ['await $.prompt.read()', 'const x=`${await $.prompt.read()}`', '$ /*note*/ . prompt . read ( )']) assert.equal(declaresPromptRead(source), true, source);
});

function plugin(root: string, name: string, body: string) {
  const path = join(root, name); mkdirSync(join(path, ".claude-plugin"), { recursive: true }); mkdirSync(join(path, "hooks"));
  writeFileSync(join(path, ".claude-plugin/plugin.json"), JSON.stringify({ name })); writeFileSync(join(path, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(path, "hooks/register.mjs"), `export function register(on){${body}}`); return path;
}

test("portable plugins need source-declared draft access and fill respects prompt.read refusals", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-draft-source-")), lifetime = new AbortController();
  t.after(() => { lifetime.abort(); rmSync(cwd, { recursive: true, force: true }); });
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit() {} });
  const probe = input as unknown as { active: boolean; render(): void }; probe.active = true; probe.render = () => {};
  t.after(() => { probe.active = false; }); input.fillPromptBox("PRIVATE DRAFT", "replace");
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, cwd);
  host.bind({ mode: "tui", createToolContext: signal => ({ cwd, sessionId: "main", signal, confirm: async () => false }),
    promptBox: { sessionId: () => "main", read: () => input.readPromptBox(), fill: (text, mode) => input.fillPromptBox(text, mode), suggest: text => input.suggestPromptBox(text) } });
  const writer = plugin(cwd, "writer", `on('session.start',async($,e,next)=>{$.command.register({name:'draft-writer'});return next(e)});
    on('command.run',{command:'draft-writer'},async($)=>{const read=$.prompt.read;return {text:JSON.stringify({read:await read(),fill:await $.prompt.fill({text:'!',mode:'append'})})}});`);
  const reader = plugin(cwd, "reader", `on('session.start',async($,e,next)=>{$.command.register({name:'draft-reader'});return next(e)});
    on('command.run',{command:'draft-reader'},async($)=>{try{return {text:JSON.stringify({read:await readDraft($),fill:await $.prompt.fill({text:'?',mode:'append'})})}}catch(error){return {text:JSON.stringify({denied:true,fill:await $.prompt.fill({text:'.',mode:'append'})})}}});`);
  const { readFileSync } = await import("node:fs");
  writeFileSync(join(reader, "hooks", "draft.mjs"), "export function readDraft($){return $.prompt.read()}");
  const entry = join(reader, "hooks", "register.mjs");
  writeFileSync(entry, "import {readDraft} from './draft.mjs';\n" + readFileSync(entry, "utf8"));
  assert.equal(inspectPlugin(writer).promptRead, false); assert.equal(inspectPlugin(reader).promptRead, true);
  for (const path of [writer, reader]) { const descriptor = inspectPlugin(path); await host.setBundle(descriptor.name, api => loadPluginMods(descriptor, api, {}, join(cwd, descriptor.name + "-data"), () => ({ session_id: "main" }), lifetime.signal)); }
  await host.emit("session_start", { reason: "startup" });
  const write = JSON.parse((await host.commands.get("draft-writer")!.run("", host.publicApi()))!);
  assert.deepEqual(write, { read: { text: "", cursor: 0 }, fill: { isFilled: true, text: "", cursor: 0 } });
  assert.equal(input.readPromptBox().text, "PRIVATE DRAFT!");
  const read = JSON.parse((await host.commands.get("draft-reader")!.run("", host.publicApi()))!);
  assert.equal(read.read.text, "PRIVATE DRAFT!"); assert.equal(read.fill.text, "PRIVATE DRAFT!?");
  tools.middleware.register("prompt.read", () => ({ deny: "Draft read refused" }), { plugin: "read-guard", signal: lifetime.signal });
  const refused = JSON.parse((await host.commands.get("draft-reader")!.run("", host.publicApi()))!);
  assert.deepEqual(refused, { read: { text: "", cursor: 0 }, fill: { isFilled: true, text: "", cursor: 0 } });
  assert.equal(input.readPromptBox().text, "PRIVATE DRAFT!??");
});
