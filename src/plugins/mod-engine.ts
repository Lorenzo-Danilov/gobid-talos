import type { MiddlewareRegistry, MiddlewareTier } from '../extensions/middleware.js';
import type { ExtensionContext } from '../extensions/types.js';
import { rebuildEngineTables } from './mod-engine-reload.js';
import { hookToolContext } from '../hooks/tool-context.js';

type Data = Record<string, unknown>;
export type ModTier = Exclude<MiddlewareTier, 'core'>;
interface Provider {
  plugin: string; signal: AbortSignal; tier?: ModTier;
  build(base: Data, ctx: ExtensionContext, plugins: readonly string[]): Promise<Data>;
}
interface State {
  providers: Provider[]; revision: number; policies: Map<string,{revision:number;denied:Set<string>}>;
  cache: Map<string, { revision: number; value: Promise<Data> }>;
  bindings: WeakMap<AbortSignal,Set<string>>;
  rebuilds:Map<string,{signal:AbortSignal;factory?:import("../core/types.js").ToolContext["extensionContextFactory"];run():Promise<unknown>}>;
  pending?:Promise<void>;
  errors:Map<string,string>;
  cohort?:readonly string[];
}
const states = new WeakMap<MiddlewareRegistry, State>();
const signalIds = new WeakMap<AbortSignal, number>();
let signalCounter = 0;
const tiers: readonly ModTier[] = ['prepend', 'user', 'append', 'builtin'];
function engineState(registry: MiddlewareRegistry): State {
  let value = states.get(registry);
  if (!value) {
    value = { providers: [], revision: 0, policies:new Map(), cache: new Map(),bindings:new WeakMap(),rebuilds:new Map(),errors:new Map() };
    states.set(registry, value);
  }
  return value;
}
export function hasModEngine(registry: MiddlewareRegistry | undefined): boolean {
  return !!registry && engineState(registry).providers.some(provider => !provider.signal.aborted);
}
export function registerModEngine(registry: MiddlewareRegistry, provider: Provider): void {
  provider.signal.throwIfAborted();
  const s = engineState(registry);
  s.providers.push(provider); s.revision++; s.cache.clear();scheduleRebuild(registry);
  provider.signal.addEventListener('abort', () => {
    s.providers = s.providers.filter(value => value !== provider); s.revision++; s.cache.clear();scheduleRebuild(registry);
  }, { once: true });
}
export function setModEngineCohort(registry:MiddlewareRegistry,plugins:readonly string[]):void{
  engineState(registry).cohort=Object.freeze([...new Set(plugins)]);
}
function scheduleRebuild(registry:MiddlewareRegistry):void{
  const s=engineState(registry);if(s.pending)return;
  s.pending=rebuildEngineTables(()=>s.revision,()=>[...s.rebuilds.entries()],s.errors).then(revision=>{
    s.pending=undefined;if(revision!==s.revision){scheduleRebuild(registry);return s.pending;}
  },error=>{s.pending=undefined;s.errors.set('engine',error instanceof Error?error.message:String(error));});
}
export async function settleModEngines(registry:MiddlewareRegistry):Promise<ReadonlyMap<string,string>>{
  const s=engineState(registry);while(s.pending)await s.pending;return new Map(s.errors);
}

function cacheKey(signal: AbortSignal): string {
  let id = signalIds.get(signal);
  if (!id) { id = ++signalCounter; signalIds.set(signal, id); }
  return (hookToolContext.getStore()?.sessionId ?? 'main') + ':' + id;
}

function protectedNamespace(registry:MiddlewareRegistry,noun:string,value:object,signal:AbortSignal,key:string):Data{
  return Object.freeze(Object.fromEntries(Object.entries(value).map(([name,member])=>[name,
    typeof member==='function'?(...args:unknown[])=>{assertModNamespace(registry,noun,key);signal.throwIfAborted();return member(...args);}:member])));
}

function abortableBuild<T>(work:Promise<T>,signal:AbortSignal):Promise<T>{
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason??new Error('engine.create annullato'));
    signal.addEventListener('abort',abort,{once:true});
    if(signal.aborted)abort();
    void work.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
}

