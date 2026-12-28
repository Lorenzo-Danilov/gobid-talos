import type { AgentOptions } from "./agent-frontmatter.js";
import type {
  JsonSchema,
  McpCallToolResult,
  McpContentBlock,
  McpMeta,
  McpToolAnnotations,
  McpToolDefinition,
} from "../mcp/protocol.js";
import type { ContextLedger } from "./context-ledger.js";
import type { SessionUsageRecord } from "./session-usage.js";
import type { FileActivityMode, FileActor, FileCoordinationContext, FilePresence } from "./file-coordination.js";


export type Role = "system" | "user" | "assistant" | "tool";

export interface TextPart {
  readonly type: "text";
  readonly text: string;
  readonly attachment?: { readonly type: "document"; readonly mediaType?: string; readonly filename?: string };
}

export interface ToolCallPart {
  readonly type: "tool_call";
  readonly id: string;
  readonly name: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly inputTruncatedChars?: number;
  readonly inputMalformed?: boolean;
  readonly inputDegenerate?: string;
  readonly thoughtSignature?: string;
}

export interface ToolResultPart {
  readonly type: "tool_result";
  readonly callId: string;
  readonly output: string;
  readonly isError: boolean;
  readonly content?: readonly McpContentBlock[];
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  readonly _meta?: McpMeta;
  readonly media?: readonly ImagePart[];
  readonly documents?: readonly import("./tool-documents.js").ToolDocument[];
}

export interface AttachmentPart { readonly type: "attachment"; readonly kind: "audio" | "document"; readonly mime: string; readonly data: string; readonly filename?: string }

export interface ImagePart {
  readonly filename?: string;
  readonly type: "image";
  readonly data: string;
  readonly mime: string;
  readonly source?: string;
}

export type ContentPart = TextPart | ToolCallPart | ToolResultPart | ImagePart | AttachmentPart;

export interface NativeModelContent {
  readonly format: 'anthropic' | 'gemini' | 'responses' | 'compat'; readonly model: string; readonly contentDigest: string;
  readonly requestDigest?: string;
  readonly scope?: string;
  readonly account?: string;
  readonly blocks: readonly Readonly<Record<string,unknown>>[];
}
export interface Message {
  readonly nativeContent?: NativeModelContent;
  readonly notice?: { readonly subtype: string };
  readonly modelContent?: readonly ContentPart[];
  readonly origin?: import("./prompt-origin.js").PromptOrigin;
  readonly isMeta?: boolean;
  readonly visibility?: "hidden";
  readonly role: Role;
  readonly content: readonly ContentPart[];
}

export interface ToolDef extends McpToolDefinition {
  readonly description: string;
  readonly schema?: JsonSchema;
}

export interface LegacyToolDef {
  readonly name: string;
  readonly title?: string;
  readonly description: string;
  readonly schema: JsonSchema;
  readonly inputSchema?: JsonSchema;
  readonly outputSchema?: JsonSchema;
  readonly annotations?: McpToolAnnotations;
  readonly _meta?: McpMeta;
}

export type ToolRegistrationDef = ToolDef | LegacyToolDef;

export type NestedToolEvent =
  | { readonly type: "tool_call"; readonly call: ToolCallPart }
  | { readonly type: "tool_result"; readonly call: ToolCallPart; readonly result: ToolResultPart };

export interface HostFilePolicy {
  readonly access?: (path: string, mode: "read" | "write") => void;
  readonly visible?: (path: string) => boolean;
  readonly secret?: (path: string) => boolean;
}

export interface HookPermissionSource {
  readonly event: string; readonly source?: string; readonly matcher?: string; readonly reason: string;
}
export interface HookPermissionPrompt {
  readonly agent?: string;
  readonly tool: string; readonly command: string; readonly description?: string;
  readonly hooks: readonly HookPermissionSource[];
}
export interface ConfirmOrigin {
  readonly permission?: HookPermissionPrompt;
  readonly agent: string;
  readonly action: string;
  readonly folders?: readonly string[];
}

