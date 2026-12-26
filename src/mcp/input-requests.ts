import { recordOrEmpty } from "../core/values.js";
import { answerElicitation } from "./elicitation.js";
import type { McpRoot } from "./roots.js";
import { answerSampling } from "./sampling.js";
import type { McpInteraction } from "./ssh-auth.js";

export interface InputHost { readonly interaction?: McpInteraction; readonly roots: () => readonly McpRoot[]; readonly signal: AbortSignal }

export async function answerInputRequests(requests: unknown, host: InputHost, answered: ReadonlySet<string> = new Set()): Promise<Readonly<Record<string, unknown>>> {
  const entries = Object.entries(recordOrEmpty(requests)).filter(([key]) => !answered.has(key));
  if (entries.length > 16) throw new Error("Il server MCP chiede troppi dati insieme");
  const responses: [string, unknown][] = [];
  for (const [key, raw] of entries) {
    const request = recordOrEmpty(raw), params = recordOrEmpty(request["params"]);
    if (request["method"] === "elicitation/create") responses.push([key, await answerElicitation(params, host.interaction, host.signal)]);
    else if (request["method"] === "roots/list") responses.push([key, { roots: host.roots() }]);
    else if (request["method"] === "sampling/createMessage") responses.push([key, await answerSampling(params, host.interaction, host.signal)]);
    else throw new Error("Il server MCP richiede un metodo non supportato");
  }
  return Object.fromEntries(responses);
}
