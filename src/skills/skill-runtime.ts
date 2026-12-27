import { rewriteSkillPrompt } from "./skill-prompt.js";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type { Skill } from "./skills.js";
import { skillPackageNote } from "./skill-packages.js";
import { expandSkillArguments } from "./skill-arguments.js";
import type { ToolContext } from "../core/types.js";
import { invokeToolCall } from "../core/tool-executor.js";
import { withFinalResult } from "../core/foreground-limit.js";

export async function prepareSkill(skill: Skill, args: string, ctx: ToolContext, extensions: "load" | "assigned" | "later" = "load"): Promise<string> {
  await ctx.onSkillInvoke?.(skill.name);
  let body = skill.body;
  const commands = [...body.matchAll(/(?<!\S)```![ \t]*\r?\n([\s\S]*?)\r?\n```|(?<!\S)!`([^`\n]+)`/g)];
  if (commands.length > 20) throw new Error("Troppi comandi di contesto nella skill (massimo 20)");
  let position = 0, expanded = "";
  for (const match of commands) {
    ctx.signal.throwIfAborted();
    const command = match[1] ?? match[2];
    for (const outcome of await ctx.emitLifecycle?.("PreSkillShellCommand", { skill_name: skill.name, skill_path: skill.path, command,
      matcher: skill.name }, ctx.signal) ?? []) {
      if (outcome?.block) throw new Error(`Comando della skill ${skill.name} rifiutato da un hook: ${outcome.reason ?? command}`);
    }
    const result = await withFinalResult(() => invokeToolCall({ type: "tool_call", id: randomUUID(), name: "bash",
      input: { command, timeout_seconds: 30, background: false } }, ctx));
    if (result.isError) throw new Error(`Contesto dinamico della skill non disponibile: ${result.output.slice(0, 2000)}`);
    expanded += body.slice(position, match.index) + result.output.slice(0, 64000); position = match.index! + match[0].length;
  }
  body = commands.length ? expanded + body.slice(position) : body;
  const rendered = await rewriteSkillPrompt(skill, expandSkillArguments(body, args, { directory: dirname(skill.path), sessionId: ctx.sessionId }), ctx);
  const added = extensions === "later" ? "" : await skillPackageNote(skill, ctx, extensions === "assigned");
  return `# Skill: ${skill.name}\n\n${rendered}${added}`
    + (args.trim() ? `\n\nUser: ${args.trim()}` : "");
}
