import type { Skill } from "../skills/skills.js";
import { renderTemplate, type PromptTemplate } from "../prompts/templates.js";
import { findPromptCommand, resolvePromptCommand, type McpPromptCommand } from "../mcp/prompt-commands.js";
import { inspectPromptExpansion } from "../hooks/prompt-expansion.js";
import type { ExtensionHost } from "../extensions/loader.js";
import type { CommandRequest } from "../extensions/command-service.js";
import type { AgentDeps } from "./agent.js";
import type { McpPromptRequest } from "../mcp/prompt-commands.js";

export type CommandInputHost = Pick<ExtensionHost, "commands" | "publicApi" | "emit" | "hasHandlers">;
export interface PreparedCommandInput {
  readonly input: string | null;
  readonly skill?: AgentDeps["skill"];
  readonly mcpPrompt?: McpPromptRequest;
  readonly inspection: { readonly context: string };
}

export function commandInputIdentity(name: string, options: { host: CommandInputHost; skills: readonly Skill[]; templates?: readonly PromptTemplate[]; prompts: readonly McpPromptCommand[] }): unknown {
  const extension = options.host.commands.get(name); if (extension) return extension;
  const template = options.templates?.find(template => template.name === name); if (template) return JSON.stringify(template);
  const skill = options.skills.find(skill => skill.userInvocable !== false && (skill.name === name || `skill:${skill.name}` === name));
  if (skill) return JSON.stringify(skill);
  return JSON.stringify(findPromptCommand(options.prompts, name));
}

export function hasCommandInput(name: string, options: { host: CommandInputHost; skills: readonly Skill[]; templates?: readonly PromptTemplate[]; prompts: readonly McpPromptCommand[] }): boolean {
  return options.host.commands.has(name) || Boolean(options.templates?.some(template => template.name === name))
    || options.skills.some(skill => skill.userInvocable !== false && (skill.name === name || `skill:${skill.name}` === name)) || Boolean(findPromptCommand(options.prompts, name));
}

export async function prepareCommandInput(request: CommandRequest, options: {
  host: CommandInputHost; sessionId: string; skills: readonly Skill[]; templates?: readonly PromptTemplate[]; prompts: readonly McpPromptCommand[]; revalidate?: () => void;
}, signal: AbortSignal): Promise<PreparedCommandInput> {
  const original = `/${request.command}${request.args ? " " + request.args : ""}`;
  const extension = options.host.commands.get(request.command);
  const template = options.templates?.find(template => template.name === request.command);
  const skill = options.skills.find(skill => skill.userInvocable !== false && (skill.name === request.command || `skill:${skill.name}` === request.command));
  const mcpPrompt = !extension && !template && !skill ? resolvePromptCommand(options.prompts, request.command, request.args) : undefined;
  if (!extension && !template && !skill && !mcpPrompt) throw new Error("Comando non disponibile: " + request.command);
  const source = extension ? "plugin" : template ? "template" : skill ? "skill" : "mcp_prompt";
  const context = await inspectPromptExpansion(options.host, { prompt: original, name: request.command, args: request.args, source,
    origin: request.origin, ...(mcpPrompt ? { type: "mcp_prompt" as const } : {}) }, options.sessionId, signal);
  signal.throwIfAborted();
  options.revalidate?.();
  if (extension?.prepare) {
    const prepared = await extension.prepare(request.args, options.host.publicApi());
    return { ...prepared, inspection: { context }, ...(prepared.skill ? { skill: { ...prepared.skill, originalPrompt: original } } : {}) };
  }
  if (extension) return { input: await extension.run(request.args, options.host.publicApi()), inspection: { context } };
  if (template) return { input: renderTemplate(template, request.args), inspection: { context } };
  if (skill) return { input: original, skill: { definition: skill, args: request.args, originalPrompt: original, origin: "user" }, inspection: { context } };
  return { input: original, mcpPrompt: mcpPrompt!, inspection: { context } };
}
