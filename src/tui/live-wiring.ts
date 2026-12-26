import type { Harness } from "../core/bootstrap.js";
import { TALOS_VERSION } from "../core/version.js";
import { liveMessages } from "../live/live-conversation.js";
import { newLiveInstance, registerLiveInstance } from "../live/live-registry.js";
import { LiveControlServer } from "../live/live-server.js";
import type { LiveCommand, LiveHost, LivePlanGroup, LiveResult, LiveTab, LiveWorkflow, LiveWorkflowRun } from "../live/live-protocol.js";
import { LiveScheduleQueue, schedulableWorkflows, scheduleRequestInput, scheduleViews } from "../live/live-schedules.js";
import { ScheduledPrompts } from "../core/scheduled-prompts.js";
import { runLiveSchedule, type LivePerson } from "./live-schedule-consent.js";
import { GobidGroupPlanStore } from "../gobidgroup/plan-store.js";
import { planGroups } from "../rpc/plan-watch.js";
import { CommandWorkflowStore, commandWorkflowJobs } from "../core/command-workflows.js";
import { loadPermissionRules, permissionDecision } from "../core/permission-rules.js";
import type { ToolContext } from "../core/types.js";
import { modelCompleter, startCommandWorkflow } from "../tools/command-workflow-tool.js";
import { workflowRunText } from "../rpc/panels.js";
import { commandSourcesFrom, parseSlashInput, resolveWorkflowCommand, scriptWorkflowPrompt, workflowRunLine } from "../rpc/slash-commands.js";
import type { AgentSessions } from "./agent-sessions.js";
import { BUILTIN_COMMANDS } from "./commands.js";
import { listMemories, readMemory, readMemoryIndex } from "../core/project-memory.js";
import { ProjectVault } from "../core/project-vault.js";
import { createModelControl } from "../rpc/model-control.js";
import { tr } from "./i18n.js";
import { closeChat, handleChatLink, newParallelChat, type ChatNavigation } from "./parallel-chat-wiring.js";
import { isChatId } from "./parallel-chats.js";
import { currentActivityGroups } from "./activity-focus.js";
import type { SessionSidebarSource } from "./session-sidebar-source.js";
import { rgbHex } from "../live/live-frame.js";

export interface LiveInput {
  readonly viewedSession: string;
  readonly waitingForUser: boolean;
  readonly panelOpen: boolean;
  externalInput(line: string, tab: string): LiveResult;
  externalKeys(sequence: string): LiveResult;
  screenText(): readonly string[];
  screenFrame(): { readonly lines: readonly string[]; readonly columns: number; readonly rows: number; readonly cursor?: { readonly row: number; readonly col: number } };
  requestStop(): boolean;
  viewAgent(id?: string): boolean;
  setRoomStatus(label: string | null, state?: "running" | "done" | "failed", durationMs?: number): void;
}

export interface LiveWiring {
  readonly harness: () => Harness;
  readonly input: () => LiveInput | undefined;
  readonly sessions: () => AgentSessions;
  readonly nav: ChatNavigation;
  readonly model: () => string;
  readonly permissions: () => string;
  readonly extensionCommands?: () => readonly LiveCommand[];
  readonly person?: LivePerson;
  readonly sidebar?: () => Pick<SessionSidebarSource, "data">;
  readonly colors: () => { readonly background: readonly number[]; readonly foreground: readonly number[] };
}

function tabKind(id: string): LiveTab["kind"] {
  return id === "main" ? "main" : isChatId(id) ? "chat" : "agent";
}

function storedPlan(harness: Harness): ReturnType<typeof planGroups> {
  try { return planGroups(GobidGroupPlanStore.open(harness.config.sessionDir, harness.session.id).castles()); } catch { return []; }
}

function livePlan(groups: readonly LivePlanGroup[]): LivePlanGroup[] {
  return groups.map(group => ({ title: group.title, tasks: group.tasks.map(task => ({ id: task.id, title: task.title, status: task.status })) }));
}

