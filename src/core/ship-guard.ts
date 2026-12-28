import { walkShell, type ShellCall } from "../tools/shell-walk.js";
import { recordOrEmpty } from "./values.js";
import type { ToolCallPart } from "./types.js";

export type ShipDecision = "none" | "ask" | "deny";
interface Followed { readonly monitorId: string; readonly number?: number }

const active = new Map<string, Followed>();

export const shipGuard = {
  start(sessionId: string, followed: Followed): void { active.set(sessionId, followed); },
  found(sessionId: string, monitorId: string, number: number): void { if (active.get(sessionId)?.monitorId === monitorId) active.set(sessionId, { monitorId, number }); },
  finished(sessionId: string, number: number): void { if (active.get(sessionId)?.number === number) active.delete(sessionId); },
  release(sessionId: string): Followed | undefined { const followed = active.get(sessionId); active.delete(sessionId); return followed; },
  active(): boolean { return active.size > 0; },
};

const MERGE_ADDRESS = /\/(?:merges?|merge-upstream|approve)\/?(?:[?#]|$)/i;
const MERGE_QUERY = /mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest|mergeBranch|mergeRequestAccept|\bAPPROVE\b/;
const HINT = /\b(?:gh|glab)(?:\.exe)?\b[^\n]*\b(?:merge|approve|accept)\b|\bpush\b[^\n]*\s(?:-[a-z]*f[a-z]*\b|--force|--mirror|\+)|\/(?:merges?|approve)\b/i;
const MCP_MERGE = /(?:^|_)(?:merge_(?:pull|branch|mr)|(?:accept|approve|merge)_(?:merge|pull|mr)|enable_\w*auto_?merge)/i;
const GIT_VALUE_OPTION = /^(?:-[Cc]|--git-dir|--work-tree|--namespace|--exec-path|--config-env)$/;
const GIT_HIDDEN = /^(?:alias\.|remote\..*\.(?:push|mirror)(?:=|$))/i;
const MAIN_BRANCH = /(?:^|[:/])(?:main|master)$/;

function hostedDecision(call: ShellCall): ShipDecision {
  const words = call.args.map(word => word.text), plain = words.filter(word => !word.startsWith("-"));
  const has = (group: string, ...actions: readonly string[]): boolean => plain.some((word, at) => word === group && actions.includes(plain[at + 1] ?? ""));
  if (has("pr", "merge") || has("mr", "merge", "accept", "approve")) return "deny";
  if (has("pr", "review") && words.some(word => /^--approve(?:=|$)|^-[a-z]*a/.test(word))) return "deny";
  if (plain.includes("api") && words.some(word => MERGE_ADDRESS.test(word) || MERGE_QUERY.test(word))) return "deny";
  return plain[0] === "alias" || call.viaXargs || call.args.slice(0, 3).some(word => word.dynamic) ? "ask" : "none";
}

function gitDecision(call: ShellCall): ShipDecision {
  const words = call.args;
  let at = 0;
  while (at < words.length && words[at]!.text.startsWith("-")) at += GIT_VALUE_OPTION.test(words[at]!.text) ? 2 : 1;
  const command = words[at], rest = words.slice(at + 1);
  if (words.some(word => GIT_HIDDEN.test(word.text)) || command?.dynamic) return "ask";
  if (command?.text !== "push") return "none";
  if (rest.some(({ text }) => /^--(?:force|mir)/.test(text) || /^-[A-Za-z]*f/.test(text) || text.startsWith("+"))) return "deny";
  return call.viaXargs || rest.some(word => word.dynamic || MAIN_BRANCH.test(word.text)) ? "ask" : "none";
}

export function shippingCommand(command: string): ShipDecision {
  const found = new Set<ShipDecision>();
  walkShell(command, undefined, call => {
    const program = call.program.split(/[\\/]/).at(-1)!.replace(/\.(?:exe|cmd)$/i, "").toLowerCase();
    if (program === "gh" || program === "glab") found.add(hostedDecision(call));
    else if (program === "git") found.add(gitDecision(call));
  });
  if (found.has("deny")) return "deny";
  return found.has("ask") || HINT.test(command.replace(/["'\\`]/g, "")) || MERGE_QUERY.test(command) ? "ask" : "none";
}

export function shipDecision(call: ToolCallPart, command: string | undefined): ShipDecision {
  if (!active.size) return "none";
  if (command !== undefined) return shippingCommand(command);
  const input = recordOrEmpty(call.input), address = input["url"];
  if (call.name.startsWith("mcp__")) return MCP_MERGE.test(call.name.split("__").slice(2).join("__")) || String(input["event"] ?? "").toUpperCase() === "APPROVE" ? "deny" : "none";
  if (typeof address !== "string") return "none";
  return MERGE_ADDRESS.test(address) || MERGE_QUERY.test(JSON.stringify(input["body"] ?? "")) ? "deny" : "none";
}
