import type { Harness } from "../core/bootstrap.js";
import { buildContextLedger, type ContextLedger } from "../core/context-ledger.js";
import { contextWindowFor, estimateMessagesTokens, estimateToolDefinitionTokens } from "../core/compaction.js";
import { applyToolResultDemotion, planToolResultDemotion, toolIndexPolicy,
  applyMediaEviction, mediaBudgetPolicy, planMediaEviction } from "../core/tool-result-index.js";
import { ToolOutputStore } from "../core/tool-result-store.js";
import type { Message, ToolDef } from "../core/types.js";
import { autoCompactThreshold, contextPolicy, workingContextLimits } from "../core/context-policy.js";
import { maxInputFor, resolveMaxTokens } from "../core/model-limits.js";

type ContextSource = Pick<Harness, "config" | "env" | "session" | "tools">;
export interface ContextArchiveBlock {
  readonly tokens: number;
  readonly at: number;
}
export type ContextPartKey = "messages" | "tools" | "mcp" | "system";
export interface ContextPart {
  readonly key: ContextPartKey;
  readonly tokens: number;
}

export function contextParts(slices: readonly { readonly key: string; readonly tokens: number }[], mcpTokens: number): readonly ContextPart[] {
  const sum = (test: (key: string) => boolean): number => slices.reduce((total, slice) => total + (test(slice.key) ? slice.tokens : 0), 0);
  const toolTokens = sum(key => key === "tools");
  const mcp = Math.min(toolTokens, Math.max(0, mcpTokens));
  return [
    { key: "messages" as const, tokens: sum(key => key.startsWith("history-")) },
    { key: "tools" as const, tokens: toolTokens - mcp },
    { key: "mcp" as const, tokens: mcp },
    { key: "system" as const, tokens: sum(key => key !== "tools" && !key.startsWith("history-")) },
  ];
}

export interface ContextReading {
  readonly parts?: readonly ContextPart[];
  readonly tokens: number;
  readonly window: number;
  readonly archived: readonly ContextArchiveBlock[];
  readonly nodes: number;
  readonly workingTarget?: number;
  readonly checkpointAt?: number;
  readonly autoCompactAt?: number;
}

export class ContextMeter {
  private cache?: { session: ContextSource["session"]; history: readonly Message[]; defs: readonly ToolDef[];
    key: string; system: string; reading: ContextReading };
  private observed?: { session: ContextSource["session"]; model: string; system: string; window: number; offset: number };
  private archive?: { session: ContextSource["session"]; boundary: string; blocks: readonly ContextArchiveBlock[] };
  private archiveTokens = new WeakMap<Message, number>();

  reset(): void {
    this.cache = undefined; this.observed = undefined; this.archive = undefined;
    this.archiveTokens = new WeakMap();
  }

  private archivedPrefix(session: ContextSource["session"], boundary: string): readonly ContextArchiveBlock[] {
    if (this.archive?.session === session && this.archive.boundary === boundary) return this.archive.blocks;
    const nodes = session.nodeChain();
    const cutoff = nodes.findIndex(node => node.id === boundary);
    const archived = nodes.slice(0, Math.max(0, cutoff)).map(node => {
      let tokens = this.archiveTokens.get(node.message);
      if (tokens === undefined) {
        tokens = estimateMessagesTokens([node.message]);
        this.archiveTokens.set(node.message, tokens);
      }
      return { tokens, at: node.ts };
    }).filter(block => block.tokens > 0);
    this.archive = { session, boundary, blocks: archived };
    return this.archive.blocks;
  }

  observe(source: ContextSource, ledger: ContextLedger): void {
    if (ledger.model !== source.config.model) return;
    this.cache = undefined;
    const baseline = this.baseline(source);
    this.observed = { session: source.session, model: ledger.model, system: source.config.system,
      window: ledger.window, offset: ledger.tokens - baseline.tokens };
  }

  read(source: ContextSource): ContextReading {
    const base = this.baseline(source);
    const last = this.observed;
    if (!last || last.session !== source.session || last.model !== source.config.model
      || last.system !== source.config.system || last.window !== base.window) return base;
    const tokens = Math.max(0, base.tokens + last.offset);
    const parts = base.parts?.map(part => part.key === "messages" ? { ...part, tokens: Math.max(0, part.tokens + last.offset) } : part);
    return { ...base, tokens, ...(parts ? { parts } : {}) };
  }

