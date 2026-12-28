import {uiMessageContinuation} from "./mod-ui-message.js";
import {inspectClientModules} from "./mod-client-source.js";
import {agentSpawnContinuation} from "../core/agent-spawn.js";
import {bindModAgentOwner,agentOfferContinuation} from "./mod-agent-types.js";
import {createModAbovePrompt} from "./mod-above-prompt.js";
import { composeModPrompt, promptLifecycleContinuation } from "./mod-prompt-lifecycle.js";
import { registerModEngine, hasModEngine, customModNamespace, prepareModEngine, guardedModApi, setModEngineCohort, type ModTier } from "./mod-engine.js";
import { takeProcessStream, type ProcessStream } from "../tools/mod-process-stream.js";
import { registerProcessStream, dispatchProcessStream } from "./mod-process-stream.js";
import { skillPromptContinuation } from "../skills/skill-prompt.js";
import { pinToolCheckContinuation } from "../core/tool-check.js";
import { promptSubmitContinuation } from "./mod-prompt-submit.js";
import { ModStateRegistry } from "./mod-state.js";
import { modAncestors } from "./mod-ancestors.js";
import { MOD_API_EVENTS, MOD_NATIVE_EVENTS, withModApiEvents } from "./mod-api-events.js";
import { validateModResult } from "./mod-results.js";
import { createModSession } from "./mod-session.js";
import { modPromptUi } from "./mod-prompt-ui.js";
import { inspectPromptRead } from "./mod-prompt-source.js";
import { installModModuleLoader } from "./mod-module-loader.js";
import { nativeRuntime } from "../distribution/native-runtime.js";
import { inspectEnvironmentDeclarations } from "./mod-environment-source.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import { createModUi, LOCAL_MOD_EVENTS } from "./mod-ui.js";
import { createModUiBasics } from "./mod-ui-basics.js";
import { createModSessionExtra } from "./mod-session-extra.js";
import { createModProcessChildren } from "./mod-process-children.js";
import { createVcsCore } from "./mod-vcs.js";
import { createModThemeAudio } from "./mod-theme-audio.js";
import { maxConcurrentSubagents } from "../core/subagent-limit.js";
import { withFinalResult } from "../core/foreground-limit.js";
import { configuredTeamDepth } from "../gobidgroup/granular-kingdom.js";
import { takeChild } from "../tools/mod-process-children.js";
import { CC_TOOL_NAMES } from "../core/mod-tool-names.js";
import { isStreamHandler, trackTurnStepStream, turnStepStreamHandler } from "../core/mod-turn-step-stream.js";
import { matchesMod, matchesModValue } from "./mod-matcher.js";
import { resolveModUiElements } from "./mod-ui-tree.js";
import { writeFileSync, mkdirSync } from "node:fs";
import { createModClock } from "./mod-clock.js";
import { tmpdir } from "node:os";
import { copyPluginDirectory } from "./files.js";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { join, relative } from "node:path";
import type { ExtensionApi, EventName, EventOutcome, ExtensionContext } from "../extensions/types.js";
import { hookToolContext } from "../hooks/tool-context.js";
import { invokeToolCall } from "../core/tool-executor.js";
import { bindClassicMod, MOD_CLASSIC_HOOKS } from "./mod-classic.js";
import { plainAnswer } from "./mod-plain-answer.js";
import { createModStore } from "./mod-store.js";
import type { PluginDescriptor } from "./manifest.js";

