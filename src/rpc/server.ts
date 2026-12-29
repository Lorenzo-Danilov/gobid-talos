import { errorText } from "../core/values.js";
import { appendSessionObserved } from "../core/session-append.js";
import * as readline from "node:readline";
import { stdin, stdout } from "node:process";
import type { AgentDeps } from "../core/agent.js";
import { compactNow, runTurn } from "../core/agent.js";
import { GoalStore, type SessionGoal } from "../core/goals.js";
import { runtimeEvents } from "../core/runtime-events.js";
import type { CommandWorkflow } from "../core/command-workflows.js";
import { goalPanel, missingInputs, RPC_PANEL_COMMANDS, runSettingPanel, runsOutput, runWorkflowLive, workflowPanel, type RpcPanelHost } from "./panels.js";
import { createUserInbox, type UserInbox } from "../core/user-inbox.js";
import { executeUserShell, parseShellInput } from "../core/user-shell.js";
import type { AgentEvent, ContentPart, ImagePart, ToolContext } from "../core/types.js";
import { ingestPromptAttachments } from "../plugins/mod-prompt-attachments.js";
import { listSessions } from "../core/session.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../mcp/protocol.js";
import { RpcPermissionBroker, parsePermissionMode, type RpcPermissionMode } from "./permissions.js";
import { RpcModelError, type RpcModelControl, type RpcModelState } from "./model-control.js";
import { historyOf, type RpcHistory } from "./history.js";
import { RpcPlanWatch, sessionPlanSource, type RpcPlanGroup } from "./plan-watch.js";
import { RpcProgressRelay, type RpcProgress } from "./progress.js";
import { RpcExtensionUi, type RpcUiEvent } from "./extension-ui.js";
import { usageReport, type RpcUsageReport } from "./usage.js";
import { modeAwareConfirm, parsePermMode, type RpcPermModeHost } from "./perm-modes.js";
import { createRpcAsk, parseComputerUse, type RpcComputerUse } from "./user-ask.js";
import { withDiveChat } from "../core/user-guide.js";
import { setDiveOverlay } from "../tools/computer-overlay.js";
import { IntegrationStore } from "../integrations/store.js";
import { RpcIntegrations, type RpcIntegrationEvent, type RpcStepTarget } from "./integrations.js";
import { StructuredAnswer, type RpcStructuredEvent } from "./structured-answer.js";
import { handleRewind, type RpcRewindEvent } from "./rewind.js";
import { archiveSession } from "../core/session-fork.js";
import { isRecord } from "../core/values.js";
import type { RpcAgents } from "./agents.js";
import { RpcProgramTools, type RpcProgramToolEvent } from "./program-tools.js";
import { RpcToolGuard, type RpcToolGuardEvent, type ToolGuardHost } from "./tool-guard.js";

/** Session profile: plain Talos, or the Talos Dive chat (PC guide, Computer Use already allowed). */
export type RpcProfile = "talos" | "dive";
export const RPC_PROFILES: readonly RpcProfile[] = ["talos", "dive"];
export function parseRpcProfile(value: unknown): RpcProfile | null {
  return typeof value === "string" && (RPC_PROFILES as readonly string[]).includes(value) ? value as RpcProfile : null;
}
import { libraryOf, type RpcLibrary } from "./library.js";
import { sessionScratchpad } from "../core/session-temp.js";
import type { TalosPermMode } from "../core/config.js";
import type { ExtensionUi, RunMode } from "../extensions/types.js";
import { expandFileMentionsWith } from "../tui/file-mentions.js";
import { modMentionGate } from "../core/mod-native-events.js";
import { isWorkflowCommand, listRpcCommands, parseSlashInput, prepareRpcCommand, resolveWorkflowCommand, RpcCommandError, scriptWorkflowPrompt, type RpcCommandEntry, type RpcCommandSources, type RpcPreparedCommand, type RpcWorkflowChoice } from "./slash-commands.js";


type RpcRequest =
  | { readonly id: string; readonly type: "prompt"; readonly text: string; readonly images?: unknown; readonly attachments?: unknown; readonly step?: unknown; readonly literal?: unknown; readonly schema?: unknown }
  | { readonly id: string; readonly type: "rewind"; readonly point?: unknown; readonly restore?: unknown }
  | { readonly id: string; readonly type: "integration"; readonly [field: string]: unknown }
  | { readonly id: string; readonly type: "tool_guard"; readonly enabled?: unknown }
  | { readonly id: string; readonly type: "tool_guard_answer"; readonly requestId?: unknown; readonly allow?: unknown; readonly reason?: unknown; readonly input?: unknown }
  | { readonly id: string; readonly type: "program_tools"; readonly tools?: unknown }
  | { readonly id: string; readonly type: "program_tool_answer"; readonly requestId?: unknown; readonly output?: unknown; readonly isError?: unknown }
  | { readonly id: string; readonly type: "archive"; readonly sessionId?: unknown; readonly archived?: unknown }
  | {
      readonly id: string;
      readonly type: "bash";
      readonly command: string;
      readonly excludeFromContext?: boolean;
    }
  | { readonly id: string; readonly type: "abort"; readonly target?: string }
  | { readonly id: string; readonly type: "send"; readonly text: string; readonly messageId?: string }
  | { readonly id: string; readonly type: "ping" }
  | { readonly id: string; readonly type: "capabilities" }
  | { readonly id: string; readonly type: "sessions"; readonly archived?: unknown }
  | { readonly id: string; readonly type: "commands" }
  | { readonly id: string; readonly type: "history" }
  | { readonly id: string; readonly type: "plan" }
  | { readonly id: string; readonly type: "usage" }
  | { readonly id: string; readonly type: "library" }
  | { readonly id: string; readonly type: "ui_response"; readonly requestId?: unknown; readonly value?: unknown }
  | { readonly id: string; readonly type: "ui_pane_event"; readonly paneId?: unknown; readonly kind?: unknown; readonly key?: unknown; readonly value?: unknown }
  | { readonly id: string; readonly type: "rename"; readonly name?: unknown }
  | { readonly id: string; readonly type: "configure"; readonly permissions?: unknown; readonly toolDeltas?: unknown; readonly permMode?: unknown; readonly computerUse?: unknown; readonly profile?: unknown }
  | { readonly id: string; readonly type: "permission"; readonly requestId?: unknown; readonly allow?: unknown; readonly mode?: unknown; readonly note?: unknown }
  | { readonly id: string; readonly type: "model"; readonly model?: unknown; readonly effort?: unknown; readonly refresh?: unknown };

