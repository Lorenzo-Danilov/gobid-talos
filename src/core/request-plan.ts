import { buildContextLedger, type ContextLedger, type ContextLedgerInput } from "./context-ledger.js";
import type { CompletionRequest, Usage } from "./types.js";
import { maxInputFor, resolveMaxTokens } from "./model-limits.js";
import { contextWindowFor } from "./compaction.js";

export interface RequestPlan {
  readonly request: CompletionRequest;
  readonly ledger: ContextLedger;
  readonly fits: boolean;
  readonly estimatedInputTokens: number;
  readonly calibration: number;
}

const CALIBRATION_MIN_TOKENS = 32_000;

export class RequestBudget {
  private factor = 1;

  get calibration(): number { return this.factor; }

  plan(request: CompletionRequest, metadata: ContextLedgerInput): RequestPlan {
    const requestedOutput = resolveMaxTokens(request.maxTokens, request.model);
    const declared = metadata.turnBlocks ?? [];
    const turnBlocks = declared.map((block) => block.text ?? "").join("\n\n") === (request.turnContext ?? "")
      ? declared : request.turnContext ? [{ key: "turn", label: "Contesto operativo", text: request.turnContext, cacheable: false }] : [];
    const ledger = buildContextLedger({
      ...metadata, model: request.model, system: request.system,
      tools: request.tools, messages: request.messages, turnBlocks,
      reserveTokens: Math.max(metadata.reserveTokens ?? 0,
        Math.min(requestedOutput, Math.floor(contextWindowFor(request.model, metadata.contextWindow) / 4))),
    });
    const estimatedInputTokens = Math.ceil(ledger.tokens * this.factor);
    const available = Math.max(0, ledger.window - estimatedInputTokens);
    const maxTokens = Math.min(requestedOutput, available);
    const fits = estimatedInputTokens <= maxInputFor(request.model) && maxTokens >= Math.min(requestedOutput, 1024);
    return {
      request: { ...request, maxTokens }, ledger: { ...ledger,
        admission: { estimatedInputTokens, calibration: this.factor, outputTokens: maxTokens, fits } }, fits,
      estimatedInputTokens, calibration: this.factor,
    };
  }

  observe(usage: Usage | undefined, estimate: number): void {
    if (!usage || estimate <= 0) return;
    const actual = usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
    if (!Number.isFinite(actual) || actual <= 0) return;
    if (actual < CALIBRATION_MIN_TOKENS) return;
    const ratio = Math.min(3, actual / estimate);
    this.factor = ratio >= this.factor ? ratio : Math.max(1, (this.factor + ratio) / 2);
  }

  reset(): void { this.factor = 1; }
}
