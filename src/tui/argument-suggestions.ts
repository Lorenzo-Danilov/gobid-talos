import { RESPONSE_STYLES } from "../core/response-style.js";
import type { ModCompletion } from "./mod-autocomplete.js";

export interface ArgumentValue { readonly value: string; readonly description: string }

export interface ArgumentSources {
  readonly efforts: () => readonly ArgumentValue[];
  readonly models: () => readonly ArgumentValue[];
  readonly mcp: () => readonly ArgumentValue[];
}

const MAX_ROWS = 50;
const FRESH_MS = 2000;
const COMMAND = /^\/([a-z-]+)[ \t]+/;
const FIXED: Readonly<Record<string, readonly string[]>> = {
  verbosity: ["low", "medium", "high"],
  "reduced-motion": ["system", "on", "off"],
  "screen-reader": ["on", "off"],
  style: RESPONSE_STYLES,
};

function valuesFor(command: string, sources: ArgumentSources): readonly ArgumentValue[] | undefined {
  if (command === "effort") return sources.efforts();
  if (command === "model" || command === "models") return sources.models();
  if (command === "mcp") return sources.mcp();
  return Object.hasOwn(FIXED, command) ? FIXED[command]!.map(value => ({ value, description: "" })) : undefined;
}

export function matchArguments(values: readonly ArgumentValue[], typed: string, limit = MAX_ROWS): readonly ArgumentValue[] {
  const query = typed.toLowerCase();
  if (values.some(item => item.value.toLowerCase() === query)) return [];
  const starts = values.filter(item => item.value.toLowerCase().startsWith(query));
  const tail = values.filter(item => !starts.includes(item) && item.value.toLowerCase().includes(query));
  return [...starts, ...tail].slice(0, limit);
}

export class ArgumentSuggestions {
  private memo?: { readonly text: string; readonly at: number; readonly rows: readonly ModCompletion[] };
  constructor(private readonly sources: ArgumentSources, private readonly now: () => number = Date.now) {}

  suggestions(text: string, cursor: number): readonly ModCompletion[] {
    const lead = COMMAND.exec(text);
    if (!lead || cursor !== text.length) return [];
    if (this.memo?.text === text && this.now() - this.memo.at < FRESH_MS) return this.memo.rows;
    const start = lead[0].length, values = valuesFor(lead[1]!, this.sources) ?? [];
    const rows = matchArguments(values, text.slice(start)).map(({ value, description }): ModCompletion =>
      ({ name: value, description, value, replace: { start, end: cursor } }));
    this.memo = { text, at: this.now(), rows };
    return rows;
  }
}
