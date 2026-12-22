import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";

export type DecisionStage = "route" | "focus" | "gate";

export interface DecisionReceipt {
  readonly schema: 1;
  readonly id: string;
  readonly sessionId: string;
  readonly stage: DecisionStage;
  readonly transport: string;
  readonly candidates: readonly string[];
  readonly result: { readonly kind: "selected"; readonly candidate: string } | { readonly kind: "abstained" };
  readonly validation: "accepted" | "rejected" | "fallback";
  readonly confidence?: number;
  readonly fit?: number;
  readonly destructive?: number;
  readonly fallback?: string;
  readonly observedOutcome?: string;
  readonly latencyMs?: number;
  readonly waitMs?: number;
  readonly prefetched?: boolean;
  readonly createdAt: number;
}

export function receiptsPath(env: NodeJS.ProcessEnv): string {
  return join(talosConfigDir(env), "fusion", "decisions.jsonl");
}

const receiptField = (value: string | undefined, max: number): string | undefined =>
  value === undefined ? undefined : value.replace(/[\u0000-\u001f]/g, " ").slice(0, max);

export function createReceiptLog(env: NodeJS.ProcessEnv, write: (path: string, line: string) => void = defaultWrite) {
  const path = receiptsPath(env);
  const disabled = env["TALOS_NO_GLOBAL_CONFIG"] === "1" || env["TALOS_FUSION_RECEIPTS"] === "0";
  return (receipt: Omit<DecisionReceipt, "schema" | "createdAt">): DecisionReceipt => {
    const full: DecisionReceipt = {
      ...receipt, schema: 1, createdAt: Date.now(),
      candidates: receipt.candidates.slice(0, 16).map(candidate => receiptField(candidate, 96)!),
      ...(receipt.fallback !== undefined ? { fallback: receiptField(receipt.fallback, 160) } : {}),
      ...(receipt.observedOutcome !== undefined ? { observedOutcome: receiptField(receipt.observedOutcome, 240) } : {}),
    };
    if (!disabled) {
      try { write(path, JSON.stringify(full) + "\n"); } catch { }
    }
    return full;
  };
}

function defaultWrite(path: string, line: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  appendFileSync(path, line, { mode: 0o600 });
}
