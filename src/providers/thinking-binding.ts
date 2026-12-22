export const THINKING_BINDING_BETA = "thinking-binding-controls-2026-08-01";

export function enforcesHistoryBinding(model: string): boolean {
  return /^claude-(?:(?:opus|sonnet)-5-6|(?:fable|mythos)-5-2)(?:-\d{8})?(?:\[1m\])?$/i.test(model);
}

export function thinkingBindingBeta(model: string): string | false {
  return enforcesHistoryBinding(model) && THINKING_BINDING_BETA;
}

export function withHistoryBinding(body: Readonly<Record<string, unknown>>, model: string): Record<string, unknown> {
  if (!enforcesHistoryBinding(model)) return { ...body };
  const thinking = (body["thinking"] ?? { type: "adaptive" }) as Record<string, unknown>;
  return { ...body, thinking: { ...thinking, block_binding: { prefix_mismatch_behavior: "drop_block" } } };
}
