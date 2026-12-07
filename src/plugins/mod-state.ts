export interface ModStateRef { readonly plugin: string; readonly key: string; readonly id?: string }
export interface ModStateSnapshot { readonly value: unknown; readonly version: string }
export interface ModStateApi {
  get(ref: ModStateRef): Promise<ModStateSnapshot>;
  set(ref: ModStateRef, value: unknown, options?: { ifVersion?: string }): Promise<{ isSet: boolean; version: string }>;
}
export function immutableModValue(value: unknown): unknown {
  if (value === undefined) return undefined;
  const text = JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item === "function" || typeof item === "symbol" || typeof item === "bigint" || typeof item === "number" && !Number.isFinite(item)) throw new Error("Stato mod: richiesti valori JSON finiti");
    return item;
  });
  if (text === undefined || Buffer.byteLength(text) > 1024000) throw new Error("Stato mod oltre 1 MiB o non serializzabile");
  const clone: unknown = JSON.parse(text);
  const freeze = (item: unknown): void => { if (item && typeof item === "object") { for (const child of Object.values(item)) freeze(child); Object.freeze(item); } };
  freeze(clone); return clone;
}
interface Scope { readonly epoch: number; revision: number; bytes: number; readonly sizes: Map<string, number>; readonly cells: Map<string, ModStateSnapshot>; readonly listeners: Set<() => void> }
export class ModStateRegistry {
  private readonly sessionListeners=new Map<string,Set<()=>void>>();
  private readonly scopes = new Map<string, Scope>();
  private epoch = 0;
  private closed = false;
  private bytes = 0;
  private cells = 0;
  private scopeKey(session: string, plugin: string): string { return JSON.stringify([session, plugin]); }
  private scope(session: string, plugin: string): Scope {
    if (this.closed) throw new Error("Stato mod chiuso");
    const key = this.scopeKey(session, plugin); let scope = this.scopes.get(key);
    if (!scope) {
      if (this.scopes.size >= 256) throw new Error("Troppi scope di stato mod attivi");
      scope = { epoch: ++this.epoch, revision: 0, bytes: 0, sizes: new Map(), cells: new Map(), listeners: new Set() }; this.scopes.set(key, scope);
    }
    return scope;
  }
  private key(owner: string, ref: ModStateRef): string {
    if (!ref || ref.plugin !== owner) throw new Error("Stato di un altro plugin non autorizzato");
    if (typeof ref.key !== "string" || !/^[\w.:-]{1,200}$/.test(ref.key) || ["__proto__", "constructor", "prototype"].includes(ref.key)
      || ref.id !== undefined && (typeof ref.id !== "string" || ref.id.length > 1000 || ref.id.includes("\0"))) throw new Error("Riferimento di stato mod non valido");
    return JSON.stringify([ref.key, ref.id ?? null]);
  }
  access(session: () => string, plugin: string, lifetime: AbortSignal): ModStateApi {
    return Object.freeze({
      get: async (ref: ModStateRef) => {
        lifetime.throwIfAborted(); const key = this.key(plugin, ref), scope = this.scope(session(), plugin);
        return scope.cells.get(key) ?? Object.freeze({ value: undefined, version: `${scope.epoch}:0` });
      },
      set: async (ref: ModStateRef, value: unknown, options: { ifVersion?: string } = {}) => {
        lifetime.throwIfAborted(); const key = this.key(plugin, ref), scope = this.scope(session(), plugin), previous = scope.cells.get(key);
        const version = previous?.version ?? `${scope.epoch}:0`;
        if (options.ifVersion !== undefined && options.ifVersion !== version) return { isSet: false, version };
        if (!scope.cells.has(key) && (scope.cells.size >= 4096 || this.cells >= 16384)) throw new Error("Stato mod: massimo 4096 valori per scope");
        const canonical = immutableModValue(value), size = canonical === undefined ? 0 : Buffer.byteLength(JSON.stringify(canonical));
        const bytes = scope.bytes - (scope.sizes.get(key) ?? 0) + size;
        if (this.bytes - scope.bytes + bytes > 32 * 1024 * 1024) throw new Error("Budget globale dello stato mod superato");
        if (bytes > 4 * 1024 * 1024) throw new Error("Stato mod oltre 4 MiB per scope");
        this.bytes += bytes - scope.bytes; if (!scope.cells.has(key)) this.cells++;
        scope.bytes = bytes; scope.sizes.set(key, size);
        const nextVersion = `${scope.epoch}:${++scope.revision}`;
        scope.cells.set(key, Object.freeze({ value: canonical, version: nextVersion }));
        for (const listener of scope.listeners) { try { listener(); } catch {} }
        for(const listener of this.sessionListeners.get(session())??[]){try{listener();}catch{}}
        return { isSet: true, version: nextVersion };
      },
    });
  }
  subscribe(session: string, plugin: string, listener: () => void, lifetime: AbortSignal): () => void {
    const scope = this.scope(session, plugin);
    const remove = () => { scope.listeners.delete(listener); this.scopes.get(this.scopeKey(session, plugin))?.listeners.delete(listener); lifetime.removeEventListener("abort", remove); };
    if (!lifetime.aborted) { scope.listeners.add(listener); lifetime.addEventListener("abort", remove, { once: true }); }
    return remove;
  }
  subscribeSession(session:string,listener:()=>void,lifetime:AbortSignal):()=>void{
    let entries=this.sessionListeners.get(session);if(!entries){entries=new Set();this.sessionListeners.set(session,entries);}
    const remove=()=>{entries!.delete(listener);if(!entries!.size)this.sessionListeners.delete(session);lifetime.removeEventListener('abort',remove);};
    if(!lifetime.aborted){entries.add(listener);lifetime.addEventListener('abort',remove,{once:true});}else remove();return remove;
  }
  reset(session: string, plugin: string): void {
    const key = this.scopeKey(session, plugin), previous = this.scopes.get(key);
    this.scopes.delete(key);
    for(const listener of this.sessionListeners.get(session)??[]){try{listener();}catch{}}
    if (previous) { this.bytes -= previous.bytes; this.cells -= previous.cells.size; previous.cells.clear(); previous.sizes.clear(); const next = this.scope(session, plugin); for (const listener of previous.listeners) { next.listeners.add(listener); try { listener(); } catch {} } previous.listeners.clear(); }
  }
  close(): void { this.closed = true; this.sessionListeners.clear(); for (const scope of this.scopes.values()) { scope.cells.clear(); scope.listeners.clear(); } this.scopes.clear(); this.bytes = 0; this.cells = 0; }
}
