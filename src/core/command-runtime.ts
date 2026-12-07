import type { Harness } from "./bootstrap.js";
import { SessionExecution } from "./session-execution.js";
import { bypassAccepts } from "./permission-policy.js";
import { prepareCommandInput, hasCommandInput, commandInputIdentity } from "./command-input.js";
import { appendPluginContext, appendPluginOutput } from "./prompt-origin.js";
import { runTurn } from "./agent.js";
import { loadTemplates } from "../prompts/templates.js";
import { promptCommandName, findPromptCommand } from "../mcp/prompt-commands.js";
import type { RunMode } from "../extensions/types.js";

export function attachCommandRuntime(harness: Harness, execution: SessionExecution, clientMode: RunMode): () => void {
  const lifetime = new AbortController(), host = harness.host;
  const templates = () => loadTemplates(harness.config.cwd, [...(harness.env.TALOS_PROMPT_TEMPLATES ?? "").split(",").filter(Boolean), ...harness.packages.prompts], harness.projectTrusted);
  const commands = () => ({ host, skills: harness.skills, templates: templates(), prompts: [...harness.mcp?.prompts() ?? [], ...harness.plugins.mcp.prompts()] });
  const redaction = () => ({ cwd: harness.config.cwd, env: harness.env, fsRoots: harness.fsRoots, filePolicy: harness.filePolicy });
  const modelDeps = () => harness.deps(async (action, detail, signal) => {
    if (["plan", "dontAsk"].includes(harness.config.permMode)) return false;
    if (harness.config.permMode === "bypassPermissions" && bypassAccepts(harness.config.bypassLevel, action)) return true;
    const allowed = await host.currentContext().ui.confirm("Consenti: " + action, detail, signal ?? lifetime.signal);
    return allowed && !["plan", "dontAsk"].includes(harness.config.permMode);
  });
  host.bind({
    mode: clientMode,
    recordCommandContext: (plugin, context) => appendPluginContext(harness.session, plugin, context, redaction()),
    recordCommandOutput: (plugin, text) => appendPluginOutput(harness.session, plugin, text, redaction()),
    commandCatalog: () => [...harness.skills.filter(skill => skill.userInvocable !== false).flatMap(skill => [skill.name, `skill:${skill.name}`].map(name => ({ name, description: skill.description, source: skill.pluginContext ? "plugin" : "user" }))),
      ...templates().map(template => ({ name: template.name, description: template.description, argumentHint: template.argumentHint, source: "user" })),
      ...commands().prompts.map(prompt => ({ name: promptCommandName(prompt), description: prompt.description, source: "mcp" }))],
    startQueuedCommand: task => clientMode === "tui" ? Promise.resolve(false) : execution.tryRun(() => task(lifetime.signal), lifetime.signal),
    commandRunner: {
      submit: async (text, origin, signal, accepted) => {
        await runTurn({ ...modelDeps(), promptOrigin: origin, onPromptAccepted: accepted }, text,
          event => { void host.emit("lifecycle", { event: "PluginPromptTurn", data: { event, origin }, signal }); }, signal);
      },
      sessionId: () => harness.session.id,
      canonical: name => host.commands.has(name) ? name : (() => { const prompt = findPromptCommand(commands().prompts, name); return prompt ? promptCommandName(prompt) : name; })(),
      available: name => hasCommandInput(name, commands()),
      identity: name => commandInputIdentity(name, commands()),
      presentation: () => ({ isFullscreen: false, columns: 80 }),
      execute: async (request, signal, revalidate) => {
        const local = host.commands.get(request.command);
        if (local?.mode === "local" && !local.prepare) { const text = await local.run(request.args, host.publicApi()); return text ? { text } : {}; }
        const prepared = await prepareCommandInput(request, { ...commands(), sessionId: harness.session.id, revalidate }, signal);
        if (prepared.input === null) return {};
        revalidate?.();
        const deps = modelDeps();
        revalidate?.();
        await runTurn({ ...deps, promptOrigin: request.origin, promptAlreadyChecked: true, skill: prepared.skill, mcpPrompt: prepared.mcpPrompt,
          config: { ...deps.config, system: deps.config.system + (prepared.inspection.context ? "\n[HOOK_CONTEXT]\n" + prepared.inspection.context : "") } }, prepared.input,
          event => { void host.emit("lifecycle", { event: "CommandTurn", data: { event, origin: request.origin }, signal }); }, signal);
        return {};
      },
      recordContext: (context, origin, signal) => { signal.throwIfAborted(); return appendPluginContext(harness.session, origin.name, context, redaction()); },
      publish: async (result, origin) => {
        if (result.text) await appendPluginOutput(harness.session, origin.name, result.text, redaction());
        await host.emit("lifecycle", { event: "CommandOutput", data: { ...result, origin } });
      },
    },
  });
  if (host.commandQueue.pending) host.scheduleCommandDrain(0);
  return () => { lifetime.abort(); host.commandQueue.close(); };
}