export async function prepareModEngine(registry: MiddlewareRegistry, ctx: ExtensionContext,
  base: () => Data, signal: AbortSignal): Promise<Data> {
  signal.throwIfAborted();
  const s = engineState(registry), key = cacheKey(signal),caller=hookToolContext.getStore();
  const factory=caller?.extensionContextFactory??s.rebuilds.get(key)?.factory;
  s.rebuilds.set(key,{signal,factory,run:()=>{
    const current=factory?.(signal)??(caller?{...caller,signal}:undefined);
    const run=()=>prepareModEngine(registry,ctx,base,signal);
    return current?hookToolContext.run(current,run):run();
  }});
  let cached = s.cache.get(key);
  if (!cached || cached.revision !== s.revision) {
    const revision = s.revision;
    const providers = s.providers.filter(provider => !provider.signal.aborted)
      .map((provider, index) => ({ provider, index }))
      .sort((a, b) => tiers.indexOf(a.provider.tier ?? 'user') - tiers.indexOf(b.provider.tier ?? 'user') || a.index - b.index)
      .map(value => value.provider);
    const cohort=Object.freeze([...(s.cohort??providers.map(value=>value.plugin))]);
    const value = (async () => {
      let table = { ...base() };
      table = Object.fromEntries(Object.entries(table).map(([noun,value])=>[noun,
        value&&typeof value==='object'?protectedNamespace(registry,noun,value,signal,key):value]));
      const owners = new Map(Object.keys(table).map(noun => [noun, 'engine']));
      const denied = new Set<string>();
      for (const provider of providers.toReversed()) {
        signal.throwIfAborted(); provider.signal.throwIfAborted();
        const result = await abortableBuild(provider.build(Object.freeze({ ...table }), ctx, cohort),AbortSignal.any([signal,provider.signal]));
        if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('engine.create deve restituire le API');
        const next: Data = { ...result };
        for (const noun of Object.keys(table)) {
          if (Object.hasOwn(next, noun)) continue;
          if ((provider.tier ?? 'user') === 'user' || noun === 'plugin') throw new Error(`engine.create: ${provider.plugin} non può rimuovere ${noun}`);
          denied.add(noun);
        }
        for (const [noun, methods] of Object.entries(next)) {
          if (Object.hasOwn(table, noun)) {
            if (methods !== table[noun]) throw new Error(`engine.create: ${provider.plugin} non può sostituire ${owners.get(noun)}.${noun}`);
            continue;
          }
          if (owners.has(noun) || denied.has(noun)) throw new Error(`engine.create: namespace ${noun} già assegnato o rimosso`);
          if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(noun) || !methods || typeof methods !== 'object' || Array.isArray(methods)
            || Object.values(methods).some(fn => typeof fn !== 'function')) throw new Error('Namespace engine.create non valido');
          const wrapped: Data = {};
          for (const [name, fn] of Object.entries(methods)) {
            if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) throw new Error('Metodo engine.create non valido');
            wrapped[name] = async (...args: unknown[]) => {
              assertModNamespace(registry, noun,key); signal.throwIfAborted(); provider.signal.throwIfAborted();
              const caller = hookToolContext.getStore(); caller?.signal.throwIfAborted();
              const object = args.length === 1 && args[0] !== null && typeof args[0] === 'object' && !Array.isArray(args[0]);
              const payload = object ? structuredClone(args[0]) as Data : { args };
              return registry.withOrigin({ plugin: provider.plugin, tier: provider.tier ?? 'user' }, () => registry.withLentCall(() =>
                registry.dispatch(noun + '.' + name, payload, async input => (fn as (...values: unknown[]) => unknown)(...(object ? [input] : input.args as unknown[])), {
                  signal: AbortSignal.any([signal, provider.signal, ...(caller ? [caller.signal] : [])]), owner: provider.plugin, reentryPlugin: provider.plugin,
                })));
            };
          }
          next[noun] = Object.freeze(wrapped); owners.set(noun, provider.plugin);
        }
        table = next;
      }
      signal.throwIfAborted();
      if (revision !== s.revision) throw new Error('engine.create: catalogo cambiato durante la costruzione');
      s.policies.set(key,{denied,revision});
      return Object.freeze(table);
    })();
    cached = { revision, value }; s.cache.set(key, cached);
    const remove = () => { if (s.cache.get(key)?.value === value) s.cache.delete(key); };
    let keys=s.bindings.get(signal);
    if(!keys){keys=new Set();s.bindings.set(signal,keys);const owned=keys;
      signal.addEventListener('abort',()=>{for(const key of owned){s.cache.delete(key);s.policies.delete(key);s.rebuilds.delete(key);s.errors.delete(key);}owned.clear();},{once:true});
    }
    keys.add(key);
    void value.catch(remove);
  }
  return cached.value;
}

export function assertModNamespace(registry: MiddlewareRegistry, noun: string, key: string): void {
  const s = engineState(registry),policy=s.policies.get(key);
  if (!policy||policy.revision !== s.revision) throw new Error('engine.create: API in attesa di ricostruzione');
  if (policy.denied.has(noun)) throw new Error('Mod API rimossa dalla policy: ' + noun);
}
export function guardedModApi(registry: MiddlewareRegistry, base: Data, signal:AbortSignal): Data {
  const key=cacheKey(signal);
  return new Proxy(base, { get(target, noun) {
    if (typeof noun !== 'string' || !Object.hasOwn(target, noun)) return Reflect.get(target, noun);
    assertModNamespace(registry, noun,key);
    const value = target[noun];
    if (!value || typeof value !== 'object') return value;
    return protectedNamespace(registry,noun,value as object,signal,key);
  } });
}
export function customModNamespace(registry: MiddlewareRegistry, noun: string, ctx: ExtensionContext, base: () => Data, signal: AbortSignal): Data {
  return new Proxy({}, { get: (_target, method) => {
    if (typeof method !== 'string' || method === 'then') return undefined;
    return async (...args: unknown[]) => {
      signal.throwIfAborted();
      const api = await prepareModEngine(registry, ctx, base, signal);
      assertModNamespace(registry, noun,cacheKey(signal));
      const fn = (api[noun] as Data | undefined)?.[method];
      if (typeof fn !== 'function') throw new Error('Mod API non disponibile: ' + noun + '.' + method);
      return fn(...args);
    };
  } });
}
