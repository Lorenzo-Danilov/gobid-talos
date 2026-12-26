import { homedir } from "node:os";
import { toolRuleDecision } from "../core/connector-policy.js";
import { guardDestructiveCommand } from "../core/destructive-guard.js";
import type { RuleDecision } from "../core/permission-rules.js";
import type { ConfirmOrigin, ToolCallPart, ToolContext } from "../core/types.js";
import { hookToolContext } from "../hooks/tool-context.js";
import { checkCommand } from "./command-checks.js";
import type { ShellKind } from "./shell-cwd.js";
import { mutatesGit } from "./shell-launch.js";

const MAX_SUFFIXES = 60;
const SHELL_SYNTAX = /[;&|<>`$()"'\\]/;

export interface ShellTextRequest {
  readonly commands: readonly string[];
  readonly shownLine?: string;
  readonly uncertain?: boolean;
  readonly detail: string;
  readonly cwd: string;
  readonly kind: ShellKind;
}

const bashCall = (command: string): ToolCallPart => ({ type: "tool_call", id: "terminal-command", name: "bash", input: { command } });

export function lineSuffixes(line: string): readonly string[] {
  const starts = [...line.matchAll(/(?<=^|\s)\S/g)].map(match => match.index);
  return [...new Set([...starts.slice(0, MAX_SUFFIXES / 2), ...starts.slice(-MAX_SUFFIXES / 2)])].map(start => line.slice(start));
}

function decide(request: ShellTextRequest, ctx: ToolContext): RuleDecision {
  const home = (ctx.env ?? process.env)["HOME"] || homedir();
  const evaluate = (command: string): RuleDecision => {
    const call = bashCall(command);
    guardDestructiveCommand(call, home);
    (ctx.guardNestedToolCall ?? ctx.guardToolCall)?.(call);
    const decision = toolRuleDecision(ctx, call);
    if (decision === "deny") throw new Error("Azione negata da una regola dei permessi");
    return decision;
  };
  const typed = request.commands.map(evaluate);
  const suffixes = request.shownLine ? lineSuffixes(request.shownLine) : [];
  for (const suffix of suffixes) guardDestructiveCommand(bashCall(suffix), home);
  const shown = suffixes.filter(suffix => !SHELL_SYNTAX.test(suffix)).map(evaluate);
  const unreadable = request.uncertain && request.shownLine !== undefined && ["ask", "deny"].includes(toolRuleDecision(ctx, bashCall("$(" + request.shownLine + ")")));
  if (unreadable || [...typed, ...shown].includes("ask")) return "ask";
  return !request.uncertain && typed.length > 0 && typed.every(decision => decision === "allow") ? "allow" : "none";
}

export async function authorizeShellText(request: ShellTextRequest, ctx: ToolContext): Promise<string | undefined> {
  if (ctx.tools && !ctx.tools.get("bash")) return "i comandi non sono disponibili per questo agente, quindi nemmeno i terminali";
  const texts = [...request.commands, ...request.shownLine ? lineSuffixes(request.shownLine) : []];
  if (ctx.kingdom && !ctx.kingdom.isolated && texts.some(mutatesGit)) return "BLOCCATO mentre lavori in squadra (cartella condivisa): niente git che modifica, nemmeno da un terminale";
  let origin: ConfirmOrigin | undefined;
  for (const command of request.commands) {
    const checked = checkCommand(command, ctx, request.cwd, request.kind);
    if (checked.refusal) return checked.refusal;
    origin ??= checked.origin;
  }
  const decision = decide(request, ctx);
  if (decision !== "allow" && !await ctx.confirm(decision === "ask" ? "permission_rule_ask" : "bash", request.detail, ctx.signal, origin)) return "azione rifiutata dall'utente";
  ctx.signal.throwIfAborted();
  hookToolContext.getStore()?.revalidatePermissionCall?.();
  return decide(request, ctx) === "ask" && decision !== "ask" ? "le regole dei permessi sono cambiate durante la conferma: riprova" : undefined;
}
