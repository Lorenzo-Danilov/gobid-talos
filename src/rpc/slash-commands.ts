import type { AgentDeps } from "../core/agent.js";
import type { Harness } from "../core/bootstrap.js";
import type { ExtensionHost } from "../extensions/loader.js";
import { inspectPromptExpansion } from "../hooks/prompt-expansion.js";
import { findPromptCommand, promptCommandName, resolvePromptCommand, type McpPromptCommand, type McpPromptRequest } from "../mcp/prompt-commands.js";
import { findTemplate, loadTemplates, renderTemplate, type PromptTemplate } from "../prompts/templates.js";
import { findSkill, renderSkillInvocation, type Skill } from "../skills/skills.js";

export type RpcCommandSource = "builtin" | "skill" | "template" | "plugin" | "mcp";

export interface RpcCommandEntry {
  readonly name: string;
  readonly hint: string;
  readonly description: string;
  readonly source: RpcCommandSource;
}

export interface RpcSlashInput {
  readonly line: string;
  readonly command: string;
  readonly args: string;
}

export interface RpcPreparedCommand {
  readonly input: string | null;
  readonly output?: string;
  readonly skill?: AgentDeps["skill"];
  readonly mcpPrompt?: McpPromptRequest;
  readonly hookContext?: string;
}

export type RpcCommandHost = Pick<ExtensionHost, "commands" | "publicApi" | "recordCommandOutput">
  & NonNullable<Parameters<typeof inspectPromptExpansion>[0]>;

export interface RpcCommandSources {
  readonly host: RpcCommandHost;
  readonly skillCommandsEnabled: boolean;
  sessionId(): string;
  skills(): readonly Skill[];
  reloadSkills?(): readonly Skill[];
  templates(): readonly PromptTemplate[];
  prompts(): readonly McpPromptCommand[];
}

export class RpcCommandError extends Error {}

export const RPC_BUILTIN_COMMANDS: readonly RpcCommandEntry[] = Object.freeze([
  { name: "compact", hint: "[istruzioni]", description: "Compatta il contesto della conversazione", source: "builtin" },
]);

const SLASH = /^\/([A-Za-z][\w.:-]*)(?:\s+([\s\S]*))?$/;

export function parseSlashInput(text: string): RpcSlashInput | null {
  const line = String(text ?? "").trim();
  const match = SLASH.exec(line);
  return match ? { line, command: match[1]!, args: (match[2] ?? "").trim() } : null;
}

function skillCommand(sources: RpcCommandSources, command: string): boolean {
  if (!sources.skillCommandsEnabled) return false;
  if (command === "skill" || command.startsWith("skill:")) return true;
  return sources.skills().some((skill) => skill.name === command && skill.userInvocable !== false);
}

export function isRpcCommand(sources: RpcCommandSources, command: string): boolean {
  return RPC_BUILTIN_COMMANDS.some((entry) => entry.name === command)
    || skillCommand(sources, command)
    || Boolean(findTemplate(sources.templates(), command))
    || sources.host.commands.has(command)
    || Boolean(findPromptCommand(sources.prompts(), command));
}

export function listRpcCommands(sources: RpcCommandSources): readonly RpcCommandEntry[] {
  const seen = new Set<string>();
  const entries: RpcCommandEntry[] = [];
  const add = (entry: RpcCommandEntry): void => {
    if (!entry.name || seen.has(entry.name)) return;
    seen.add(entry.name);
    entries.push(entry);
  };
  RPC_BUILTIN_COMMANDS.forEach(add);
  if (sources.skillCommandsEnabled) {
    for (const skill of sources.skills()) {
      if (skill.userInvocable !== false) add({ name: skill.name, hint: skill.argumentHint ?? "", description: skill.description ?? "", source: "skill" });
    }
  }
  for (const template of sources.templates()) add({ name: template.name, hint: template.argumentHint ?? "", description: template.description ?? "", source: "template" });
  for (const command of sources.host.commands.values()) add({ name: command.name, hint: command.argumentHint ?? "", description: command.description ?? "", source: "plugin" });
  for (const prompt of sources.prompts()) {
    const hint = prompt.arguments.map((argument) => (argument.required ? `<${argument.name}>` : `[${argument.name}]`)).join(" ");
    add({ name: promptCommandName(prompt), hint, description: prompt.description ?? "", source: "mcp" });
  }
  return entries;
}

function prepareSkillCommand(sources: RpcCommandSources, input: RpcSlashInput): RpcPreparedCommand {
  const words = input.args.split(/\s+/).filter(Boolean);
  const skillName = input.command === "skill" ? (words[0] ?? "") : input.command.startsWith("skill:") ? input.command.slice("skill:".length) : input.command;
  const skillArgs = input.command === "skill" ? words.slice(1).join(" ") : input.args;
  if (!skillName) throw new RpcCommandError("indica il nome della skill");
  const skill = findSkill(sources.skills(), skillName) ?? (sources.reloadSkills ? findSkill(sources.reloadSkills(), skillName) : undefined);
  if (!skill || skill.userInvocable === false) throw new RpcCommandError(`skill sconosciuta: ${skillName}`);
  return {
    input: renderSkillInvocation(skill, skillArgs),
    skill: { definition: skill, args: skillArgs, origin: "user", originalPrompt: input.line },
  };
}

export async function prepareRpcCommand(sources: RpcCommandSources, input: RpcSlashInput, signal: AbortSignal): Promise<RpcPreparedCommand> {
  if (skillCommand(sources, input.command)) return prepareSkillCommand(sources, input);
  const inspect = (source: string): Promise<string> => inspectPromptExpansion(sources.host, {
    prompt: input.line, name: input.command, args: input.args, source,
    ...(source === "mcp_prompt" ? { type: "mcp_prompt" as const } : {}),
  }, sources.sessionId(), signal);
  const template = findTemplate(sources.templates(), input.command);
  if (template) {
    const hookContext = await inspect("template");
    return { input: renderTemplate(template, input.args), hookContext };
  }
  const extension = sources.host.commands.get(input.command);
  if (extension) {
    const hookContext = await inspect("plugin");
    if (extension.prepare) {
      const prepared = await extension.prepare(input.args, sources.host.publicApi());
      return {
        input: prepared.input,
        hookContext,
        ...(prepared.skill ? { skill: { ...prepared.skill, originalPrompt: input.line } } : {}),
      };
    }
    const output = await extension.run(input.args, sources.host.publicApi());
    if (extension.mode === "local") {
      if (output) await sources.host.recordCommandOutput(extension.sourcePlugin ?? "extension", output);
      return { input: null, ...(output ? { output } : {}) };
    }
    return output ? { input: output, hookContext } : { input: null };
  }
  const mcpPrompt = resolvePromptCommand(sources.prompts(), input.command, input.args);
  if (mcpPrompt) {
    const hookContext = await inspect("mcp_prompt");
    return { input: input.line, mcpPrompt, hookContext };
  }
  throw new RpcCommandError(`comando sconosciuto: /${input.command}`);
}

export function commandSourcesFrom(harness: Harness): RpcCommandSources {
  return {
    host: harness.host,
    skillCommandsEnabled: harness.skillCommandsEnabled,
    sessionId: () => harness.session.id,
    skills: () => harness.skills,
    reloadSkills: () => harness.reloadSkills(),
    templates: () => loadTemplates(harness.config.cwd, [], harness.projectTrusted),
    prompts: () => [...harness.mcp?.prompts?.() ?? [], ...harness.plugins?.mcp?.prompts?.() ?? []],
  };
}
