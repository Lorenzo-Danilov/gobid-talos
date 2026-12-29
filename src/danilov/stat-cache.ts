import { readFileSync, statSync } from "node:fs";

export interface StatCache<T> {
  read(path: string): T | null;
}

export function createStatCache<T>(parse: (raw: string) => T, limit = 256): StatCache<T> {
  const entries = new Map<string, { readonly key: string; readonly value: T }>();
  return {
    read(path: string): T | null {
      let key: string;
      try {
        const s = statSync(path, { bigint: true });
        key = `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
      } catch {
        entries.delete(path);
        return null;
      }
      const hit = entries.get(path);
      if (hit && hit.key === key) return hit.value;
      let raw: string;
      try {
        raw = readFileSync(path, "utf8");
      } catch {
        entries.delete(path);
        return null;
      }
      const value = parse(raw);
      entries.delete(path);
      entries.set(path, { key, value });
      if (entries.size > limit) entries.delete(entries.keys().next().value as string);
      return value;
    },
  };
}
