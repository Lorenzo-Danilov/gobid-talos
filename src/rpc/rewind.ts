import { relative } from "node:path";
import type { AgentDeps } from "../core/agent.js";
import { RewindStore } from "../core/rewind.js";

export type RpcRewindScope = "both" | "files" | "chat";
export interface RpcRewindPoint { readonly id: string; readonly at: number; readonly prompt: string; readonly files: readonly string[] }
export type RpcRewindEvent =
  | { readonly type: "rewind_points"; readonly points: readonly RpcRewindPoint[] }
  | { readonly type: "rewound"; readonly id: string; readonly restore: RpcRewindScope; readonly files: readonly string[] };

const SCOPES: readonly RpcRewindScope[] = ["both", "files", "chat"];

export function handleRewind(agent: Pick<AgentDeps, "config" | "session" | "fsRoots">, request: { readonly point?: unknown; readonly restore?: unknown }): RpcRewindEvent {
  const { config, session } = agent, store = new RewindStore(config.cwd, config.sessionDir, session.id, agent.fsRoots);
  const branch = new Set(session.nodeChain().map(node => node.id));
  const items = store.list().filter(item => item.endHead === undefined ? item.head === null || branch.has(item.head) : item.endHead !== null && branch.has(item.endHead));
  const shown = (path: string): string => relative(config.cwd, path);
  if (request.point === undefined) {
    return { type: "rewind_points", points: items.map(item => ({ id: item.id, at: item.at, prompt: item.prompt, files: Object.values(item.files).map(file => shown(file.path)) })) };
  }
  const restore = request.restore === undefined ? "both" : SCOPES.find(scope => scope === request.restore);
  if (!restore) throw new Error("restore deve essere both, files o chat");
  const point = items.find(item => item.id === request.point);
  if (!point) throw new Error("punto a cui tornare sconosciuto");
  const files = restore !== "chat", chat = restore !== "files";
  if (chat && point.head !== null && !session.tree().some(node => node.id === point.head)) throw new Error("questo punto della chat non e' piu' disponibile");
  const changed = files ? store.plan(point.id).map(({ file }) => shown(file.path)) : [];
  store.leave(point.id, { head: session.head, label: point.prompt, files, chat });
  if (chat) session.checkout(point.head);
  return { type: "rewound", id: point.id, restore, files: changed };
}