type RpcEvent =
  | AgentEvent
  | RpcIntegrationEvent
  | RpcToolGuardEvent
  | RpcStructuredEvent
  | RpcRewindEvent
  | { readonly type: "tool_guard"; readonly enabled: boolean }
  | { readonly type: "tool_guard_answered"; readonly requestId: string }
  | { readonly type: "program_tools"; readonly tools: readonly string[] }
  | { readonly type: "program_tool_answered"; readonly requestId: string }
  | { readonly type: "archived"; readonly sessionId: string; readonly archived: boolean }
  | RpcProgramToolEvent
  | { readonly type: "pong" }
  | { readonly type: "queued"; readonly position: number }
  | { readonly type: "aborted"; readonly target: string }
  | { readonly type: "accepted"; readonly messageId: string; readonly target: string }
  | { readonly type: "capabilities"; readonly capabilities: unknown; readonly protocol: RpcProtocolInfo }
  | { readonly type: "sessions"; readonly sessions: unknown }
  | { readonly type: "configured"; readonly permissions: RpcPermissionMode; readonly toolDeltas: boolean; readonly permMode?: TalosPermMode; readonly computerUse: RpcComputerUse; readonly profile: RpcProfile }
  | ({ readonly type: "library" } & RpcLibrary)
  | { readonly type: "perm_mode"; readonly mode: TalosPermMode }
  | ({ readonly type: "progress" } & RpcProgress)
  | RpcUiEvent
  | ({ readonly type: "usage_report" } & RpcUsageReport)
  | { readonly type: "ui_answered"; readonly requestId: string }
  | { readonly type: "permission_request"; readonly requestId: string; readonly action: string; readonly detail: string }
  | { readonly type: "permission_answered"; readonly requestId: string; readonly allow: boolean; readonly mode?: TalosPermMode }
  | { readonly type: "model_state"; readonly state: RpcModelState }
  | { readonly type: "commands"; readonly commands: readonly RpcCommandEntry[] }
  | ({ readonly type: "history" } & RpcHistory)
  | { readonly type: "plan"; readonly groups: readonly RpcPlanGroup[] }
  | { readonly type: "renamed"; readonly sessionId: string; readonly name: string }
  | { readonly type: "command_output"; readonly command: string; readonly text: string; readonly status?: "compacted" | "unchanged" | "aborted" }
  | { readonly type: "error"; readonly message: string; readonly code?: string };

export interface RpcProtocolInfo {
  readonly name: "gobidgroup.talos-rpc";
  readonly version: 15;
  readonly requests: readonly string[];
  readonly singleFlight: true;
}

export const RPC_PROTOCOL: RpcProtocolInfo = Object.freeze({
  name: "gobidgroup.talos-rpc",
  version: 15,
  requests: Object.freeze(["prompt", "send", "bash", "abort", "ping", "capabilities", "sessions", "commands", "history", "rename", "plan", "ui_response", "ui_pane_event", "usage", "library", "configure", "permission", "model", "integration", "tool_guard", "tool_guard_answer", "rewind", "archive", "program_tools", "program_tool_answer"]) as readonly string[],
  singleFlight: true,
});

interface PendingJob {
  readonly id: string;
  readonly run: (signal: AbortSignal) => Promise<void>;
  cancelled: boolean;
}

export class RpcTurnQueue {
  private readonly queue: PendingJob[] = [];
  private current: { readonly id: string; readonly controller: AbortController } | null = null;
  private draining = false;

  constructor(private readonly onQueued?: (id: string, position: number) => void) {}

  get runningId(): string | null {
    return this.current?.id ?? null;
  }

  get depth(): number {
    return this.queue.length + (this.current ? 1 : 0);
  }

  push(id: string, run: (signal: AbortSignal) => Promise<void>): void {
    const job: PendingJob = { id, run, cancelled: false };
    this.queue.push(job);
    if (this.current || this.queue.length > 1) this.onQueued?.(id, this.depth - 1);
    void this.drain();
  }

