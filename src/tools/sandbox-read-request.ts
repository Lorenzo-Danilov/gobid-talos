import { existsSync, realpathSync } from "node:fs";
import { relative, sep } from "node:path";
import { homeDirFromEnv } from "../core/env-paths.js";
import { sandboxAskPaths, sandboxPolicy } from "../core/sandbox.js";
import type { ToolContext } from "../core/types.js";
import { resolveWord, walkShell } from "./shell-walk.js";

const real = (path: string): string => { try { return existsSync(path) ? realpathSync(path) : path; } catch { return path; } };
const inside = (parent: string, path: string): boolean => path === parent || path.startsWith(parent + sep);

function mentionedInText(command: string, path: string, home: string): boolean {
  const rel = relative(home, path), forms = [path, ...(rel && !rel.startsWith("..") ? ["~/", "$HOME/", "${HOME}/"].map(prefix => prefix + rel) : [])];
  return forms.some(form => {
    for (let at = command.indexOf(form); at >= 0; at = command.indexOf(form, at + 1)) if (!/[\w.-]/.test(command[at + form.length] ?? "")) return true;
    return false;
  });
}

export function mentionedAskPaths(command: string, cwd: string, askPaths: readonly string[], env: NodeJS.ProcessEnv): readonly string[] {
  if (!askPaths.length) return [];
  const home = homeDirFromEnv(env), found = new Set(askPaths.filter(path => mentionedInText(command, path, home) || mentionedInText(command, path, real(home))));
  walkShell(command, cwd, call => {
    if (call.cwd) for (const path of askPaths) if (inside(path, real(call.cwd))) found.add(path);
    for (const word of [...call.args, ...call.assignments]) {
      const equal = word.text.indexOf("=");
      for (const text of [word.text, ...(equal > 0 ? [word.text.slice(equal + 1)] : [])]) {
        const target = resolveWord({ ...word, text, unquoted: text }, call.cwd, { ...env, HOME: home });
        if (target) for (const path of askPaths) if (inside(path, real(target))) found.add(path);
      }
    }
  }, { ...env, HOME: home });
  return askPaths.filter(path => found.has(path));
}

export async function requestProtectedReads(command: string, cwd: string, ctx: Pick<ToolContext, "cwd" | "env" | "confirm" | "signal">): Promise<readonly string[] | undefined> {
  const env = ctx.env ?? process.env, policy = sandboxPolicy(ctx.env);
  if (!policy.enabled || !policy.askReadPaths?.length) return [];
  const wanted = mentionedAskPaths(command, cwd, sandboxAskPaths(policy, ctx.cwd, env), env);
  if (!wanted.length) return [];
  const allowed = await ctx.confirm("permission_rule_ask", `Il comando vuole leggere percorsi protetti dalla sandbox:\n${wanted.map(path => "- " + path).join("\n")}\nSe accetti li vede in sola lettura, solo per questa volta.\n\n${command}`, ctx.signal);
  ctx.signal.throwIfAborted();
  return allowed ? wanted : undefined;
}
