import type { ToolContext } from "../core/types.js";
import type { CommandRunner } from "./command-service.js";

export function pinnedRunner(ctx: ToolContext, fallback: () => CommandRunner | undefined): () => CommandRunner | undefined {
  const client = ctx.commandClient;
  return () => client ? ctx.commandClient === client ? client.runner : undefined : fallback();
}