  abort(target?: string): string | null {
    if (this.current && (target === undefined || this.current.id === target)) {
      const id = this.current.id;
      this.current.controller.abort();
      return id;
    }
    if (target === undefined) return null;
    const job = this.queue.find((j) => j.id === target && !j.cancelled);
    if (!job) return null;
    job.cancelled = true;
    return job.id;
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      for (;;) {
        const job = this.queue.shift();
        if (!job) return;
        if (job.cancelled) continue;
        const controller = new AbortController();
        this.current = { id: job.id, controller };
        try {
          await job.run(controller.signal);
        } catch {
        } finally {
          this.current = null;
        }
      }
    } finally {
      this.draining = false;
    }
  }
}

export interface RpcIo {
  readonly input: NodeJS.ReadableStream;
  readonly write: (line: string) => void;
}

export function startRpc(
  agent: AgentDeps,
  opts: {
    autoApprove: boolean;
    io?: RpcIo;
    models?: RpcModelControl;
    commands?: RpcCommandSources;
    extensionHost?: { bind(bindings: { readonly mode: RunMode; readonly ui: ExtensionUi }): void } & Partial<ToolGuardHost>;
    onClose?: () => void;
    agents?: RpcAgents;
    permModes?: RpcPermModeHost;
    computerUse?: RpcComputerUse;
  },
): void {
  const rl = readline.createInterface({ input: opts.io?.input ?? stdin });
  const write = opts.io?.write ?? ((line: string) => { stdout.write(line); });
  const emit = (id: string | null, event: RpcEvent) => {
    if (id && event.type === "done") integrations.finish(id);
    if (id && event.type === "error") integrations.finish(id, event.message);
    write(JSON.stringify({ id, event }) + "\n");
  };
  const queue = new RpcTurnQueue((id, position) => emit(id, { type: "queued", position }));
  const permissions = new RpcPermissionBroker(
    async () => opts.autoApprove,
    (request) => emit(queue.runningId, { type: "permission_request", ...request }),
  );
  const integrations = new RpcIntegrations(new IntegrationStore(agent.env ?? process.env), {
    sessionId: () => agent.session.id,
    usage: () => currentUsage().session,
  });
  const guardHost = opts.extensionHost;
  const bundleHost = guardHost?.setBundle ? guardHost as ToolGuardHost : undefined;
  const toolGuard = new RpcToolGuard(bundleHost, (event) => emit(queue.runningId, event));
  const programTools = new RpcProgramTools(bundleHost, (name) => agent.tools.get(name) !== undefined, (event) => emit(queue.runningId, event));
  let lastGoal = "";
  const hostModes = opts.permModes;
  const permModes: RpcPermModeHost | undefined = hostModes && {
    get: () => hostModes.get(),
    set: (mode) => {
      if (hostModes.get() === mode) return;
      hostModes.set(mode);
      emit(queue.runningId, { type: "perm_mode", mode: hostModes.get() });
    },
    bypassLevel: () => hostModes.bypassLevel(),
    ...(hostModes.review ? { review: (action: string, detail: string, signal: AbortSignal, goal: string) => hostModes.review!(action, detail, signal, goal) } : {}),
  };
  const confirm = permModes
    ? modeAwareConfirm(permModes, permissions.ask, (message, level) => emit(queue.runningId, { type: "ui_notify", message, level }), () => lastGoal)
    : permissions.confirm;
  let rawToolDeltas = false;
  let computerUse: RpcComputerUse = opts.computerUse ?? "ask";
  let profile: RpcProfile = "talos";
  const extensionUi = new RpcExtensionUi((event) => emit(queue.runningId, event));
  const ask = createRpcAsk({
    computerUse: () => computerUse,
    confirm: (action, detail, signal) => confirm(action, detail, signal),
    select: (question, options) => extensionUi.ui.select(question, options.map((option) => ({ label: option, value: option }))),
    input: (question) => extensionUi.ui.input(question),
  });
  const currentLibrary = (): RpcLibrary => libraryOf(sessionScratchpad(agent.env ?? process.env, agent.config.sessionDir, agent.session.id), agent.session.history());
  opts.extensionHost?.bind({ mode: "rpc", ui: extensionUi.ui });
  const planWatch = new RpcPlanWatch(sessionPlanSource(() => agent.config.sessionDir, () => agent.session.id));
  const emitPlanIfChanged = (id: string) => {
    const groups = planWatch.changed();
    if (groups) emit(id, { type: "plan", groups });
  };
  const currentUsage = (): RpcUsageReport => usageReport(agent.config.sessionDir, agent.session.id, agent.config.model,
    () => listSessions(agent.config.sessionDir).map((summary) => summary.id));
  const emitUsage = (id: string) => {
    try {
      emit(id, { type: "usage_report", ...currentUsage() });
    } catch {
      return;
    }
  };
  let activeInbox: UserInbox | null = null;

  rl.on("line", (raw) => {
    if (!raw.trim()) return;
    let req: RpcRequest;
    try {
      req = JSON.parse(raw) as RpcRequest;
    } catch {
      emit(null, { type: "error", message: "json non valido", code: "RPC_BAD_JSON" });
      return;
    }
    const id = typeof req.id === "string" && req.id ? req.id : null;
    if (!id) {
      emit(null, { type: "error", message: "id richiesta mancante", code: "RPC_BAD_REQUEST" });
      return;
    }

    switch (req.type) {
      case "ping":
        emit(id, { type: "pong" });
        return;
      case "capabilities":
        emit(id, { type: "capabilities", capabilities: RPC_PROTOCOL, protocol: RPC_PROTOCOL });
        emit(id, { type: "done" });
        return;
      case "sessions": {
        try {
          emit(id, { type: "sessions", sessions: listSessions(agent.config.sessionDir, { includeArchived: req.archived === true }) });
          emit(id, { type: "done" });
        } catch (err) {
          emit(id, { type: "error", message: (err as Error).message, code: "RPC_SESSIONS" });
        }
        return;
      }
      case "history": {
        try {
          emit(id, { type: "history", ...historyOf(agent.session) });
          emit(id, { type: "done" });
        } catch (err) {
          emit(id, { type: "error", message: (err as Error).message, code: "RPC_HISTORY" });
        }
        return;
      }
      case "usage": {
        try {
          emit(id, { type: "usage_report", ...currentUsage() });
          emit(id, { type: "done" });
        } catch (err) {
          emit(id, { type: "error", message: (err as Error).message, code: "RPC_USAGE" });
        }
        return;
      }
      case "integration": {
        try {
          emit(id, integrations.handle(req));
          emit(id, { type: "done" });
        } catch (err) {
          emit(id, { type: "error", message: errorText(err), code: "RPC_INTEGRATION" });
        }
        return;
      }
      case "rewind": {
        if (req.point !== undefined && queue.depth) {
          emit(id, { type: "error", message: "Talos sta lavorando: torna indietro quando ha finito", code: "RPC_BUSY" });
          return;
        }
        try {
          emit(id, handleRewind(agent, req));
          emit(id, { type: "done" });
        } catch (err) {
          emit(id, { type: "error", message: errorText(err), code: "RPC_REWIND" });
        }
        return;
      }
      case "tool_guard": {
        const enabled = req.enabled === true;
        void toolGuard.enable(enabled).then(() => {
          emit(id, { type: "tool_guard", enabled });
          emit(id, { type: "done" });
        }, (error: unknown) => emit(id, { type: "error", message: errorText(error), code: "RPC_UNSUPPORTED" }));
        return;
      }
      case "tool_guard_answer": {
        if (req.input !== undefined && !isRecord(req.input)) {
          emit(id, { type: "error", message: "input deve essere un oggetto", code: "RPC_BAD_REQUEST" });
          return;
        }
        if (!toolGuard.answer(req.requestId, req.allow === true, typeof req.reason === "string" ? req.reason : undefined, isRecord(req.input) ? req.input : undefined)) {
          emit(id, { type: "error", message: "richiesta di controllo sconosciuta", code: "RPC_UNKNOWN_TOOL_GUARD" });
          return;
        }
        emit(id, { type: "tool_guard_answered", requestId: String(req.requestId) });
        emit(id, { type: "done" });
        return;
      }
      case "program_tools": {
        void programTools.set(req.tools).then((tools) => {
          emit(id, { type: "program_tools", tools });
          emit(id, { type: "done" });
        }, (error: unknown) => emit(id, { type: "error", message: errorText(error), code: "RPC_BAD_TOOLS" }));
        return;
      }
      case "program_tool_answer": {
        if (!programTools.answer(req.requestId, req.output, req.isError === true)) {
          emit(id, { type: "error", message: "richiesta di strumento sconosciuta", code: "RPC_UNKNOWN_PROGRAM_TOOL" });
          return;
        }
        emit(id, { type: "program_tool_answered", requestId: String(req.requestId) });
        emit(id, { type: "done" });
        return;
      }
      case "archive": {
        try {
          const sessionId = typeof req.sessionId === "string" && req.sessionId ? req.sessionId : agent.session.id, archived = req.archived !== false;
          if (sessionId === agent.session.id) agent.session.setArchived(archived);
          else archiveSession(agent.config.sessionDir, sessionId, archived);
          emit(id, { type: "archived", sessionId, archived });
          emit(id, { type: "done" });
        } catch (err) {
          emit(id, { type: "error", message: errorText(err), code: "RPC_ARCHIVE" });
        }
        return;
      }
      case "ui_response": {
        const requestId = typeof req.requestId === "string" ? req.requestId : "";
        if (!extensionUi.answer(requestId, req.value)) {
          emit(id, { type: "error", message: "richiesta di interfaccia sconosciuta", code: "RPC_UNKNOWN_UI" });
          return;
        }
        emit(id, { type: "ui_answered", requestId });
        emit(id, { type: "done" });
        return;
      }
      case "ui_pane_event": {
        const kind = req.kind;
        if (typeof req.paneId !== "string" || !["press", "input", "select", "close"].includes(String(kind))) {
          emit(id, { type: "error", message: "evento del pannello non valido", code: "RPC_BAD_PANE_EVENT" });
          return;
        }
        void extensionUi.panes.event(req.paneId, kind as "press" | "input" | "select" | "close", typeof req.key === "string" ? req.key : "", req.value)
          .then(() => emit(id, { type: "done" }), error => emit(id, { type: "error", message: (error as Error).message, code: "RPC_PANE" }));
        return;
      }
      case "library": {
        try {
          emit(id, { type: "library", ...currentLibrary() });
          emit(id, { type: "done" });
        } catch (err) {
          emit(id, { type: "error", message: (err as Error).message, code: "RPC_LIBRARY" });
        }
        return;
      }
      case "plan": {
        try {
          emit(id, { type: "plan", groups: planWatch.snapshot() });
          emit(id, { type: "done" });
        } catch (err) {
          emit(id, { type: "error", message: (err as Error).message, code: "RPC_PLAN" });
        }
        return;
      }
      case "rename": {
        const name = typeof req.name === "string" ? req.name.replace(/\s+/g, " ").trim().slice(0, 200) : "";
        if (!name) {
          emit(id, { type: "error", message: "nome della conversazione vuoto", code: "RPC_BAD_REQUEST" });
          return;
        }
        try {
          agent.session.setName(name);
          emit(id, { type: "renamed", sessionId: agent.session.id, name });
          emit(id, { type: "done" });
        } catch (err) {
          emit(id, { type: "error", message: (err as Error).message, code: "RPC_RENAME" });
        }
        return;
      }
      case "commands": {
        if (!opts.commands) {
          emit(id, { type: "error", message: "comandi non disponibili", code: "RPC_UNSUPPORTED" });
          return;
        }
        try {
          emit(id, { type: "commands", commands: listRpcCommands(opts.commands) });
          emit(id, { type: "done" });
        } catch (err) {
          emit(id, { type: "error", message: (err as Error).message, code: "RPC_COMMANDS" });
        }
        return;
      }
      case "configure": {
        const hasPermissions = req.permissions !== undefined;
        const mode = hasPermissions ? parsePermissionMode(req.permissions) : null;
        const hasPermMode = req.permMode !== undefined;
        const permMode = hasPermMode ? parsePermMode(req.permMode) : null;
        const hasComputerUse = req.computerUse !== undefined;
        const chosenComputerUse = hasComputerUse ? parseComputerUse(req.computerUse) : null;
        const hasProfile = req.profile !== undefined;
        const chosenProfile = hasProfile ? parseRpcProfile(req.profile) : null;
        if ((hasPermissions && !mode) || (hasPermMode && (!permMode || !permModes)) || (hasComputerUse && !chosenComputerUse) || (hasProfile && !chosenProfile)
          || (!hasPermissions && !hasPermMode && !hasComputerUse && !hasProfile && req.toolDeltas === undefined)) {
          emit(id, { type: "error", message: "permissions deve essere auto, interactive o allow; permMode una modalita' Talos; computerUse ask o always; profile talos o dive", code: "RPC_BAD_REQUEST" });
          return;
        }
        if (chosenProfile) {
          // The Dive chat comes with Computer Use already allowed and the overlay (cursor, keys) on; leaving it asks again.
          if (chosenProfile !== profile) computerUse = chosenProfile === "dive" ? "always" : opts.computerUse ?? "ask";
          profile = chosenProfile;
          setDiveOverlay(profile === "dive");
        }
        if (chosenComputerUse) computerUse = chosenComputerUse;
        if (mode) permissions.setMode(mode);
        if (permMode && permModes) {
          permissions.setMode("interactive");
          permModes.set(permMode);
        }
        if (req.toolDeltas !== undefined) rawToolDeltas = req.toolDeltas === true;
        emit(id, { type: "configured", permissions: permissions.mode, toolDeltas: rawToolDeltas, ...(permModes ? { permMode: permModes.get() } : {}), computerUse, profile });
        emit(id, { type: "done" });
        return;
      }
      case "permission": {
        const requestId = typeof req.requestId === "string" ? req.requestId : "";
        const allow = req.allow === true;
        const chosen = permModes ? parsePermMode(req.mode) : null;
        if (!permissions.answer(requestId, allow, chosen, typeof req.note === "string" ? req.note : undefined)) {
          emit(id, { type: "error", message: "richiesta di permesso sconosciuta", code: "RPC_UNKNOWN_PERMISSION" });
          return;
        }
        emit(id, { type: "permission_answered", requestId, allow, ...(allow && chosen ? { mode: chosen } : {}) });
        emit(id, { type: "done" });
        return;
      }
      case "model": {
        const models = opts.models;
        if (!models) {
          emit(id, { type: "error", message: "cambio modello non disponibile", code: "RPC_UNSUPPORTED" });
          return;
        }
        const request = req;
        void (async () => {
          try {
            const changing = request.model !== undefined || request.effort !== undefined;
            if (changing) await models.approve?.({ model: request.model });
            const state = changing ? models.apply({ model: request.model, effort: request.effort }) : await models.describe(request.refresh === true);
            emit(id, { type: "model_state", state });
            emit(id, { type: "done" });
          } catch (err) {
            emit(id, { type: "error", message: (err as Error).message, code: err instanceof RpcModelError ? "RPC_BAD_MODEL" : "RPC_MODEL" });
          }
        })();
        return;
      }
      case "abort": {
        const target = queue.abort(req.target);
        if (target) emit(id, { type: "aborted", target });
        else emit(id, { type: "error", message: "nessun turno da interrompere", code: "RPC_NOT_RUNNING" });
        return;
      }
      case "bash": {
        const request = req;
        queue.push(id, (signal) => runBash(agent, request, confirm, signal, (e) => emit(id, e)));
        return;
      }
      case "send": {
        const text = String(request_text(req));
        if (!text.trim()) {
          emit(id, { type: "error", message: "messaggio vuoto", code: "RPC_BAD_REQUEST" });
          return;
        }
        const target = queue.runningId;
        if (!target || !activeInbox) {
          emit(id, { type: "error", message: "nessun turno in corso", code: "RPC_NOT_RUNNING" });
          return;
        }
        const messageId = activeInbox.push(text, typeof req.messageId === "string" ? req.messageId : undefined);
        emit(id, { type: "accepted", messageId, target });
        emit(id, { type: "done" });
        return;
      }
      case "prompt": {
        const text = String(request_text(req));
        if (!text.trim() && !promptImages(req.images).length && !(Array.isArray(req.attachments) && req.attachments.length)) {
          emit(id, { type: "error", message: "prompt vuoto", code: "RPC_BAD_REQUEST" });
          return;
        }
        let step: RpcStepTarget | undefined;
        try {
          step = integrations.target(req.step);
        } catch (err) {
          emit(id, { type: "error", message: errorText(err), code: "RPC_INTEGRATION" });
          return;
        }
        let structured: StructuredAnswer | undefined;
        try {
          structured = StructuredAnswer.from(req.schema);
        } catch (err) {
          emit(id, { type: "error", message: errorText(err), code: "RPC_BAD_SCHEMA" });
          return;
        }
        const literal = req.literal === true;
        const shell = literal ? null : parseShellInput(text);
        const slash = !literal && !shell && opts.commands ? parseSlashInput(text) : null;
        const images = shell || slash ? [] : promptImages(req.images);
        queue.push(id, async (signal) => {
          if (signal.aborted) {
            emit(id, { type: "error", message: "interrotto", code: "RPC_ABORTED" });
            return;
          }
          if (step) {
            try {
              integrations.begin(id, step);
            } catch (err) {
              emit(id, { type: "error", message: errorText(err), code: "RPC_INTEGRATION" });
              return;
            }
          }
          let turnAgent: AgentDeps;
          try {
            turnAgent = opts.models ? opts.models.deps(confirm) : agent;
            if (profile === "dive") turnAgent = { ...turnAgent, config: withDiveChat(turnAgent.config) };
            const offered = programTools.instructions();
            if (offered) turnAgent = { ...turnAgent, config: { ...turnAgent.config, system: turnAgent.config.system + offered } };
            if (opts.agents) turnAgent = { ...turnAgent, spawnKingdom: opts.agents.spawner((event) => emit(queue.runningId, event), signal, confirm) };
          } catch (err) {
            emit(id, { type: "error", message: (err as Error).message, code: "RPC_MODEL" });
            return;
          }
          let attached: readonly ContentPart[] = [];
          if (!shell && !slash && req.attachments !== undefined) {
            try {
              attached = await promptAttachments(req.attachments, turnAgent, signal);
            } catch (err) {
              emit(id, { type: "error", message: (err as Error).message, code: "RPC_BAD_REQUEST" });
              return;
            }
          }
          if (!shell && !slash) lastGoal = text;
          let input = shell || slash || literal ? text : await expandFileMentionsWith(text, turnAgent.config.cwd, turnAgent.fsRoots ?? [], modMentionGate(turnAgent.tools.middleware, signal));
          if (shell) {
            const ran = await executeUserShell(turnAgent, shell.command, (event) => emit(id, event), signal);
            if (!ran) { emit(id, { type: "done" }); return; }
            if (signal.aborted) { emit(id, { type: "error", message: "interrotto", code: "RPC_ABORTED" }); return; }
            if (shell.silent) { emit(id, { type: "done" }); return; }
            input = ran.message;
          }
          let prepared: RpcPreparedCommand | null = null;
          let wakeFirst = false;
          if (slash && opts.commands) {
            if (slash.command === "compact") {
              const compacted = await compactNow({ ...turnAgent, confirm }, signal, (event) => emit(id, event), slash.args || undefined, [], "manual");
              emit(id, { type: "command_output", command: "compact", text: "", status: compacted ? "compacted" : signal.aborted ? "aborted" : "unchanged" });
              emit(id, { type: "done" });
              return;
            }
            const panel: RpcPanelHost = { ask, emit: (event) => emit(id, event as RpcEvent), signal, ...(opts.models ? { models: opts.models } : {}), ...(permModes ? { permModes } : {}), ...(turnAgent.budget ? { budget: turnAgent.budget } : {}) };
            if (RPC_PANEL_COMMANDS.has(slash.command)) {
              try { await runSettingPanel(slash.command, slash.args, panel); }
              catch (err) { emit(id, { type: "error", message: (err as Error).message, code: "RPC_COMMAND" }); return; }
              emit(id, { type: "done" });
              return;
            }
            if (isWorkflowCommand(slash.command) && !opts.commands.host.commands.has(slash.command)) {
              let choice: RpcWorkflowChoice;
              try { choice = resolveWorkflowCommand(opts.commands, slash); }
              catch (err) { emit(id, { type: "error", message: (err as Error).message, code: "RPC_UNKNOWN_COMMAND" }); return; }
              let run: { readonly workflow: CommandWorkflow; readonly inputs: Record<string, string> } | null = null;
              let script: string | null = null;
              if (choice.kind === "list") {
                const picked = await workflowPanel(choice.catalog, panel);
                if (picked?.kind === "runs") emit(id, { type: "command_output", command: "workflow", text: runsOutput(choice.catalog) });
                else if (picked?.kind === "script") script = picked.name;
                else if (picked?.kind === "command") run = picked;
              } else if (choice.kind === "runs") emit(id, { type: "command_output", command: "workflow", text: runsOutput(choice.catalog, choice.name) });
              else if (choice.kind === "script") script = choice.name;
              else {
                const inputs = await missingInputs(choice.workflow, choice.inputs, panel);
                if (inputs) run = { workflow: choice.workflow, inputs };
              }
              if (run) {
                const complete = opts.commands.workflowCompleter?.();
                await runWorkflowLive(run.workflow, run.inputs, { agent: turnAgent, confirm, emit: panel.emit, signal, ...(complete ? { complete } : {}) });
              }
              if (script === null) { emit(id, { type: "done" }); return; }
              prepared = { input: scriptWorkflowPrompt(script, choice.kind === "script" ? choice.args : "") };
              input = prepared.input!;
            }
            if (slash.command === "goal") {
              const store = new GoalStore(turnAgent.config.sessionDir, turnAgent.session.id);
              let arg = slash.args.trim();
              if (!arg) {
                arg = await goalPanel(turnAgent, panel) ?? "";
                if (!arg) { emit(id, { type: "done" }); return; }
              }
              const action = arg.toLowerCase();
              try {
                if (action === "status" || action === "pause" || action === "clear") {
                  if (action === "pause") store.pause();
                  else if (action === "clear") store.clear();
                  emit(id, { type: "command_output", command: "goal", text: goalText(store.read(), action) });
                  emit(id, { type: "done" });
                  return;
                }
                if (action === "resume") {
                  store.resume();
                  wakeFirst = true;
                } else {
                  const goal = store.set(arg);
                  runtimeEvents.publish(turnAgent.session.id, "goal", { goalId: goal.id, condition: goal.condition });
                  lastGoal = arg;
                  input = arg;
                }
              } catch (err) {
                emit(id, { type: "error", message: (err as Error).message, code: "RPC_COMMAND" });
                return;
              }
              emit(id, { type: "command_output", command: "goal", text: goalText(store.read(), action === "resume" ? "resume" : "set") + "\n\n" });
            }
          }
          if (slash && opts.commands && slash.command !== "goal" && !prepared) {
            try {
              prepared = await prepareRpcCommand(opts.commands, slash, signal);
            } catch (err) {
              emit(id, { type: "error", message: (err as Error).message, code: err instanceof RpcCommandError ? "RPC_UNKNOWN_COMMAND" : "RPC_COMMAND" });
              return;
            }
            if (prepared.input === null) {
              if (prepared.output) emit(id, { type: "command_output", command: slash.command, text: prepared.output });
              emit(id, { type: "done" });
              return;
            }
            input = prepared.input;
          }
          if (structured) input = structured.request(input);
          let correction: string | null = null;
          const commandDeps = prepared ? commandTurnDeps(turnAgent, prepared) : {};
          let finished = false;
          const progress = new RpcProgressRelay((state) => emit(id, { type: "progress", ...state }));
          const inbox = createUserInbox();
          activeInbox = inbox;
          // Goal mode: while the session's goal stays active and its verdict asks to go on, the same prompt keeps
          // running turns on the runtime events (like the terminal's wake), and only the last `done` closes it.
          const goalStore = new GoalStore(turnAgent.config.sessionDir, turnAgent.session.id);
          const goalGoesOn = (): boolean => !signal.aborted && goalStore.read()?.state === "active" && runtimeEvents.has(turnAgent.session.id);
          let wake = wakeFirst, continuations = 0;
          try {
            for (;;) {
              let held: AgentEvent | null = null, failed = false;
              finished = false;
              await runTurn(
                wake ? { ...turnAgent, confirm, ask, inbox, runtimeEventOnly: true } : { ...turnAgent, ...commandDeps, confirm, ask, inbox, ...(correction === null ? {} : { promptOrigin: { kind: "system" as const } }) },
                wake ? "" : correction !== null ? correction : images.length || attached.length ? [{ type: "text", text: input }, ...images, ...attached] : input,
                (event) => {
                  structured?.observe(event);
                  if (event.type === "done" || event.type === "error") {
                    finished = true;
                    emitPlanIfChanged(id);
                    emitUsage(id);
                  }
                  if (event.type === "error") failed = true;
                  if (event.type === "done") { held = event; return; }
                  if (progress.observe(event) && !rawToolDeltas) return;
                  emit(id, event);
                  if (event.type === "tool_result") emitPlanIfChanged(id);
                },
                signal,
              ).finally(() => progress.reset());
              if (!failed && goalGoesOn() && continuations++ < GOAL_CONTINUATIONS) {
                const goal = goalStore.read();
                emit(id, { type: "command_output", command: "goal", text: `\n\n_Obiettivo non ancora raggiunto (verifica ${goal?.rounds ?? continuations}): Talos continua._${goal?.reason ? `\n_${goal.reason}_` : ""}\n\n` });
                wake = true;
                continue;
              }
              if (structured && !failed && !signal.aborted) {
                const checked = structured.check();
                if (checked.kind === "retry") {
                  emit(id, { type: "structured_retry", reason: checked.reason, attempt: checked.attempt });
                  correction = checked.message;
                  wake = false;
                  continue;
                }
                if (checked.kind === "failed") {
                  finished = true;
                  emit(id, { type: "error", message: `La risposta non rispetta lo schema: ${checked.reason}`, code: "RPC_SCHEMA" });
                  break;
                }
                emit(id, { type: "structured_output", value: checked.value });
              }
              if (held) emit(id, held);
              break;
            }
          } catch (err) {
            if (finished) return;
            finished = true;
            emitPlanIfChanged(id);
            emitUsage(id);
            emit(id, signal.aborted
              ? { type: "error", message: "interrotto", code: "RPC_ABORTED" }
              : { type: "error", message: errorText(err), code: "RPC_TURN" });
            return;
          } finally {
            if (activeInbox === inbox) activeInbox = null;
          }
          if (!finished) {
            emitPlanIfChanged(id);
            emitUsage(id);
            emit(id, { type: "done" });
          }
        });
        return;
      }
      default:
        emit(id, { type: "error", message: `richiesta sconosciuta: ${String((req as { type?: unknown }).type)}`, code: "RPC_UNKNOWN_TYPE" });
    }
  });
  rl.on("close", () => {
    permissions.cancelAll();
    toolGuard.cancelAll();
    programTools.cancelAll();
    opts.agents?.close();
    extensionUi.cancelAll();
    opts.onClose?.();
  });
}

