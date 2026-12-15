export { bootstrap } from "./core/bootstrap.js";
export type { Harness } from "./core/bootstrap.js";
export type { FusionConfig, FusionGateMode, FusionAvailability } from "./core/fusion.js";
export { DEFAULT_FUSION, fusionAvailability, parseFusion } from "./core/fusion.js";
export type { StepDirective, StepPolicy } from "./core/step-policy.js";
export { createJevClient, parseJevResponse, resolveJevTransport } from "./fusion/jev.js";
export type { JevAnswer, JevClient, JevOutcome, JevQuestion, JevResult, JevTransport } from "./fusion/jev.js";
export { runTurn } from "./core/agent.js";
export type { AgentDeps } from "./core/agent.js";
export { FileCoordinationHub, fileActor, formatFileConflicts, withFileActor } from "./core/file-coordination.js";
export type {
  FileActivityMode,
  FileActor,
  FileActorKind,
  FileCoordinationContext,
  FileCoordinationEvent,
  FileLease,
  FileLeaseResult,
  FilePresence,
} from "./core/file-coordination.js";
export { createUserInbox, pendingText } from "./core/user-inbox.js";
export { WorkspaceSession, workspaceSessionKey, watchWorkspaceInbox } from "./core/workspace-sessions.js";
export type { WorkspacePeer, WorkspaceMessage, WorkspaceInboxWatch } from "./core/workspace-sessions.js";
export type { UserInbox, PendingUserMessage } from "./core/user-inbox.js";
export { Session } from "./core/session.js";
export type { SessionNode } from "./core/session.js";
export { ToolRegistry } from "./tools/registry.js";
export { registerComputerUse } from "./tools/computer-use.js";
export type { ComputerUseModule } from "./tools/computer-use.js";
export {
  executionPathKey,
  executionTargetKey,
  localExecutionTarget,
  normalizeExecutionTarget,
  workspaceUri,
} from "./core/execution-target.js";
export type {
  ExecutionCapabilities,
  ExecutionPlatform,
  ExecutionTarget,
  ExecutionTargetKind,
} from "./core/execution-target.js";

export {
  MCP_APP_MIME_TYPE,
  MCP_PROTOCOL_VERSION,
  MCP_UI_EXTENSION_ID,
  isToolVisibleToModel,
  mcpAppUiMeta,
  normalizeMcpToolResult,
  supportsMcpApps,
  textFromMcpToolResult,
  toolDefinitionForCapabilities,
  toolInputSchema,
} from "./mcp/protocol.js";
export type {
  JsonSchema,
  McpAppUiMeta,
  McpCallToolResult,
  McpContentBlock,
  McpMeta,
  McpToolAnnotations,
  McpToolDefinition,
} from "./mcp/protocol.js";
export { builtinTools } from "./tools/builtin.js";
export { resolveTool } from "./tools/resolve.js";
export { executeTool } from "./tools/execute.js";
export { ProviderRegistry, defaultRegistry } from "./providers/registry.js";
export { ModelRegistry, loadModelRegistry } from "./providers/model-registry.js";
export type { ModelInfo, CostEstimate } from "./providers/model-registry.js";
export { KnowledgeBase, knowledgeBase } from "./gobidgroup/competitor-knowledge.js";
export type {
  Competitor,
  BestPractice,
  MarketStandard,
  ComparisonVerdict,
  Category,
  Importance,
} from "./gobidgroup/competitor-knowledge.js";
export { AnthropicProvider } from "./providers/anthropic.js";
export { PROVIDER_CATALOG } from "./providers/catalog.js";
export type { ProviderSpec } from "./providers/catalog.js";
export { buildConfig, BASE_SYSTEM } from "./core/config.js";
export type { PiConfig, TalosBanner, TalosColor, TalosUiConfig } from "./core/config.js";
export {
  VIBE_MODE_IDS,
  listVibeModes,
  parseVibeMode,
  routeVibeMode,
  vibeModeSpec,
} from "./core/vibe-modes.js";
export type {
  VibeModeContextRecipe,
  VibeModeId,
  VibeModeRoute,
  VibeModeSelection,
  VibeModeSpec,
} from "./core/vibe-modes.js";
export {
  buildContextFabric,
  contextFramePath,
  contextProjectKey,
  loadContextFrame,
  renderContextFrame,
  resetContextFrame,
  updateContextPins,
} from "./gobidgroup/context-fabric.js";
export type {
  ContextFabricCompileOptions,
  ContextFabricInput,
  ContextFabricResult,
  ContextFrame,
  ContextLease,
  ContextLeaseSource,
  ContextReceipt,
} from "./gobidgroup/context-fabric.js";

export { memoryStatus } from "./gobidgroup/memory-status.js";
export type { MemoryFrontierNode, MemoryStatus } from "./gobidgroup/memory-status.js";

