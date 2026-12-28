import type { Message, Tool, ToolHandlerOutput, ToolResultPart } from "../core/types.js";
import type { JsonSchema } from "../mcp/protocol.js";
import type { SessionNode } from "../core/session.js";

export interface SlashCommand {
  readonly immediate?: boolean;
  readonly mode?: "local";
  readonly sourcePlugin?: string;
  readonly name: string;
  readonly description: string;
  readonly argumentHint?: string;
  run(args: string, api: ExtensionApi): Promise<string | null>;
  prepare?(args: string, api: ExtensionApi): Promise<{ input: string; skill?: { definition: import("../skills/skills.js").Skill; args: string; origin: "user" } }>;
}

export interface ShortcutDef {
  readonly key: string;
  readonly description: string;
  run(ctx: ExtensionContext): void | Promise<void>;
}

export interface FlagDef {
  readonly name: string;
  readonly description: string;
  readonly hasValue?: boolean;
  run(value: string | undefined, ctx: ExtensionContext): void | Promise<void>;
}

export type MessageRenderer = (data: unknown, columns: number) => readonly string[];

export type RunMode = "tui" | "print" | "rpc" | "json" | "sdk";

export interface ModPaneDriver { focus(key: string): boolean; scroll(to: "start" | "end" | { key: string }): boolean }
export interface ExtensionPane {
  readonly id: string; readonly title: string; readonly signal: AbortSignal;
  render(columns: number, rows: number, state?:{isWorking?:boolean;isFocused?:boolean;scroll?:number;view?:{agentId?:string}}): Promise<unknown>;
  invoke(event: "press" | "input" | "select" | "focus" | "scroll", key: string, value?: unknown, callback?: unknown): Promise<void>;
  subscribe(listener: () => void): () => void;
  requestClose?(): Promise<boolean>;
  bindDriver?(driver: ModPaneDriver): () => void;
  keyEvent?(key: { key: string; ctrl?: true; shift?: true; meta?: true }): void;
  close(): void;
}
export interface ExtensionUi {
  openPane?(pane: ExtensionPane): void;
  setAbovePrompt?(pane: ExtensionPane): void;
  view?(agentId?: string): boolean;
  place?(plugin: string, id: string): Promise<import("../tui/mod-placed.js").ModPlaceResult>;
  confirm(title: string, message: string, signal?: AbortSignal, origin?: import("../core/types.js").ConfirmOrigin): Promise<boolean>;
  select<T>(title: string, items: readonly { label: string; value: T }[]): Promise<T | null>;
  input(title: string, opts?: { placeholder?: string }): Promise<string | null>;
  notify(message: string, type?: "info" | "warn" | "error"): void;
  setStatus(id: string, text: string): void;
  setWidget(id: string, lines: readonly string[]): void;
}

export interface SessionView {
  entries(): readonly SessionNode[];
  getBranch(): readonly SessionNode[];
  getLeafId(): string | null;
}

export interface PiToolDefinition {
  readonly name: string;
  readonly label?: string;
  readonly title?: string;
  readonly description: string;
  readonly parameters: JsonSchema;
  readonly outputSchema?: JsonSchema;
  execute(
    toolCallId: string,
    params: Record<string, unknown>,
    signal: AbortSignal,
    onUpdate: (partial: unknown) => void,
    ctx: ExtensionContext,
  ): Promise<string | ToolHandlerOutput | { readonly content?: ToolHandlerOutput["content"]; readonly details?: unknown; readonly isError?: boolean }>;
}

export interface PiCommandOptions {
  readonly immediate?: boolean;
  readonly mode?: "local";
  readonly description: string;
  readonly argumentHint?: string;
  handler(args: string, ctx: ExtensionContext): unknown | Promise<unknown>;
}

export interface PiShortcutOptions {
  readonly description: string;
  handler(ctx: ExtensionContext): void | Promise<void>;
}

export interface PiFlagOptions {
  readonly description: string;
  readonly type?: "boolean" | "string";
  readonly default?: boolean | string;
}

export interface PiToolInfo {
  readonly name: string;
  readonly description: string;
  readonly parameters: JsonSchema;
  readonly sourceInfo: {
    readonly path: string;
    readonly source: "builtin" | "extension";
    readonly scope: "temporary";
    readonly origin: "top-level";
  };
}

export interface PiExecOptions {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly signal?: AbortSignal;
  readonly timeout?: number;
}

export interface PiExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number;
  readonly killed: boolean;
}

export interface PiCustomMessage {
  readonly customType?: string;
  readonly content: string | readonly { readonly type: string; readonly text?: string }[];
  readonly display?: boolean;
  readonly details?: unknown;
}

