import { isDeepStrictEqual } from "node:util";
import type { MiddlewareRegistry, MiddlewareNext } from "./middleware.js";

export interface CommandDescription {
  readonly name: string; readonly description: string; readonly source: string;
  readonly plugin?: string; readonly argumentHint?: string; readonly immediate?: boolean;
}

export async function describeCommands(catalog: readonly CommandDescription[], middleware: MiddlewareRegistry, signal: AbortSignal) {
  const described = [];
  for (const command of catalog) {
    signal.throwIfAborted();
    const provider: MiddlewareNext["origin"] = command.plugin ? { plugin: command.plugin, tier: "user" } : { plugin: "engine", tier: "core" };
    const input = { command: command.name, description: command.description, argumentHint: command.argumentHint,
      immediate: command.immediate ?? false, isHidden: false, provider };
    try {
      const result = await middleware.dispatch("command.describe", input, async value => {
        if (value.command !== input.command || value.immediate !== input.immediate || !isDeepStrictEqual(value.provider, provider)) throw new Error("Identità command.describe modificata");
        return value;
      }, { signal, validateResult: value => {
        const result = value as Record<string, unknown> | undefined;
        if (!result || typeof result !== "object" || Array.isArray(result) || typeof result.description !== "string"
          || result.argumentHint !== undefined && typeof result.argumentHint !== "string"
          || result.isHidden !== undefined && typeof result.isHidden !== "boolean") throw new Error("Metadati comando non validi");
      } }) as Record<string, unknown>;
      if (!result || typeof result.description !== "string" || result.argumentHint !== undefined && typeof result.argumentHint !== "string"
        || result.isHidden !== undefined && typeof result.isHidden !== "boolean") throw new Error("Metadati comando non validi");
      if (!result.isHidden) described.push({ ...command, description: result.description,
        ...(typeof result.argumentHint === "string" ? { argumentHint: result.argumentHint } : {}) });
    } catch (error) { signal.throwIfAborted(); described.push(command); }
  }
  return described;
}
