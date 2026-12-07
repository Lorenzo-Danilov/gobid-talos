import type { ReviewEntry, ReviewStore } from "./review-store.js";

export function fileChanges(store: ReviewStore, target: string): readonly ReviewEntry[] {
  return store.entries().filter(e => e.target === target && (e.change || e.kind === "file"));
}

export function fileEntries(store: ReviewStore): readonly ReviewEntry[] {
  const groups = new Map<string, ReviewEntry[]>();
  for (const entry of store.entries()) {
    if (!entry.change && entry.kind !== "file") continue;
    const entries = groups.get(entry.target) ?? [];
    entries.push(entry);
    groups.set(entry.target, entries);
  }
  return [...groups].map(([target, entries]) => {
    const latest = entries.at(-1)!;
    const count = entries.length;
    return { id: `file:${target}`, kind: "file", title: `${count} ${count === 1 ? "modifica" : "modifiche"}`,
      target, actor: [...new Set(entries.map(e => e.actor))].join(", "),
      state: entries.some(e => e.state === "running") ? "running" : latest.state,
      output: entries.map(e => `${e.title}\n${e.output ?? ""}`).join("\n") };
  });
}
