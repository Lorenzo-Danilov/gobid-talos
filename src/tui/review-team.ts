import { tr } from "./i18n.js";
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
    const goal = lifecycle?.target ?? tr("Incarico non disponibile", "Assignment not available");
    const status = entries.find(e => e.id.startsWith("status:"));
    const waiting = state === "running" && status && /attes|conferm|permess|domand/i.test(status.target)
      && (status.startedAt ?? 0) >= (latest.endedAt ?? latest.startedAt ?? 0);
    const activity = (waiting ? status.target : "") || current || (state !== "running" ? lifecycle?.output : "") || `${latest.title}: ${latest.target}`;
    return { id: `agent:${actor}`, actor, kind: "team" as const, title: agentLabel(actor),
      state, target: `${agentLabel(actor)} · ${state === "running" ? tr("in corso", "in progress") : state === "ok" ? tr("concluso", "finished") : state === "error" ? tr("errore", "error") : state === "stopped" ? tr("interrotto", "stopped") : lifecycle?.output?.startsWith("In coda") ? tr("in coda", "waiting") : tr("stato non disponibile", "status not available")} · ${activity}`,
      output: tr("Incarico: {p0}\nRuolo: {p1}\nRisponde a: {p2}\nAttività: {p3}\n{p4} strumenti in uso · {p5} file · {p6} problemi\nOperazioni registrate: {p7}", "Assignment: {p0}\nRole: {p1}\nReports to: {p2}\nActivity: {p3}\n{p4} tools in use · {p5} files · {p6} problems\nRecorded operations: {p7}", { p0: goal, p1: (lifecycle?.role ?? tr("non disponibile", "not available")), p2: agentLabel(lifecycle?.parent ?? "main"), p3: activity, p4: active.length, p5: files.size, p6: problems.length, p7: entries.length }),
      startedAt: lifecycle?.startedAt, endedAt: lifecycle?.endedAt };
  });
}
