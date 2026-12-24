import type { MiddlewareRegistry } from "../extensions/middleware.js";

export interface ModCompletion { readonly name: string; readonly description: string; readonly value: string; readonly pick?: boolean; readonly open?: boolean; readonly replace: { readonly start: number; readonly end: number } }

const MAX_ROWS = 20;

export function tokenAt(text: string, cursor: number): { token: string; start: number } | undefined {
  const match = /\S+$/.exec(text.slice(0, cursor));
  return match ? { token: match[0], start: match.index } : undefined;
}

export class ModAutocomplete {
  private key = "";
  private rows: readonly ModCompletion[] = [];
  private sequence = 0;
  constructor(private readonly options: { registry: MiddlewareRegistry; lifetime: AbortSignal; changed(): void }) {}

  suggestions(text: string, cursor: number): readonly ModCompletion[] {
    if (this.options.lifetime.aborted || !this.options.registry.has("prompt.autocomplete") || text.startsWith("/")) return [];
    const found = tokenAt(text, cursor);
    if (!found) { this.key = ""; this.rows = []; return []; }
    const key = JSON.stringify([text, cursor]);
    if (key !== this.key) { this.key = key; this.rows = []; this.ask(key, text, cursor, found); }
    return this.rows;
  }

  private ask(key: string, text: string, cursor: number, found: { token: string; start: number }): void {
    const sequence = ++this.sequence;
    const signal = AbortSignal.any([this.options.lifetime, AbortSignal.timeout(3000)]);
    void this.options.registry.dispatch("prompt.autocomplete", { text, cursor, token: found.token, start: found.start }, async () => ({ suggestions: [] }), { signal })
      .then(result => {
        if (sequence !== this.sequence || key !== this.key || this.options.lifetime.aborted) return;
        const list = result && typeof result === "object" && Array.isArray((result as { suggestions?: unknown }).suggestions) ? (result as { suggestions: unknown[] }).suggestions : [];
        this.rows = list.flatMap(row => {
          if (!row || typeof row !== "object") return [];
          const { text: value, label, description } = row as Record<string, unknown>;
          if (typeof value !== "string" || !value || value.length > 1000 || /[\x00-\x1f\x7f]/.test(value)) return [];
          const shown = typeof label === "string" && label ? label : value;
          const completion: ModCompletion = { name: shown, description: typeof description === "string" ? description : "", value, replace: { start: found.start, end: cursor } };
          return [completion];
        }).slice(0, MAX_ROWS);
        if (this.rows.length) this.options.changed();
      }, () => {});
  }
}

export function applyCompletion(text: string, choice: ModCompletion): { text: string; cursor: number } {
  const value = choice.value;
  return { text: text.slice(0, choice.replace.start) + value + text.slice(choice.replace.end), cursor: choice.replace.start + value.length };
}