export interface ToolContext {
  readonly processStream?: { started(): void; chunk(stream: "stdout" | "stderr", text: string): Promise<void>;
    interactive?(controls: { write(data: Buffer): Promise<void>; end(): void; signal(name: NodeJS.Signals, to: "child" | "group"): void }): void };
  readonly commandClient?: import("../extensions/command-service.js").CommandClient;
  readonly ensureConnectorPermission?: (call: ToolCallPart) => Promise<void>;
  readonly publishSessionNotice?: (text: string, id: string) => void | Promise<void>;
  readonly resolveSessionAppendTarget?: (agentId: string, signal: AbortSignal) => ToolContext | undefined;
  readonly appendSessionNote?: (id: string, message: Message) => { readonly id: string; readonly message: Message };
  readonly retainedSignal?: AbortSignal;
  readonly modelContext?: { readonly model: string; readonly system: string; readonly turnContext?:string; readonly messages: readonly Message[];
    readonly compiled?: {readonly request:ModelRequestSnapshot;readonly history:readonly Message[]};
    readonly sources?: import("./config.js").PiConfig["contextSources"]; readonly window?: number; readonly compaction?: import("./compaction.js").CompactionConfig };
  readonly sessionMessages?: () => readonly Message[];
  readonly liveSession?: () => { readonly id: string; history(): readonly Message[] };
  readonly dependsOnTurn?: boolean;
  readonly recordCommandContext?: (plugin: string, context: readonly string[]) => void | Promise<void>;
  readonly recordCommandOutput?: (plugin: string, text: string) => void | Promise<void>;
  readonly readSettings?: (input: Record<string, unknown>) => Readonly<Record<string, unknown>>;
  readonly extensionContextFactory?: (signal: AbortSignal) => ToolContext;
  readonly ensureFsAccess?: (path: string, mode: "read" | "write", signal: AbortSignal, revalidate: () => void, outsideRoots?: boolean) => Promise<void>;
  readonly authorizeShellCwd?: (path: string) => Promise<void>;
  readonly currentFsRoots?: () => readonly string[] | undefined;
  readonly currentToolCall?: () => ToolCallPart;
  readonly revalidatePermissionCall?: () => void;
  readonly guardNestedToolCall?: (call: ToolCallPart) => void;
  readonly noteRefusal?: (text: string) => void;
  readonly requestPermissionInputUpdate?: (input: Record<string, unknown>) => boolean;
  readonly applyPermissionUpdates?: (values: readonly unknown[], confirm: ToolContext["confirm"], signal: AbortSignal) => Promise<void>;
  readonly interruptTurn?: () => void;
  readonly isolatedEnvironment?: boolean;
  readonly readOnlyFsRoots?: readonly string[];
  readonly emitLifecycle?: (event: string, data: Record<string, unknown>, signal: AbortSignal) => Promise<readonly import("../extensions/types.js").EventOutcome[]>;
  readonly onSkillInvoke?: (name: string) => Promise<void>;
  readonly permissionDecision?: (call: ToolCallPart) => import("./permission-rules.js").RuleDecision;
  readonly beforeMutation?: (call: ToolCallPart, signal?: AbortSignal) => void | Promise<void>;
  readonly afterMutation?: (call: ToolCallPart) => void;
  readonly activateSkill?: (skill: import("../skills/skills.js").Skill) => Promise<void>;
  readonly grantSkillPermissions?: (name: string, grants: readonly string[]) => Promise<void>;
  readonly suggestPrompt?: (prompt: string | null) => void;
  readonly forkedSkill?: import("../skills/skills.js").Skill;
  readonly projectTrusted?: boolean;
  readonly cwd: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly workspaceSession?: import("./workspace-sessions.js").WorkspaceSession;
  readonly executionTarget?: import("./execution-target.js").ExecutionTarget;
  readonly editor?: import("./editor-host.js").EditorHost;
  readonly fsRoots?: readonly string[];
  readonly filePolicy?: HostFilePolicy;
  readonly signal: AbortSignal;
  readonly waitInterrupted?: () => boolean;
  readonly fileCoordination?: FileCoordinationContext;
  readonly confirm: (action: string, detail: string, signal?: AbortSignal, origin?: ConfirmOrigin) => Promise<boolean>;
  readonly ask?: (question: string, options?: readonly string[], signal?: AbortSignal, request?: import("./user-input.js").AskRequest) => Promise<string | null>;
  readonly requestVaultSecret?: (request:{name?:string;reason?:string},signal:AbortSignal)=>Promise<{status:"saved"|"cancelled"|"unavailable";name?:string}>;
  readonly handTerminal?: (request: { readonly terminal: import("./interactive-terminal.js").InteractiveTerminal; readonly reason: string }, signal: AbortSignal) => Promise<"returned" | "declined" | "unavailable">;
  readonly askLater?: (question: string, options?: readonly string[], request?: import("./user-input.js").AskRequest) => void;
  readonly spawnKingdom?: SpawnKingdom;
  readonly kingdom?: { readonly id: string; readonly self: string; readonly isolated?: boolean; readonly peers?: readonly string[] };
  readonly sessionId?: string;
  readonly sessionDir?: string;
  readonly memoryDir?: string;
  readonly roomStoreId?: string;
  readonly planStoreId?: string;
  readonly planCastle?: string;
  readonly planTasks?: readonly string[];
  readonly emitToolEvent?: (event: NestedToolEvent) => void;
  readonly onToolOutput?: (chunk: string) => void;
  readonly visibleOutputPages?: ReadonlySet<string>;
  readonly contextLearning?: { readonly storeId: string; readonly scope: string };
  readonly guardToolCall?: (call: ToolCallPart) => void;
  readonly invokeTool?: (call: ToolCallPart, signal?: AbortSignal, guard?: (call: ToolCallPart) => void, retainedSignal?: AbortSignal) => Promise<ToolResultPart>;
  readonly tools?: {
    readonly middleware?: import("../extensions/middleware.js").MiddlewareRegistry;
    readonly revision?: string;
    readonly compact?: boolean;
    defs?(): readonly ToolDef[];
    catalog(): readonly ToolDef[];
    get(name: string): RegisteredTool | undefined;
    isDeferred?(name: string): boolean;
    descriptionPlacementBase?(name: string): boolean;
    setDescriptionPlacement?(name: string, deferred?: boolean): void;
    clearDescriptionPlacements?(): void;
    promote?(name: string): boolean;
  };
}

