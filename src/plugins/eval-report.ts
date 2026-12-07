import type { EvalArmResult } from "./evals.js";

export interface EvalCaseSummary {
  readonly name: string;
  readonly with: number;
  readonly without?: number;
  readonly delta?: number;
  readonly runs: number;
  readonly passed: boolean;
  readonly errors: readonly string[];
}
export function summarizeEvals(results: readonly EvalArmResult[], threshold = 1): { threshold: number; cases: EvalCaseSummary[]; passed: boolean; exitCode: number } {
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new Error("Soglia eval: da 0 a 1");
  const groups = new Map<string, EvalArmResult[]>();
  for (const result of results) {
    if (!Number.isFinite(result.score) || result.score < 0 || result.score > 1) throw new Error("Punteggio eval non valido");
    const group = groups.get(result.case) ?? []; group.push(result); groups.set(result.case, group);
  }
  const cases = [...groups].map(([name, runs]): EvalCaseSummary => {
    const withRuns = runs.filter(run => run.arm === "with"), withoutRuns = runs.filter(run => run.arm === "without");
    const mean = (arm: EvalArmResult[]) => arm.reduce((sum, run) => sum + run.score, 0) / arm.length;
    const score = withRuns.length ? mean(withRuns) : 0;
    const errors = runs.flatMap(run => run.error ? [`${run.arm}/${run.run}: ${run.error}`] : []);
    const without = withoutRuns.length ? mean(withoutRuns) : undefined;
    return { name, with: score, ...(without !== undefined ? { without, delta: score - without } : {}), runs: runs.length,
      passed: withRuns.length > 0 && score >= threshold && errors.length === 0, errors };
  });
  const passed = cases.length > 0 && cases.every(test => test.passed);
  return { threshold, cases, passed, exitCode: passed ? 0 : 1 };
}

export function renderEvalReport(results: readonly EvalArmResult[], threshold = 1): string {
  const summary = summarizeEvals(results, threshold);
  const rows = summary.cases.map(test => `${test.passed ? "PASS" : "FAIL"}\t${test.name}\t${test.with.toFixed(3)}\t${test.without?.toFixed(3) ?? "—"}\t${test.delta?.toFixed(3) ?? "—"}\t${test.runs}`);
  const details = results.flatMap(run => [
    `\n${run.case} · ${run.arm} · run ${run.run + 1} · ${run.model ?? "model unavailable"} · ${run.durationMs ?? 0}ms`,
    ...usageLines(run),
    ...(run.error ? [`ERROR: ${run.error}`] : []),
    ...run.verdicts.map(verdict => `  ${verdict.passed ? "PASS" : "FAIL"} ${verdict.name} · weight ${verdict.weight}${verdict.scored === false ? " · indicator only" : ""}${verdict.reason ? " · " + verdict.reason : ""}`),
  ]);
  return [`Eval results · threshold ${threshold}`, "STATUS\tCASE\tWITH\tWITHOUT\tDELTA\tRUNS", ...rows, ...details, ""].join("\n");
}
function usageLines(run: EvalArmResult): string[] {
  const records = run.usage ?? [], measured = records.filter(record => record.usage);
  if (!measured.length) return ["  Usage and cost unavailable from provider"];
  const tokens = measured.reduce((sum, record) => sum + record.usage!.inputTokens + record.usage!.outputTokens + (record.usage!.cacheReadTokens ?? 0) + (record.usage!.cacheWriteTokens ?? 0), 0);
  const priced = measured.filter(record => record.usage!.costUsd !== undefined);
  return [`  Tokens ${tokens} · ${measured.length} measured calls`, priced.length
    ? `  Reported cost USD ${priced.reduce((sum, record) => sum + record.usage!.costUsd!, 0).toFixed(6)} · ${priced.length}/${records.length} calls priced`
    : "  Cost unavailable from provider"];
}
