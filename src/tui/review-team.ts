import type { ReviewEntry, ReviewStore } from "./review-store.js";
import { agentLabel } from "./agent-label.js";

export function teamEntries(store: ReviewStore): readonly ReviewEntry[] {
  const groups = new Map<string, ReviewEntry[]>();
  for (const entry of store.entries()) {
    if (entry.actor === "Talos") continue;
    groups.set(entry.actor, [...(groups.get(entry.actor) ?? []), entry]);
  }
  return [...groups].map(([actor, entries]) => {
    const lifecycle = entries.filter(e => e.id.startsWith("team:")).at(-1);
    const active = entries.filter(e => e.kind === "tool" && e.state === "running");
    const problems = entries.filter(e => e.state === "error" || e.state === "stopped");
    const files = new Set(entries.filter(e => e.change || e.kind === "file").map(e => e.target));
    const latest = [...entries].sort((a, b) => (a.endedAt ?? a.startedAt ?? 0) - (b.endedAt ?? b.startedAt ?? 0)).at(-1)!;
    const current = active.map(e => `${e.title}: ${e.target}`).join(" · ");
    const state = lifecycle?.state ?? (active.length ? "running" : "info");
    const goal = lifecycle?.target ?? "Incarico non disponibile";
    const status = entries.find(e => e.id.startsWith("status:"));
    const waiting = state === "running" && status && /attes|conferm|permess|domand/i.test(status.target)
      && (status.startedAt ?? 0) >= (latest.endedAt ?? latest.startedAt ?? 0);
    const activity = (waiting ? status.target : "") || current || (state !== "running" ? lifecycle?.output : "") || `${latest.title}: ${latest.target}`;
    return { id: `agent:${actor}`, actor, kind: "team" as const, title: agentLabel(actor),
      state, target: `${agentLabel(actor)} · ${state === "running" ? "in corso" : state === "ok" ? "concluso" : state === "error" ? "errore" : state === "stopped" ? "interrotto" : lifecycle?.output?.startsWith("In coda") ? "in coda" : "stato non disponibile"} · ${activity}`,
      output: `Incarico: ${goal}\nRuolo: ${lifecycle?.role ?? "non disponibile"}\nRisponde a: ${agentLabel(lifecycle?.parent ?? "main")}\nAttività: ${activity}\n${active.length} tool attivi · ${files.size} file · ${problems.length} problemi\nEventi disponibili: ${entries.length}`,
      startedAt: lifecycle?.startedAt, endedAt: lifecycle?.endedAt };
  });
}
