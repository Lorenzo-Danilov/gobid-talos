import { appendFileSync, existsSync, readFileSync } from "node:fs";

export function loadOpLog<T extends { readonly id: string }>(file: string): Map<string, T> {
  const items = new Map<string, T>();
  if (!existsSync(file)) return items;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const { op, ...item } = JSON.parse(line) as T & { readonly op?: "upsert" | "delete" };
      if (op === "delete") items.delete(item.id);
      else items.set(item.id, item as unknown as T);
    } catch { }
  }
  return items;
}

export function appendUpsert(file: string, item: { readonly id: string }): void {
  appendFileSync(file, JSON.stringify({ ...item, op: "upsert" }) + "\n", "utf8");
}

export function appendDelete(file: string, id: string): void {
  appendFileSync(file, JSON.stringify({ op: "delete", id }) + "\n", "utf8");
}
