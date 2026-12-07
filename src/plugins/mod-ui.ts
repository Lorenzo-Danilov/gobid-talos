import {ModGraphics} from "./mod-graphics.js";
import {loadModImageSource} from './mod-image-source.js';
import {ownedClient,type ClientOwner} from "./mod-client.js";
import {withModClients} from "./mod-client-pane.js";
import {invalidateAbovePrompt} from "./mod-above-prompt.js";
import type { ExtensionApi, ExtensionContext, ExtensionPane } from "../extensions/types.js";
import { resolveModUiElements, type ModUiElement } from "./mod-ui-tree.js";
import type { ModStateRegistry } from "./mod-state.js";
import { builtinNames } from "../tui/commands.js";
type Data = Record<string, unknown>;
export const LOCAL_MOD_EVENTS = ["ui.resolve", "ui.render", "ui.press", "ui.input", "ui.select", "ui.focus", "ui.scroll", "ui.close", "ui.message", "command.run", "prompt.fill", "prompt.suggest"];
export function createModUi(opts: { plugin: string; api: ExtensionApi; lifetime: AbortSignal; registry: ModStateRegistry; session(): string; clientRoot?:string; clientModules?:ReadonlyMap<string,string>;
  readImage?(path:string,ctx:ExtensionContext,signal:AbortSignal):Promise<string>;
  invoke(event: string, data: Data, ctx: ExtensionContext, core?: (event: Data) => Promise<unknown>): Promise<unknown> }) {
  const graphics = new ModGraphics(opts.lifetime);
  const panes = new Map<string, ExtensionPane>(), listeners = new Set<() => void>();
  const elements = new Map<string, Readonly<Record<string, (props: Data) => unknown>>>();
  const invalidate = (event = "ui.render") => {
    if (event === "tool.describe") { opts.api.invalidateToolDescriptions?.(); return; }
    if (event === "command.describe") { opts.api.invalidateCommands?.(); return; }
    if(["prompt.section","prompt.context","prompt.attachment"].includes(event))return;
    if (event !== "ui.render") throw new Error("Invalidazione mod non supportata: " + event);
    for (const listener of listeners) listener();
    invalidateAbovePrompt(opts.api.middleware?.registry);
  };
  opts.lifetime.addEventListener("abort", () => {
    const removed=[...panes];for(const [,pane]of removed)pane.close();panes.clear();listeners.clear();
    for(const [id]of removed){
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),1000);timer.unref?.();
      void opts.api.middleware?.dispatch("ui.close",{id,plugin:opts.plugin,origin:{kind:"unload"}},async()=>undefined,{signal:controller.signal})
        .catch(()=>{}).finally(()=>{clearTimeout(timer);controller.abort();});
    }
  }, { once: true });
  const closePane = async (ctx: ExtensionContext, id: string, origin: "plugin" | "person") => {
    const pane = panes.get(id); if (!pane) return;
    const result = await opts.invoke("ui.close", { id, origin: { kind: origin } }, ctx, async final => {
      if (final.id !== id || (final.origin as Data | undefined)?.kind !== origin) throw new Error("Identità o origine della chiusura mod modificata");
      pane.close();
    }) as Data | undefined;
    if (result?.deny) throw new Error(String(result.deny));
  };
  const clientOwners = new WeakMap<ExtensionContext,ClientOwner>();
  const forContext = (ctx: ExtensionContext) => ({
    resolve: (event: { surface?: string; component?: string }) => {
      const table=elements.get(String(event.surface)+":"+String(event.component))??resolveModUiElements(event);
      let owner=clientOwners.get(ctx);
      if(!owner){const session=ctx.createToolContext?.(opts.lifetime).sessionId;owner={plugin:opts.plugin,root:opts.clientRoot??"",modules:opts.clientModules??new Map(),signal:opts.lifetime,
        send:async(data,signal)=>{
          const check=()=>{signal.throwIfAborted();if(ctx.createToolContext?.(opts.lifetime).sessionId!==session)throw new Error("Sessione Client cambiata");};
          check();const result=await opts.invoke("ui.message",data,{...ctx,signal},async()=>({}));check();return result;
        }};clientOwners.set(ctx,owner);}
      const graphicSession=ctx.createToolContext?.(opts.lifetime).sessionId;
      const graphicElements=Object.fromEntries(['Raster','Image'].filter(type=>Object.hasOwn(table,type)&&typeof table[type]==='function').map(type=>[type,(props:Data)=>graphics.own(table[type]!(props) as ModUiElement,async(source,signal)=>{
        const check=()=>{signal.throwIfAborted();if(ctx.createToolContext?.(opts.lifetime).sessionId!==graphicSession)throw Error('Sessione Image cambiata');};
        check();if(!opts.readImage)throw Error('Lettura Image non disponibile');
        const result=await loadModImageSource(source,async(path,signal)=>{check();return opts.readImage!(path,ctx,signal);},signal);
        check();return result;
      })]));
      return {...table,...graphicElements,...(Object.hasOwn(table,'Client')&&typeof table.Client==='function'?{Client:(props:Data)=>{
        const constructor=table.Client;if(typeof constructor!=="function")throw new Error("Costruttore Client non disponibile");
        const node=constructor(props) as ModUiElement;
        if(!node||node.type!=="Client")throw new Error("Il costruttore Client deve restituire una regione Client");
        return ownedClient(node,owner!);
      }}:{})};
    },
    blit: (input: Data) => graphics.blit(input),
    panes: () => [...panes].map(([id, pane]) => ({ id, title: pane.title })),
    invalidate,
    close: (value: string | Data) => closePane(ctx, typeof value === "string" ? value : String(value.id), "plugin"),
    open: async (value: Data) => {
      opts.lifetime.throwIfAborted();
      if (ctx.mode !== "tui" || !ctx.ui.openPane) throw new Error("Il client corrente non supporta pannelli mod interattivi");
      if (typeof value.id !== "string" || !/^[\w.:-]{1,128}$/.test(value.id) || typeof value.title !== "string" && value.title !== undefined) throw new Error("Identità pannello mod non valida");
      if (panes.size >= 8 && !panes.has(value.id)) throw new Error("Massimo 8 pannelli per mod");
      panes.get(value.id)?.close();
      const ownerSignal = ctx.createToolContext?.(opts.lifetime).signal;
      const id = value.id, controller = new AbortController(), signal = AbortSignal.any([opts.lifetime, controller.signal, ...(ownerSignal ? [ownerSignal] : [])]);
      const paneContext: ExtensionContext = { ...ctx, signal };
      const events = { surface: "terminal", component: "Pane", requestId: id };
      if (!elements.has("terminal:Pane")) {
        const resolved = await opts.invoke("ui.resolve", { surface: "terminal", component: "Pane" }, ctx);
        if (!resolved || typeof resolved !== "object" || Object.keys(resolved).length > 128 || Object.values(resolved).some(value => typeof value !== "function")) throw new Error("Tabella elementi mod non valida");
        elements.set("terminal:Pane", Object.freeze({ ...resolved }) as Readonly<Record<string, (props: Data) => unknown>>);
      }
      signal.throwIfAborted();
      const paneListeners = new Set<() => void>(), changed = () => { for (const listener of paneListeners) listener(); };
      listeners.add(changed);
      const release = opts.registry.subscribe(opts.session(), opts.plugin, changed, signal);
      const pane: ExtensionPane = withModClients({
        id: opts.plugin + ":" + id, title: String(value.title ?? id), signal,
        render: async (columns, rows) => { signal.throwIfAborted(); return opts.invoke("ui.render", { ...events, viewport: { columns, rows, isFullscreen: true }, props: { title: value.title ?? id, bodyColumns: columns, isFocused: true, placement: "main", scroll: 0 } }, paneContext); },
        invoke: async (event, key, value, callback) => {
          signal.throwIfAborted();
          if (callback !== undefined && typeof callback !== "function") throw new Error("Callback UI mod non valida");
          const result = await opts.invoke("ui." + event, { ...events, element: key, key, value }, paneContext, async final => {
            signal.throwIfAborted(); return typeof callback === "function" ? callback(final.value) : undefined;
          }) as Data | undefined;
          signal.throwIfAborted();
          if (result?.deny) throw new Error(String(result.deny));
          changed();
        },
        subscribe: listener => { paneListeners.add(listener); return () => { paneListeners.delete(listener); }; },
        requestClose: async () => { await closePane(ctx, id, "person"); return signal.aborted; },
        close: () => { if (controller.signal.aborted) return; controller.abort(); release(); listeners.delete(changed); paneListeners.clear(); if (panes.get(id) === pane) panes.delete(id); },
      },events);
      panes.set(id, pane); signal.addEventListener("abort", () => pane.close(), { once: true }); ctx.ui.openPane(pane);
    },
  });
  const command = {
    list: () => { if (!opts.api.listCommands) throw new Error("Catalogo comandi non disponibile nell’host"); return opts.api.listCommands(opts.lifetime); },
    register: (definition: Data) => {
      opts.lifetime.throwIfAborted();
      if (typeof definition.name !== "string" || !/^[\w:-]{1,128}$/.test(definition.name)) throw new Error("Nome comando mod non valido");
      if (definition.immediate !== undefined && typeof definition.immediate !== "boolean") throw new Error("immediate deve essere booleano");
      const name = definition.name;
      if (builtinNames().includes(name)) throw new Error("Un comando mod non può sostituire un comando nativo: " + name);
      opts.api.registerCommand(name, { mode: "local", immediate: definition.immediate === true, description: String(definition.description ?? ""), argumentHint: typeof definition.argumentHint === "string" ? definition.argumentHint : undefined, handler: async (args, ctx) => {
        opts.lifetime.throwIfAborted();
        if (opts.api.middleware?.isDispatching("command.run")) return null;
        const result = await opts.invoke("command.run", { command: name, args, arguments: args, origin: { kind: ctx.mode === "tui" ? "composer" : "sdk" },
          presentation: { isFullscreen: ctx.mode === "tui", columns: process.stdout.columns || 80 } }, ctx) as Data | undefined;
        if (Array.isArray(result?.context) && result.context.length) {
          if (!ctx.recordCommandContext) throw new Error("Contesto nascosto non disponibile nel client");
          await ctx.recordCommandContext(opts.plugin, result.context as string[]);
        }
        return typeof result?.text === "string" ? result.text : null;
      } });
      return { command: name };
    },
  };
  return { forContext, command, setElements:(component:string,table:Record<string,unknown>)=>{elements.set("terminal:"+component,Object.freeze({...table}) as Readonly<Record<string,(props:Data)=>unknown>>);} };
}