  private baseline(source: ContextSource): ContextReading {
    const { session, config, tools, env } = source;
    const history = session.history(), defs = tools.defs();
    const scaledPolicy = toolIndexPolicy(env, contextWindowFor(config.model, config.contextWindow));
    const mediaPolicy = mediaBudgetPolicy(env);
    const limits = workingContextLimits(contextPolicy(env), contextWindowFor(config.model, config.contextWindow),
      config.compaction.reserveTokens, resolveMaxTokens(config.maxTokens, config.model), maxInputFor(config.model),
      config.compaction.autoCompactTokens);
    const key = JSON.stringify([config.model, config.contextWindow, config.sessionDir, config.roomStoreId, scaledPolicy, mediaPolicy,
      limits, config.compaction.enabled, config.compaction.perRoom, contextPolicy(env).roomCompaction]);
    const cached = this.cache;
    if (cached && cached.session === session && cached.history === history && cached.defs === defs
      && cached.key === key && cached.system === config.system) return cached.reading;
    const store = scaledPolicy.enabled && config.sessionDir ? ToolOutputStore.open(config.sessionDir, config.roomStoreId ?? session.id) : null;
    let messages = applyMediaEviction(history, planMediaEviction({ messages: history, policy: mediaPolicy }));
    const demotion = planToolResultDemotion({ messages, policy: scaledPolicy, archivedId: id => store?.byCallId(id)?.id ?? null });
    messages = applyToolResultDemotion(messages, demotion);
    const ledger = buildContextLedger({ model: config.model, contextWindow: config.contextWindow,
      system: config.system, tools: defs, messages });
    const demoted = new Map(demotion.refs.map(ref => [ref.callId, ref.tokens]));
    const boundary = session.lastCompaction?.firstKeptId;
    const chain = session.nodeChain(boundary);
    const archived: ContextArchiveBlock[] = boundary && chain[0]?.id === boundary
      ? [...this.archivedPrefix(session, boundary)] : [];
    for (const node of chain) {
      const tokens = node.message.content.reduce((sum, part) =>
        sum + (part.type === "tool_result" ? demoted.get(part.callId) ?? 0 : 0), 0);
      if (tokens > 0) archived.push({ tokens, at: node.ts });
    }
    const parts = contextParts(ledger.slices, estimateToolDefinitionTokens(defs.filter(def => def.name.startsWith("mcp__"))));
    const reading = { parts, tokens: ledger.tokens, window: ledger.window, archived, nodes: session.nodeCount,
      ...(config.compaction.enabled ? { workingTarget: limits.active, autoCompactAt: autoCompactThreshold(contextPolicy(env), limits),
        ...(config.compaction.perRoom && contextPolicy(env).roomCompaction !== "never" ? { checkpointAt: limits.checkpoint } : {}),
      } : {}),
    };
    this.cache = { session, history, defs, key, system: config.system, reading };
    return reading;
  }
}

export function contextDetails(reading: ContextReading): readonly string[] {
  const archived = reading.archived.reduce((sum, block) => sum + block.tokens, 0);
  const fmt = (tokens: number): string => `~${Math.round(tokens).toLocaleString("it-IT")} token (${(100 * tokens / reading.window).toFixed(1)}%)`;
  return [
    `Attivo: ${fmt(reading.tokens)} · finestra ${reading.window.toLocaleString("it-IT")}`,
    `Archivio originale: ~${Math.round(archived).toLocaleString("it-IT")} token conservati fuori dal contesto attivo`,
    ...(reading.workingTarget ? [`Budget operativo: ~${Math.round(reading.workingTarget).toLocaleString("it-IT")} token attivi`
      + (reading.checkpointAt ? ` · checkpoint da ~${Math.round(reading.checkpointAt).toLocaleString("it-IT")}` : "")
      + ". Soglie di compattazione, non limiti rigidi del singolo messaggio."] : []),
    "Barra lime: occupazione della finestra del modello da parte del contesto attivo, inclusi riassunti e riferimenti.",
    "La soglia di compattazione è distinta dalla capacità della finestra del modello.",
    "L’archivio non occupa la finestra del modello e può superarne la capacità.",
  ];
}
