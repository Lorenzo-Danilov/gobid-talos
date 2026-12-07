import { splitArgs } from "../prompts/templates.js";

export function expandSkillArguments(body: string, raw: string, context: { directory: string; sessionId?: string }): string {
  const args = splitArgs(raw);
  return body.replace(/\$ARGUMENTS\[(\d+)\]|\$ARGUMENTS\b|\$(\d+)\b|\$\{(CLAUDE_SKILL_DIR|CLAUDE_SESSION_ID)\}/g,
    (match, index: string | undefined, short: string | undefined, variable: string | undefined) => {
      if (variable) return variable === "CLAUDE_SKILL_DIR" ? context.directory : context.sessionId ?? "";
      if (index !== undefined || short !== undefined) return args[Number(index ?? short)] ?? match;
      return raw;
    });
}