/** Safety net over the goal's own round budget: one prompt never chains more turns than this. */
const GOAL_CONTINUATIONS = 50;

const GOAL_STATES: Readonly<Record<SessionGoal["state"], string>> = {
  active: "attivo", completed: "raggiunto", impossible: "impossibile", failed: "interrotto per errore", paused: "in pausa",
};

export function goalText(goal: SessionGoal | undefined, action: string): string {
  if (!goal) return action === "clear" ? "Obiettivo rimosso." : "Nessun obiettivo. Imposta con `/goal <condizione verificabile>`: Talos continua da solo finche' e' raggiunta.";
  const head = action === "set" ? "🎯 Modalita' obiettivo attiva" : action === "resume" ? "🎯 Obiettivo ripreso" : `🎯 Obiettivo ${GOAL_STATES[goal.state] ?? goal.state}`;
  const lines = [`**${head}**: ${goal.condition}`];
  if (action !== "set") lines.push(`Verifiche: ${goal.rounds}${goal.maxRounds ? ` su ${goal.maxRounds}` : ""}${goal.reason ? ` · ${goal.reason}` : ""}`);
  if (action === "set" || action === "resume") lines.push("Talos continua da solo finche' la condizione e' verificata; `/goal pause` o Stop lo fermano.");
  return lines.join("\n");
}

