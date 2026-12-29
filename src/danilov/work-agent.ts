import { runTurn, type AgentDeps } from "../core/agent.js";
import { Session } from "../core/session.js";
import type { AgentEvent } from "../core/types.js";
import type { ItemOutcome } from "./work-runner.js";
import type { WorkItem } from "./work-queue.js";

const OUTCOME_MARK = "ESITO:";
const EVIDENCE_MARK = "PROVE:";

export function briefFor(item: WorkItem): string {
  return [
    `UNITA DI LAVORO ${item.id}: ${item.title}`,
    "",
    item.brief,
    ...(item.reason ? ["", `TENTATIVO PRECEDENTE FALLITO: ${item.reason}`, "Non ripetere la stessa strada."] : []),
    "",
    "Lavori da solo su questa sola unita'. Nessuno leggera' la conversazione: cio' che",
    "resta e' il codice, i file e le prove che dichiari.",
    "Chiudi SEMPRE con due righe, in questo formato esatto:",
    `${OUTCOME_MARK} ok        (oppure: ${OUTCOME_MARK} fallito <motivo in una riga>)`,
    `${EVIDENCE_MARK} <file toccati, comandi eseguiti, output osservato>`,
  ].join("\n");
}

export function parseOutcome(text: string): ItemOutcome {
  const lines = String(text || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const outcomeLine = [...lines].reverse().find((line) => line.toUpperCase().startsWith(OUTCOME_MARK));
  const evidenceLine = [...lines].reverse().find((line) => line.toUpperCase().startsWith(EVIDENCE_MARK));
  const evidence = evidenceLine
    ? evidenceLine.slice(EVIDENCE_MARK.length).split(/\s*[;|]\s*/).map((part) => part.trim()).filter(Boolean)
    : [];
  if (!outcomeLine) {
    return { ok: false, reason: "esito non dichiarato: l'unita' non ha chiuso con la riga ESITO" };
  }
  const value = outcomeLine.slice(OUTCOME_MARK.length).trim();
  if (/^ok\b/i.test(value)) {
    return { ok: true, ...(evidence.length ? { evidence } : {}) };
  }
  return {
    ok: false,
    reason: value.replace(/^fallito\s*/i, "").trim() || "fallito senza motivo dichiarato",
    ...(evidence.length ? { evidence } : {}),
  };
}

export interface FreshAgentOptions {
  readonly memoryScopeId?: string;
  readonly planStoreId?: string;
  readonly onEvent?: (item: WorkItem, event: AgentEvent) => void;
}

export function createFreshAgentRunner(
  base: AgentDeps,
  options: FreshAgentOptions = {},
): (item: WorkItem, signal: AbortSignal) => Promise<ItemOutcome> {
  return async (item, signal) => {
    const session = Session.create(base.config.sessionDir, `work-${item.id}-${Date.now().toString(36)}`);
    const deps: AgentDeps = {
      ...base,
      session,
      config: {
        ...base.config,
        ...(options.memoryScopeId ? { roomStoreId: options.memoryScopeId } : {}),
        ...(options.planStoreId ? { planStoreId: options.planStoreId } : {}),
      },
    };
    let text = "";
    let failure = "";
    await runTurn(deps, briefFor(item), (event) => {
      if (event.type === "text") text += event.delta;
      if (event.type === "error" && !failure) failure = event.message;
      options.onEvent?.(item, event);
    }, signal);
    if (failure) return { ok: false, reason: `interrotta dal provider: ${failure}` };
    return parseOutcome(text);
  };
}
