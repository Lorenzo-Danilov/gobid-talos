import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { visiblePromptText } from "../src/core/prompt-origin.js";

async function fixture(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "mod-prompt-context-")), lifetime = new AbortController();
  const harness = await bootstrap({ cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_WORKSPACE_SESSIONS: "0",
    TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" } });
  t.after(() => { lifetime.abort(); harness.dispose(); rmSync(cwd, { recursive: true, force: true }); });
  const requests: unknown[] = [];
  harness.providers.register({ id: "fixture", models: ["model"], complete: async request => {
    requests.push(request.messages); return { text: "answer", stopReason: "end", toolCalls: [] };
  } }); harness.setModel("fixture/model");
  const install = async (name: string, body: string) => {
    const root = join(cwd, name); mkdirSync(join(root, ".claude-plugin"), { recursive: true }); mkdirSync(join(root, "hooks"));
    writeFileSync(join(root, ".claude-plugin/plugin.json"), JSON.stringify({ name }));
    writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
    writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){${body}}`);
    await harness.host.setBundle(name, api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: harness.session.id }), lifetime.signal));
  };
  return { harness, requests, install };
}

test("shared prompt chain sees only image metadata and persists hidden context with each mod's origin", async t => {
  const { harness, requests, install } = await fixture(t);
  await install("first", `on('prompt.submit',async($,e,next)=>{
    if(e.wait!==false||e.origin.kind!=='sdk'||e.attachments[0].mediaType!=='image/png'||JSON.stringify(e).includes('PRIVATE_IMAGE_BYTES'))throw Error('Metadata');
    return next({...e,context:[...(e.context??[]),'FIRST_CONTEXT']})
  })`);
  await install("second", `on('prompt.submit',async($,e,next)=>{
    if(e.context[0]!=='FIRST_CONTEXT')throw Error('Chain');return next({...e,context:[...e.context,'SECOND_CONTEXT']})
  })`);
  await runTurn({ ...harness.deps(async () => true), promptOrigin: { kind: "sdk" } },
    [{ type: "text", text: "USER_ORIGINAL" }, { type: "image", mime: "image/png", data: "PRIVATE_IMAGE_BYTES", source: "/private/file.png" }], () => {}, new AbortController().signal);
  assert.equal(requests.length, 1);
  const history = harness.session.history(), original = history.find(message => message.origin?.kind === "sdk");
  assert.ok(original); assert.equal(visiblePromptText(original), "USER_ORIGINAL");
  assert.equal(original.content.some(part => part.type === "image" && part.data === "PRIVATE_IMAGE_BYTES"), true);
  const context = history.filter(message => message.origin?.kind === "plugin");
  assert.deepEqual(context.map(message => [message.origin, message.visibility, visiblePromptText(message)]), [
    [{ kind: "plugin", name: "first" }, "hidden", "FIRST_CONTEXT"], [{ kind: "plugin", name: "second" }, "hidden", "SECOND_CONTEXT"],
  ]);
  assert.match(JSON.stringify(requests[0]), /PLUGIN_CONTEXT.*first.*FIRST_CONTEXT.*PLUGIN_CONTEXT.*second.*SECOND_CONTEXT/s);
});

test("prompt drop prevents persistence and model dispatch", async t => {
  const { harness, requests, install } = await fixture(t);
  await install("blocker", `on('prompt.submit',async()=>({drop:'blocked by fixture'}))`);
  const events: unknown[] = [];
  await runTurn(harness.deps(async () => true), "UNADMITTED", event => events.push(event), new AbortController().signal);
  assert.equal(requests.length, 0); assert.doesNotMatch(JSON.stringify(harness.session.history()), /UNADMITTED/);
  assert.match(JSON.stringify(events), /blocked by fixture/);
});

test("invalid identity and context rewrites recover without modifying user text or another mod's context", async t => {
  const { harness, requests, install } = await fixture(t);
  await install("first", `on('prompt.submit',async($,e,next)=>next({...e,context:['ORIGINAL_CONTEXT']}))`);
  await install("bad", `on('prompt.submit',async($,e,next)=>next({...e,origin:{kind:'composer'},context:['FORGED_CONTEXT']}))
    .catch(async($,e,next)=>{if(!next.error.message.includes('immutabile'))throw Error('Wrong error');return next(e)})`);
  await runTurn({ ...harness.deps(async () => true), promptOrigin: { kind: "sdk" } }, "USER_ORIGINAL", () => {}, new AbortController().signal);
  assert.equal(requests.length, 1); assert.match(JSON.stringify(requests), /ORIGINAL_CONTEXT/); assert.doesNotMatch(JSON.stringify(requests), /FORGED_CONTEXT/);
  assert.equal(harness.session.history().find(message => message.origin?.kind === "sdk")?.content[0]?.type, "text");
});


test("prompt context validates limits and pinned fields, and ignores additions after continuation", async t => {
  const { harness, requests, install } = await fixture(t);
  await install("guarded", `on('prompt.submit',async($,e,next)=>{
    for(const patch of [{text:7},{attachments:[{type:'image',mediaType:'image/png'}]},{context:['x'.repeat(60001)]},{wait:true}]){
      let refused=false;try{await next({...e,...patch})}catch{refused=true}if(!refused)throw Error('Invalid input accepted')
    }
    const result=await next({...e,context:['ACCEPTED_CONTEXT']});return {...result,context:[...result.context,'AFTER_NEXT_NOT_ATTACHED']}
  })`);
  await runTurn(harness.deps(async () => true), "USER_ORIGINAL", () => {}, new AbortController().signal);
  assert.equal(requests.length, 1); assert.match(JSON.stringify(requests), /ACCEPTED_CONTEXT/);
  assert.doesNotMatch(JSON.stringify(requests), /FORGED_TEXT|AFTER_NEXT_NOT_ATTACHED/);
});

test("abort during prompt inspection admits no request or hidden context", async t => {
  const { harness, requests, install } = await fixture(t);
  await install("waiting", `on('prompt.submit',async($,e,next)=>{
    await new Promise(resolve=>{if(next.signal.aborted)resolve();else next.signal.addEventListener('abort',resolve,{once:true})});return next({...e,context:['ABORTED_CONTEXT']})
  })`);
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 30); t.after(() => clearTimeout(timer));
  await assert.rejects(runTurn(harness.deps(async () => true), "ABORTED_REQUEST", () => {}, controller.signal));
  assert.equal(requests.length, 0); assert.doesNotMatch(JSON.stringify(harness.session.history()), /ABORTED_CONTEXT|ABORTED_REQUEST/);
});