export interface ExtensionSharedEvents {
  on(name: string, handler: (data: unknown) => void): void;
  off(name: string, handler: (data: unknown) => void): void;
  emit(name: string, data: unknown): void;
}

export interface ExtensionContext {
  readonly promptBox?: ExtensionPromptBox;
  abortTurn?(source: "user" | "session" | "system"): boolean;
  readonly modTheme?: ExtensionModTheme;
  recordCommandOutput?(plugin: string, text: string): void | Promise<void>;
  recordCommandContext?(plugin: string, context: readonly string[]): void | Promise<void>;
  readonly configuration?: import("./configuration.js").ConfigurationRegistry;
  readonly signal?: AbortSignal;
  createToolContext?(signal: AbortSignal): import("../core/types.js").ToolContext;
  readonly cwd: string;
  readonly mode: RunMode;
  readonly hasUI: boolean;
  isProjectTrusted(): boolean;
  getContextUsage(): { readonly tokens: number; readonly window: number };
  getSystemPrompt(): string;
  getSystemPromptOptions(): { readonly base: string; readonly appended: readonly string[] };
  readonly ui: ExtensionUi;
  readonly sessionManager: SessionView;
}

export interface ExtensionModTheme {
  set(colors: import("../tui/mod-theme.js").ModThemeColors, override?: "light" | "dark"): { applied: number } | { reason: string };
  clear(): void;
}

export interface ExtensionPromptBox {
  sessionId(): string;
  read(): { text: string; cursor: number };
  fill(text: string, mode: "replace" | "append" | "insert", origin?: { kind: "plugin"; name: string }): { isFilled: boolean; text: string; cursor: number };
  suggest(text: string): { isShown: boolean };
}

export interface ModelRequestChange {
  readonly system?: string;
  readonly turnContext?: string;
  readonly messages?: readonly Message[];
  readonly tools?: readonly { readonly name: string; readonly description?: string }[];
  readonly maxTokens?: number;
  readonly effort?: string;
}

export interface ModelRequestView extends ModelRequestChange {
  readonly provider: string;
  readonly model: string;
  readonly sessionId?: string;
}

export interface ExtensionEvents {
  readonly model_request: ModelRequestView;
  readonly mod_turn: { readonly event: "turn.start" | "turn.complete"; readonly input: Record<string, unknown>; readonly result: Record<string, unknown> };
  readonly session_initialize: { readonly signal: AbortSignal };
  readonly user_prompt_inspect: { readonly input: string; readonly signal: AbortSignal; readonly origin?: import("../core/prompt-origin.js").PromptOrigin };
  readonly message_display: { readonly session_id: string; readonly turn_id: string; readonly message_id: string; readonly index: number; readonly final: boolean; readonly delta: string; readonly signal?: AbortSignal };
  readonly lifecycle: { readonly event: string; readonly data: Record<string, unknown>; readonly signal?: AbortSignal };
  readonly session_start: { readonly reason: "startup" | "new" | "resume" | "fork" };
  readonly session_shutdown: { readonly reason?: "prompt_input_exit" | "workspace_switch" | "client_shutdown" | "clear" | "resume" | "other" };
  readonly before_agent_start: { readonly promptAlreadyChecked?: boolean; readonly runtimeEvent?: boolean; readonly input: string; readonly signal?: AbortSignal; readonly origin?: import("../core/prompt-origin.js").PromptOrigin; readonly attachments?: readonly import("../hooks/prompt-attachments.js").HookPromptAttachment[] };
  readonly agent_start: { readonly input: string };
  readonly agent_end: Record<string, never>;
  readonly turn_start: { readonly turn: number };
  readonly turn_end: { readonly stopReason: string };
  readonly tool_call: { readonly toolName: string; readonly input: Record<string, unknown>; readonly signal?: AbortSignal };
  readonly tool_result: { readonly toolName: string; readonly input?: Record<string, unknown>; readonly result: ToolResultPart; readonly signal?: AbortSignal };
  readonly context: { readonly messages: readonly Message[] };
  readonly project_trust: {
    readonly trusted: boolean;
    readonly cwd: string;
    readonly resources: readonly string[];
    readonly source: "default" | "stored" | "prompt";
  };
}

export type EventName = keyof ExtensionEvents;

