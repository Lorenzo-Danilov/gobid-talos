import { lstatSync } from "node:fs";
import { dirname } from "node:path";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";

const LIMIT = 4 * 1024 * 1024;
function storeKey(value: unknown): string {
  if (typeof value !== "string" || !/^[\w.:-]{1,200}$/.test(value) || ["__proto__", "constructor", "prototype"].includes(value)) throw new Error("Chiave store mod non valida");
  return value;
}
function checkPath(file: string): void {
  for (let path = file; ; path = dirname(path)) {
    try { if (lstatSync(path).isSymbolicLink()) throw new Error("Link simbolico nello store mod"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    if (dirname(path) === path) return;
  }
}
function serializable(value: unknown): unknown {
  let text: string | undefined;
  try {
    text = JSON.stringify(value, (_key, item: unknown) => {
      if (typeof item === "function" || typeof item === "symbol" || typeof item === "bigint") throw new Error("Valore non JSON");
      return item;
    });
  } catch { throw new Error("Valore store mod non serializzabile"); }
  if (text === undefined || Buffer.byteLength(text) > LIMIT) throw new Error("Valore store mod non valido o oltre 4 MiB");
  return JSON.parse(text);
}
export function createModStore(file: string) {
  const read = () => { checkPath(file); return readConfigObject(file); };
  return {
    get(name: string): unknown { const id = storeKey(name), data = read(); return Object.hasOwn(data, id) ? data[id] : undefined; },
    keys(): string[] { return Object.keys(read()); },
    set(name: string, value: unknown): void {
      const id = storeKey(name), canonical = serializable(value); checkPath(file);
      updateConfigObject(file, current => {
        checkPath(file);
        const next = { ...current, [id]: canonical };
        if (Buffer.byteLength(JSON.stringify(next, null, 2) + "\n") > LIMIT) throw new Error("Store mod oltre 4 MiB");
        return next;
      });
    },
    delete(name: string): void {
      const id = storeKey(name); checkPath(file);
      updateConfigObject(file, current => { checkPath(file); delete current[id]; return current; });
    },
  };
}
