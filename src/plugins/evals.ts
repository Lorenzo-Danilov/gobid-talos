import { normalizeEvalContext, type EvalContext } from "./eval-context.js";
import { evalRegex } from "./eval-regex.js";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve, isAbsolute } from "node:path";
import { parseFrontmatterDocument } from "../core/frontmatter.js";
import { permissionGlob } from "../core/permission-rules.js";
export interface EvalGrader { readonly name: string; readonly type: string; readonly weight: number; readonly [key: string]: unknown }
export interface EvalCase { readonly name: string; readonly directory: string; readonly prompt: string; readonly execution: Record<string, unknown>; readonly graders: readonly EvalGrader[]; readonly runs: number; readonly plugins?: readonly string[]; readonly context?: EvalContext }
export interface EvalObservation { readonly last_message: string; readonly trace: string; readonly files: readonly string[]; readonly mock_calls: readonly unknown[]; readonly tools: readonly { name: string; input: Record<string, unknown> }[]; readonly workspace: string; readonly error?: string; readonly pluginMocksOnly?: boolean; readonly model?: string; readonly durationMs?: number; readonly usage?: readonly import("../core/session-usage.js").SessionUsageRecord[] }
export interface EvalVerdict { readonly name: string; readonly passed: boolean; readonly weight: number; readonly reason?: string; readonly scored?: boolean }
export function evalPath(root: string, path: string): string {
  const target = resolve(root, path), rel = relative(root, target);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("Percorso eval esterno");
  if (existsSync(target)) { const actual = relative(realpathSync(root), realpathSync(target)); if (actual.startsWith("..") || isAbsolute(actual)) throw new Error("Symlink eval esterno"); }
  return target;
}
function readEvalDocument(file: string) { if (statSync(file).size > 128000) throw new Error("Documento eval troppo grande"); return parseFrontmatterDocument(readFileSync(file, "utf8")); }
export function loadEvalCases(root: string): EvalCase[] {
  const cases: EvalCase[] = []; let count = 0;
  const walk = (directory: string, depth: number): void => {
    if (depth > 6 || ++count > 500) throw new Error("Suite eval troppo grande");
    const promptFile = join(directory, "prompt.md"), configFile = join(directory, "case.yaml");
    if (existsSync(promptFile) || existsSync(configFile)) {
      const yaml = existsSync(configFile) ? parseFrontmatterDocument("---\n" + readFileSync(configFile, "utf8") + "\n---\n").fields : {};
      if (existsSync(configFile) && String(yaml["schema_version"]) !== "1.1") throw new Error("schema_version eval deve essere 1.1");
      const prompt = existsSync(promptFile) ? readEvalDocument(promptFile) : { fields: {}, body: "" };
      const merged = { ...yaml, ...prompt.fields }, execution = { ...(yaml["execution"] as Record<string, unknown> ?? {}), ...prompt.fields };
      const graders: EvalGrader[] = [];
      for (const raw of Array.isArray(yaml["graders"]) ? yaml["graders"] : []) graders.push(raw as EvalGrader);
      const gradersDir = join(directory, "graders");
      if (existsSync(gradersDir)) for (const entry of readdirSync(gradersDir).filter(name => name.endsWith(".md")).slice(0, 100)) {
        const doc = readEvalDocument(evalPath(directory, "graders/" + entry)); graders.push({ ...doc.fields, name: entry.slice(0, -3), type: String(doc.fields["type"]), weight: Number(doc.fields["weight"] ?? 1), ...(doc.body.trim() ? { criteria: doc.body.trim() } : {}) });
      }
      if (!graders.length) throw new Error("Case senza graders: " + directory);
      for (const grader of graders) { if (!["regex", "tool_used", "tool_order", "file_exists", "llm", "baseline"].includes(grader.type) || !Number.isFinite(Number(grader.weight ?? 1)) || Number(grader.weight ?? 1) <= 0) throw new Error("Grader non valido"); }
      const context = yaml["context"] !== undefined ? normalizeEvalContext(yaml["context"]) : undefined;
      const runs = Number(merged["runs"] ?? 3); if (!Number.isInteger(runs) || runs < 1 || runs > 50) throw new Error("runs eval: da 1 a 50");
      const text = prompt.body.trim() || String(execution["prompt"] ?? ""); if (!text) throw new Error("Prompt eval mancante");
      cases.push({ name: String(merged["name"] ?? relative(root, directory)), directory, prompt: text, execution, graders, runs, ...(context ? { context } : {}), ...(merged["plugins"] !== undefined ? { plugins: Array.isArray(merged["plugins"]) ? merged["plugins"].map(String) : (() => { throw new Error("plugins eval deve essere una lista"); })() } : {}) }); return;
    }
    for (const entry of readdirSync(directory, { withFileTypes: true })) if (entry.isDirectory() && !["mocks", "results", ".runs"].includes(entry.name)) walk(join(directory, entry.name), depth + 1);
  };
  walk(root, 0); return cases;
}
export function evalTarget(observation: EvalObservation, target: unknown): string {
  if (target && typeof target === "object") { const data = target as Record<string, unknown>; if (data["source"] !== "file") throw new Error("Target eval sconosciuto"); const file = evalPath(observation.workspace, String(data["path"])); if (statSync(file).size > 1024000) throw new Error("File eval oltre 1 MiB"); return readFileSync(file, "utf8"); }
  if (target === "trace") return observation.trace; if (target === "files") return observation.files.join("\n"); if (target === "mock_calls") return JSON.stringify(observation.mock_calls);
  if (target !== undefined && target !== "last_message") throw new Error("Target eval sconosciuto"); return observation.last_message;
}
export async function gradeEval(grader: EvalGrader, observation: EvalObservation, judge?: (criteria: string, evidence: string) => Promise<boolean>, caseDirectory?: string): Promise<EvalVerdict> {
  const result = (passed: boolean, reason?: string) => ({ name: grader.name, passed, weight: Number(grader.weight ?? 1), ...(reason ? { reason } : {}) });
  if (observation.error) return result(false, observation.error);
  try {
    if (grader.type === "regex") {
      const text = evalTarget(observation, grader["target"]), flags = String(grader["flags"] ?? "");
      const match = String(grader["match"] ?? "contains");
      if (match.startsWith("count:")) { const count = Number(match.slice(6)); if (!Number.isInteger(count) || count < 0) throw new Error("Conteggio regex non valido"); return result(await evalRegex(grader["pattern"], flags, text, true) === count); }
      if (!["contains", "not_contains"].includes(match)) throw new Error("match eval non valido"); return result((await evalRegex(grader["pattern"], flags, text) === 1) === (match === "contains"));
    }
    const matches = async (spec: unknown, call: EvalObservation["tools"][number]): Promise<boolean> => { const data = typeof spec === "string" ? { tool: spec } : spec as Record<string, unknown>; return call.name === data["tool"] && (data["input_match"] === undefined || await evalRegex(data["input_match"], "", JSON.stringify(call.input)) === 1); };
    if (grader.type === "tool_used") { let count = 0; for (const call of observation.tools) if (await matches(grader, call)) count++; return result(count >= Number(grader["min"] ?? 1) && count <= Number(grader["max"] ?? Infinity)); }
    if (grader.type === "tool_order") { let before = -1, after = -1; for (let index = 0; index < observation.tools.length && (before < 0 || after < 0); index++) { if (before < 0 && await matches(grader["before"], observation.tools[index]!)) before = index; if (after < 0 && await matches(grader["after"], observation.tools[index]!)) after = index; } return result(before >= 0 && after > before); }
    if (grader.type === "file_exists") return result(observation.files.some(file => permissionGlob(String(grader["path"]), file, true)) === (grader["exists"] !== false));
    if (!judge) throw new Error("Modello giudice non disponibile");
    let criteria = String(grader["criteria"] ?? ""), evidence = evalTarget(observation, grader["focus"]);
    if (grader.type === "baseline") { const path = evalPath(caseDirectory ?? observation.workspace, String(grader["baseline_file"])); if (statSync(path).size > 128000) throw new Error("Baseline transcript oltre 128 KiB"); evidence += "\nREFERENCE\n" + readFileSync(path, "utf8").slice(0, 48000); }
    if (!criteria) throw new Error("Rubrica del giudice mancante");
    let votes = 0; for (let n = 0; n < 3; n++) if (await judge(criteria, evidence.slice(0, 48000))) votes++;
    return result(votes >= 2);
  } catch (error) { return result(false, String(error)); }
}
export interface EvalArmResult { case: string; arm: "with" | "without"; run: number; score: number; verdicts: EvalVerdict[]; error?: string; model?: string; durationMs?: number; usage?: readonly import("../core/session-usage.js").SessionUsageRecord[] }
export async function runEvalSuite(cases: readonly EvalCase[], execute: (test: EvalCase, arm: "with" | "without", run: number) => Promise<EvalObservation>, options: { baseline?: boolean; signal: AbortSignal; judge?: (criteria: string, evidence: string) => Promise<boolean>; onProgress?: (results: readonly EvalArmResult[]) => void }): Promise<EvalArmResult[]> {
  const results: EvalArmResult[] = [];
  for (const test of cases) for (const arm of options.baseline === false ? ["with"] as const : ["with", "without"] as const) for (let run = 0; run < test.runs; run++) {
    options.signal.throwIfAborted();
    for (const grader of test.graders) if (!Number.isFinite(Number(grader.weight ?? 1)) || Number(grader.weight ?? 1) <= 0) throw new Error("Peso grader non valido");
    let observation: EvalObservation;
    try { observation = await execute(test, arm, run); } catch (error) { options.signal.throwIfAborted(); observation = { last_message: "", trace: "", files: [], mock_calls: [], tools: [], workspace: test.directory, error: String(error) }; }
    const excluded = (grader: EvalGrader) => options.baseline !== false && grader["arm"] !== "both" && (grader["arm"] === "with-only"
      || grader.type === "tool_used" && grader["tool"] === "Skill"
      || observation.pluginMocksOnly === true && (grader.type === "regex" && grader["target"] === "mock_calls" || grader.type === "llm" && grader["focus"] === "mock_calls"));
    const hasScored = test.graders.some(grader => !excluded(grader));
    const verdicts: EvalVerdict[] = [];
    for (const grader of test.graders) {
      const scored = !hasScored || !excluded(grader);
      if (arm === "without" && !scored) continue;
      verdicts.push({ ...await gradeEval(grader, observation, options.judge, test.directory), scored });
    }
    const counted = verdicts.filter(item => item.scored !== false);
    const total = counted.reduce((sum, item) => sum + item.weight, 0), passed = counted.filter(item => item.passed).reduce((sum, item) => sum + item.weight, 0);
    results.push({ case: test.name, arm, run, score: observation.error || !total ? 0 : passed / total, verdicts, model: observation.model ?? String(test.execution["model"] ?? "unknown"), durationMs: observation.durationMs, usage: observation.usage, ...(observation.error ? { error: observation.error } : {}) });
    options.onProgress?.([...results]);
  }
  return results;
}