export { buildContextLedger } from "./core/context-ledger.js";
export {
  applyMediaEviction,
  applyToolResultDemotion,
  mediaBudgetPolicy,
  planMediaEviction,
  planToolResultDemotion,
  slimMessageForSession,
  slimToolResultForSession,
  toolIndexPolicy,
  DEFAULT_MEDIA_BUDGET,
  DEFAULT_TOOL_INDEX,
} from "./core/tool-result-index.js";
export type {
  DemotedRef,
  MediaBudgetPolicy,
  MediaEvictionPlan,
  ToolIndexPlan,
  ToolIndexPolicy,
} from "./core/tool-result-index.js";
export { ToolOutputStore } from "./core/tool-result-store.js";
export type { StoredToolOutput } from "./core/tool-result-store.js";

export {
  claim,
  claimable,
  completeItem as complete,
  counts,
  expire,
  failItem as fail,
  formatQueue,
  heartbeat,
  makeItem,
  WorkQueue,
  DEFAULT_LEASE_MS,
  DEFAULT_MAX_ATTEMPTS,
} from "./gobidgroup/work-queue.js";
export type { NewWorkItem, QueueCounts, WorkItem, WorkItemState } from "./gobidgroup/work-queue.js";
export { runWorkLoop } from "./gobidgroup/work-runner.js";
export type {
  GateOutcome,
  ItemOutcome,
  LoopEvent,
  LoopReport,
  StopReason,
  WorkLoopDeps,
  WorkLoopOptions,
} from "./gobidgroup/work-runner.js";
export { briefFor, createFreshAgentRunner, parseOutcome } from "./gobidgroup/work-agent.js";
export type { FreshAgentOptions } from "./gobidgroup/work-agent.js";
export type {
  ContextBlockInput,
  ContextHeavyItem,
  ContextHistoryStats,
  ContextLedger,
  ContextPackStats,
  ContextSlice,
} from "./core/context-ledger.js";

export {
  buildArchitectureMap,
  renderArchitectureMap,
  scanArchitectureMap,
} from "./gobidgroup/architecture-map.js";
export type {
  ArchDependency,
  ArchEntryPoint,
  ArchExternal,
  ArchHotspot,
  ArchModuleStat,
  ArchSourceFile,
  ArchitectureMap,
} from "./gobidgroup/architecture-map.js";

export { doctorExitCode, renderDoctorReport, runDoctor } from "./core/doctor.js";
export type { DoctorCheck, DoctorReport, DoctorStatus } from "./core/doctor.js";

export type {
  AgentEvent,
  EventSink,
  Message,
  ContentPart,
  Tool,
  ToolDef,
  ToolRegistrationDef,
  RegisteredTool,
  ToolHandler,
  ToolHandlerOutput,
  ToolContext,
  HostFilePolicy,
  ConfirmOrigin,
  ImagePart,
  Provider,
  ModelTurn,
  CompletionRequest,
} from "./core/types.js";

export type {
  Extension,
  ExtensionApi,
  SlashCommand,
} from "./extensions/types.js";

export {
  CoworkManager,
  localIdentity,
  CoworkStore,
  CoworkSyncChannel,
  CoworkEngine,
  createCoworkIpc,
  createCoworkClient,
} from "./cowork/index.js";
export type {
  CoworkIdentity,
  CoworkWorkspace,
  CoworkSession,
  CoworkMember,
  CoworkMessage,
  CoworkSyncEvent,
  CoworkPresence,
  CoworkIpcApi,
  CoworkClient,
} from "./cowork/index.js";

export { kingdomLive, KingdomLive } from "./gobidgroup/kingdom-live.js";
export type { LiveVassal, DeliveryOutcome } from "./gobidgroup/kingdom-live.js";

export { loadModelsDev, cachedModelCatalog, modelCapabilities } from "./providers/models-dev.js";
export { ModelCatalog, parseModelCatalog } from "./providers/model-catalog.js";
export type { CatalogModel, ReasoningOption } from "./providers/model-catalog.js";
export { modelEfforts } from "./providers/model-effort.js";

export { backgroundManager, BackgroundManager } from "./core/background.js";
export type { BgTask, BgStatus } from "./core/background.js";

export { loadVibeProfiles, saveVibeProfile, deleteVibeProfile } from "./core/vibe-profiles.js";
export type { VibeProfile } from "./core/vibe-profiles.js";

export { inspectPlugin } from "./plugins/manifest.js";
export type { PluginDescriptor, PluginHook } from "./plugins/manifest.js";
export { installPlugin, installedPlugins, scaffoldPlugin, updatePlugin, uninstallPlugin } from "./plugins/store.js";
export { PluginRuntime } from "./plugins/runtime.js";

export type {NextSteps} from "./core/next-step.js";