function commandTurnDeps(agent: AgentDeps, prepared: RpcPreparedCommand): Partial<AgentDeps> {
  const context = prepared.hookContext;
  return {
    ...(prepared.skill ? { skill: prepared.skill } : {}),
    ...(prepared.mcpPrompt ? { mcpPrompt: prepared.mcpPrompt } : {}),
    ...(context !== undefined
      ? { promptAlreadyChecked: true, config: { ...agent.config, system: agent.config.system + (context ? "\n[HOOK_CONTEXT]\n" + context : "") } }
      : {}),
  };
}

const PROMPT_IMAGE_MIME = /^image\/(png|jpeg|gif|webp)$/;
export const PROMPT_IMAGES_MAX = 10;

export function promptImages(value: unknown): ImagePart[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): ImagePart[] => {
    if (!item || typeof item !== "object") return [];
    const { data, mime, filename } = item as { data?: unknown; mime?: unknown; filename?: unknown };
    if (typeof data !== "string" || !data || typeof mime !== "string" || !PROMPT_IMAGE_MIME.test(mime)) return [];
    return [{ type: "image", data, mime, ...(typeof filename === "string" && filename ? { filename } : {}) }];
  }).slice(0, PROMPT_IMAGES_MAX);
}

export async function promptAttachments(value: unknown, agent: Pick<AgentDeps, "createExtensionToolContext">, signal: AbortSignal): Promise<readonly ContentPart[]> {
  if (value === undefined) return [];
  const ctx = agent.createExtensionToolContext?.(signal);
  if (!ctx && Array.isArray(value) && value.some((row) => row && typeof row === "object" && "path" in row)) {
    throw new Error("Allegati con path non disponibili in questa sessione: usa data o text");
  }
  return ingestPromptAttachments(value, ctx ?? ({ signal } as unknown as ToolContext));
}

