import { expect } from "./plugin-test-expect.js";

export { expect };

type Data = Record<string, unknown>;
export type KitOn = (event: string, matcher: Data | KitHandler, handler?: KitHandler) => unknown;
export type KitHandler = ($: unknown, e: Data, next: (e: Data) => Promise<unknown>) => unknown;
export interface KitInlinePlugin { readonly name: string; readonly tier?: string; readonly register: (...args: never[]) => unknown }
export interface KitTestOptions { readonly plugins?: readonly KitInlinePlugin[]; readonly timeoutMs?: number; readonly options?: Readonly<Record<string, unknown>> }
export type KitTestBody = ($: unknown, on: KitOn) => unknown;
export interface KitTest { readonly name: string; readonly options: KitTestOptions; readonly body: KitTestBody }
interface Collector { tests: KitTest[]; prefix: string[]; tier?: string }

const KEY = Symbol.for("talos.plugin.test.collector");
const TIERS = ["prepend", "user", "append", "builtin"];
const holder = globalThis as unknown as Record<symbol, Collector | undefined>;

function collector(): Collector {
  const current = holder[KEY];
  if (!current) throw new Error("claude-code/testing si usa solo dentro talos plugin test");
  return current;
}

export function beginCollect(): void { holder[KEY] = { tests: [], prefix: [] }; }
export function endCollect(): { readonly tests: readonly KitTest[]; readonly tier: string } {
  const current = collector(); holder[KEY] = undefined;
  return { tests: current.tests, tier: current.tier ?? "user" };
}

export function test(name: string, ...rest: readonly [KitTestBody] | readonly [KitTestOptions, KitTestBody]): void {
  const state = collector();
  const [options, body] = rest.length === 1 ? [{}, rest[0]] : rest;
  if (typeof name !== "string" || typeof body !== "function") throw new Error("test(name, body) o test(name, options, body)");
  state.tests.push({ name: [...state.prefix, name].join(" > "), options: options ?? {}, body });
}

export function describe(name: string, body: () => void): void {
  const state = collector();
  state.prefix.push(name);
  try { body(); } finally { state.prefix.pop(); }
}

export function tier(value: string): void {
  const state = collector();
  if (!TIERS.includes(value)) throw new Error("tier non valido: " + String(value));
  if (state.tier !== undefined || state.tests.length) throw new Error("tier() va chiamato una volta, in cima al file");
  state.tier = value;
}

export const mock = {
  store(on: KitOn, entries: Readonly<Record<string, unknown>> = {}): void {
    const values = new Map(Object.entries(entries));
    on("store.get", (_$, e) => structuredClone(values.get(String(e.key))));
    on("store.set", (_$, e) => { values.set(String(e.key), structuredClone(e.value)); return undefined; });
    on("store.delete", (_$, e) => { values.delete(String(e.key)); return undefined; });
    on("store.keys", () => [...values.keys()]);
  },
  env(on: KitOn, variables: Readonly<Record<string, string>>): void {
    const values = new Map(Object.entries(variables));
    on("env.get", (_$, e) => values.get(String(e.name)));
    on("env.set", (_$, e) => { values.set(String(e.name), String(e.value)); return undefined; });
  },
  session(on: KitOn): { appended(): readonly Data[] } {
    const appended: Data[] = [];
    on("session.append", (_$, e) => { appended.push(structuredClone(e)); return {}; });
    return { appended: () => [...appended] };
  },
  clock(): never {
    throw new Error("mock.clock non e' disponibile in Talos: il clock delle mod non passa dagli hook");
  },
};
