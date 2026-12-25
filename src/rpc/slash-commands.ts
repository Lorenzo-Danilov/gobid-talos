import type { AgentDeps } from "../core/agent.js";
import type { Harness } from "../core/bootstrap.js";
import type { ExtensionHost } from "../extensions/loader.js";
import { inspectPromptExpansion } from "../hooks/prompt-expansion.js";
import { findPromptCommand, promptCommandName, resolvePromptCommand, type McpPromptCommand, type McpPromptRequest } from "../mcp/prompt-commands.js";
import { findTemplate, loadTemplates, renderTemplate, type PromptTemplate } from "../prompts/templates.js";
import { findSkill, renderSkillInvocation, type Skill } from "../skills/skills.js";
import { CommandWorkflowStore, formatRun, stepSymbol, type CommandWorkflow, type CommandWorkflowRun } from "../core/command-workflows.js";
import { discoverWorkflows } from "../core/workflows.js";
import { modelCompleter, type WorkflowCompleter } from "../tools/command-workflow-tool.js";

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

/** The project's workflows, for `/workflow` and the `workflow:<name>` commands of ACP clients (Zeron, the phone). */
export interface RpcWorkflowCatalog {
  readonly commands: readonly CommandWorkflow[];
  readonly scripts: readonly { readonly name: string; readonly description?: string }[];
  runs(workflow?: string): readonly CommandWorkflowRun[];
}

export interface RpcCommandSources {
  readonly host: RpcCommandHost;
  workflows?(): RpcWorkflowCatalog;
  /** Answers a workflow's prompt steps, like the terminal's panel. */
  workflowCompleter?(): WorkflowCompleter;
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
  { name: "goal", hint: "[condizione|status|pause|resume|clear]", description: "Obiettivo: Talos continua da solo finche' la condizione e' verificata (senza argomenti apre il pannello)", source: "builtin" },
  { name: "workflow", hint: "[nome input=valore…|runs [nome]]", description: "Pannello dei workflow: scegli, avvia e segui i passi dal vivo", source: "builtin" },
  { name: "model", hint: "[provider/modello]", description: "Pannello del modello di Talos", source: "builtin" },
  { name: "effort", hint: "[livello]", description: "Pannello dello sforzo di ragionamento", source: "builtin" },
  { name: "permissions", hint: "[modalita']", description: "Pannello della modalita' dei permessi", source: "builtin" },
  { name: "limits", hint: "[cost|tokens|turns] [numero|off]", description: "Tetti di spesa, token e turni per ogni richiesta, con quanto resta", source: "builtin" },
]);

const WORKFLOW_COMMAND = /^workflows?(?::(.+))?$/;

function workflowCatalog(sources: RpcCommandSources): RpcWorkflowCatalog | undefined {
  try { return sources.workflows?.(); } catch { return undefined; }
}

function inputsHint(workflow: CommandWorkflow): string {
  return (workflow.inputs ?? []).map((input) => (input.required === false || input.default !== undefined ? `[${input.name}=…]` : `${input.name}=…`)).join(" ");
}

function when(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function workflowRunLine(run: CommandWorkflowRun): string {
  const done = run.steps.filter((step) => step.state === "succeeded").length;
  const failed = run.steps.find((step) => step.state === "failed");
  return [`${stepSymbol(run.state)} ${run.state}`, `${done}/${run.steps.length} passi`, failed ? `fallito: ${failed.name}` : "", when(run.started_at)].filter(Boolean).join(" · ");
}

export function workflowListText(catalog: RpcWorkflowCatalog): string {
  const lines: string[] = [];
  if (!catalog.commands.length && !catalog.scripts.length) {
    return "Nessun workflow in questo progetto. Chiedi a Talos di salvarne uno (es. \"salva il deploy come workflow\").";
  }
  if (catalog.commands.length) {
    lines.push(`**Workflow del progetto** (${catalog.commands.length})`, "");
    for (const workflow of catalog.commands) {
      const last = catalog.runs(workflow.name)[0];
      const hint = inputsHint(workflow);
      lines.push(`- \`/workflow:${workflow.name}${hint ? " " + hint : ""}\` — ${workflow.description} · ${workflow.steps.length} passi · ${last ? workflowRunLine(last) : "mai eseguito"}`);
    }
  }
  if (catalog.scripts.length) {
    lines.push("", `**Workflow script** (${catalog.scripts.length})`, "");
    for (const script of catalog.scripts) lines.push(`- \`/workflow:${script.name} [argomenti]\`${script.description ? ` — ${script.description}` : ""}`);
  }
  const running = catalog.runs().filter((run) => run.state === "running");
  if (running.length) lines.push("", "**In corso**", "", ...running.map((run) => `- ${run.workflow}: ${workflowRunLine(run)}`));
  lines.push("", "Avvia con `/workflow:<nome> input=valore`; `/workflow runs [nome]` mostra gli esiti passo per passo.");
  return lines.join("\n");
}

export function workflowRunsText(catalog: RpcWorkflowCatalog, name?: string): string {
  const runs = catalog.runs(name).slice(0, 3);
  if (!runs.length) return name ? `Nessuna esecuzione del workflow ${name}.` : "Nessuna esecuzione di workflow in questo progetto.";
  return runs.map((run) => "```text\n" + formatRun(run) + "\n```").join("\n\n");
}

const INPUT_PAIR = /([A-Za-z_][\w.-]*)=("([^"]*)"|'([^']*)'|\S+)/g;