function request_text(req: { readonly text?: unknown }): string {
  return typeof req.text === "string" ? req.text : "";
}

async function runBash(
  agent: AgentDeps,
  req: { command: string; excludeFromContext?: boolean },
  confirm: (action: string, detail: string, signal?: AbortSignal) => Promise<boolean>,
  signal: AbortSignal,
  emit: (event: RpcEvent) => void,
): Promise<void> {
  const tool = agent.tools.get("bash");
  if (!tool) {
    emit({ type: "error", message: "strumento bash non disponibile", code: "RPC_NO_TOOL" });
    return;
  }
  const call = { type: "tool_call" as const, id: `bash-${Date.now().toString(36)}`, name: "bash", input: { command: req.command } };
  emit({ type: "tool_call", call });
  let output: string;
  let isError = false;
  try {
    const handled = await tool.handler({ command: req.command }, { cwd: agent.config.cwd, signal, confirm });
    output = textFromMcpToolResult(normalizeMcpToolResult(handled));
  } catch (err) {
    output = `eccezione: ${(err as Error).message}`;
    isError = true;
  }
  const result = { type: "tool_result" as const, callId: call.id, output, isError };
  emit({ type: "tool_result", result });
  if (req.excludeFromContext === false) {
    const context=agent.createExtensionToolContext?.(signal)??{cwd:agent.config.cwd,tools:agent.tools,sessionId:agent.session.id,signal,confirm,env:agent.env,fsRoots:agent.fsRoots,filePolicy:agent.filePolicy};
    await appendSessionObserved(agent.session,{ role: "user", content: [{ type: "text", text: `$ ${req.command}` }] },context,{door:"command"});
    await appendSessionObserved(agent.session,{ role: "tool", content: [result] },context,{door:"tool-result"});
  }
  emit({ type: "done" });
}
