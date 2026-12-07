import { isDeepStrictEqual } from "node:util";
import type { MiddlewareRegistry, MiddlewareNext } from "./middleware.js";

export type ConfigurationValue = string | number | boolean | readonly string[];
export interface ConfigurationRow {
  readonly key: string; readonly label: string; readonly description?: string;
  readonly kind: "boolean" | "choice" | "text" | "number"; readonly options?: readonly string[] | (() => readonly string[]);
  readonly provider: MiddlewareNext["origin"]; readonly isLocked?: boolean | (() => boolean);
  read(): ConfigurationValue;
  write?(value: ConfigurationValue, signal: AbortSignal): void | Promise<void>;
}

export class ConfigurationRegistry {
  private readonly rows = new Map<string, ConfigurationRow>();
  private readonly writes = new Map<string, Promise<void>>();
  constructor(private readonly middleware: MiddlewareRegistry) {}
  has(key: string): boolean { return this.rows.has(key); }
  register(row: ConfigurationRow): () => void {
    if (!/^[\w.:-]{1,200}$/.test(row.key) || row.provider.plugin !== "engine" && !row.key.startsWith(row.provider.plugin + ".")) throw new Error("Chiave configurazione estranea al provider");
    const previous = this.rows.get(row.key);
    if (previous && previous.provider.plugin !== row.provider.plugin) throw new Error("Riga configurazione già posseduta da un altro provider");
    const stored = { ...row, provider: Object.freeze({ ...row.provider }) }; this.rows.set(row.key, stored);
    return () => { if (this.rows.get(row.key) === stored) this.rows.delete(row.key); };
  }
  private locked(row: ConfigurationRow): boolean { return !row.write || (typeof row.isLocked === "function" ? row.isLocked() : row.isLocked === true); }
  private choices(row: ConfigurationRow): readonly string[] | undefined { return typeof row.options === "function" ? row.options() : row.options; }
  async list(signal: AbortSignal, presentation: ReadonlyMap<string, { label: string; description?: string }> = new Map()) {
    const result = [];
    for (const row of this.rows.values()) {
      signal.throwIfAborted();
      const display = presentation.get(row.key) ?? row;
      const input = { key: row.key, label: display.label, description: display.description, isHidden: false, provider: row.provider };
      const value = await this.middleware.dispatch("config.describe", input, async final => {
        if (final.key !== row.key || !isDeepStrictEqual(final.provider, row.provider)) throw new Error("Identità config.describe modificata");
        return final;
      }, { signal, validateResult: result => {
        const value = result as Record<string, unknown> | undefined;
        if (!value || typeof value !== "object" || Array.isArray(value) || value.deny !== undefined && typeof value.deny !== "string"
          || !value.deny && (typeof value.label !== "string" || value.description !== undefined && typeof value.description !== "string"
            || value.isHidden !== undefined && typeof value.isHidden !== "boolean")) throw new Error("Metadati config.describe non validi");
      } }) as Record<string, unknown> | undefined;
      if (!value || value.deny || value.isHidden === true) continue;
      if (typeof value.label !== "string" || value.description !== undefined && typeof value.description !== "string" || value.isHidden !== undefined && typeof value.isHidden !== "boolean") throw new Error("Metadati config.describe non validi");
      result.push({ key: row.key, label: value.label, ...(typeof value.description === "string" ? { description: value.description } : {}),
        kind: row.kind, value: structuredClone(row.read()), ...(this.choices(row) ? { options: [...this.choices(row)!] } : {}), provider: row.provider, isLocked: this.locked(row) });
    }
    return result;
  }
  async set(input: { key: string; value: unknown }, options: { signal: AbortSignal; origin: Record<string, unknown>;
    confirm(detail: string, signal: AbortSignal): Promise<boolean>; revalidate?(): void }) {
    const row = this.rows.get(input.key); if (!row) throw new Error("Riga configurazione sconosciuta: " + input.key);
    const previous = structuredClone(row.read()), event = { key: row.key, value: input.value, previous, provider: row.provider, origin: options.origin };
    const result = await this.middleware.dispatch("config.set", event, async (final, signal) => {
      signal.throwIfAborted(); options.revalidate?.();
      if (final.key !== row.key || !isDeepStrictEqual(final.previous, previous) || !isDeepStrictEqual(final.provider, row.provider) || !isDeepStrictEqual(final.origin, options.origin)) throw new Error("Campi riservati config.set modificati");
      const validate = () => {
        if (this.rows.get(row.key) !== row || this.locked(row) || !isDeepStrictEqual(row.read(), previous)) throw new Error("Riga configurazione bloccata o cambiata durante la modifica");
        const value = final.value;
        if (row.kind === "boolean" ? typeof value !== "boolean" : row.kind === "number" ? typeof value !== "number" || !Number.isFinite(value)
          : row.kind === "choice" ? typeof value !== "string" || !this.choices(row)?.includes(value)
          : !(typeof value === "string" && value.length <= 30000 || Array.isArray(value) && value.length <= 100 && value.every(item => typeof item === "string" && item.length <= 30000))) throw new Error("Valore non compatibile con la riga configurazione");
      };
      validate();
      if (!await options.confirm(`${row.key}: ${JSON.stringify(final.value)}`, signal)) return { deny: "Modifica configurazione non autorizzata" };
      const prior = this.writes.get(row.key) ?? Promise.resolve();
      let release!: () => void;
      const pending = new Promise<void>(resolve => { release = resolve; });
      this.writes.set(row.key, pending);
      try {
        await prior;
        signal.throwIfAborted(); options.revalidate?.(); validate();
        await row.write!(final.value as ConfigurationValue, signal);
        return { value: structuredClone(row.read()) };
      } finally { release(); if (this.writes.get(row.key) === pending) this.writes.delete(row.key); }
    }, { signal: options.signal, validateResult: value => {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Risposta config.set non valida");
      const result = value as Record<string, unknown>;
      if (typeof result.deny !== "string" && (!Object.hasOwn(result, "value") ||
        !(typeof result.value === "string" || typeof result.value === "boolean" || typeof result.value === "number" && Number.isFinite(result.value)
          || Array.isArray(result.value) && result.value.every(item => typeof item === "string")))) throw new Error("Risposta config.set non valida");
    } }) as Record<string, unknown> | undefined;
    if (!result || !Object.hasOwn(result, "value") && typeof result.deny !== "string") throw new Error("Risposta config.set non valida");
    return result;
  }
}
