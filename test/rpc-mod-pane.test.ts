import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { RpcExtensionUi, type RpcUiEvent } from "../src/rpc/extension-ui.js";
import { serializePaneTree, svgDataUri } from "../src/rpc/rpc-mod-pane.js";
import { jsx, Fragment } from "../src/plugins/mod-ui-tree.js";
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><circle cx="5" cy="5" r="4"/></svg>';

test("pane trees serialize without functions and Svg becomes a safe image", () => {
  const tree = jsx("Box", { flexDirection: "row", children: [jsx("Text", { bold: true, children: "Hi" }), jsx("Button", { key: "go", label: "Go", onPress: () => {} }),
    jsx(Fragment, { children: ["a", 1, null, false] }), jsx("Svg", { source: SVG, alt: "dot", width: 10 })] });
  const [root] = serializePaneTree(tree) as [{ t: string; p: Record<string, unknown>; c: unknown[] }];
  assert.equal(root.t, "Box"); assert.equal(root.p.flexDirection, "row");
  assert.deepEqual(root.c[1], { t: "Button", p: { key: "go", label: "Go", onPress: true }, c: [] });
  assert.deepEqual(root.c[2], { t: "Fragment", p: {}, c: ["a", "1"] });
  assert.match(String((root.c[3] as { p: { src: string } }).p.src), /^data:image\/svg\+xml;base64,/);
  assert.equal(svgDataUri('<svg onload="alert(1)"></svg>'), null);
  assert.equal(svgDataUri("<svg><script>x</script></svg>"), null);
  assert.equal(svgDataUri("<div/>"), null);
});

test("a mod pane opens in an RPC client with Svg, redraws after a press and closes", async t => {
  const root = mkdtempSync(join(tmpdir(), "rpc-pane-")), life = new AbortController();
  t.after(() => { life.abort(); rmSync(root, { recursive: true, force: true }); });
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"board"}'); writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `let count=0;export function register(on){
 on('session.start',async($,e,next)=>{await $.command.register({name:'board',description:'Board'});return next(e)});
 on('command.run',{command:'board'},async($)=>{await $.ui.open({id:'board',title:'Board'});return {}});
 on('ui.render',{component:'Pane'},($,e,next)=>{if(e.requestId!=='board')return next(e);const {Box,Text,Button,Svg}=$.ui.resolve(e);
  return Box({children:[Text({children:'Count '+count+' on '+e.surface}),Button({key:'add',label:'Add',onPress:()=>{count++;$.ui.invalidate('ui.render')}}),Svg({source:${JSON.stringify(SVG)},alt:'logo'})]})});}`);
  const events: RpcUiEvent[] = [];
  const rpcUi = new RpcExtensionUi(event => events.push(event));
  const host = new ExtensionHost(new ToolRegistry(), root);
  host.bind({ mode: "rpc", ui: rpcUi.ui });
  await host.setBundle("board", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: "s" }), life.signal));
  await host.emit("session_start", { reason: "startup" });
  await host.commands.get("board")!.run("", host.publicApi()); await tick();
  const id = (events.find(event => event.type === "ui_pane_open") as { id: string }).id;
  const drawn = () => JSON.stringify(events.filter(event => event.type === "ui_pane").at(-1));
  assert.match(drawn(), /Count 0 on vscode/); assert.match(drawn(), /data:image\/svg\+xml;base64/);
  await rpcUi.panes.event(id, "press", "add"); await tick();
  assert.match(drawn(), /Count 1 on vscode/);
  await rpcUi.panes.event(id, "close", ""); await tick();
  assert.ok(events.some(event => event.type === "ui_pane_close"));
  await assert.rejects(rpcUi.panes.event(id, "press", "add"), /sconosciuto/);
});

test("$.ui.open answers isPlaced like Claude Code: true where a surface draws it, false with no surface", async t => {
  const root = mkdtempSync(join(tmpdir(), "ui-open-")), life = new AbortController();
  t.after(() => { life.abort(); rmSync(root, { recursive: true, force: true }); });
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"opener"}'); writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){
 on('session.start',async($,e,next)=>{await $.command.register({name:'opener'});return next(e)});
 on('command.run',{command:'opener'},async($)=>({text:JSON.stringify(await $.ui.open({id:'p',title:'P'}))}));}`);
  for (const [mode, expected] of [["rpc", { isPlaced: true }], ["print", { isPlaced: false, reason: "no-surface" }]] as const) {
    const rpcUi = new RpcExtensionUi(() => {});
    const host = new ExtensionHost(new ToolRegistry(), root);
    host.bind({ mode, ui: rpcUi.ui });
    await host.setBundle("opener", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: "s" }), life.signal));
    await host.emit("session_start", { reason: "startup" });
    const text = await host.commands.get("opener")!.run("", host.publicApi());
    assert.deepEqual(JSON.parse(String(text)), expected, mode);
    await host.setBundle("opener", null);
  }
});

