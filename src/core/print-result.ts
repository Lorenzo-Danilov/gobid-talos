import type { SessionNode } from "./session.js";
import type { Message } from "./types.js";

const MAX_PREVIOUS = 50;

export interface PrintedAnswer { readonly at: number; readonly text: string }
export interface PrintResult {
  readonly type: "result";
  readonly sessionId: string;
  readonly ok: boolean;
  readonly text: string;
  readonly previous: readonly PrintedAnswer[];
  readonly previousOmitted: number;
}

function answerText(message: Message): string {
  return message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("").trim();
}

function answers(nodes: readonly SessionNode[]): readonly PrintedAnswer[] {
  const out: PrintedAnswer[] = [];
  let open = false;
  for (const { message, ts } of nodes) {
    if (message.notice) continue;
    if (message.role === "user" && !message.isMeta) { open = false; continue; }
    if (message.role !== "assistant") continue;
    const text = answerText(message);
    if (!text) continue;
    const last = out.at(-1);
    if (open && last) out[out.length - 1] = { at: ts, text: `${last.text}\n\n${text}` };
    else out.push({ at: ts, text });
    open = true;
  }
  return out;
}

export function printResult(session: { readonly id: string; nodeChain(): readonly SessionNode[] }, seen: ReadonlySet<string>, ok: boolean): PrintResult {
  const nodes = session.nodeChain();
  const previous = answers(nodes.filter((node) => seen.has(node.id)));
  return {
    type: "result", sessionId: session.id, ok,
    text: answers(nodes.filter((node) => !seen.has(node.id))).map((answer) => answer.text).join("\n\n"),
    previous: previous.slice(-MAX_PREVIOUS), previousOmitted: Math.max(0, previous.length - MAX_PREVIOUS),
  };
}
