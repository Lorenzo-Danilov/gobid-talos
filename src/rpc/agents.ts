import type { Harness } from "../core/bootstrap.js";
import type { EventSink, SpawnKingdom } from "../core/types.js";
import { chatTeamSpawner } from "../tui/chat-team.js";
import type { ChatConfirm } from "../tui/parallel-chats.js";

export interface RpcAgents { spawner(sink: EventSink, signal: AbortSignal, confirm: ChatConfirm): SpawnKingdom; close(): void }

export function rpcAgents(harness: Harness): RpcAgents | undefined {
  if (harness.env?.["TALOS_RPC_AGENTS"] !== "1") return undefined;
  const life = new AbortController();
  return { spawner: (sink, turn, confirm) => chatTeamSpawner({ harness, turn, life: life.signal, sink, confirm }), close: () => life.abort() };
}