export interface ToolHandlerOutput {
  readonly output?: string;
  readonly media?: readonly ImagePart[];
  readonly documents?: readonly import("./tool-documents.js").ToolDocument[];
  readonly content?: McpCallToolResult["content"];
  readonly structuredContent?: McpCallToolResult["structuredContent"];
  readonly _meta?: McpCallToolResult["_meta"];
  readonly isError?: boolean;
}

export type ToolHandler = (
  input: Record<string, unknown>,
  ctx: ToolContext,
) => Promise<string | ToolHandlerOutput | McpCallToolResult>;

export type ToolExecution = "serial" | "parallel" | "per-file";

export type Tool = ToolRegistrationDef & {
  readonly pinnedInputKeys?: readonly string[];
  readonly connector?: { readonly server: string; readonly tool: string; readonly managedPermissions?: () => string | undefined };
  readonly supportsPermissionInputRewrite?: boolean;
  readonly handler: ToolHandler;
  readonly execution?: ToolExecution;
  readonly concurrent?: (input: Readonly<Record<string, unknown>>) => boolean;
  readonly capabilities?: readonly string[];
  readonly continuations?: readonly string[];
  readonly requiresNativeCall?: boolean;
  readonly alwaysLoad?: boolean;
};

export interface RegisteredTool extends ToolDef {
  readonly pinnedInputKeys?: readonly string[];
  readonly connector?: { readonly server: string; readonly tool: string; readonly managedPermissions?: () => string | undefined };
  readonly supportsPermissionInputRewrite?: boolean;
  readonly schema: JsonSchema;
  readonly handler: ToolHandler;
  readonly execution?: ToolExecution;
  readonly concurrent?: (input: Readonly<Record<string, unknown>>) => boolean;
  readonly capabilities?: readonly string[];
  readonly continuations?: readonly string[];
  readonly requiresNativeCall?: boolean;
  readonly alwaysLoad?: boolean;
}

export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
  readonly cacheTtlMs?: number;
  readonly costUsd?: number;
}