export interface EventOutcome {
  readonly permissionHook?: import("../core/types.js").HookPermissionSource;
  readonly sessionStart?: { readonly reloadSkills?: boolean; readonly initialUserMessage?: string; readonly watchPaths?: readonly string[] };
  readonly worktreePath?: string;
  readonly worktreeHandled?: boolean;
  readonly sessionTitle?: string;
  readonly toolOutputRewrite?: { readonly value: unknown; readonly mcpOnly: boolean };
  readonly permissionRequest?: { readonly behavior: "allow" | "deny"; readonly interrupt?: boolean; readonly message?: string; readonly updatedInput?: Record<string, unknown>; readonly updatedPermissions?: readonly unknown[] };
  readonly displayContent?: string;
  readonly elicitation?: { readonly action: "accept" | "decline" | "cancel"; readonly content?: unknown };
  readonly block?: boolean;
  readonly ask?: boolean;
  readonly updatedInput?: Record<string, unknown>;
  readonly replaceInput?: boolean;
  readonly reason?: string;
  readonly result?: ToolResultPart;
  readonly messages?: readonly Message[];
  readonly request?: ModelRequestChange;
  readonly message?: { readonly content: string; readonly display?: boolean };
  readonly systemAppend?: string;
}

export type EventHandler<E extends EventName> = (
  event: ExtensionEvents[E],
  ctx: ExtensionContext,
) => EventOutcome | void | Promise<EventOutcome | void>;

export interface CustomProviderConfig {
  readonly baseUrl?: string;
  readonly apiKey?: string;
  readonly models?: readonly string[];
  readonly label?: string;
}

export interface ExtensionApi {
  onDispose?(cleanup: () => void): void;
  currentContext?(): ExtensionContext;
  registerHttpAuthorizationOwner?(plugin: string, signal: AbortSignal): void;
  registerEnvironmentAccess?(plugin: string, declarations: import("../plugins/mod-environment-source.js").EnvironmentDeclarations, signal?: AbortSignal): (ticket: string) => string | undefined;
  listCommands?(signal: AbortSignal): Promise<readonly import("./command-descriptions.js").CommandDescription[]>;
  invalidateCommands?(): void;
  invalidateToolDescriptions?(): void;
  registerConfigRow?(row: import("./configuration.js").ConfigurationRow): void;
  readonly middleware?: {
    readonly registry: import("./middleware.js").MiddlewareRegistry;
    register(event: string, handler: (input: Record<string, unknown>, next: import("./middleware.js").MiddlewareNext, context: ExtensionContext) => unknown | Promise<unknown>, options: { plugin: string; signal: AbortSignal; tier?: import("../plugins/mod-engine.js").ModTier; failureMode?: "absent"; when?: (input: Record<string, unknown>) => boolean; catcher?: (input: Record<string, unknown>, next: import("./middleware.js").MiddlewareNext, context: ExtensionContext) => unknown | Promise<unknown> }): void;
    dispatch: import("./middleware.js").MiddlewareRegistry["dispatch"];
    has(event: string): boolean;
    isDispatching(event: string): boolean;
    currentOwner(): string | undefined;
  };
  readonly cwd: string;
  registerTool(tool: Tool | PiToolDefinition): void;
  registerCommand(cmd: SlashCommand): void;
  registerCommand(name: string, options: PiCommandOptions): void;
  registerShortcut(shortcut: ShortcutDef): void;
  registerShortcut(key: string, options: PiShortcutOptions): void;
  registerFlag(flag: FlagDef): void;
  registerFlag(name: string, options: PiFlagOptions): void;
  getFlag(name: string): boolean | string | undefined;
  getAllTools(): readonly PiToolInfo[];
  getActiveTools(): readonly string[];
  setActiveTools(names: readonly string[]): void;
  exec(command: string, args: readonly string[], options?: PiExecOptions): Promise<PiExecResult>;
  readonly events: ExtensionSharedEvents;
  registerProvider(name: string, config: CustomProviderConfig): void;
  unregisterProvider(name: string): void;
  registerMessageRenderer(customType: string, renderer: MessageRenderer): void;
  onSystemPrompt(fn: (base: string) => string): void;
  on<E extends EventName>(event: E, handler: EventHandler<E>): void;
  sendMessage(content: string | PiCustomMessage, opts?: { display?: boolean; triggerTurn?: boolean; deliverAs?: string }): void;
  sendUserMessage(content: string | readonly { readonly type: string; readonly text?: string }[], opts?: { deliverAs?: string }): void;
  appendEntry(customType: string, data?: unknown): void;
  setSessionName(name: string): void;
  setLabel(entryId: string, label: string): void;
  log(msg: string): void;
  reloadExtensions(): Promise<{ before: string[]; after: string[]; added: string[]; removed: string[] }>;
  getSettings(): Record<string, unknown>;
  setSetting(key: string, value: unknown): void;
}

export type Extension = (api: ExtensionApi) => void | Promise<void>;