type Data = Record<string, unknown>;
const CLASSIC_MS = 30_000;
const invocationSignal = new AsyncLocalStorage<{ signal: AbortSignal; active: boolean; frames: ReadonlySet<string> }>();
async function inInvocation<T>(signal: AbortSignal, frame: string, fn: () => T | Promise<T>): Promise<T> {
  const parent = invocationSignal.getStore();
  const invocation = { signal, active: true, frames: new Set([...(parent?.active ? parent.frames : []), frame]) };
  try { return await invocationSignal.run(invocation, fn); } finally { invocation.active = false; }
}
type Next = ((event: Data) => Promise<unknown>) & { signal: AbortSignal; origin: { plugin: string; tier: string }; budget: { ms: number; readonly remainingMs: number }; error?: Data; called?: boolean };
type Handler = ($: Data, event: Data, next: Next) => unknown | Promise<unknown>;
interface Registration { event: string; matcher: Data; handler: Handler; catcher?: Handler }
const aliases: Readonly<Record<string, string>> = CC_TOOL_NAMES;
const events: Record<string, EventName> = { "tool.call": "tool_call", "prompt.submit": "before_agent_start", "turn.start": "turn_start", "turn.complete": "turn_end", "session.start": "session_start", "session.end": "session_shutdown" };
const sharedLifecycle = new Set(["session.start", "session.end", "turn.start", "turn.complete", "prompt.submit"]);
export const MOD_CLASSIC_EVENTS: readonly string[] = Object.keys(events);
function freeze<T>(value: T): T { if (value && typeof value === "object" && !Object.isFrozen(value)) { Object.freeze(value); for (const child of Object.values(value)) freeze(child); } return value; }
function unsupported(name: string): never { throw new Error(`Mod API non supportata da Talos: ${name}`); }
export async function loadPluginMods(plugin: PluginDescriptor, api: ExtensionApi, options: Record<string, string>, dataDirectory: string,
  context: () => Data, lifetime: AbortSignal, stateRegistry = new ModStateRegistry(), tier: ModTier = "user", cohort:readonly string[]=[plugin.name]): Promise<void> {
  const bundleLifetime=new AbortController();api.onDispose?.(()=>bundleLifetime.abort());
  lifetime=AbortSignal.any([lifetime,bundleLifetime.signal]);
  lifetime.throwIfAborted();
  if(api.middleware)bindModAgentOwner(api.middleware.registry,plugin.name,lifetime);
  if(api.middleware)setModEngineCohort(api.middleware.registry,cohort);
  const registrations: Registration[] = [];
  let accepting = true;
  const customTools = new Set<string>();
  let streamContext:ExtensionContext|undefined;
  const on = (event: string, matcher: Data | Handler, callback?: Handler) => {
    if (!accepting) throw new Error("Gli hook si registrano soltanto durante register");
    if (!events[event] && !LOCAL_MOD_EVENTS.includes(event) && !MOD_API_EVENTS.includes(event) && !MOD_NATIVE_EVENTS.includes(event) && !MOD_CLASSIC_HOOKS.includes(event) && event !== "process.spawn" && event !== "engine.create" && !((hasModEngine(api.middleware?.registry)||registrations.some(r=>r.event==="engine.create")) && /^[a-zA-Z]\w*\.\w+$/.test(event) && !["fs","process","prompt","model","ui","session","tool","env","http","store","clock","agent","config","settings","command","mcp"].includes(event.split(".")[0]!))) unsupported(`evento ${event}`);
    const registration: Registration = { event, matcher: typeof matcher === "function" ? {} : matcher, handler: typeof matcher === "function" ? matcher : callback! };
    if (typeof registration.handler !== "function") throw new Error("Handler mod mancante");
    registrations.push(registration); return { catch: (handler: Handler) => {
      if (!accepting || registration.catcher || typeof handler !== "function") throw new Error("catch deve essere registrato una sola volta durante register");
      registration.catcher = handler;
    } };
  };
  let cache: string | undefined;
  let consumeEnvironmentRead: ((ticket: string) => string | undefined) | undefined;
  let mayReadPrompt = false;
  let releaseCache = () => {};
  let releaseLoader = () => {};
  if (plugin.modules?.length) {
    cache = mkdtempSync(join(tmpdir(), "talos-mod-"));
    try { copyPluginDirectory(plugin.root, cache, [], false); } catch (error) { rmSync(cache, { recursive: true, force: true }); throw error; }
    const path = cache;
    releaseCache = () => { lifetime.removeEventListener("abort", releaseCache); releaseLoader(); rmSync(path, { recursive: true, force: true }); };
    lifetime.addEventListener("abort", releaseCache, { once: true });
    const shim = join(cache, "node_modules/claude-code"); mkdirSync(shim, { recursive: true, mode: 0o700 });
    const helper = new URL(import.meta.url.endsWith(".ts") ? "./mod-state-helpers.ts" : "./mod-state-helpers.js", import.meta.url).href;
    writeFileSync(join(shim, "package.json"), JSON.stringify({ name: "claude-code", type: "module", exports: { ".": "./index.js", "./jsx-runtime": "./jsx-runtime.js", "./jsx-dev-runtime": "./jsx-runtime.js" } }), { mode: 0o600 });
    writeFileSync(join(shim, "index.js"), nativeRuntime()?.resources["mod-state-helpers"] ?? `export { atom, derive, read, update, memberOf } from ${JSON.stringify(helper)};`, { mode: 0o600 });
    const tree = new URL(import.meta.url.endsWith(".ts") ? "./mod-ui-tree.ts" : "./mod-ui-tree.js", import.meta.url).href;
    writeFileSync(join(shim, "jsx-runtime.js"), nativeRuntime()?.resources["mod-ui-tree"] ?? `export { jsx, jsxs, jsxDEV, Fragment } from ${JSON.stringify(tree)};`, { mode: 0o600 });
    releaseLoader = installModModuleLoader(cache);
  }
  let clientModules:ReadonlyMap<string,string>=new Map();
  try {
  clientModules=plugin.modules?.length?inspectClientModules(cache??plugin.root):new Map();
  const declarations = plugin.modules?.length ? inspectEnvironmentDeclarations(cache ?? plugin.root) : { get: [], set: [] };
  mayReadPrompt = Boolean(plugin.modules?.length && inspectPromptRead(cache ?? plugin.root));
  consumeEnvironmentRead = api.registerEnvironmentAccess?.(plugin.name, declarations, lifetime);
  api.registerHttpAuthorizationOwner?.(plugin.name, lifetime);
  for (const file of plugin.modules ?? []) {
    if (readFileSync(file).length > 512000) throw new Error("Modulo mod troppo grande");
    const module = await import(pathToFileURL(cache ? join(cache, relative(plugin.root, file)) : file).href + "?talos=" + randomUUID()) as { register?: (registerHook: typeof on, options: Data) => unknown };
    lifetime.throwIfAborted();
    if (typeof module.register !== "function") throw new Error("Il modulo mod deve esportare register(on, options)");
    await module.register(on, freeze({ ...options }));
    lifetime.throwIfAborted();
  }
  } catch (error) { releaseCache(); throw error; }
  finally { accepting = false; }
  const contextFor = (extensionContext?: ExtensionContext) => {
    const caller = hookToolContext.getStore(), invocation = invocationSignal.getStore();
    if (invocation?.active) return caller ?? extensionContext?.createToolContext?.(lifetime);
    if (caller?.extensionContextFactory) return invocation ? caller.extensionContextFactory(lifetime) : caller;
    return extensionContext?.createToolContext?.(lifetime) ?? caller;
  };
  const perform = async (name: string, input: Data, extensionContext?: ExtensionContext,requestSignal?:AbortSignal) => {
    lifetime.throwIfAborted();
    const ctx = contextFor(extensionContext); if (!ctx) throw new Error("La mod richiede un contesto tool attivo per questa operazione");
    const invocation = invocationSignal.getStore();
    const signal = AbortSignal.any([lifetime, ctx.signal, ...(invocation?.active ? [invocation.signal] : []),...(requestSignal?[requestSignal]:[])]);
    let retainedSignal = signal, retainedContext = ctx;
    if (name === "command_run" && input.defer === true) {
      const owner = ctx.extensionContextFactory?.(lifetime) ?? extensionContext?.createToolContext?.(lifetime);
      if (!owner || owner.sessionId !== ctx.sessionId || ctx.commandClient && owner.commandClient !== ctx.commandClient)
        throw new Error("command.run differito richiede il contesto persistente della stessa conversazione");
      retainedSignal = AbortSignal.any([lifetime, owner.signal]);
      retainedContext = { ...owner, extensionContextFactory: owner.extensionContextFactory ?? (bound => ({ ...owner, signal: AbortSignal.any([bound, owner.signal]) })) };
    }
    const execute = () => invokeToolCall({ type: "tool_call", name, input, id: "mod-" + randomUUID() }, { ...retainedContext, signal, retainedSignal });
    const result = await (ctx.tools?.middleware ? ctx.tools.middleware.withOrigin({ plugin: plugin.name, tier }, execute) : execute());
    return result;
  };
  const call = async (name: string, input: Data, ctx?: ExtensionContext) => { const result = await perform(name, input, ctx); if (result.isError) throw new Error(result.output); return result.output; };
  const strict = (name: string, methods: Data) => new Proxy(methods, { get: (target, key) => typeof key === "symbol" || key in target ? target[key as string] : () => unsupported(name + "." + String(key)) });
  const stateSession = () => String(hookToolContext.getStore()?.sessionId ?? context()["session_id"] ?? "session");
  const state = stateRegistry.access(stateSession, plugin.name, lifetime);
  api.on("session_start", payload => { if (["new", "clear", "resume", "fork"].includes(String(payload.reason))) stateRegistry.reset(stateSession(), plugin.name); });
  api.on("session_shutdown", () => stateRegistry.reset(stateSession(), plugin.name));
  const stateFile = join(dataDirectory, "mod-store.json");
  const store = createModStore(stateFile);
  const clock = createModClock(lifetime, error => console.error(`[mod ${plugin.name}] timer: ${String(error)}`));
  const local = async (event: string, input: Data, ctx: ExtensionContext, core?: (event: Data) => Promise<unknown>): Promise<unknown> => {
    if (api.middleware) {
      const invocation = invocationSignal.getStore();
      const toolContext = contextFor(ctx);
      const signal = AbortSignal.any([lifetime, ...(ctx.signal ? [ctx.signal] : []), ...(toolContext ? [toolContext.signal] : []), ...(invocation?.active ? [invocation.signal] : [])]);
      const dispatch = () => api.middleware!.dispatch(event, input, async (value, bound) => {
        bound.throwIfAborted(); return inInvocation(bound, plugin.name + ":" + event + ":core", () => event === "ui.resolve" ? resolveModUiElements(value) : core ? core(value) : null);
      }, { signal, validateResult: value => validateModResult(event, input, value), origin: { plugin: plugin.name, tier }, ...(MOD_API_EVENTS.includes(event) ? { reentryPlugin: plugin.name } : {}), ...(["tool.call","ui.message"].includes(event) ? { owner: plugin.name } : {}), ...(event === "ui.message" ? { onlyPlugin: plugin.name, origin: {plugin:"client",tier:"core" as const} } : {}) });
      return toolContext ? hookToolContext.run({ ...toolContext, signal }, dispatch) : dispatch();
    }
    const prior = invocationSignal.getStore();
    if (prior?.active && prior.frames.has(plugin.name + ":" + event)) throw new Error("Re-entry mod non consentito: " + event);
    const handlers = registrations.filter(registration => registration.event === event), controller = new AbortController();
    const signal = AbortSignal.any([lifetime, controller.signal,...(ctx.signal?[ctx.signal]:[])]); let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const dispatch = async (index: number, value: Data): Promise<unknown> => {
      signal.throwIfAborted(); const registration = handlers[index]; if (!registration) return event === "ui.resolve" ? resolveModUiElements(value) : core ? core(value) : null;
      if (!matchesMod(registration.matcher, value)) return dispatch(index + 1, value);
      let called = false;
      const next = Object.assign(async (nextInput: Data) => { if (called) throw new Error("next() chiamato due volte"); called = true; return dispatch(index + 1, nextInput); },
        { signal, origin: { plugin: event === "ui.message" ? "client" : "engine", tier: "core" }, budget: { ms: 10000, get remainingMs() { return Math.max(0, 10000 - Date.now() + started); } } }) as Next;
      try { return await inInvocation(signal, plugin.name + ":" + event, async () => registration.handler(await eventApi(ctx), freeze(structuredClone(value)), event === "ui.message" ? uiMessageContinuation(value,next) : next)); }
      catch (error) { if (!registration.catcher) throw error; next.error = { kind: "throw", message: String(error) }; return inInvocation(signal, plugin.name + ":" + event, async () => registration.catcher!(await eventApi(ctx), freeze(structuredClone(value)), event === "ui.message" ? uiMessageContinuation(value,next) : next)); }
    };
    try { return await Promise.race([dispatch(0, input), new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error("Timeout UI mod")); }, 10000); })]); }
    finally { if (timer) clearTimeout(timer); controller.abort(); }
  };
  const modUi = createModUi({ clientRoot:cache??plugin.root,clientModules,plugin: plugin.name, api, lifetime, registry: stateRegistry, session: stateSession, invoke: local,
    readImage:async(path,ctx,signal)=>{
      const result=await perform('read_file',{path,structured:true,as:'bytes'},ctx,signal);
      signal.throwIfAborted();
      if(result.isError||typeof result.structuredContent?.base64!=='string')throw Error(result.output);
      return result.structuredContent.base64;
    }});
  if(registrations.some(registration=>registration.event==="ui.render"&&(!registration.matcher.component||matchesModValue(registration.matcher.component,"AbovePrompt")))){
    const above=createModAbovePrompt({plugin:plugin.name,api,lifetime,state:stateRegistry,setElements:modUi.setElements,invoke:local});
    api.on("session_start",(_payload,ctx)=>{above.ensure(ctx);});
    const current=api.currentContext?.();if(current)above.ensure(current);
  }
  const uiBasics = new WeakMap<object, ReturnType<typeof createModUiBasics>>();
  const uiBasicsFor = (ctx: ExtensionContext) => {
    const known = uiBasics.get(ctx.ui); if (known) return known;
    const created = createModUiBasics(plugin.name, ctx.ui, lifetime, ctx.mode === "tui" ? "terminal" : null); uiBasics.set(ctx.ui, created); return created;
  };
  const makeApi = (ctx: ExtensionContext, raw = false): Data => {
    streamContext=ctx;
    const caller = hookToolContext.getStore();
    if (caller?.extensionContextFactory) ctx = { ...ctx, cwd: caller.cwd, createToolContext: caller.extensionContextFactory };
    const commandSessionId = contextFor(ctx)?.sessionId;
    const invoke = (name: string, input: Data) => call(name, input, ctx);
    const base = withModApiEvents({
    plugin: { name: plugin.name, root: plugin.root },
    state: strict("state", state as unknown as Data),
    tool: strict("tool", { check: async (value: Data) => JSON.parse(await invoke("tool_check", value)), call: (value: Data) => invoke(String(value["tool"] ?? value["name"]), value["input"] as Data ?? {}), list: () => (hookToolContext.getStore() ?? ctx.createToolContext?.(lifetime))?.tools?.catalog() ?? [],
      register: (definition: Data) => {
        if (typeof definition.name !== "string" || !/^[\w-]{1,100}$/.test(definition.name) || definition.execute !== undefined && typeof definition.execute !== "function") throw new Error("Definizione tool mod non valida");
        if (definition.isDeferred !== undefined && typeof definition.isDeferred !== "boolean") throw new Error("isDeferred deve essere booleano");
        const name = `mcp__${plugin.name}__${definition.name}`;
        customTools.add(name);
        api.registerTool({ name, description: String(definition.description ?? ""), _meta: { "talos.modTool": true, "talos.modOwner": plugin.name, ...(definition.isDeferred !== undefined ? { "talos.isDeferred": definition.isDeferred } : {}) }, schema: definition.inputSchema as Data ?? { type: "object" }, handler: async (input, toolContext) => {
          if (!await toolContext.confirm(name, JSON.stringify(input), toolContext.signal)) return { isError: true, output: "Tool mod non autorizzato" };
          toolContext.signal.throwIfAborted();
          const output = typeof definition.execute === "function" ? await definition.execute(input) : await local("tool.call", { ...input, tool: name, input }, ctx) as Data | undefined;
          if (typeof definition.execute !== "function" && (!output || typeof output !== "object" || !("result" in output))) throw new Error("Il tool mod deve restituire result");
          const result = typeof definition.execute === "function" ? output : (output as Data).result;
          return typeof result === "string" ? result : JSON.stringify(result);
        } });
      } }),
    fs: strict("fs", { read: async (value: string | Data, options: Data = {}) => {
      if (Object.keys(options).some(key => key !== "as") || options.as !== undefined && !["text", "bytes"].includes(String(options.as))) throw new Error("Opzioni fs.read non valide");
      const result = await perform("read_file", { path: typeof value === "string" ? value : value.path, structured: true, ...options }, ctx);
      if (result.isError || !result.structuredContent) throw new Error(result.output);
      return options.as === "bytes" ? { base64: result.structuredContent.base64 } : result.structuredContent.text;
    },
      write: async (value: Data | string, text?: string, condition?: Data) => {
        if (condition !== undefined) throw new Error("fs.write condizionale (ifVersion) non supportato in Talos");
        await invoke("write_file", { path: typeof value === "string" ? value : value.path, content: typeof value === "string" ? text : value.content }); },
      remove: async (path: string, condition?: Data) => {
        if (condition !== undefined) throw new Error("fs.remove condizionale (ifVersion) non supportato in Talos");
        await invoke("file_change", { action: "remove", path }); },
      rename: async (from: string, to: string) => { await invoke("file_change", { action: "rename", path: from, to }); },
      copy: async (from: string, to: string) => { await invoke("file_change", { action: "copy", path: from, to }); },
      list: async (value: string) => {
        const result = await perform("list_dir", { path: value, structured: true }, ctx);
        if (result.isError || !result.structuredContent) throw new Error(result.output);
        return result.structuredContent.entries;
      },
      exists: async (value: string) => (JSON.parse(await invoke("file_stat", { path: value })) as Data).exists,
      ancestors: (request: Data) => {
        const active = hookToolContext.getStore() ?? ctx.createToolContext?.(lifetime);
        return modAncestors(request, { cwd: active?.cwd ?? ctx.cwd, roots: active?.currentFsRoots?.() ?? active?.fsRoots,
          stat: async path => JSON.parse(await invoke("file_stat", { path, resolve: true })),
          read: async path => { const result = await perform("read_file", { path, structured: true }, ctx);
            if (result.isError || typeof result.structuredContent?.text !== "string") throw new Error(result.output);
            return result.structuredContent.text;
          } });
      },
      stat: async (value: string, options: Data = {}) => {
        if (Object.keys(options).some(key => key !== "resolve") || options.resolve !== undefined && typeof options.resolve !== "boolean") throw new Error("Opzioni fs.stat non valide");
        const result = JSON.parse(await invoke("file_stat", { path: value, ...options })) as Data;
        if (result.exists !== true) throw new Error("ENOENT: percorso non trovato");
        return result;
      } }),
    model: strict("model", { complete: async (value: Data) => JSON.parse(await invoke("model_complete", { ...value, paginate: false, max_tokens: value.maxTokens ?? value.max_tokens, timeout_ms: value.timeoutMs ?? value.timeout_ms })) as unknown,
      stream: (value: Data) => {
        let settle!: (result: unknown) => void, fail!: (error: unknown) => void;
        const result = new Promise<unknown>((resolve, reject) => { settle = resolve; fail = reject; }); result.catch(() => {});
        const stream = (async function* () {
          try {
            const answer = await (base.model as { complete(request: Data): Promise<Data> }).complete(value);
            if (typeof answer?.text === "string" && answer.text) yield { text: answer.text };
            settle(answer); return answer;
          } catch (error) { fail(error); throw error; }
        })();
        return Object.assign(stream, { result });
      },
      classify: async (text: string, labels: readonly string[], options: Data = {}) => { const result = JSON.parse(await invoke("model_classify", { text, labels, options })) as { label?: string }; return result.label; },
      fork: async (value: Data) => JSON.parse(await invoke("model_complete", { ...value, fork: true, paginate: false, max_tokens: value.maxTokens ?? value.max_tokens, timeout_ms: value.timeoutMs ?? value.timeout_ms })) as unknown }),
    mcp: strict("mcp", { connect: (server: string) => { if (!Object.hasOwn(plugin.mcp, server)) throw new Error("Server non dichiarato dal plugin"); return invoke("mcp_manage", { name: `plugin.${plugin.name}.${server}`, action: "connect" }); },
      call: (value: Data | string, tool?: string, args?: Data) => {
        const server = typeof value === "string" ? value : String(value.server), name = typeof value === "string" ? tool : String(value.tool);
        if (!Object.hasOwn(plugin.mcp, server)) throw new Error("Server non dichiarato dal plugin");
        if (typeof name !== "string" || !name.trim()) throw new Error("Nome strumento MCP non valido");
        return invoke(`mcp__plugin.${plugin.name}.${server}__${name}`, typeof value === "string" ? args ?? {} : value.input as Data ?? {});
      } }),
    process: strict("process", { ...createModProcessChildren(async request => {
      const current=contextFor(ctx);if(!current?.sessionId)throw new Error("Processo figlio senza sessione");
      const owner=current.extensionContextFactory?.(lifetime)??current;
      const childSignal=AbortSignal.any([lifetime,owner.signal]);
      const registry=owner.tools?.middleware??api.middleware?.registry;if(!registry)throw new Error("Middleware processo non disponibile");
      const result=await registry.withOrigin({plugin:plugin.name,tier},()=>invokeToolCall({type:"tool_call",id:"mod-process-open-"+randomUUID(),name:"process_open",input:{...request,timeoutMs:request.timeoutMs??0}},{...owner,signal:childSignal,retainedSignal:childSignal}));
      if(result.isError)throw new Error(result.output);
      return takeChild(JSON.parse(result.output).ticket,owner.sessionId!);
    },lifetime),
    hookEnv: async () => {
      const cwd = contextFor(ctx)?.cwd ?? ctx.cwd;
      return { CLAUDE_PROJECT_DIR: cwd, TALOS_PROJECT_DIR: cwd, CLAUDE_PLUGIN_ROOT: plugin.root, PLUGIN_ROOT: plugin.root, CLAUDE_PLUGIN_DATA: dataDirectory, PLUGIN_DATA: dataDirectory,
        ...Object.fromEntries(Object.entries(options).map(([key, value]) => ["CLAUDE_PLUGIN_OPTION_" + key.toUpperCase(), value])) };
    },
    spawn: (request: Data) => {
      const current=contextFor(ctx);if(!current?.sessionId)throw new Error("Stream processo senza sessione");
      const owner=current.extensionContextFactory?.(lifetime)??current;
      const signal=AbortSignal.any([lifetime,owner.signal]);
      const registry=owner.tools?.middleware??api.middleware?.registry;if(!registry)throw new Error("Middleware processo non disponibile");
      const stream=dispatchProcessStream(registry,request,signal,(value,processSignal)=>(async function*():ProcessStream{
        if(!value||typeof value!=="object"||Object.keys(value).some(key=>!["argv","cwd","env","input","stdin","timeoutMs"].includes(key)))throw new Error("Richiesta process.spawn non valida");
        const result=await registry.withOrigin({plugin:plugin.name,tier},()=>invokeToolCall({type:"tool_call",id:"mod-process-stream-"+randomUUID(),name:"process_spawn",input:{...value,stdin:value.input??value.stdin}}, {...owner,signal:processSignal,retainedSignal:processSignal}));
        if(result.isError)throw new Error(result.output);
        const stream=takeProcessStream(JSON.parse(result.output).ticket,owner.sessionId!);
        try{while(true){const step=await stream.next();if(step.done)return step.value;yield step.value;}}finally{await stream.return({code:null,signal:"SIGTERM"});}
      })());
      return {next:(value:unknown)=>hookToolContext.run({...owner,signal},()=>stream.next(value)),return:(value:import("../tools/mod-process-stream.js").ProcessExit)=>hookToolContext.run({...owner,signal},()=>stream.return(value)),throw:(error:unknown)=>hookToolContext.run({...owner,signal},()=>stream.throw(error)),[Symbol.asyncIterator](){return this;}};
    }, run: async (value: Data | readonly string[] | string, options: Data = {}) => {
      if (Object.keys(options).some(key => !["cwd", "env", "stdin", "timeoutMs"].includes(key)) || options.timeoutMs !== undefined && (!Number.isFinite(options.timeoutMs) || Number(options.timeoutMs) < 1 || Number(options.timeoutMs) > 600000)) throw new Error("Opzioni process.run non supportate o non valide");
      if (Array.isArray(value)) {
        const result = await perform("process_run", { argv: value, ...options }, ctx);
        if (result.isError || !result.structuredContent) throw new Error(result.output);
        return result.structuredContent;
      }
      if (Object.keys(options).some(key => key !== "timeoutMs")) throw new Error("cwd/env/stdin richiedono process.run con argv");
      const windows = process.platform === "win32";
      const command = typeof value === "string" ? value : (value as Data).command;
      if (typeof command !== "string" || !command.trim()) throw new Error("process.run richiede argv o command");
      const result = await withFinalResult(() => perform("bash", { command, structured: true, background: false, shell: windows ? "powershell" : "sh", ...(options.timeoutMs !== undefined ? { timeout_seconds: Number(options.timeoutMs) / 1000 } : {}) }, ctx));
      if (!result.structuredContent) throw new Error(result.output);
      return result.structuredContent;
    } }),
    http: strict("http", { fetch: async (value: Data | string, options: Data = {}) => {
      if (Object.keys(options).some(key => !["method", "headers", "body", "timeoutMs", "auth", "socketPath"].includes(key))) throw new Error("Opzioni http.fetch non supportate");
      const result = await perform("web_fetch", { url: typeof value === "string" ? value : value.url, structured: true,
        ...options, ...(options.timeoutMs !== undefined ? { timeout_ms: options.timeoutMs } : {}) }, ctx);
      if (!result.structuredContent) throw new Error(result.output); return result.structuredContent;
    }, stream: (value: Data | string, init: Data = {}, streamOptions: Data = {}) => {
      if (Object.keys(init).some(key => !["method", "headers", "body", "timeoutMs", "auth", "socketPath"].includes(key))) throw new Error("Opzioni http.stream non supportate");
      if (Object.keys(streamOptions).some(key => !["as", "signal"].includes(key)) || streamOptions.as !== undefined && !["text", "bytes"].includes(String(streamOptions.as))) throw new Error("Opzioni di stream non valide");
      return (async function* () {
        const result = await perform("web_fetch", { url: typeof value === "string" ? value : value.url, structured: true, ...init,
          ...(init.timeoutMs !== undefined ? { timeout_ms: init.timeoutMs } : {}) }, ctx, streamOptions.signal as AbortSignal | undefined);
        if (!result.structuredContent) throw new Error(result.output);
        const { text: body, ...response } = result.structuredContent as Data & { text?: string };
        const content = typeof body === "string" ? body : "";
        for (let index = 0; index < content.length; index += 8192) {
          const piece = content.slice(index, index + 8192);
          yield streamOptions.as === "bytes" ? { base64: Buffer.from(piece, "utf8").toString("base64") } : { text: piece };
        }
        return response;
      })();
    } }),
    vcs: strict("vcs", Object.fromEntries((["detect", "diff", "isolate", "list", "status", "release"] as const).map(op => [op, async (input: Data = {}) =>
      local("vcs." + op, input, ctx, final => createVcsCore({ cwd: () => contextFor(ctx)?.cwd ?? ctx.cwd, signal: lifetime,
        allowRead: async path => { const found = JSON.parse(await invoke("file_stat", { path, resolve: true })) as Data; if (found.exists !== true) throw new Error("ENOENT: " + path); return String(found.realPath ?? path); },
        runMutating: async (cwd, argv) => { const run = await perform("process_run", { argv, cwd }, ctx); if (!run.structuredContent) throw new Error(run.output); return run.structuredContent as { exitCode: number; stdout: string; stderr: string }; } })[op](final))]))),
    wasm: strict("wasm", { compile: async (source: string | ArrayBuffer | ArrayBufferView) => {
      if (typeof source === "string") {
        const read = await perform("read_file", { path: source, structured: true, as: "bytes" }, ctx);
        if (read.isError || typeof read.structuredContent?.base64 !== "string") throw new Error(read.output);
        return WebAssembly.compile(Buffer.from(read.structuredContent.base64 as string, "base64"));
      }
      if (source instanceof ArrayBuffer) return WebAssembly.compile(source);
      if (ArrayBuffer.isView(source)) return WebAssembly.compile(new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice());
      throw new Error("wasm.compile richiede un percorso o dei byte");
    } }),
    agent: strict("agent", { call: async (value: Data) => {
      if (!value || typeof value !== "object" || typeof value.tool !== "string" || !value.input || typeof value.input !== "object" || Array.isArray(value.input)) throw new Error("agent.call richiede tool e input");
      const name = Object.entries(CC_TOOL_NAMES).find(([, alias]) => alias === value.tool)?.[0] ?? value.tool;
      const result = await perform(name, value.input as Data, ctx);
      return { result: result.structuredContent ?? result.output, text: result.output, ...(result.isError ? { isError: true } : {}) };
    }, limits: async () => ({ concurrent: maxConcurrentSubagents(contextFor(ctx)?.env ?? process.env), depth: configuredTeamDepth(contextFor(ctx)?.env ?? process.env), isBackgroundEnabled: true }),
      register:async(spec:Data)=>{const result=JSON.parse(await invoke("agent_register",{spec}));if(result.deny)throw new Error(result.deny);return result;}, spawn:async(value:Data)=>JSON.parse(await invoke("mod_agent_spawn",value)), list:async()=>JSON.parse(await invoke("mod_agent_list",{})) }),
    command: strict("command", { ...modUi.command, run: async (input: Data) => {
      const invocation = invocationSignal.getStore();
      if (invocation?.active && invocation.frames.size && input.defer !== true) throw new Error("command.run non può attendere dentro un hook attivo; accoda il comando da un callback indipendente");
      if (commandSessionId && contextFor(ctx)?.sessionId !== commandSessionId) throw new Error("La conversazione del comando non è più attiva");
      return JSON.parse(await invoke("command_run", input));
    } }),
    config: strict("config", {
      list: () => { if (!ctx.configuration) throw new Error("Registro impostazioni non disponibile nell’host"); return ctx.configuration.list(lifetime); },
      set: async (input: Data) => JSON.parse(await invoke("configuration_set", input)),
    }),
    settings: strict("settings", { read: async (input: Data = {}) => JSON.parse(await invoke("settings_read", input)) }),
    env: strict("env", {
      get: async (name: string) => {
        if (!consumeEnvironmentRead) throw new Error("Accesso ambiente non disponibile nell’host");
        const result = JSON.parse(await invoke("environment_get", { name })) as { ticket: string }; return consumeEnvironmentRead(result.ticket);
      },
      set: async (name: string, value: string | undefined) => { await invoke("environment_set", { name, ...(value !== undefined ? { value } : {}) }); },
    }),
    ui: strict("ui", { ...modUi.forContext(ctx), ...uiBasicsFor(ctx) }),
    session: strict("session", { append: async (value: Data) => JSON.parse(await invoke("session_append", value)), ...createModSession(ctx, () => hookToolContext.getStore() ?? ctx.createToolContext?.(lifetime), stateSession, async options=>{
      const plain=createModSession(ctx,()=>contextFor(ctx),stateSession).usage({breakdown:"summary",...(options.columns!==undefined?{columns:options.columns}:{})});
      const result=JSON.parse(await invoke("session_count",{...(options.columns!==undefined?{columns:options.columns}:{})}));
      if(!plain||typeof plain!=="object"||!("context" in plain))throw new Error("Riepilogo della sessione non disponibile");
      return {...plain,context:{...plain.context,breakdown:{...result.breakdown,apiUsage:plain.context.breakdown?.apiUsage??null}}};
    }), authorize: async () => JSON.parse(await invoke("session_authorize", {})),
      ...createModSessionExtra({ plugin: plugin.name, api, ctx, current: () => hookToolContext.getStore() ?? ctx.createToolContext?.(lifetime), sessionId: stateSession, invoke, lifetime }) }),
    turn: strict("turn", { abort: async (input: Data = {}) => {
      if (Object.keys(input).some(key => key !== "turnId") || input.turnId !== undefined && typeof input.turnId !== "string") throw new Error("Argomenti turn.abort non validi");
      if (!ctx.abortTurn) throw new Error("Interruzione del turno non disponibile nell'host");
      ctx.abortTurn("session");
    } }),
    prompt: strict("prompt", { compose:async (facts:Data={})=>{
      if(Object.keys(facts).some(key=>!["model","promptModel","surfaces","tools"].includes(key)))throw new Error("Fatti prompt.compose non validi");
      if(facts.model!==undefined&&typeof facts.model!=="string"||facts.promptModel!==undefined&&typeof facts.promptModel!=="string"||facts.surfaces!==undefined&&(!Array.isArray(facts.surfaces)||facts.surfaces.some(s=>typeof s!=="string"))||facts.tools!==undefined&&!Array.isArray(facts.tools))throw new Error("Fatti prompt.compose non validi");
      const current=contextFor(ctx),registry=current?.tools?.middleware??api.middleware?.registry;if(!registry)throw new Error("Composizione prompt non disponibile");
      const composed=await composeModPrompt(registry,{model:String(facts.model??current?.modelContext?.model??"unknown"),promptModel:typeof facts.promptModel==="string"?facts.promptModel:undefined,system:current?.modelContext?.system??ctx.getSystemPrompt?.()??"",surfaces:facts.surfaces as readonly string[]??(ctx.mode==="tui"?["terminal"]:[]),tools:facts.tools as readonly unknown[]??current?.tools?.defs?.()??[]},lifetime,current);
      return {sections:composed.sections};
    }, ...modPromptUi(plugin.name, ctx, () => contextFor(ctx), lifetime, (event, input, core) => local(event, input, ctx, core), () => mayReadPrompt), submit: async (value: Data) => {
      if (invocationSignal.getStore()?.active) throw new Error("prompt.submit non può essere atteso da un hook attivo");
      if (contextFor(ctx)?.sessionId !== commandSessionId) throw new Error("La conversazione del prompt è cambiata");
      return JSON.parse(await invoke("prompt_submit", value));
    } }),
    store: strict("store", store),
    clock: strict("clock", clock),
    ...(() => { const themeAudio = createModThemeAudio({ ctx, pluginRoot: plugin.root, env: () => contextFor(ctx)?.env ?? process.env, lifetime,
      run: async (argv, signal) => { const result = await perform("process_run", { argv: [...argv], timeoutMs: 600000 }, ctx, signal);
        if (!result.structuredContent) throw new Error(result.output); return result.structuredContent as { exitCode: number; stderr: string }; } });
      return { theme: strict("theme", themeAudio.theme), audio: strict("audio", themeAudio.audio) }; })(),
  }, async (event, input, core) => {
    try {
    let storeValue: unknown, storeRead = false;
    const result = await local(event, input, ctx, async final => {
      const value = await core(final);
      if (event === "store.get") { storeValue = structuredClone(value); storeRead = true; }
      return value;
    });
    if (event === "prompt.read") {
      const caller = contextFor(ctx);
      if (!mayReadPrompt || lifetime.aborted || caller?.signal.aborted || caller?.sessionId !== commandSessionId
        || ctx.promptBox?.sessionId() !== commandSessionId || result && typeof result === "object" && (Object.hasOwn(result, "deny") || Object.hasOwn(result, "drop"))) return { text: "", cursor: 0 };
    }
    const storedData = event === "store.get" && storeRead && isDeepStrictEqual(result, storeValue);
    if (!storedData && result && typeof result === "object" && (Object.hasOwn(result, "deny") || Object.hasOwn(result, "drop"))) throw new Error(String((result as Data).deny ?? (result as Data).drop));
    return result;
    } catch (error) { if (event === "prompt.read") return { text: "", cursor: 0 }; throw error; }
  });
    const exposed=!raw&&api.middleware?guardedModApi(api.middleware.registry,base,lifetime):base;
    return new Proxy(exposed, {get:(target,name)=>typeof name === "symbol" || name in target ? target[name as keyof typeof target]
      : api.middleware && hasModEngine(api.middleware.registry) ? customModNamespace(api.middleware.registry,String(name),ctx,()=>base,lifetime) : strict(String(name),{})});
  };
  const eventApi=async(ctx:ExtensionContext):Promise<Data>=>{
    if(api.middleware)await prepareModEngine(api.middleware.registry,ctx,()=>makeApi(ctx,true),lifetime);
    return makeApi(ctx);
  };
  if(api.middleware)for(const registration of registrations)if(registration.event==="engine.create"){
    registerModEngine(api.middleware.registry,{plugin:plugin.name,tier,signal:lifetime,build:async(base,ctx,plugins)=>{
      let called=false,recovering=false;
      const next=Object.assign(async()=>{if(called&&!recovering)throw new Error('next() chiamato due volte');called=true;return base;},{signal:lifetime,origin:{plugin:"engine",tier:"core"},budget:{ms:Infinity,remainingMs:Infinity},is:(event:string)=>event==='engine.create'}) as Next;
      try{return await inInvocation(lifetime,plugin.name+":engine.create",()=>registration.handler(Object.freeze({}),freeze({plugins}),next)) as Data;}
      catch(error){if(!registration.catcher)throw error;recovering=true;next.error={kind:'throw',message:String(error)};next.called=called;return await registration.catcher(Object.freeze({}),freeze({plugins}),next) as Data;}
    }});
  }
  if(api.middleware)for(const registration of registrations)if(registration.event==="process.spawn"){
    const invokeStream=(handler:Handler,input:Data,next:unknown):ProcessStream=>(async function*(){
      const ctx=api.currentContext?.()??streamContext??{cwd:plugin.root} as ExtensionContext;
      const engine=await eventApi(ctx);
      return yield* handler(engine,freeze(structuredClone(input)),next as Next) as ProcessStream;
    })();
    registerProcessStream(api.middleware.registry,{plugin:plugin.name,signal:lifetime,when:input=>matchesMod(registration.matcher,input),
      ...(registration.catcher?{catcher:(input:Data,next:unknown)=>invokeStream(registration.catcher!,input,next)}:{}),
      handler:(input,next)=>invokeStream(registration.handler,input,next)});
  }
  if (api.middleware) for (const registration of registrations) {
    if (registration.event !== "tool.call" && !sharedLifecycle.has(registration.event) && !LOCAL_MOD_EVENTS.includes(registration.event) && !MOD_API_EVENTS.includes(registration.event) && !MOD_NATIVE_EVENTS.includes(registration.event) && !hasModEngine(api.middleware.registry)) continue;
    if(["process.spawn","engine.create"].includes(registration.event))continue;
    if (registration.event === "turn.step" && isStreamHandler(registration.handler)) {
      registration.handler = turnStepStreamHandler(registration.handler as never) as unknown as Handler;
      if (isStreamHandler(registration.catcher)) registration.catcher = turnStepStreamHandler(registration.catcher as never) as unknown as Handler;
      trackTurnStepStream(api.middleware.registry, lifetime);
    }
    let initialized = false, initializedSession: unknown;
    const answered = (next: import("../extensions/middleware.js").MiddlewareNext, call: (next: import("../extensions/middleware.js").MiddlewareNext) => unknown): Promise<unknown> | unknown => MOD_API_EVENTS.includes(registration.event) ? plainAnswer(registration.event, next, call) : call(next);
    api.middleware.register(registration.event, async (input, next, ctx) => {
      if (registration.event === "session.start") { initialized = true; initializedSession = input.sessionId; }
      return answered(next, next => inInvocation(next.signal, plugin.name + ":" + registration.event, async () => registration.handler(await eventApi(ctx), freeze(input), (["prompt.section","prompt.context","prompt.compose","prompt.attachment","prompt.edit"].includes(registration.event) ? promptLifecycleContinuation(registration.event,input,next) : registration.event === "ui.message" ? uiMessageContinuation(input,next) : registration.event === "agent.spawn" ? agentSpawnContinuation(input,next) : registration.event === "agent.offer" ? agentOfferContinuation(input,next) : registration.event === "skill.prompt" ? skillPromptContinuation(input, next) : registration.event === "tool.check" ? pinToolCheckContinuation(input, next) : registration.event === "prompt.submit" ? promptSubmitContinuation(plugin.name, input, next) : next) as Next)));
    }, { plugin: plugin.name, tier, signal: lifetime, ...(tier==="user"?{failureMode:"absent" as const}:{}), ...(registration.catcher ? { catcher: (input: Data, next: import("../extensions/middleware.js").MiddlewareNext, ctx: ExtensionContext) =>
      answered(next, next => inInvocation(next.signal, plugin.name + ":" + registration.event, async () => registration.catcher!(await eventApi(ctx), freeze(input), (["prompt.section","prompt.context","prompt.compose","prompt.attachment","prompt.edit"].includes(registration.event) ? promptLifecycleContinuation(registration.event,input,next) : registration.event === "ui.message" ? uiMessageContinuation(input,next) : registration.event === "agent.spawn" ? agentSpawnContinuation(input,next) : registration.event === "agent.offer" ? agentOfferContinuation(input,next) : registration.event === "skill.prompt" ? skillPromptContinuation(input, next) : registration.event === "tool.check" ? pinToolCheckContinuation(input, next) : registration.event === "prompt.submit" ? promptSubmitContinuation(plugin.name, input, next) : next) as Next))) } : {}), when: input => {
      if (registration.event === "session.start" && initialized && initializedSession === input.sessionId) return false;
      if (registration.event === "tool.call" && customTools.has(String(input.tool)) && api.middleware?.currentOwner() !== plugin.name) return false;
      return matchesMod(registration.matcher, input);
    } });
  }
  for (const registration of registrations) if (MOD_CLASSIC_HOOKS.includes(registration.event)) {
    bindClassicMod(api, { event: registration.event, root: plugin.root, data: dataDirectory, source: `mod:${plugin.name}`, signal: lifetime, context, run: async (input, caller) => {
      const ctx = api.currentContext?.();
      if (!ctx || !matchesMod(registration.matcher, input)) return undefined;
      const life = new AbortController(), signal = AbortSignal.any([lifetime, caller, life.signal, AbortSignal.timeout(CLASSIC_MS)]);
      const next = Object.assign(async () => ({}), { signal, origin: { plugin: "engine", tier: "core" }, budget: { ms: CLASSIC_MS, remainingMs: CLASSIC_MS } }) as unknown as Next;
      const call = (handler: Handler): Promise<unknown> => inInvocation(signal, plugin.name + ":" + registration.event, async () => handler(await eventApi(ctx), freeze(structuredClone(input)), next));
      const expired = new Promise<never>((_, reject) => { signal.addEventListener("abort", () => reject(new Error("Tempo scaduto")), { once: true }); });
      expired.catch(() => {});
      try { return await Promise.race([call(registration.handler), expired]); }
      catch (error) {
        if (registration.catcher && !signal.aborted) { next.error = { kind: "throw", message: String(error) }; return await Promise.race([call(registration.catcher), expired]); }
        api.middleware?.registry.skipped(plugin.name, registration.event, error);
        if (tier === "user") return undefined;
        throw error;
      } finally { life.abort(); }
    } });
  }
  for (const [event, hostEvent] of Object.entries(events)) {
    if (api.middleware && sharedLifecycle.has(event)) continue;
    const handlers = registrations.filter(registration => registration.event === event); if (!handlers.length) continue;
    api.on(hostEvent, async (payload, ctx): Promise<EventOutcome | void> => {
      if (hostEvent === "tool_call" && api.middleware?.isDispatching("tool.call")) return;
      const prior = invocationSignal.getStore();
      if (prior?.active && prior.frames.has(plugin.name + ":" + event)) return;
      if (hostEvent === "tool_call" && customTools.has(String((payload as Data).toolName))) return;
      if (hostEvent === "before_agent_start" && (payload as Data)["runtimeEvent"]) return;
      const initial: Data = hostEvent === "tool_call" ? { tool: aliases[(payload as Data)["toolName"] as string] ?? (payload as Data)["toolName"], input: (payload as Data)["input"] }
        : hostEvent === "before_agent_start" ? { text: (payload as Data)["input"], origin: (payload as Data)["origin"] } : { ...payload };
      const started = Date.now(), controller = new AbortController(), signal = AbortSignal.any([lifetime, controller.signal, ...((payload as Data)["signal"] instanceof AbortSignal ? [(payload as Data)["signal"] as AbortSignal] : [])]);
      let last = initial, timeout: ReturnType<typeof setTimeout> | undefined;
      const dispatch = async (index: number, input: Data): Promise<unknown> => {
        if (hostEvent === "before_agent_start" && JSON.stringify(input["origin"]) !== JSON.stringify(initial["origin"])) throw new Error("L’origine del prompt è immutabile");
        signal.throwIfAborted(); last = input;
        const registration = handlers[index]; if (!registration) return {};
        if (!matchesMod(registration.matcher, input)) return dispatch(index + 1, input);
        let called = false;
        const next = Object.assign(async (nextInput: Data) => { if (called) throw new Error("next() chiamato due volte"); called = true; return dispatch(index + 1, nextInput); }, { signal, origin: { plugin: event === "ui.message" ? "client" : "engine", tier: "core" }, budget: { ms: 10000, get remainingMs() { return Math.max(0, 10000 - (Date.now() - started)); } } }) as Next;
        try { return await inInvocation(signal, plugin.name + ":" + event, async () => registration.handler(await eventApi(ctx), freeze(structuredClone(input)), next)); }
        catch (error) { if (!registration.catcher) throw error; next.error = { kind: "throw", message: String(error) }; next.called = called; return inInvocation(signal, plugin.name + ":" + event, async () => registration.catcher!(await eventApi(ctx), freeze(structuredClone(input)), next)); }
      };
      try {
        const output = await Promise.race([dispatch(0, initial), new Promise<never>((_, reject) => { timeout = setTimeout(() => { controller.abort(); reject(new Error("Timeout mod")); }, 10000); })]) as Data | undefined;
        if (output?.["deny"] || output?.["drop"]) return { block: true, reason: String(output["deny"] ?? output["drop"]) };
        if (output?.["result"]) throw new Error("Mod tool.call: sostituzione result non supportata");
        if (hostEvent === "tool_call" && last["tool"] !== initial["tool"]) throw new Error("La mod non può cambiare il nome del tool");
        if (hostEvent === "tool_call") return { updatedInput: last["input"] as Data };
        if (hostEvent === "before_agent_start" && (last["text"] !== initial["text"] || JSON.stringify(last["origin"]) !== JSON.stringify(initial["origin"]))) throw new Error("Riscrittura prompt o origine mod non supportata: nessuna modifica silenziosa");
        if (hostEvent === "turn_end" && typeof output?.["text"] === "string") ctx.ui.notify(output["text"]);
      } catch (error) { return { block: true, reason: `Mod ${plugin.name}: ${String(error)}` }; }
      finally { if (timeout) clearTimeout(timeout); controller.abort(); }
    });
  }
  const initialContext=api.currentContext?.();
  if(api.middleware&&initialContext)await prepareModEngine(api.middleware.registry,initialContext,()=>makeApi(initialContext,true),lifetime);

}