export interface PlanLimitWindow {
  readonly id: string;
  readonly label: string;
  readonly utilization?: number;
  readonly remaining?: number;
  readonly limit?: number;
  readonly resetAt?: number;
  readonly status?: string;
  readonly unit?: string;
}

export interface PlanLimits {
  readonly providerId: string;
  readonly windows: readonly PlanLimitWindow[];
  readonly capturedAt: number;
}

export interface ModelTurn {
  readonly nativeContent?: NativeModelContent;
  readonly refusal?: { readonly reason: "refusal" | "content_filter" };
  readonly text: string;
  readonly toolCalls: readonly ToolCallPart[];
  readonly stopReason: "end" | "tool_use" | "max_tokens" | "error";
  readonly retryAfterMs?: number;
  readonly paused?: boolean;
  readonly suspended?: import("./sleep-watch.js").SleepSpan;
  readonly usage?: Usage;
  readonly limits?: PlanLimits;
  readonly webSearchRaw?: { readonly format: "gemini"; readonly grounding: Readonly<Record<string, unknown>> } | { readonly format: "responses"; readonly items: readonly Readonly<Record<string, unknown>>[] };
}

export interface CompletionRequest {
  readonly usagePurpose?: "context" | "auxiliary" | "compaction";
  readonly system: string;
  readonly cacheBlocks?: { readonly system: readonly import("./model-text-blocks.js").ModelTextBlock[]; readonly prompt: readonly import("./model-text-blocks.js").ModelTextBlock[] };
  readonly turnContext?: string;
  readonly messages: readonly Message[];
  readonly tools: readonly ToolDef[];
  readonly toolChoice?:'none';
  readonly forkPrefix?:ModelRequestSnapshot;
  readonly model: string;
  readonly maxTokens: number;
  readonly contextWindow?: number;
  readonly signal: AbortSignal;
  readonly onDelta?: (chunk: string) => void;
  readonly onTransport?: (event: { phase: "attempt" | "request" | "connected" | "data"; bytes?: number; rawBytes?: number; attempt?: number }) => void;
  readonly onToolReady?: (call: ToolCallPart) => void;
  readonly onToolDelta?: (event: {
    readonly id: string;
    readonly name: string;
    readonly index: number;
    readonly delta: string;
  }) => void;
  readonly onActivity?: (label: string) => void;
  readonly onLimitWait?: () => Promise<() => Promise<string>>;
  readonly onSleep?: (span: import("./sleep-watch.js").SleepSpan) => void;
  readonly onReasoning?: (chunk: string) => void;
  readonly sessionId?: string;
  readonly effort?: string;
  readonly serviceTier?: "priority";
  readonly advisorModel?: string;
  readonly failover?: boolean;
  readonly onAdvisor?: (event: import("../providers/advisor.js").AdvisorEvent & { readonly model: string }) => void;
  readonly webSearch?: boolean;
}

export type TokenCountRequest = Pick<CompletionRequest,"model"|"system"|"messages"|"tools"|"signal"|"turnContext">;

export type ModelRequestSnapshot=Pick<CompletionRequest,'model'|'system'|'turnContext'|'messages'|'tools'|'maxTokens'|'contextWindow'|'effort'|'serviceTier'|'advisorModel'|'sessionId'|'cacheBlocks'>;
export interface ProviderModel {readonly id:string;readonly label:string;readonly description?:string}
export interface ModelDiscoveryOptions {readonly force?:boolean}
export interface Provider {
  listModels?(signal:AbortSignal,options?:ModelDiscoveryOptions):Promise<readonly ProviderModel[]|undefined>;
  readonly modelsSource?:"live"|"fallback";
  countTokens?(request:TokenCountRequest):Promise<number>;
  readonly tokenCountFormat?: "responses";
  readonly id: string;
  readonly label?: string;
  readonly models: readonly string[];
  readonly modelLabels?: ReadonlyMap<string, { readonly label: string; readonly description?: string }>;
  readonly supportsFastMode?: boolean;
  complete(req: CompletionRequest): Promise<ModelTurn>;
}


export interface SpawnAgentToolPolicy {
  readonly allow?: readonly string[];
  readonly deny?: readonly string[];
}