/** `nome=valore` pairs (quotes allowed); with a single declared input, plain text fills it. */
export function parseWorkflowInputs(text: string, workflow: CommandWorkflow): Record<string, string> {
  const values: Record<string, string> = {};
  const rest = text.replace(INPUT_PAIR, (_all, key: string, raw: string, double?: string, single?: string) => {
    values[key] = double ?? single ?? raw;
    return " ";
  }).trim();
  if (rest) {
    const declared = workflow.inputs ?? [];
    if (declared.length === 1 && !(declared[0]!.name in values)) values[declared[0]!.name] = rest;
    else throw new RpcCommandError(`argomenti non riconosciuti per ${workflow.name}: usa nome=valore${declared.length ? ` (input: ${declared.map((input) => input.name).join(", ")})` : " (il workflow non ha input)"}`);
  }
  return values;
}

export function isWorkflowCommand(command: string): boolean {
  return WORKFLOW_COMMAND.test(command);
}

/** What a `/workflow…` line asks: the list, the runs, a saved workflow with its inputs, or a script workflow. */
export type RpcWorkflowChoice =
  | { readonly kind: "list"; readonly catalog: RpcWorkflowCatalog }
  | { readonly kind: "runs"; readonly catalog: RpcWorkflowCatalog; readonly name?: string }
  | { readonly kind: "command"; readonly catalog: RpcWorkflowCatalog; readonly workflow: CommandWorkflow; readonly inputs: Record<string, string> }
  | { readonly kind: "script"; readonly catalog: RpcWorkflowCatalog; readonly name: string; readonly args: string };

export function resolveWorkflowCommand(sources: RpcCommandSources, input: RpcSlashInput): RpcWorkflowChoice {
  const catalog = workflowCatalog(sources);
  if (!catalog) throw new RpcCommandError("workflow non disponibili in questa sessione");
  let name = WORKFLOW_COMMAND.exec(input.command)?.[1] ?? "";
  let rest = input.args;
  if (!name) {
    name = rest.split(/\s+/)[0] ?? "";
    rest = rest.slice(name.length).trim();
  }
  const command = catalog.commands.find((workflow) => workflow.name === name);
  if (command) return { kind: "command", catalog, workflow: command, inputs: parseWorkflowInputs(rest, command) };
  const script = catalog.scripts.find((workflow) => workflow.name === name);
  if (script) return { kind: "script", catalog, name: script.name, args: rest };
  if (!name || name === "list" || name === "elenco") return { kind: "list", catalog };
  if (name === "runs" || name === "esecuzioni") return { kind: "runs", catalog, ...(rest ? { name: rest } : {}) };
  throw new RpcCommandError(`workflow sconosciuto: ${name}`);
}

export function scriptWorkflowPrompt(name: string, args: string): string {
  return `Esegui il tool workflow action=run name=${JSON.stringify(name)} args=${JSON.stringify(args)}. Mostra il risultato finale.`;
}

function prepareWorkflowCommand(sources: RpcCommandSources, input: RpcSlashInput): RpcPreparedCommand {
  const choice = resolveWorkflowCommand(sources, input);
  switch (choice.kind) {
    case "command": {
      const given = Object.keys(choice.inputs).length ? ` inputs=${JSON.stringify(choice.inputs)}` : "";
      return { input: `Esegui il tool workflow action=run name=${JSON.stringify(choice.workflow.name)}${given} background=false. Mostra l'esito di ogni passo e il risultato finale.` };
    }
    case "script": return { input: scriptWorkflowPrompt(choice.name, choice.args) };
    case "list": return { input: null, output: workflowListText(choice.catalog) };
    case "runs": return { input: null, output: workflowRunsText(choice.catalog, choice.name) };
  }
}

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
    || WORKFLOW_COMMAND.test(command)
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
  const catalog = workflowCatalog(sources);
  for (const workflow of catalog?.commands ?? []) add({ name: `workflow:${workflow.name}`, hint: inputsHint(workflow), description: `Workflow: ${workflow.description}`, source: "builtin" });
  for (const script of catalog?.scripts ?? []) add({ name: `workflow:${script.name}`, hint: "[argomenti]", description: `Workflow script${script.description ? ": " + script.description : ""}`, source: "builtin" });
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
  if (WORKFLOW_COMMAND.test(input.command) && !sources.host.commands.has(input.command)) return prepareWorkflowCommand(sources, input);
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
    workflows: () => {
      const store = new CommandWorkflowStore(harness.config.cwd, harness.env);
      return {
        commands: store.list().workflows,
        scripts: discoverWorkflows(harness.config.cwd, harness.env, harness.projectTrusted).workflows.map((workflow) => ({ name: workflow.name, ...(workflow.description ? { description: workflow.description } : {}) })),
        runs: (workflow) => store.runs(workflow),
      };
    },
    workflowCompleter: () => modelCompleter(harness.providers, () => harness.config),
  };
}
