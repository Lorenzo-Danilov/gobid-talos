import type { Message, ToolResultPart } from "./types.js";
import { ToolOutputStore } from "./tool-result-store.js";
import { compressToolOutput, type ToolCompressOptions } from "./tool-compress.js";
import { createHash } from "node:crypto";
import { effectiveToolName } from "./effort.js";
import { estimateTokens } from "./token-estimate.js";

const SELF_BOUNDED_PRODUCERS: ReadonlySet<string> = new Set(["output_page", "read_file", "web_fetch"]);

export function projectToolResult(
  result: ToolResultPart, producer: string, store: ToolOutputStore | null, minTokens: number,
  compression: ToolCompressOptions, retrievedId = "",
): ToolResultPart {
  if (!store || (result.isError && result.output.length <= 12_000)) return result;
  let compressed = compressToolOutput(result.output, producer, compression);
  const limited = !SELF_BOUNDED_PRODUCERS.has(producer) && compressed.length > 12_000;
  if (limited) {
    compressed = compressed.slice(0, 12_000) + "\n[anteprima limitata; leggi le pagine necessarie dall'output integrale]";
  }
  const pages = [...new Set([...result.output.matchAll(/output_page id="(tr\d+)"/g)].map((match) => match[1]!))];
  const inherited = result._meta?.["talosArtifact"] as { id?: string } | undefined;
  const inheritedEntry = inherited?.id ? store.entry(inherited.id) : null;
  const sameContent = inheritedEntry?.sha256 === createHash("sha256").update(result.output).digest("hex");
  const alias = limited ? "" : retrievedId || (pages.length === 1 ? pages[0]! : "") || (sameContent ? inheritedEntry!.id : "");
  const entry = alias ? store.alias(result.callId, alias)
    : compressed !== result.output || estimateTokens(result.output) >= minTokens
      ? store.put(result.callId, producer, result.output, result) : null;
  if (!entry) return result;
  return {
    ...result,
    output: compressed === result.output ? result.output
      : compressed + '\n[output integrale: output_page id="' + entry.id + '"]',
    _meta: { ...result._meta, talosArtifact: { id: entry.id, scope: store.scope, name: entry.name, sha256: entry.sha256 ?? "", chars: entry.chars } },
  };
}

interface HistoricalProjection {
  readonly store: ToolOutputStore;
  readonly compression: ToolCompressOptions;
  readonly producer: string;
  readonly projected: ToolResultPart;
}

const historicalProjections = new WeakMap<ToolResultPart, HistoricalProjection>();

function projectHistoricalResult(
  part: ToolResultPart, producer: string, store: ToolOutputStore | null, compression: ToolCompressOptions,
): ToolResultPart {
  if (!store) return projectToolResult(part, producer, store, 1000, compression);
  const cached = historicalProjections.get(part);
  if (cached && cached.store === store && cached.compression === compression && cached.producer === producer) return cached.projected;
  const projected = projectToolResult(part, producer, store, 1000, compression);
  if (projected !== part) historicalProjections.set(part, { store, compression, producer, projected });
  return projected;
}

export function boundHistoricalToolResults(
  messages: readonly Message[], store: ToolOutputStore | null, compression: ToolCompressOptions,
): readonly Message[] {
  const names = new Map<string, string>();
  return messages.map(message => {
    let changed = false;
    const content = message.content.map(part => {
      if (part.type === "tool_call") names.set(part.id, effectiveToolName(part.name, part.input));
      if (part.type !== "tool_result" || part.output.length <= 12_300) return part;
      const producer = names.get(part.callId) ?? "tool";
      if (producer === "output_page") return part;
      const projected = projectHistoricalResult(part, producer, store, compression);
      if (projected !== part) changed = true;
      return projected;
    });
    return changed ? { ...message, content } : message;
  });
}

export function visibleOutputPages(messages: readonly Message[]): ReadonlySet<string> {
  const calls = new Map<string, { id: string; page: number }>();
  const visible = new Set<string>();
  for (const message of messages) for (const part of message.content) {
    if (part.type === "tool_call" && effectiveToolName(part.name, part.input) === "output_page") {
      const args = part.name === "execute" || part.name === "tool_invoke" ? part.input["args"] : part.input;
      if (args && typeof args === "object" && !Array.isArray(args)) {
        const input = args as Record<string, unknown>;
        if (typeof input["id"] === "string") {
          const id = input["id"];
          calls.set(part.id, { id, page: Number(input["page"]) || (id.startsWith("tr") ? 1 : 2) });
        }
      }
    }
    if (part.type !== "tool_result" || part.isError) continue;
    const call = calls.get(part.callId);
    if (call && /pagina\s+\d+\/\d+/.test(part.output) && !/\[TOOL_RESULT_REF/.test(part.output)) {
      visible.add(call.id + ":" + call.page);
    }
  }
  return visible;
}