test("the VS Code webview draws a pane tree and posts presses, inputs and close", () => {
  const require = createRequire(import.meta.url);
  const { create } = require("../editors/vscode/media/mod-pane.js") as { create(options: unknown): { handle(event: unknown): boolean; count: number } };
  class Node {
    children: Node[] = []; listeners: Record<string, () => void> = {}; style: Record<string, string> = {}; dataset: Record<string, string> = {};
    attributes: Record<string, string> = {}; classList = { add: (name: string) => { this.className += " " + name; } };
    className = ""; textContent = ""; value = ""; src = ""; alt = ""; type = ""; disabled = false; title = ""; selected = false; placeholder = "";
    constructor(public tag: string) {}
    append(...nodes: (Node | string)[]) { for (const node of nodes) this.children.push(typeof node === "string" ? Object.assign(new Node("#text"), { textContent: node }) : node); }
    replaceChildren(...nodes: Node[]) { this.children = []; this.append(...nodes); }
    remove() { this.removed = true; } removed = false;
    addEventListener(name: string, listener: () => void) { this.listeners[name] = listener; }
    setAttribute(name: string, value: string) { this.attributes[name] = value; }
    find(tag: string): Node | undefined { if (this.tag === tag) return this; for (const child of this.children) { const hit = child.find(tag); if (hit) return hit; } return undefined; }
  }
  const document = { createElement: (tag: string) => new Node(tag), createTextNode: (text: string) => Object.assign(new Node("#text"), { textContent: text }),
    createDocumentFragment: () => new Node("#fragment") };
  const container = new Node("div"), posted: unknown[] = [];
  const panes = create({ document, container, closeLabel: "Chiudi", post: (message: unknown) => posted.push(message) });
  assert.equal(panes.handle({ type: "ui_pane_open", id: "p", title: "Board" }), true);
  panes.handle({ type: "ui_pane", id: "p", tree: [{ t: "Box", p: {}, c: [{ t: "Button", p: { key: "add", label: "Add", onPress: true }, c: [] },
    { t: "Input", p: { key: "name", value: "x" }, c: [] }, { t: "Svg", p: { src: svgDataUri(SVG), alt: "logo" }, c: [] }, { t: "Svg", p: { src: "javascript:alert(1)", alt: "bad" }, c: [] }] }] });
  const frame = container.children[0]!;
  frame.find("button")!.listeners["click"]!();
  const button = frame.children[1]!.find("button")!; button.listeners["click"]!();
  const input = frame.find("input")!; input.value = "typed"; input.listeners["change"]!();
  const images = [] as Node[]; const walk = (node: Node) => { if (node.tag === "img") images.push(node); node.children.forEach(walk); }; walk(frame);
  assert.equal(images.length, 1); assert.match(images[0]!.src, /^data:image\/svg\+xml;base64,/);
  assert.deepEqual(posted, [{ type: "ui_pane_event", paneId: "p", kind: "close", key: "" }, { type: "ui_pane_event", paneId: "p", kind: "press", key: "add", value: undefined },
    { type: "ui_pane_event", paneId: "p", kind: "input", key: "name", value: "typed" }]);
  panes.handle({ type: "ui_pane_close", id: "p" });
  assert.equal(panes.count, 0); assert.equal(frame.removed, true);
  assert.equal(panes.handle({ type: "ui_notify" }), false);
});
