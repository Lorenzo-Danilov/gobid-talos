import { randomUUID } from "node:crypto";
import type { AgentEvent, ToolContext, Usage } from "./types.js";
import type { HookHost } from "../hooks/scoped.js";
import { hookToolContext } from "../hooks/tool-context.js";

export class ModTurn {
  private readonly id = randomUUID();
  private started?: number;
  private answer = "";
  private failed = false;
  private done = false;
  private refusal?: Extract<AgentEvent, { type: "turn_end" }>["refusal"];
  private usage?: Usage;
  constructor(private readonly host: HookHost | undefined, private model: string,
    private readonly agentId?: string, private readonly context?: (signal: AbortSignal) => ToolContext) {}

  private async emit(event: "turn.start" | "turn.complete", input: Record<string, unknown>, result: Record<string, unknown>) {
    const send = () => this.host?.emit("mod_turn", { event, input, result }) ?? Promise.resolve([]);
    try { return await (this.context ? hookToolContext.run(this.context(new AbortController().signal), send) : send()); }
    catch { return []; }
  }
  async start(text: string): Promise<void> {
    if (this.started !== undefined) return;
    this.started = Date.now();
    if (!this.agentId) await this.emit("turn.start", { text, turnId: this.id }, { turnId: this.id });
  }
  observe(event: AgentEvent): void {
    if (event.type === "usage" && event.record.usage) this.model = event.record.model;
    if (event.type === "turn_start") this.answer = "";
    if (event.type === "turn_end" && event.refusal) this.refusal = event.refusal;
    if (event.type === "text") this.answer += event.delta;
    if (event.type === "error" || event.type === "turn_end" && event.stopReason === "error") this.failed = true;
    if (event.type === "done") this.done = true;
    if (event.type === "turn_end" && event.usage) {
      const previous = this.usage, next = event.usage;
      this.usage = { inputTokens: (previous?.inputTokens ?? 0) + next.inputTokens,
        outputTokens: (previous?.outputTokens ?? 0) + next.outputTokens,
        cacheReadTokens: (previous?.cacheReadTokens ?? 0) + (next.cacheReadTokens ?? 0),
        cacheWriteTokens: (previous?.cacheWriteTokens ?? 0) + (next.cacheWriteTokens ?? 0) };
    }
  }
  async finish(aborted: boolean, threw: boolean): Promise<void> {
    if (this.started === undefined) return;
    const usage = this.usage ? { input_tokens: this.usage.inputTokens, output_tokens: this.usage.outputTokens,
      cache_read_input_tokens: this.usage.cacheReadTokens ?? 0, cache_creation_input_tokens: this.usage.cacheWriteTokens ?? 0, model: this.model } : undefined;
    await this.emit("turn.complete", { answer: this.answer, turnId: this.id, durationMs: Math.max(0, Date.now() - this.started),
      isAborted: aborted, reason: aborted ? "aborted" : threw || this.failed || !this.done ? "error" : this.refusal ? "refusal" : "answer",
      isRefusal: Boolean(this.refusal), ...(this.refusal ? { refusal: this.refusal } : {}),
      ...(this.agentId ? { agentId: this.agentId } : {}), ...(usage ? { usage } : {}) }, { text: this.answer, ...(usage ? { usage } : {}) });
  }
}
