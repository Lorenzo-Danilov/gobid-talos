import type { ConfirmOrigin, ToolContext } from "../core/types.js";
import { oversizedCommand, oversizedExpansion } from "./command-size.js";
import { isolatedGitProblem } from "./isolated-git-guard.js";
import { removalOrigin } from "./removal-folder.js";
import type { ShellKind } from "./shell-cwd.js";
import { quoteArguments } from "./shell-walk.js";

type CheckContext = Pick<ToolContext, "cwd" | "env" | "kingdom">;

export interface CommandCheck { readonly refusal?: string; readonly origin?: ConfirmOrigin }

export function checkCommand(command: string, ctx: CheckContext, cwd: string, kind: ShellKind): CommandCheck {
  const shell = kind === "posix" || kind === "msys" ? "posix" : "other", env = ctx.env ?? process.env;
  const refusal = oversizedCommand(command, env, shell) ?? (ctx.kingdom?.isolated ? isolatedGitProblem(command, ctx.cwd, cwd, env) : undefined);
  if (refusal) return { refusal };
  const origin = removalOrigin(command, cwd, shell, ctx.kingdom?.self, env);
  return origin ? { origin } : {};
}

export function checkArguments(argv: readonly string[], ctx: CheckContext, cwd: string): CommandCheck {
  const command = quoteArguments(argv), env = ctx.env ?? process.env;
  const refusal = oversizedExpansion(command, env) ?? (ctx.kingdom?.isolated ? isolatedGitProblem(command, ctx.cwd, cwd, env) : undefined);
  if (refusal) return { refusal };
  const origin = removalOrigin(command, cwd, "posix", ctx.kingdom?.self, env);
  return origin ? { origin } : {};
}
