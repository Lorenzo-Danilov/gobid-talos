import type { MiddlewareRegistry } from "../extensions/middleware.js";

export interface TipCandidate { readonly id: string; readonly label: string }

export class ModTipChoice {
  private readonly chosen = new Map<number, string | null>();
  private readonly pending = new Set<number>();
  constructor(private readonly options: { registry: MiddlewareRegistry; lifetime: AbortSignal; changed(): void }) {}

  choose(slot: number, candidates: readonly TipCandidate[]): string | null | undefined {
    if (this.options.lifetime.aborted || !this.options.registry.has("ui.tip")) return undefined;
    if (this.chosen.has(slot)) return this.chosen.get(slot);
    if (!this.pending.has(slot)) this.ask(slot, candidates);
    return null;
  }

  private ask(slot: number, candidates: readonly TipCandidate[]): void {
    this.pending.add(slot);
    const fallback = candidates[slot % candidates.length]?.id ?? null;
    const input = { candidates: candidates.map((tip, index) => ({ id: tip.id, source: "shipped", priority: candidates.length - index, label: tip.label,
      sessionsSinceShown: null })) };
    const signal = AbortSignal.any([this.options.lifetime, AbortSignal.timeout(3000)]);
    void this.options.registry.dispatch("ui.tip", input, async () => ({ id: fallback }), { signal })
      .then(result => {
        const id = result && typeof result === "object" ? (result as { id?: unknown }).id : undefined;
        return id === null ? null : typeof id === "string" && candidates.some(tip => tip.id === id) ? id : fallback;
      }, () => fallback)
      .then(id => {
        if (this.options.lifetime.aborted) return;
        this.chosen.set(slot, id); this.pending.delete(slot);
        if (this.chosen.size > 64) this.chosen.delete(this.chosen.keys().next().value!);
        this.options.changed();
      });
  }
}
