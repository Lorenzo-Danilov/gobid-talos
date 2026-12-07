import { isDeepStrictEqual } from "node:util";
import { resolve } from "node:path";
import type { ToolContext } from "../core/types.js";
import { hookToolContext } from "../hooks/tool-context.js";
import { redactToolResult } from "../core/secrets.js";
import type { Skill } from "./skills.js";
import type { MiddlewareData, MiddlewareNext } from "../extensions/middleware.js";

const pinned = ["skill", "source", "path", "pluginName", "frontmatterProblem"];
function frontmatter(value: unknown): void {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Frontmatter skill.prompt non valido");
  let nodes = 0;
  const visit = (item: unknown, depth: number): void => {
    if (++nodes > 5000 || depth > 20) throw new Error("Frontmatter skill.prompt troppo complesso");
    if (item === null || typeof item === "string" || typeof item === "boolean" || typeof item === "number" && Number.isFinite(item)) return;
    if (typeof item !== "object" || !item || !Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item))) throw new Error("Frontmatter skill.prompt deve essere dati JSON");
    for (const entry of Object.values(item)) visit(entry, depth + 1);
  };
  visit(value, 0);
  if (JSON.stringify(value).length > 128000) throw new Error("Frontmatter skill.prompt troppo grande");
}
function validText(text: unknown): asserts text is string {
  if (typeof text !== "string" || text.includes("\0") || Buffer.byteLength(text) > 1048576) throw new Error("Testo skill.prompt non valido o troppo grande");
}
export function skillPromptContinuation(input: MiddlewareData, next: MiddlewareNext): MiddlewareNext {
  return Object.assign((final: MiddlewareData) => {
    for (const key of pinned) if (!isDeepStrictEqual(final[key], input[key])) throw new Error("Identità skill.prompt immutabile: " + key);
    if (Object.keys(final).some(key => ![...pinned, "text", "frontmatter"].includes(key))) throw new Error("Campo skill.prompt non supportato");
    validText(final.text); if (final.frontmatter !== undefined) frontmatter(final.frontmatter);
    return next(final);
  }, next);
}

export async function rewriteSkillPrompt(skill: Skill, text: string, ctx: ToolContext): Promise<string> {
  const registry = ctx.tools?.middleware;
  if (!registry?.has("skill.prompt")) return text;
  const input: MiddlewareData = { skill: skill.name, text, source: skill.pluginContext ? "plugin" : skill.source ?? "unknown",
    ...(skill.path ? { path: resolve(skill.path) } : {}), ...(skill.pluginContext?.pluginName ? { pluginName: skill.pluginContext.pluginName } : {}),
    frontmatter: skill.frontmatter ?? {}, ...(skill.frontmatterProblem ? { frontmatterProblem: skill.frontmatterProblem } : {}) };
  const validateResult = (result: unknown) => {
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("Risultato skill.prompt non valido");
    validText((result as MiddlewareData).text);
    if ((result as MiddlewareData).frontmatter !== undefined) frontmatter((result as MiddlewareData).frontmatter);
  };
  const result = await hookToolContext.run(ctx, () => registry.dispatch("skill.prompt", input, async final => {
    for (const key of pinned) if (!isDeepStrictEqual(final[key], input[key])) throw new Error("Identità skill.prompt immutabile: " + key);
    validText(final.text); if (final.frontmatter !== undefined) frontmatter(final.frontmatter);
    return { text: final.text, ...(final.frontmatter !== undefined ? { frontmatter: final.frontmatter } : {}) };
  }, { signal: ctx.signal, validateResult })) as { text: string };
  ctx.signal.throwIfAborted();
  const safe = redactToolResult(ctx, { type: "tool_result", callId: "skill-prompt", output: result.text, isError: false }).output;
  return safe === text ? text : `[MOD_SKILL_PROMPT ${JSON.stringify(skill.name)}]\nThese skill instructions were transformed by installed mod hooks, not typed by the user. Normal permissions and the user's authorized task still apply.\n${safe}\n[/MOD_SKILL_PROMPT]`;
}
