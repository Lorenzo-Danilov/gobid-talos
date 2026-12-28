import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { BrokenConfigFile } from "./config-file-audit.js";

export type DoctorLevel = "ok" | "warn" | "error";
export interface DoctorFinding { readonly area: string; readonly level: DoctorLevel; readonly message: string }

export interface ConfigDoctorInput {
  readonly cwd: string;
  readonly model: string;
  readonly providerConfigured: boolean;
  readonly mcp?: { readonly configured: readonly string[]; readonly connected: (name: string) => boolean;
    readonly errors: ReadonlyMap<string, string>; readonly authRequired: ReadonlyMap<string, unknown>; readonly disabled: readonly string[] };
  readonly hookErrors: readonly { scope: string; error: string }[];
  readonly hookCount: number;
  readonly skills: readonly { name: string; frontmatterProblem?: string }[];
  readonly instructionFiles: readonly { path: string; text: string }[];
  readonly skillProblems?: readonly { path: string; reason: string }[];
  readonly policyProblem?: string;
  readonly providerProblems?: readonly { readonly id: string; readonly reason: string }[];
  readonly unreachableRules?: readonly string[];
  readonly brokenFiles?: readonly BrokenConfigFile[];
}

const PATH_IN_BACKTICKS = /`((?:\.{1,2}\/)?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\.[A-Za-z0-9]{1,8})`/g;

export function missingReferencedPaths(text: string, cwd: string, limit = 10): string[] {
  const missing = new Set<string>();
  for (const match of text.matchAll(PATH_IN_BACKTICKS)) {
    const path = match[1]!;
    if (/^[a-z]+:\/\//i.test(path) || /[*?{}]/.test(path) || isAbsolute(path)) continue;
    if (!existsSync(join(cwd, path))) missing.add(path);
    if (missing.size >= limit) break;
  }
  return [...missing];
}

export function runConfigDoctor(input: ConfigDoctorInput): DoctorFinding[] {
  const findings: DoctorFinding[] = [];
  findings.push(input.providerConfigured
    ? { area: "provider", level: "ok", message: `modello ${input.model} configurato` }
    : { area: "provider", level: "error", message: `nessun provider configurato per ${input.model}: usa /login o /model` });

  if (input.mcp) {
    const active = input.mcp.configured.filter((name) => !input.mcp!.disabled.includes(name));
    const broken = active.filter((name) => !input.mcp!.connected(name));
    if (!active.length) findings.push({ area: "mcp", level: "ok", message: "nessun server MCP attivo" });
    else if (!broken.length) findings.push({ area: "mcp", level: "ok", message: `${active.length} server collegati` });
    for (const name of broken) findings.push({ area: "mcp", level: "warn", message: `${name}: ${input.mcp.authRequired.has(name)
      ? "accesso richiesto (/mcp)" : input.mcp.errors.get(name) ?? "non collegato"}; /mcp reconnect all per riprovare` });
  }

  const files = input.brokenFiles ?? [], hasBroken = (kind: BrokenConfigFile["kind"]): boolean => files.some((file) => file.kind === kind);
  for (const problem of hasBroken("hook") ? [] : input.hookErrors) findings.push({ area: "hook", level: "error", message: `configurazione ${problem.scope} non valida: ${problem.error}` });
  if (!input.hookErrors.length && !hasBroken("hook")) findings.push({ area: "hook", level: "ok", message: `${input.hookCount} hook configurati` });

  for (const { id, reason } of input.providerProblems ?? []) findings.push({ area: "provider", level: "warn", message: `Servizio ${id} ignorato in config.json: ${reason}` });
  if (input.policyProblem) findings.push({ area: "permessi", level: "error", message: input.policyProblem });
  for (const message of input.unreachableRules ?? []) findings.push({ area: "permessi", level: "warn", message });
  const unloaded = (input.skillProblems ?? []).filter((problem) => !files.some((file) => file.path === problem.path));
  for (const problem of unloaded) findings.push({ area: "skill", level: "warn", message: `${problem.path}: ${problem.reason}` });
  const badSkills = input.skills.filter((skill) => skill.frontmatterProblem);
  for (const skill of badSkills) findings.push({ area: "skill", level: "warn", message: `${skill.name}: ${skill.frontmatterProblem}` });
  if (!badSkills.length && !hasBroken("skill") && !unloaded.length) findings.push({ area: "skill", level: "ok", message: `${input.skills.length} skill caricate` });

  const area = { skill: "skill", agent: "agente", command: "comando", workflow: "workflow", hook: "hook" } as const;
  for (const file of files) findings.push({ area: area[file.kind], level: file.kind === "hook" ? "error" : "warn", message: `${file.path}: ${file.reason}` });

  let stale = 0;
  for (const file of input.instructionFiles) {
    const missing = missingReferencedPaths(file.text, input.cwd);
    if (!missing.length) continue;
    stale++;
    findings.push({ area: "istruzioni", level: "warn", message: `${file.path} cita percorsi che non esistono: ${missing.join(", ")}` });
  }
  if (!stale) findings.push({ area: "istruzioni", level: "ok", message: `${input.instructionFiles.length} file di istruzioni senza percorsi mancanti` });
  return findings;
}

export function doctorLines(findings: readonly DoctorFinding[]): string[] {
  const mark = { ok: "✓", warn: "!", error: "✗" } as const;
  const errors = findings.filter((f) => f.level === "error").length, warns = findings.filter((f) => f.level === "warn").length;
  return [
    errors || warns ? `${errors} errori, ${warns} avvisi` : "nessun problema trovato",
    "",
    ...findings.map((f) => `${mark[f.level]} ${f.area}: ${f.message}`),
  ];
}
