import { errorText } from "../core/values.js";
import type { SpawnAgentSpec } from "../core/types.js";

export function validateTeamGraph(members: readonly SpawnAgentSpec[]): void {
  if (!members.length) throw new Error("nessun collaboratore indicato");
  const bySlug = new Map(members.map((member) => [member.slug, member]));
  if (bySlug.size !== members.length) throw new Error("slug duplicati nel team");
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (slug: string): void => {
    if (visiting.has(slug)) throw new Error(`dipendenza ciclica: ${slug}`);
    if (visited.has(slug)) return;
    const member = bySlug.get(slug);
    if (!member) throw new Error(`dipendenza sconosciuta: ${slug}`);
    visiting.add(slug);
    for (const dependency of member.after ?? []) visit(dependency);
    visiting.delete(slug);
    visited.add(slug);
  };
  for (const member of members) {
    if (!member.slug.trim()) throw new Error("slug vuoto");
    visit(member.slug);
  }
}

export async function scheduleTeam<T extends { readonly ok: boolean }>(options: {
  readonly members: readonly SpawnAgentSpec[];
  readonly concurrency: number;
  readonly signal: AbortSignal;
  readonly compatible: (left: SpawnAgentSpec, right: SpawnAgentSpec) => boolean;
  readonly run: (member: SpawnAgentSpec, index: number) => Promise<T>;
  readonly failure: (member: SpawnAgentSpec, reason: string) => T;
  readonly settled?: (member: SpawnAgentSpec, result: T) => void;
}): Promise<T[]> {
  const { members, signal } = options;
  validateTeamGraph(members);
  const limit = Number.isFinite(options.concurrency) ? Math.max(1, Math.trunc(options.concurrency)) : 1;
  const indices = new Map(members.map((member, index) => [member.slug, index]));
  const pending = new Set(members.map((_, index) => index));
  const running = new Map<number, Promise<void>>();
  const results: T[] = new Array(members.length);
  const finish = (index: number, result: T): void => {
    results[index] = result;
    options.settled?.(members[index]!, result);
  };
  while (pending.size || running.size) {
    for (const index of pending) {
      const member = members[index]!;
      const failed = (member.after ?? []).filter((slug) => results[indices.get(slug)!]?.ok === false);
      if (signal.aborted || failed.length) {
        pending.delete(index);
        finish(index, options.failure(member, signal.aborted ? "arrestato prima dell'avvio" : `prerequisiti falliti: ${failed.join(", ")}`));
        continue;
      }
      if (running.size >= limit || !(member.after ?? []).every((slug) => results[indices.get(slug)!]?.ok)) continue;
      if ([...running.keys()].some((active) => !options.compatible(member, members[active]!))) continue;
      pending.delete(index);
      const work = Promise.resolve().then(() => options.run(member, index))
        .catch((error: unknown) => options.failure(member, errorText(error)))
        .then((result) => { finish(index, result); })
        .finally(() => { running.delete(index); });
      running.set(index, work);
    }
    if (running.size) await Promise.race(running.values());
    else if (pending.size) {
      const canProgress = [...pending].some((index) => (members[index]!.after ?? []).some((slug) => results[indices.get(slug)!]?.ok === false));
      if (!canProgress) throw new Error("team senza task eseguibili: controlla dipendenze e aree");
    }
  }
  return results;
}
