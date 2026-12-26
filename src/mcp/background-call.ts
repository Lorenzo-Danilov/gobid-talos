import type { McpCallToolResult } from "./protocol.js";

const BACKGROUND_AFTER_SECONDS = 120;
export const MCP_BACKGROUND_IDLE_MS = 30 * 60_000;

export function backgroundAfterMs(env: NodeJS.ProcessEnv): number | undefined {
  const raw = env["TALOS_MCP_BACKGROUND_SECONDS"]?.trim();
  if (raw && /^(0|off|false|no)$/i.test(raw) || env["TALOS_MCP_TASK_BACKGROUND"] === "0") return undefined;
  const seconds = Number(raw || BACKGROUND_AFTER_SECONDS);
  return 1000 * (Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3600) : BACKGROUND_AFTER_SECONDS);
}

export interface BackgroundCall {
  readonly afterMs: number | undefined;
  readonly signal: AbortSignal;
  readonly onOutput?: (text: string) => void;
  readonly run: (signal: AbortSignal, onOutput?: (text: string) => void) => Promise<McpCallToolResult>;
  readonly adopt: (pending: Promise<McpCallToolResult>, stop: () => void) => string | undefined;
}

export function backgroundNotice(id: string, server: string, tool: string): McpCallToolResult {
  return { content: [{ type: "text", text: `${tool} su ${server} sta ancora lavorando e continua in background come ${id}. Non ripetere la chiamata: il risultato arrivera' da solo. Prosegui con altro o concludi dicendo cosa aspetti; mcp_tasks mostra lo stato o la ferma.` }],
    structuredContent: { taskId: id, server, status: "working" } };
}

export async function callOrContinue(call: BackgroundCall, notice: (id: string) => McpCallToolResult): Promise<McpCallToolResult> {
  if (call.afterMs === undefined) return call.run(call.signal, call.onOutput);
  const own = new AbortController(), forward = (): void => own.abort(call.signal.reason);
  let detached = false, timer: ReturnType<typeof setTimeout> | undefined;
  if (call.signal.aborted) forward();
  call.signal.addEventListener("abort", forward, { once: true });
  const { onOutput } = call;
  try {
    const pending = call.run(own.signal, onOutput && (text => { if (!detached) onOutput(text); }));
    const late = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), call.afterMs); });
    const answer = await Promise.race([pending, late]);
    if (answer) return answer;
    const id = call.signal.aborted ? undefined : call.adopt(pending, () => own.abort());
    if (!id) return await pending;
    detached = true;
    return notice(id);
  } finally {
    clearTimeout(timer);
    call.signal.removeEventListener("abort", forward);
  }
}
