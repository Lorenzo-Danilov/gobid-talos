import type { ToolContext } from "../core/types.js";
import { projectAlreadyTrusted } from "../core/trust.js";
import type { SkillDiscoveryOptions } from "./skills.js";

export function toolSkillOptions(ctx: Pick<ToolContext, "cwd" | "env" | "projectTrusted">): SkillDiscoveryOptions {
  return {
    env: ctx.env,
    disabled: ctx.env?.["TALOS_NO_SKILLS"] === "1",
    projectTrusted: ctx.projectTrusted ?? projectAlreadyTrusted(ctx.cwd, ctx.env ?? process.env),
  };
}