export function liveHost(w: LiveWiring): LiveHost {
  const viewed = (): string => w.input()?.viewedSession ?? "main";
  const tabs = (): LiveTab[] => {
    const current = viewed(), order = new Map(w.nav.host().ids().map((id, index) => [id, index + 1]));
    return w.sessions().list().filter(session => session.id === "main" || session.live)
      .map(session => ({ id: session.id, kind: tabKind(session.id), running: session.running, activity: session.running ? session.activity : "", viewed: session.id === current,
        title: session.id === "main" ? w.harness().session.name || tr("Principale", "Main") : session.actor || tr("Nuova chat", "New chat") }))
      .sort((a, b) => (a.id === "main" ? -1 : b.id === "main" ? 1 : (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99)));
  };
  const busy = (): LiveResult => ({ ok: false, error: "the terminal is not ready" });
  const harnessOf = (tab: string): Harness | undefined => tab === "main" ? w.harness() : w.nav.host().harnessFor(tab) ?? undefined;
  const liveRuns = new Map<string, string[]>();
  const answering = (): boolean => tabs().some(tab => tab.running);
  const requests = new LiveScheduleQueue({
    free: () => { const input = w.input(); return Boolean(input && !input.panelOpen && !input.waitingForUser && !answering()); },
    interrupted: answering,
    run: (job, signal) => runLiveSchedule(job, { harness: harnessOf(job.tab), chat: tabs().find(tab => tab.id === job.tab)?.title ?? job.tab,
      permissions: w.permissions, person: w.person ?? (async () => undefined) }, signal),
  });
  return {
    state: () => ({ cwd: w.harness().config.cwd, title: w.harness().session.name || "", model: w.model(), permissions: w.permissions(),
      viewed: viewed(), waitingForUser: w.input()?.waitingForUser ?? false, panelOpen: w.input()?.panelOpen ?? false, tabs: tabs() }),
    read: (tab, limit) => {
      const harness = tab === "main" ? w.harness() : w.nav.host().harnessFor(tab);
      if (harness) return liveMessages(harness.session.nodeChain().map(node => node.message), limit);
      const session = w.sessions().get(tab);
      return session ? [{ role: "assistant" as const, text: session.transcript.slice(-Math.max(1, limit)).join("\n") }] : undefined;
    },
    submit: (tab, text, origin) => {
      const input = w.input();
      if (!input) return busy();
      const result = input.externalInput(text, tab);
      if (result.ok) input.setRoomStatus(tr("Messaggio da {client}", "Message from {client}", { client: origin || tr("un agente esterno", "an external agent") }), "running", 4000);
      return result;
    },
    view: tab => w.input()?.viewAgent(tab) ?? false,
    newChat: async () => { await newParallelChat(w.nav); return viewed(); },
    resume: async sessionId => { await handleChatLink(w.nav, `talos-chat:resume:${encodeURIComponent(sessionId)}`); return viewed(); },
    close: tab => closeChat(w.nav, tab),
    stop: tab => {
      const runs = liveRuns.get(tab) ?? [];
      for (const id of runs) commandWorkflowJobs.stop(id);
      liveRuns.delete(tab);
      if (tab === "main") return (w.input()?.requestStop() ?? false) || runs.length > 0;
      return isChatId(tab) ? w.nav.host().chats.stop(tab).ok : false;
    },
    saved: () => w.nav.host().sidebar().saved.map(session => ({ id: session.id, title: session.title })),
    commands: () => {
      const seen = new Set<string>(), out: LiveCommand[] = [];
      for (const command of [...BUILTIN_COMMANDS.map(entry => ({ name: entry.name, description: entry.desc })), ...(w.extensionCommands?.() ?? [])]) {
        if (seen.has(command.name)) continue;
        seen.add(command.name); out.push(command);
      }
      return out;
    },
    side: tab => {
      const source = w.sidebar?.(), entry = tabs().find(each => each.id === tab);
      if (!source || !entry) return undefined;
      const data = source.data(), harness = harnessOf(tab), input = w.input();
      const described = entry.viewed && harness !== undefined;
      const permissions = data.brand?.permissions, effort = harness?.config.effort;
      return {
        tab, title: (described && data.title) || entry.title, location: data.location ?? "", project: data.brand?.project ?? "",
        ...(permissions ? { permissions } : {}), model: harness?.config.model ?? "", ...(effort ? { effort } : {}),
        running: entry.running, activity: entry.activity, waiting: input?.waitingForUser ?? false, panel_open: input?.panelOpen ?? false,
        cost: described ? data.cost ?? 0 : 0, ...(described && data.context ? { context: data.context } : {}), mcp: data.mcp,
        groups: livePlan(described && tab === "main" ? data.groups : harness ? currentActivityGroups(storedPlan(harness)) : []),
        limits: harness?.budget.status() ?? [],
      };
    },
    limit: async (tab, kind, value) => {
      const budget = harnessOf(tab)?.budget;
      if (!budget) throw new Error("limits not available in this tab");
      await budget.change(kind, value);
      return budget.status();
    },
    workflows: tab => {
      const harness = harnessOf(tab);
      const catalog = harness ? commandSourcesFrom(harness).workflows?.() : undefined;
      if (!harness) return { workflows: [], runs: [] };
      const plan = livePlan(storedPlan(harness));
      if (!catalog) return { workflows: [], runs: [], plan };
      const workflows: LiveWorkflow[] = [
        ...catalog.commands.map(workflow => {
          const last = catalog.runs(workflow.name)[0];
          return { name: workflow.name, description: workflow.description, kind: "commands" as const, steps: workflow.steps.length,
            inputs: (workflow.inputs ?? []).map(input => input.name + (input.default !== undefined || input.required === false ? "?" : "")), ...(last ? { last: workflowRunLine(last) } : {}) };
        }),
        ...catalog.scripts.map(script => ({ name: script.name, description: script.description ?? "", kind: "script" as const, steps: 0, inputs: [] })),
      ];
      const runs: LiveWorkflowRun[] = catalog.runs().filter(run => run.session_id === harness.session.id)
        .sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, 12)
        .map(run => ({ id: run.id, workflow: run.workflow, state: run.state, origin: run.origin, started_at: run.started_at, ...(run.ended_at ? { ended_at: run.ended_at } : {}), text: workflowRunText(run),
          steps: run.steps.map(step => ({ name: step.name, command: step.command, state: step.state, output: step.output,
            ...(step.duration_ms !== undefined ? { duration_ms: step.duration_ms } : {}), ...(step.exit_code !== undefined ? { exit_code: step.exit_code } : {}), ...(step.reason ? { reason: step.reason } : {}) })) }));
      return { workflows, runs, plan };
    },
    schedules: tab => {
      const harness = harnessOf(tab);
      if (!harness || !w.person) return undefined;
      const scheduler = new ScheduledPrompts(harness.env), sessionId = harness.session.id, request = requests.request(sessionId);
      return { schedules: scheduleViews(scheduler.list(sessionId), scheduler.deliveries(sessionId)),
        workflows: schedulableWorkflows(new CommandWorkflowStore(harness.config.cwd, harness.env).list().workflows), ...(request ? { request } : {}) };
    },
    requestSchedule: (tab, params) => {
      const harness = harnessOf(tab);
      if (!harness || !w.person) throw new Error("schedules not supported by this terminal");
      return requests.submit({ tab, sessionId: harness.session.id, ...scheduleRequestInput(params) });
    },
    runWorkflow: async (tab, line) => {
      const harness = harnessOf(tab);
      if (!harness) throw new Error("tab unavailable");
      const sources = commandSourcesFrom(harness);
      const body = line.replace(/^\/+/, "");
      const slash = parseSlashInput("/" + (/^workflows?[:\s]/.test(body) || body === "workflow" ? body : `workflow ${body}`));
      if (!slash) throw new Error(tr("Scrivi quale workflow: /workflow:<nome> [dato=valore…]", "Write which workflow: /workflow:<name> [input=value…]"));
      const choice = resolveWorkflowCommand(sources, slash);
      if (choice.kind === "list" || choice.kind === "runs") throw new Error(tr("Scrivi quale workflow: /workflow:<nome> [dato=valore…]", "Write which workflow: /workflow:<name> [input=value…]"));
      if (choice.kind === "script") {
        const sent = w.input()?.externalInput(scriptWorkflowPrompt(choice.name, choice.args), tab);
        if (!sent?.ok) throw new Error(sent?.error ?? "the terminal is not ready");
        return { workflow: choice.name, sent: true };
      }
      const workflow = choice.workflow;
      const env = harness.env, cwd = harness.config.cwd;
      let approved = false;
      // Started explicitly from Zeron, like the terminal's panel after its "Esegui": that one start is approved; anything
      // else a step asks needs the terminal, so it is refused instead of waiting on a question nobody sees.
      const ctx = {
        cwd, env, signal: new AbortController().signal, sessionId: harness.session.id, sessionDir: harness.config.sessionDir, tools: harness.tools,
        ...(harness.fsRoots ? { fsRoots: harness.fsRoots } : {}),
        permissionDecision: (call: Parameters<typeof permissionDecision>[1]) => permissionDecision(loadPermissionRules(env, cwd, harness.projectTrusted, harness.session), call, cwd, env),
        confirm: async (action: string) => {
          if (action === "workflow" && !approved) { approved = true; return true; }
          return false;
        },
      } as unknown as ToolContext;
      const started = await startCommandWorkflow(workflow, ctx, { registry: harness.tools, trusted: harness.projectTrusted, origin: "user", notify: false,
        inputs: choice.inputs, complete: modelCompleter(harness.providers, () => harness.config) });
      liveRuns.set(tab, [...(liveRuns.get(tab) ?? []), started.run.id]);
      w.input()?.setRoomStatus(tr("Workflow {name} da Zeron", "Workflow {name} from Zeron", { name: workflow.name }), "running", 4000);
      started.done.then(run => {
        liveRuns.set(tab, (liveRuns.get(tab) ?? []).filter(id => id !== run.id));
        w.input()?.setRoomStatus(`${workflow.name}: ${run.state}`, run.state === "succeeded" ? "done" : "failed", 6000);
      }, () => undefined);
      return { run: started.run.id, workflow: workflow.name };
    },
    memories: (name, query) => {
      const dir = w.harness().config.memoryDir;
      if (!dir) return { index: "", memories: [] };
      if (name) {
        const entry = readMemory(dir, name);
        return { index: "", memories: entry ? [{ name: entry.name, description: entry.description, type: entry.type, body: entry.body }] : [] };
      }
      const needle = query?.toLowerCase();
      const all = listMemories(dir).filter(entry => !needle || `${entry.name} ${entry.description} ${entry.body}`.toLowerCase().includes(needle));
      return { index: needle ? "" : readMemoryIndex(dir), memories: all.map(entry => ({ name: entry.name, description: entry.description, type: entry.type })) };
    },
    models: refresh => createModelControl(w.harness()).describe(refresh),
    vault: () => { try { return new ProjectVault(w.harness().config.cwd, w.harness().env).names(); } catch { return []; } },
    screen: () => w.input()?.screenText() ?? [],
    frame: () => {
      const colors = w.colors(), frame = w.input()?.screenFrame() ?? { lines: [], columns: 80, rows: 0 };
      return { ...frame, background: rgbHex(colors.background), foreground: rgbHex(colors.foreground) };
    },
    keys: sequence => w.input()?.externalKeys(sequence) ?? busy(),
    subscribe: listener => w.sessions().subscribe(listener),
  };
}

export async function startLiveControl(w: LiveWiring, env: NodeJS.ProcessEnv): Promise<() => void> {
  if (env["TALOS_LIVE"] === "0") return () => {};
  const instance = newLiveInstance(env, w.harness().config.cwd, TALOS_VERSION);
  const unregister = registerLiveInstance(instance, env);
  const server = new LiveControlServer(liveHost(w), { token: instance.token });
  try { await server.listen(instance.socket); }
  catch (error) { unregister(); server.close(); throw error; }
  let stopped = false;
  const stop = (): void => { if (stopped) return; stopped = true; server.close(); unregister(); };
  process.once("exit", stop);
  return stop;
}
