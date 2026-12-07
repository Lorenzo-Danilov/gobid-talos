import { readFileSync, statSync } from "node:fs";
import { summarizeEvals, renderEvalReport } from "./eval-report.js";
import type { EvalArmResult } from "./evals.js";

export function runEvalReportCommand(args: readonly string[], write: (text: string) => void): number {
  try {
    if (!args[0] || args.length !== 1 && !(args.length === 3 && args[1] === "--threshold")) throw new Error("Uso: talos plugin eval-report <report.json> [--threshold 0..1]");
    const threshold = args.length === 3 ? Number(args[2]) : undefined;
    if (statSync(args[0]).size > 16 * 1024 * 1024) throw new Error("Report eval oltre 16 MiB");
    const report: unknown = JSON.parse(readFileSync(args[0], "utf8"));
    if (!report || typeof report !== "object" || !Array.isArray((report as Record<string, unknown>)["results"])) throw new Error("Report eval non valido");
    const data = report as { results: EvalArmResult[]; threshold?: number; status?: string };
    if (data.status !== undefined && data.status !== "completed") { write("Eval incompleto: " + data.status); return 1; }
    for (const result of data.results) {
      if (!result || typeof result.case !== "string" || !["with", "without"].includes(result.arm) || !Number.isInteger(result.run) || result.run < 0 || !Array.isArray(result.verdicts)
        || result.verdicts.some(verdict => !verdict || typeof verdict.name !== "string" || typeof verdict.passed !== "boolean" || !Number.isFinite(verdict.weight) || verdict.weight <= 0)) throw new Error("Run eval non valido");
    }
    const summary = summarizeEvals(data.results, threshold ?? data.threshold ?? 1);
    write(renderEvalReport(data.results, summary.threshold));
    return summary.exitCode;
  } catch (error) { write(String(error)); return 2; }
}