export type AgentStartResult={readonly agentId:string;readonly sessionId:string;readonly model:string;readonly error?:undefined}|{readonly error:string};
export type SpawnKingdom=((castles:readonly SpawnAgentSpec[],opts?:SpawnKingdomOptions)=>Promise<string>)&{readonly supportsStarted?:boolean;readonly supportsNested?:boolean};

export interface SpawnKingdomOptions {
  readonly signal?: AbortSignal;
  readonly baseBranch?: string;
  readonly detach?: boolean;
  readonly kingdomId?: string;
  readonly resumeSessions?: Readonly<Record<string, string>>;
  readonly notify?: boolean;
}

export interface SpawnAgentSpec extends AgentOptions {
  readonly cwd?: string;
  readonly onAgentStart?:(result:AgentStartResult)=>void;
  readonly onAgentClose?:()=>void;
  readonly startSignal?:AbortSignal;
  readonly spawnedBy?:string;
  readonly systemPrompt?:string;
  readonly description?:string;
  readonly rewindParents?: readonly import("./rewind.js").RewindReference[];
  readonly hooks?: readonly import("../plugins/manifest.js").PluginHook[];
  readonly slug: string;
  readonly goal: string;
  readonly castle?: string;
  readonly tasks?: readonly string[];
  readonly after?: readonly string[];
  readonly parent?: string;
  readonly role?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly tools?: SpawnAgentToolPolicy;
  readonly instructions?: string;
  readonly area?: readonly string[];
}

export interface KingdomCastleInfo extends SpawnAgentSpec {
  readonly after: readonly string[];
}

export type KingdomVassalState = "start" | "active" | "done" | "error";

export interface KingdomVassalSummary {
  readonly slug: string;
  readonly ok: boolean;
  readonly rooms: number;
  readonly summary: string;
  readonly model?: string;
  readonly role?: string;
  readonly parent?: string;
  readonly workstreamId?: string;
  readonly taskRefs?: readonly string[];
  readonly parentTaskRef?: string;
  readonly error?: string;
  readonly branch?: string;
  readonly merged?: boolean;
}

export type CompactionReason = "auto" | "manual" | "checkpoint" | "overflow" | "idle";

