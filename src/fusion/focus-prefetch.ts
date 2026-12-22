import type { StepDirective, StepPolicy } from "../core/step-policy.js";
import type { JevClient } from "./jev.js";
import { admits, decideFocus, FOCUS_ABSTAIN_LIMIT, focusGuidance, isAbstention, type FocusDecision, type FocusId, type FocusStepRecord } from "./focus.js";

export interface FocusTiming {
  readonly step: number;
  readonly decision: FocusDecision;
  readonly focus: FocusId | null;
  readonly stale: boolean;
  readonly waitMs: number;
  readonly prefetched: boolean;
}

export interface FocusPolicyOptions {
  readonly jev: JevClient;
  readonly task: string;
  readonly rejection: string;
  readonly budget: number;
  readonly signal: AbortSignal;
  readonly onDecision?: (timing: FocusTiming) => void;
  readonly now?: () => number;
}

interface Pending {
  readonly key: string;
  readonly decision: Promise<FocusDecision>;
}

function requestKey(step: number, tools: readonly string[], history: readonly FocusStepRecord[]): string {
  return JSON.stringify([step, tools, history.slice(-6)]);
}

export function focusPolicy(opts: FocusPolicyOptions): StepPolicy {
  const now = opts.now ?? (() => performance.now());
  const history: FocusStepRecord[] = [];
  let current: FocusId | null = null;
  let calls = 0;
  let abstained = 0;
  let available: readonly string[] = [];
  let pending: Pending | null = null;
  const exhausted = (): boolean => calls >= opts.budget || abstained >= FOCUS_ABSTAIN_LIMIT;
  const ask = (step: number, tools: readonly string[], records: readonly FocusStepRecord[], signal: AbortSignal): Promise<FocusDecision> => {
    calls += 1;
    return decideFocus({ jev: opts.jev, task: opts.task, step, tools, history: records, signal });
  };
  return {
    async beforeStep({ step, tools, signal }): Promise<StepDirective | null> {
      current = null;
      available = tools;
      const key = requestKey(step, tools, history);
      const reuse = pending?.key === key ? pending : null;
      pending = null;
      if (!reuse && exhausted()) return null;
      const started = now();
      const decision = await (reuse ? reuse.decision : ask(step, tools, [...history], signal));
      abstained = isAbstention(decision) ? abstained + 1 : 0;
      const stale = decision.focus !== null && !decision.offered.includes(decision.focus);
      current = stale ? null : decision.focus;
      opts.onDecision?.({ step, decision, focus: current, stale, waitMs: Math.round(now() - started), prefetched: !!reuse });
      if (!current) return null;
      const focus = current;
      return { guidance: focusGuidance(focus), admit: tool => admits(focus, tool), rejection: opts.rejection };
    },
    onToolCalls({ step, tools }) {
      pending = null;
      if (exhausted() || abstained > 0 || !current || !available.length || opts.signal.aborted) return;
      const records: FocusStepRecord[] = [...history, { focus: current ?? "all", tools, errors: 0 }];
      const decision = ask(step + 1, available, records, opts.signal);
      decision.catch(() => {});
      pending = { key: requestKey(step + 1, available, records), decision };
    },
    afterStep({ tools, errors }) {
      history.push({ focus: current ?? "all", tools, errors });
    },
  };
}
