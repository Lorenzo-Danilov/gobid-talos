import type { AgentDeps } from "./agent.js";
import { summarizeMessages } from "./compaction.js";
import { resolveMaxTokens } from "./model-limits.js";
import { appendSessionObserved } from "./session-append.js";
import { compactionModel, projectCompactionMessages } from "./session-compaction.js";
import { trackSessionUsage } from "./session-usage.js";
import type { Session, SessionNode } from "./session.js";
import type { EventSink } from "./types.js";

const SUMMARY_TOKENS = 8_192;
const INSTRUCTIONS = "L'utente lascia questa parte della chat e riparte da un punto precedente. Riassumi richieste, decisioni, file toccati, "
  + "comandi con i loro esiti, tentativi falliti e cosa restava da fare. Non proporre passi nuovi.";

export function branchNodes(session: Session, target: string | null): readonly SessionNode[] {
  if (!session.head || session.head === target) return [];
  const chain = session.nodeChain(), ancestor = target === null ? null : session.commonAncestor(session.head, target);
  return ancestor === null ? chain : chain.slice(chain.findIndex(node => node.id === ancestor) + 1);
}

export async function summarizeBranch(deps: AgentDeps, target: string | null, signal: AbortSignal, sink: EventSink = () => {}): Promise<string> {
  const { config, session } = deps, nodes = branchNodes(session, target).filter(node => !node.message.notice);
  const compaction = session.lastCompaction, kept = compaction ? nodes.findIndex(node => node.id === compaction.firstKeptId) : -1;
  if (!nodes.length) throw new Error("Non c'e' nulla da riassumere");
  const model = compactionModel(deps);
  const summary = await summarizeMessages(trackSessionUsage(deps.provider, config.sessionDir, session.id, sink),
    projectCompactionMessages(deps, nodes.slice(Math.max(0, kept)).map(node => node.message)), {
      model, maxTokens: Math.min(resolveMaxTokens(config.maxTokens, model), SUMMARY_TOKENS), signal, instructions: INSTRUCTIONS,
      ...(kept >= 0 ? { previousSummary: compaction!.summary } : {}),
    });
  signal.throwIfAborted();
  if (!summary) throw new Error("Il modello non ha scritto il riassunto");
  return summary;
}

export async function continueFrom(deps: AgentDeps, target: string | null, options: { readonly summary?: string; readonly filesRestored: boolean }, signal: AbortSignal): Promise<boolean> {
  const { config, session } = deps;
  if (!session.checkout(target)) return false;
  if (!options.summary) return true;
  const files = options.filesRestored ? "I file toccati in quella parte sono tornati com'erano prima." : "Le modifiche ai file fatte in quella parte sono ancora su disco.";
  const text = `[Riassunto di una parte della chat che l'utente ha lasciato. ${files} Rileggi i file prima di modificarli.]\n\n${options.summary}`;
  await appendSessionObserved(session, { role: "user", isMeta: true, content: [{ type: "text", text }] },
    deps.createExtensionToolContext?.(signal) ?? { cwd: config.cwd, tools: deps.tools, signal, sessionId: session.id, confirm: deps.confirm }, { door: "note" });
  return true;
}