export type AgentEvent =
  | {readonly type: "team_message"; readonly teamId: string; readonly from: string; readonly seq: number}
  | {readonly type: "next_steps"; readonly sessionId: string; readonly steps: import("./next-step.js").NextSteps}
  | { readonly type: "turn_start"; readonly turn: number }
  | { readonly type: "workspace_message"; readonly message: import("./workspace-sessions.js").WorkspaceMessage }
  | { readonly type: "text"; readonly delta: string }
  | { readonly type: "tool_delta"; readonly id: string; readonly name: string; readonly index: number; readonly delta: string }
  | { readonly type: "tool_call"; readonly call: ToolCallPart; readonly parentId?: string }
  | { readonly type: "tool_output"; readonly callId: string; readonly chunk: string }
  | { readonly type: "status"; readonly label: string; readonly category?: "context" | "sleep"; readonly sleptMs?: number }
  | { readonly type: "status"; readonly label: string; readonly category: "fallback"; readonly from: string; readonly to: string; readonly reason: "overload" | "quota" }
  | ({ readonly type: "advisor"; readonly model: string } & import("../providers/advisor.js").AdvisorEvent)
  | { readonly type: "usage"; readonly record: SessionUsageRecord; readonly persisted: boolean }
  | ({ readonly type: "budget_warning" } & import("./run-budget.js").BudgetWarning)
  | {
      readonly type: "file_coordination";
      readonly phase: "observed" | "blocked" | "acquired" | "released" | "presence";
      readonly path: string;
      readonly actor: FileActor;
      readonly mode: FileActivityMode;
      readonly others: readonly FilePresence[];
      readonly at: number;
    }
  | { readonly type: "reasoning"; readonly delta: string }
  | { readonly type: "tool_result"; readonly result: ToolResultPart; readonly parentId?: string }
  | { readonly type: "turn_end"; readonly stopReason: ModelTurn["stopReason"]; readonly usage?: Usage; readonly limits?: PlanLimits; readonly refusal?: ModelTurn["refusal"] }
  | { readonly type: "context_window"; readonly ledger: ContextLedger }
  | { readonly type: "kingdom"; readonly phase: "start"; readonly kingdomId: string; readonly concurrency: number; readonly worktree: boolean; readonly castles: readonly KingdomCastleInfo[] }
  | { readonly type: "kingdom"; readonly phase: "notice"; readonly text: string }
  | {
      readonly type: "kingdom";
      readonly phase: "session";
      readonly kingdomId: string;
      readonly sessionId: string;
      readonly slug: string;
      readonly state: "spawned" | "idle" | "despawned";
      readonly goal?: string;
      readonly at: number;
    }
  | {
      readonly type: "kingdom";
      readonly phase: "vassal";
      readonly slug: string;
      readonly state: KingdomVassalState;
      readonly label?: string;
      readonly parent?: string;
      readonly role?: string;
      readonly goal?: string;
      readonly workstreamId?: string;
      readonly taskRefs?: readonly string[];
      readonly parentTaskRef?: string;
    }
  | {
      readonly type: "kingdom";
      readonly phase: "message";
      readonly from: string;
      readonly to: string;
      readonly text: string;
      readonly kind?: "assignment" | "message" | "result";
      readonly workstreamId?: string;
      readonly taskRef?: string;
    }
  | {
      readonly type: "kingdom";
      readonly phase: "task";
      readonly slug: string;
      readonly workstreamId: string;
      readonly taskRef: string;
      readonly status: "pending" | "running" | "completed" | "failed";
      readonly at: number;
    }
  | {
      readonly type: "kingdom";
      readonly phase: "note";
      readonly slug: string;
      readonly workstreamId: string;
      readonly taskRef?: string;
      readonly text: string;
      readonly at: number;
    }
  | {
      readonly type: "kingdom";
      readonly phase: "file";
      readonly slug: string;
      readonly path: string;
      readonly operation: "write" | "edit";
      readonly workstreamId?: string;
      readonly taskRef?: string;
      readonly edit?: {
        readonly oldString?: string;
        readonly newString?: string;
        readonly content?: string;
        readonly append?: boolean;
      };
    }
  | {
      readonly type: "kingdom";
      readonly phase: "say";
      readonly slug: string;
      readonly text: string;
      readonly at: number;
    }
  | {
      readonly type: "kingdom";
      readonly phase: "tool";
      readonly slug: string;
      readonly callId: string;
      readonly tool: string;
      readonly args?: string;
      readonly command?: string;
      readonly state: "start" | "ok" | "error";
      readonly output?: string;
      readonly at: number;
    }
  | {
      readonly type: "kingdom";
      readonly phase: "inbox";
      readonly slug: string;
      readonly messageId: string;
      readonly text: string;
      readonly state: "queued" | "read";
      readonly at: number;
    }
  | {
      readonly type: "kingdom";
      readonly phase: "usage";
      readonly slug: string;
      readonly inputTokens: number;
      readonly outputTokens: number;
      readonly totalTokens: number;
      readonly costUsd?: number;
      readonly turns: number;
      readonly at: number;
    }
  | { readonly type: "kingdom"; readonly phase: "end"; readonly reports: readonly KingdomVassalSummary[] }
  | {
      readonly type: "compacted";
      readonly tokensBefore: number;
      readonly tokensAfter: number;
      readonly reason?: "room-index" | "summary";
      readonly anchors?: readonly string[];
      readonly summary?: string;
    }
  | { readonly type: "compacting"; readonly reason?: CompactionReason }
  | { readonly type: "session_naming"; readonly phase: "start" | "end"; readonly title: string }
  | { readonly type: "compaction_end" }
  | { readonly type: "user_message"; readonly id: string; readonly text: string; readonly at: number; readonly immediate?: boolean }
  | { readonly type: "error"; readonly message: string; readonly code?: "BUDGET"; readonly providerId?: string; readonly resetAt?: number; readonly quota?: true }
  | { readonly type: "prompt_suggestion"; readonly sessionId: string; readonly prompt: string }
  | { readonly type: "done" };

export type EventSink = (event: AgentEvent) => void;
