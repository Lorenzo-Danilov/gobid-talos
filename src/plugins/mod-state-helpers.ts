import { immutableModValue, type ModStateApi, type ModStateRef } from "./mod-state.js";
const atomTag = Symbol.for("claude-code.state.atom"), derivedTag = Symbol.for("claude-code.state.derived");
interface Atom { readonly ref: ModStateRef; readonly initial: unknown; readonly shape?: string; readonly [atomTag]: true }
interface Derived { readonly sources: readonly Source[]; readonly compute: (...values: unknown[]) => unknown; readonly [derivedTag]: object }
type Source = ModStateRef | Atom | Derived;
type Api = { readonly state: ModStateApi };
const isAtom = (source: Source): source is Atom => !!source && (source as Atom)[atomTag] === true;
const isDerived = (source: Source): source is Derived => !!source && !!(source as Derived)[derivedTag];
const ref = (value: ModStateRef, id = value.id): ModStateRef => Object.freeze({ plugin: value.plugin, key: value.key, ...(id !== undefined ? { id } : {}) });
export function atom(reference: ModStateRef, initial: unknown, options?: { shape?: string }): Atom {
  if (options?.shape !== undefined && (typeof options.shape !== "string" || options.shape.length > 200)) throw new Error("Forma atom non valida");
  return Object.freeze({ [atomTag]: true as const, ref: ref(reference), initial: immutableModValue(initial), ...(options?.shape !== undefined ? { shape: options.shape } : {}) });
}
export function derive(sources: readonly Source[], compute: (...values: unknown[]) => unknown): Derived {
  if (!Array.isArray(sources) || sources.length > 128 || typeof compute !== "function") throw new Error("Derivazione di stato non valida");
  return Object.freeze({ [derivedTag]: {}, sources: Object.freeze(sources.map(source => isAtom(source) || isDerived(source) ? source : ref(source))), compute });
}
export function memberOf(family: ModStateRef | Atom, event: { requestId?: string }): ModStateRef | Atom {
  if (event.requestId !== undefined && typeof event.requestId !== "string") throw new Error("requestId di memberOf non valido");
  return isAtom(family) ? Object.freeze({ ...family, ref: ref(family.ref, event.requestId) }) : ref(family, event.requestId);
}
function atomValue(source: Atom, stored: unknown): unknown {
  if (source.shape === undefined) return stored === undefined ? source.initial : stored;
  const record = stored as { shape?: unknown; value?: unknown } | undefined;
  return record?.shape === source.shape && record.value !== undefined ? record.value : source.initial;
}
const caches = new WeakMap<Derived, WeakMap<ModStateApi, { versions: string; value: unknown }>>();
async function evaluate(state: ModStateApi, source: Source, stack: ReadonlySet<Source>): Promise<{ value: unknown; versions: string[] }> {
  if (stack.size > 100 || stack.has(source)) throw new Error("Derivazione di stato ciclica o troppo profonda");
  if (!isDerived(source)) { const held = await state.get(isAtom(source) ? source.ref : source); return { value: isAtom(source) ? atomValue(source, held.value) : held.value, versions: [held.version] }; }
  const nested = new Set(stack); nested.add(source);
  const values = await Promise.all(source.sources.map(child => evaluate(state, child, nested))), versions = values.flatMap(value => value.versions), signature = JSON.stringify(versions);
  let cache = caches.get(source); if (!cache) { cache = new WeakMap(); caches.set(source, cache); }
  let held = cache.get(state);
  if (!held || held.versions !== signature) { held = { versions: signature, value: source.compute(...values.map(value => value.value)) }; cache.set(state, held); }
  return { value: held.value, versions };
}
export async function read(api: Api, source: Source): Promise<unknown> { return (await evaluate(api.state, source, new Set())).value; }
export async function update(api: Api, target: ModStateRef | Atom, change: (value: unknown) => unknown): Promise<unknown> {
  if (typeof change !== "function" || isDerived(target)) throw new Error("Aggiornamento di stato non valido");
  const reference = isAtom(target) ? target.ref : target;
  for (let attempt = 0; attempt < 64; attempt++) {
    const held = await api.state.get(reference), value = change(isAtom(target) ? atomValue(target, held.value) : held.value);
    if (value && typeof (value as { then?: unknown }).then === "function") throw new Error("La funzione update deve essere sincrona");
    const stored = isAtom(target) && target.shape !== undefined ? { shape: target.shape, value } : value;
    if ((await api.state.set(reference, stored, { ifVersion: held.version })).isSet) return value;
  }
  throw new Error("Aggiornamento di stato conteso: limite di tentativi raggiunto");
}
