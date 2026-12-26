import { errorText } from "../core/values.js";
import { existsSync } from "node:fs";
import { FRONTMATTER_LIMIT } from "../core/frontmatter.js";

export interface SkillProblem { readonly path: string; readonly reason: string }

const MAX_PROBLEMS = 200;
const problems = new Map<string, string>();

export function skillHeaderProblem(raw: string, error?: unknown): string | undefined {
  if (!/^---\r?\n/.test(raw)) return undefined;
  const closed = raw.slice(0, FRONTMATTER_LIMIT + 16).search(/\r?\n---(?:\r?\n|$)/);
  if (closed >= 0 && closed <= FRONTMATTER_LIMIT) return error === undefined ? undefined : "intestazione non valida: " + (errorText(error));
  return raw.length > FRONTMATTER_LIMIT
    ? `intestazione oltre 64 KB o non chiusa con ---: la skill non viene caricata; sposta il testo lungo sotto l'intestazione`
    : "intestazione non chiusa con ---";
}

export function noteSkillProblem(path: string, reason: string | undefined): void {
  problems.delete(path);
  if (!reason) return;
  problems.set(path, reason);
  if (problems.size > MAX_PROBLEMS) problems.delete(problems.keys().next().value!);
}

export function skillProblems(): readonly SkillProblem[] {
  return [...problems].filter(([path]) => existsSync(path)).map(([path, reason]) => ({ path, reason }));
}
