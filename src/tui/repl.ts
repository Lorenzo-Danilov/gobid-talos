import { requestVaultSecret } from "./vault-request.js";
import { terminalHandover } from "./terminal-handover.js";
import { plainAnswer, severalAnswersPrompt, type AskRequest } from "../core/user-input.js";
import { failureTrace } from "./runtime-failure-card.js";
import { authenticationRecovery, authRecoveryOptions, authRecoveryNotice, type AuthRecovery, type AuthRecoveryAction } from "./auth-recovery.js";
import {ReasoningTranscript,keepsReasoningOpen} from "./reasoning-transcript.js";
import {GenerationProgressTracker,type GenerationProgress} from "./generation-progress.js";
import {subscribeModUiInvalidation} from "../plugins/mod-above-prompt.js";
import {configureModReplay} from "./mod-session-replay.js";
import {watchTeamMailbox} from "../core/team-mailbox-watch.js";
import {nextStepsMarkdown} from "./next-step.js";
import type {ModelCatalog} from "../providers/model-catalog.js";
import {randomUUID} from "node:crypto";
import {ModChatRender} from "./mod-chat-render.js";
import {ModPlacedRows} from "./mod-placed.js";
import {ModStatusLines} from "./mod-status-lines.js";
import {toolNotices} from "../core/tool-notices.js";
import {judgeWithMods, modMentionGate, observeModEvent} from "../core/mod-native-events.js";
import {ModSiteCache} from "./mod-site-cache.js";
import {createModSites} from "./mod-sites.js";
import {ModTipChoice} from "./mod-tip-choice.js";
import {modThemeSpec} from "./mod-theme.js";
import {LatestModEvent, PromptChangeFeed} from "./mod-prompt-change.js";
import {sessionMeasureFor} from "./mod-session-measure.js";
import {createModSession} from "../plugins/mod-session.js";
import {ModAutocomplete} from "./mod-autocomplete.js";
import {hookToolContext} from "../hooks/tool-context.js";
import {hiddenConversationMessage} from "../core/message-visibility.js";
import {ModAbovePromptHost} from "./mod-above-prompt-host.js";
import { promptLifecycleEvent } from "../plugins/mod-prompt-lifecycle.js";
import { changeConversation } from "../core/conversation-transition.js";
import { resolvePromptCommand, promptCommandName, type McpPromptRequest } from "../mcp/prompt-commands.js";
import { prepareCommandInput, hasCommandInput, commandInputIdentity } from "../core/command-input.js";
import { appendPluginContext, appendPluginOutput, type PromptOrigin } from "../core/prompt-origin.js";
import { cloneRuntimeEnvironment } from "../core/runtime-environment.js";
import { inspectPromptExpansion } from "../hooks/prompt-expansion.js";
import { loadPermissionRules, permissionDecision } from "../core/permission-rules.js";
import { workflowJobs } from "../core/workflow-jobs.js";
import { commandWorkflowJobs } from "../core/command-workflows.js";
import { WorkflowLiveCard } from "./workflow-live.js";
import { memoryCard, memoryCardRows, savedMemoryInput, writeMemoryCard } from "./memory-card.js";
import { memoryDetailsOf, themedMemorySource } from "./memory-source.js";
import { sleepNotice } from "./sleep-notice.js";
import { budgetWarningText } from "./budget-warning.js";
import { currentActivityGroups } from "./activity-focus.js";
import { McpOverviewScreen, mcpOverviewEntries } from "./mcp-overview.js";
import { CompactionModalScreen } from "./compaction-modal.js";
import { incompletePlanPrompt, incompletePlanQuestion, incompletePlanTasks } from "./incomplete-plan.js";
import { DEFAULT_VERBOSITY, nextVerbosity, parseVerbosity, verbosityLabel } from "./transcript-verbosity.js";
import { DEFAULT_MEMORY_PALETTE } from "./memory-palette.js";
import { monitors } from "../core/monitors.js";
import { showContextDetails } from "./context-details.js";
import { ExitScreen } from "./exit-screen.js";
import { stopExitWork } from "../core/exit-work.js";
import { sessionPreview } from "./session-preview.js";
import type { PanelInputOptions } from "./input-panel.js";
import { providerPanelControl } from "./provider-panel-control.js";
import { ActivityLifecycle } from "./activity-lifecycle.js";
import { saveActivityArchive, readActivityArchive, activityArchiveLink } from "./activity-history.js";
import { ActivityScreen, activityRows } from "./activity-screen.js";
import { storedPlanReader } from "./stored-plan.js";
import { SessionSidebarSource } from "./session-sidebar-source.js";
import { ProcessScreen } from "./process-screen.js";
import { BackgroundCompletionCards, backgroundNoticeText } from "./background-notice.js";
import { rememberProcess } from "./process-title.js";
import { rememberComputerTargets } from "./computer-presentation.js";
import { processRow } from "./process-row.js";
import { followTheme } from "./theme-recolor.js";
import { composeFeedbackDraft } from "./feedback-draft.js";
import { expandFileMentions, expandFileMentionsWith, pdfMention } from "./file-mentions.js";
import { FileSuggestions } from "./file-suggestions.js";
import { SourceSuggestions } from "./source-suggestions.js";
import { readSourceBlocks, sourceBlocks } from "./mention-sources.js";
import { harnessMentions, harnessResourceReader, harnessResources } from "./harness-mentions.js";
import { loadModelPreferences, saveModelPreferences, withFavoriteToggled, withRecentModel, type ModelPreferences } from "../core/model-preferences.js";
import { needsSetup } from "./setup-state.js";
import { ModPaneScreen } from "./mod-pane-screen.js";
import type { TerminalScreen } from "./terminal-screen.js";
import { MEMORY_ACTIVITY_TOOLS, emptyMemoryActivity, recordMemoryActivity, memoryActivityTitle, type MemoryActivityCounts, COMPACT_ACTIVITY_TOOLS, extensionActivityTitle, isExplorationTool, toolActivityTitle, TEAM_ACTIVITY_TOOLS, teamActivityTitle, discoveryCorrection, discoveryActivityTitle, CODE_ACTIVITY_TOOLS, emptyCodeActivity, recordCodeActivity, codeActivityTitle, codeActivityLabel, type CodeActivityCounts } from "./tool-activity.js";
import { showMcpMenu } from "./mcp-menu.js";
import { interactiveTerminalEnv, setTerminalPromptHandler } from "../mcp/terminal-prompt.js";
import { showMcpImportMenu } from "./mcp-import-menu.js";
import { skillList } from "./capability-lists.js";
import * as readline from "node:readline";
import { spawn } from "node:child_process";
import { watch, existsSync, mkdirSync, readFileSync } from "node:fs";
import { stdin, stdout } from "node:process";
import { repoRoot, currentBranch } from "../gobidgroup/worktree.js";
import { runTurn, compactNow } from "../core/agent.js";
import { createUserInbox, pendingText, type UserInbox } from "../core/user-inbox.js";
import { formatShellMessage, isShellMessage, parseShellInput } from "../core/user-shell.js";
import { discoveryMissing, discoveryNotice } from "./discovery-notice.js";
import { contextPolicy } from "../core/context-policy.js";
import { contextSettingsSummary, parseAutoCompactArg, parseWindowArg, shortTokens } from "./context-commands.js";
import { operationRow as paintOperation, runShellLine, shellModeHint, shellPromptText } from "./shell-mode.js";
import { writeCollapsibleOutput } from "./collapsible-command.js";
import type { AgentEvent, CompactionReason, ContentPart, Provider, SpawnAgentSpec, SpawnKingdomOptions, ToolCallPart, Usage } from "../core/types.js";
import { paintFileLine } from "./diff-palette.js";
import { fileLabel } from "./file-label.js";
import { wrapPlain } from "./markdown.js";
import { IdleCacheCompaction } from "./idle-cache-compaction.js";
import { idleCompactionPolicy } from "./idle-compaction-policy.js";
import { SessionUsageState } from "./session-usage.js";
import { readSessionUsage } from "../core/session-usage.js";
import { sessionImagesDir } from "../core/session-temp.js";
import { resumeCacheWarning } from "./resume-cache-warning.js";
import { cachePrefixAudit, cacheMissCause } from "../core/cache-prefix-audit.js";
import { storageHealth } from "../core/storage-health.js";
import { storageWarning } from "./storage-warning.js";
import { ContextMeter } from "./context-meter.js";
import { composerUsageHint, buildUsageFooter } from "./usage-footer.js";
import { copyText, lastAssistantText } from "./clipboard-text.js";
import { askRefusalNote, REFUSE_WITH_NOTE, refusalOptions } from "./refusal-choice.js";
import { clipboardIsRemote } from "./terminal-clipboard.js";
import { requestedCode } from "./code-copy.js";
import { composerHints, HINT_MIN_ROWS } from "./composer-hints.js";
import { TurnSummary } from "./turn-summary.js";
import { renderAwayReport, type FinishedTurn } from "./away-recap.js";
import { OpenActivities } from "./live-activity.js";
import { isCommandPermission, permissionQuestion } from "./permission-question.js";
import type { Harness } from "../core/bootstrap.js";
import { sendWorker, stopWorker, deleteWorker, workerFooter, bindWorkerInbox, wakeWorker, bindChatControls } from "./session-controls.js";
import { withCommandFeedback, notifyStatus } from "./command-feedback.js";
import { loadModelsDev, cachedModelCatalog } from "../providers/models-dev.js";
import { modelEfforts, type ModelEffort } from "../providers/model-effort.js";
import { modelDetail } from "./model-details.js";
import { providerLabel } from "./provider-label.js";
import { applyModelChoice, pickEffort, preferredModelAccess } from "./model-selection.js";
import { PROVIDER_CATALOG } from "../providers/catalog.js";
import { cachedOpenRouterModels, fetchOpenRouterModels, openRouterDetail, type OpenRouterModel } from "../providers/openrouter.js";
import {
  providerRows,
  actionsFor,
  rowStatusLabel,
  providerKeyHint,
  saveProviderKey,
  saveProviderBaseUrl,
  removeProvider,
  type ProviderRow,
} from "./provider-menu.js";
import { validateApiKey, looksLikeApiKey, startOAuthFlow, buildAuthUrlForPort, callbackUrlForPort } from "../providers/openrouter-auth.js";
import type { OrchestratorEvent } from "../providers/oauth-orchestrator.js";
import { startCallbackServer } from "../providers/oauth-callback-server.js";
import { browserCommand, openUrl } from "../providers/open-browser.js";
import {
  frostPaint,
  makeTheme,
  renderAnswerRule, renderAssistantSegment,
  renderAssistantTurnEnd,
  renderAssistantTurnStart,
  renderInputPrompt,
  renderStartup,
  renderUserMessage,
  promptAttachmentRow,
  renderGobidGroupStatus,
  renderGobidGroupNotice,
  renderCastleBorn,
  fileLink,
  type TuiTheme,
  type StartupMeta,
} from "./branding.js";
import { renderGobidGroupTerminalLogo } from "./logo.js";
import { firstRun } from "./first-run.js";
import { getLanguage, tr } from "./i18n.js";
import { runtimeError, isUserInterruption } from "./runtime-error.js";
import { LANGUAGES, normalizePreference, type LanguagePreference } from "./locales.js";
import { languagePreference, saveLanguagePreference } from "./language-preference.js";
import { leggiOnboarding } from "./onboarding.js";
import { animatedWelcome } from "./animated-welcome.js";
import { buildTerminalHeader, permissionModeLabel } from "./status-line.js";
import { buildTerminalStartup, buildStartupRuntime } from "./startup.js";
import { loadStatusExt, statusLineFiles, type StatusExt } from "./status-line-loader.js";
import { createCostTracker } from "./cost-binding.js";
import { formatCost, formatTokenCount, promptTokens, type CostTracker } from "./cost-tracker.js";
import { BottomInput } from "./bottom-input.js";
import { replaySession, resumeReplay, sessionConversation } from "./session-replay.js";
export { resumeReplay } from "./session-replay.js";
import type { QueuedPrompt } from "./prompt-queue.js";
import { PromptQueueFile, recoverableQueue } from "./prompt-queue-store.js";
import { restoreQueuedInput } from "./restore-queued-input.js";
import { ReviewStore } from "./review-store.js";
import { ReviewScreen, reviewText } from "./review-screen.js";
import { fitLine, oneLine, plainText, terminalWidth, truncateCells, wrapText, padRight } from "./terminal-text.js";
import { userQuestionOutput, livePreview, liveResultSummary, isRunningBackgroundOutput } from "./live-output.js";
import { userAnswerHref, userAnswerRows, userAnswerText, userQuestionRows } from "./user-answer-card.js";
import { programCode, programLabel, programTitle } from "./program-presentation.js";
import { COMPACT_WAVE_WIDTH, WAVE_WIDTH, statusWave, stepTrack } from "./status-wave.js";
import { applyTaskMark, pauseChapter, plannedTasks, resumeChapter, taskMarks, type Chapters } from "./task-chapters.js";
import { chapterInk, taskSteps } from "./chapter-ink.js";
import { fileChangeDiff, fileChangeRows } from "./file-change-rows.js";
import { PET_TICK_MS } from "./pet-landscape.js";
import { themeLandscapePalette, welcomePalette } from "./theme-landscape.js";
import { chatButtonPalette } from "./link-button.js";
import { moreLinesLabel } from "./details-label.js";
import { skyWelcome } from "./sky-welcome.js";
import { skySidebarRows, skySidebarTheme } from "./sky-sidebar.js";
import { backgroundNote, backgroundRows, backgroundTaskId, commandDescription, commandSource, commandPreview, commandHeader, commandOutput, commandResultState, highlightCommand } from "./command-transcript.js";
import { mcpName, mcpHeader, mcpPreview, mcpOutput, showMcpProgress } from "./mcp-transcript.js";
import { loadedSkill, skillHeader, skillPreview } from "./skill-transcript.js";
import { renderSelector, selectOption, type SelectOption } from "./selector.js";
import { renderQuestion } from "./question.js";
export { filterOptions, pickerPageSize } from "./selector.js";
import { ImageRegistry, detectImageSource, imageTokenSpanAt } from "./image-attachments.js";
import {
  PasteRegistry,
  pasteTokenSpanAt,
  shouldCollapsePaste,
} from "./paste-collapse.js";
import { queryTerminal } from "./term-bg.js";
import { takeInstantFrame } from "./instant-frame.js";
import { runFastCommand } from "./fast-command.js";
import { notificationModal, runNotificationCommand } from "./notification-command.js";
import { bindDesktopNotifications } from "./desktop-notifications-binding.js";
import { DesktopNotifier } from "../notifications/desktop.js";
import { advisorTranscriptLine, runAdvisorCommand } from "./advisor-command.js";
import { fallbackNotice, noFallbackChoice, runFallbackCommand } from "./fallback-command.js";
import { fullModelName } from "../core/model-fallback.js";
import { ADVISOR_PROVIDERS, advisorDisabled } from "../providers/advisor.js";
import { runKingdomWarm, warmConcurrency, decomposeKingdom, collectConflicts, formatConflictList, type CastleSpec, type VassalReport } from "../gobidgroup/kingdom.js";
import { worktreeMode } from "../gobidgroup/worktree.js";
import { watchWorkspaceInbox } from "../core/workspace-sessions.js";
import { kingdomLive } from "../gobidgroup/kingdom-live.js";
import { kingdomBus } from "../gobidgroup/kingdom-bus.js";
import { endOfWorkNotices } from "./end-of-work-notices.js";
import { selfImproveEnabled } from "../gobidgroup/self-improve.js";
import { RoomMemory } from "../gobidgroup/room-memory.js";
import { renderArchitectureMap, scanArchitectureMap } from "../gobidgroup/architecture-map.js";
import { isAbsolute, resolve } from "node:path";
import {
  defaultThemeName,
  findTheme,
  GOBIDGROUP_DARK,
  loadThemes,
  tokenAnsi,
  parseThemeFile,
  type ThemeMode,
  type ThemeSpec,
} from "./theme.js";
import {
  findTemplate,
  loadTemplates,
  renderTemplate,
  type PromptTemplate,
} from "../prompts/templates.js";
import { findSkill, renderSkillInvocation } from "../skills/skills.js";
import { loginRows, loginStatusLabel, type LoginRow } from "./login-menu.js";
import { GobidGroupRuntime, validateKingdom, type GobidGroupState } from "../gobidgroup/runtime.js";
import { GobidGroupPlanStore } from "../gobidgroup/plan-store.js";
import { failedMcpServers, mcpStartupNotice, MCP_STARTUP_NOTICE_MS } from "./mcp-startup-notice.js";
import { pendingUpdateNotice } from "./talos-update.js";
import { UPDATE_REMINDER_MS, UpdateReminderSlot } from "./update-reminder.js";
import { Session, listSessions, sessionFilePath, type SessionSummary } from "../core/session.js";
import { forkSession } from "../core/session-fork.js";
import { sessionTitle } from "../core/session-title.js";
import { nameSession } from "../core/session-naming.js";
import { modelVisibility } from "../core/hidden-models.js";
import { runModelSetting, type ModelSettingChoice } from "./model-settings-command.js";
import { ToolRegistry } from "../tools/registry.js";
import { saveGlobalSettings } from "../core/settings.js";
import { findPromptMemories, promptMemoryIndex } from "../core/prompt-memories.js";
import { schedulePromptMemoryPrewarm } from "../core/prompt-memory-prewarm.js";
import { bypassAccepts, guardPermissionMode, PERMISSION_MODES } from "../core/permission-policy.js";
import { canonicalProviderId } from "../providers/canonical-provider.js";
import { switchEnabled, VIM_KEYS } from "../core/saved-switch.js";
import { parseSendKey, savedSendKey, SEND_KEYS, type SendKey } from "../core/send-key.js";
import { managedPolicy, permittedModel, permittedModes } from "../core/managed-policy.js";
import { trackSessionUsage } from "../core/session-usage.js";
import { askSideQuestion } from "../core/side-question.js";
import { doctorLines, runConfigDoctor as runConfigDoctor } from "../core/config-doctor.js";
import { hiddenProblems } from "../core/doctor-problems.js";
import { usageWarnings } from "../core/usage-warnings.js";
import { readHooks } from "../hooks/store.js";
import { autoApproves, nextPermMode, permModeLabel, type PermMode } from "./perm-mode.js";
import { backgroundManager, parseBackgroundDuration } from "../core/background.js";
import { BUILTIN_COMMANDS, visibleBuiltinNames, commandsByCategory, suggestCommands, slashCommandSuggestions } from "./commands.js";
import { TASK_STATUS_LABELS, taskActivityLabel } from "./task-labels.js";
import { liveCommandAllowed } from "./live-command.js";
import { paintToolName, pulseDot } from "./tool-style.js";
import { ArgumentSuggestions } from "./argument-suggestions.js";
import { changeMotion, changeScreenReader } from "./interface-settings.js";
import { motionClock, motionStep, setReducedMotion, startReducedMotion } from "./reduced-motion.js";
import type { LinearDialog } from "./linear-select.js";
import { LinearWriter, screenReaderControl, screenReaderWelcome } from "./screen-reader.js";
import { argumentSources } from "./argument-sources.js";
import { applyEffort, cycleEffort } from "./effort-cycle.js";
import { issueText, withKeys } from "./key-bindings.js";
import { ShellSuggestions } from "./shell-suggestions.js";
import { messageLabel, useUiPreferences } from "./ui-preferences.js";
import { AUTOMATIC_THEMES, automaticThemeName } from "./startup-theme.js";
import { ThemeFollow } from "./theme-follow.js";
import { automaticThemeSettings, isPreference, preferenceSettings } from "./preference-settings.js";
import { runKeysCommand, startupKeyBindings } from "./keys-command.js";
import { paletteOptions, paletteShortcut, type ShortcutKey } from "./palette-actions.js";
import { toolArg, toolLabel } from "./tool-presentation.js";
import { readableFailure } from "./readable-tool-presentation.js";
import { operationFailed, operationRows } from "./operation-rows.js";
import { toolHeadline } from "./tool-result-summary.js";
import { peerMessageCard } from "./peer-message-card.js";
import { redactSecrets } from "../core/secrets.js";
import { TeamLiveCard } from "./team-live.js";
import { teamMessagesOf, teamSlugs, teamToolSummary } from "./team-tool-presentation.js";
import { seenTeamMessages, writeTeamMessage } from "./team-message-rows.js";
import { teamChanges } from "../gobidgroup/team-session.js";
import { resolveKingdomBus } from "../gobidgroup/kingdom-channel.js";
import { listVibeModes, parseVibeMode } from "../core/vibe-modes.js";
import {
  contextProjectKey,
  loadContextFrame,
  resetContextFrame,
  updateContextPins,
} from "../gobidgroup/context-fabric.js";
import { fermaRemoto, sessioneRemota } from "../remote/index.js";
import { startTerminalReports, type TerminalReports } from "./terminal-reports.js";
import { resumeToken } from "../core/resume-token.js";
import type { ResumeLaunch } from "../core/program-resume.js";

interface ReplDeps {
  readonly switchWorkspace?: (path: string, ctl: InputControl, signal: AbortSignal) => Promise<void>;
  readonly moveChat?: (name: string, ctl: InputControl, signal: AbortSignal) => Promise<void>;
  readonly splitChats?: (argument: string) => Promise<void>;
  readonly harness: Harness;
  readonly chat?: ChatCommandContext;
  readonly resumePicker?: boolean;
  readonly recoverQueue?: boolean;
  readonly launch?: ResumeLaunch;
  readonly draft?: string;
}

interface ThemeControl {
  readonly available: readonly ThemeSpec[];
  activeName(): string;
  spec(): ThemeSpec | undefined;
  autoSpec(): ThemeSpec | undefined;
  apply(name: string, persist?: boolean): boolean;
}

interface ModelChoice {
  readonly providerId: string;
  readonly modelId: string;
  readonly fullModel: string;
}

interface SlashModelInput {
  readonly mcpPrompt?: McpPromptRequest;
  readonly inspection?: { readonly context: string };
  readonly skill?: { readonly originalPrompt?: string; readonly definition: import("../skills/skills.js").Skill; readonly args: string; readonly origin: "user" };
  readonly input: string;
  readonly gobidgroup?: boolean;
}


function mcpPromptCommands(harness: Harness) { return [...harness.mcp?.prompts?.() ?? [], ...harness.plugins?.mcp?.prompts?.() ?? []]; }

function allCommandNames(harness: Harness, templates: readonly PromptTemplate[]): readonly string[] {
  return [
    ...visibleBuiltinNames(),
    ...[...harness.host.commands.keys()],
    ...mcpPromptCommands(harness).map(promptCommandName),
    ...templates.map((t) => t.name),
    ...harness.skills.filter(s => s.userInvocable !== false).flatMap(s => [s.name, `skill:${s.name}`]),
  ];
}

export interface InputControl {
  readonly linear?: LinearDialog;
  readonly handlesInterruptionNotice?: boolean;
  registerPromptEcho?(start: number, end: number, signal: AbortSignal): void;
  showBackgroundCompletion?(id:string):boolean;
  setBackgroundRead?(callId: string, id: string): void;
  clearBackgroundRead?(callId: string): void;
  registerCommandBackground?(callId: string, end: number, command: string): void;
  appendCommandOutput?(callId: string, chunk: string): void;
  setLiveRows?(key: string, index: number, rows: (columns: number) => readonly string[]): void;
  clearLiveRows?(key: string): void;
  clearCommandBackground?(callId: string): void;
  markResponseStarted?(): void;
  cyclePermissionMode?(): void;
  draftActivity?(): import("./permission-hold.js").DraftActivity;
  pressShortcut?(key: ShortcutKey): void;
  openDrafts?(): Promise<void>;
  redraw?(): void;
  writeConversation?(text: string): void;
  clearConversation?(): void;
  setPromptSuggestion?(prompt: string | null): void;
  readPromptBox?(): { readonly text: string; readonly cursor: number };
  fillPromptBox?(text: string, mode: "replace" | "append" | "insert"): unknown;
  replayConversation?(renderer: (columns: number) => string): void;
  readonly userInbox?: UserInbox;
  showQueue?(): void;
  queueQuestion?(title: string, options?: readonly string[], signal?: AbortSignal, multiple?: boolean): Promise<string | null>;
  submitExternal?(line: string, immediate?: boolean): boolean;
  restoreQueue?(): void;
  acceptQueuedMessage?(id: string): string | undefined;
  pauseQueuedMessages?(): void;
  turnFinished?(turn: FinishedTurn): void;
  readonly review?: ReviewStore;
  conversationWidth?(): number;
  transcriptWidth?(): number;
  transcriptPosition?(): number;
  updateTaskChapters?(change: (chapters: Chapters) => Chapters): void;
  setTurnActive?(active: boolean): void;
  quietDiscovery?(): boolean;
  showReview?(section?: string): void;
  showPlan?(): void;
  showScreen?(screen: TerminalScreen): void;
  dismissScreen?(screen: TerminalScreen): void;
  showAgents?(): void;
  pause(): void;
  resume(): void;
  write(text: string): void;
  replaceTail?(lines: readonly string[], count: number): void;
  refresh?(): void;
  setStatus(label: string | null): void;
  readonly busyCommands?: boolean;
  setCompacting?(active: boolean, reason?: CompactionReason): void;
  showSessionNaming?(title: string): void;
  setSessionNaming?(phase: "start" | "end", title: string): void;
  setStatusTool?(name: string | null): void;
  setRoomStatus?(label: string | null, state?: "running" | "done" | "failed", durationMs?: number): void;
  setVoiceCapture?(active: boolean, key?: string, insert?: boolean): void;
  setLogLine?(index: number, text: string): void;
  getLogLine?(index: number): string | undefined;
  registerToolRegion?(start: number, end: number, callId: string): void;
  setTokens(newInput: number, cache: number, outTok: number): void;
  setGenerationProgress?(progress: GenerationProgress | null): void;
  setStreamingPreview?(rows: readonly string[] | null): void;
  batchTranscript?(update:()=>void):void;
  setOverlay(lines: string[] | null): void;
  promptInput(label: string, options?: PanelInputOptions): Promise<string | null>;
  searchableLines?(): readonly import("./native-scrollback.js").ScrollbackLine[];
  showLineInChat?(id: number): boolean;
  readonly screenKey?: object;
  composerText?(): string | undefined;
  replaceComposer?(text: string): boolean;
  setVimKeys?(enabled: boolean): void;
  setSendKey?(key: SendKey): void;
  applyPreferences?(): void;
  logLength(): number;
  fold(start: number, end: number, summary: string): number;
  openFold(start: number, summary: string): number;
  updateFoldSummary(id: number, summary: string): void;
  updateFold(id: number, end: number, summary: string): void;
  closeFold(id: number, summary?: string): void;
  expandFold(id?: number): boolean;
  expandAllFolds(): number;
  removeFold(id: number): boolean;
  setKingdomVassals(data: ReadonlyArray<{ slug: string; lines: readonly string[] }> | null): void;
  setKingdomBoard(lines: readonly string[] | null): void;
  hasKingdomBoard(): boolean;
}

type ReadlineLineResult = "quit" | void;

export interface SerialReadlineQueueOptions {
  readonly processLine: (raw: string, signal: AbortSignal) => Promise<ReadlineLineResult>;
  readonly prompt: () => void;
  readonly requestClose: () => void;
  readonly onError?: (error: unknown) => void;
  readonly installAbort?: (abort: () => void) => (() => void);
  readonly deliverToActive?: (raw: string) => boolean;
}

export interface SerialReadlineQueue {
  enqueue(raw: string): Promise<void>;
  close(): void;
  idle(): Promise<void>;
}

let activeTurnInbox: UserInbox | null = null;

export function beginActiveTurnInbox(): UserInbox {
  activeTurnInbox = createUserInbox();
  return activeTurnInbox;
}

export function endActiveTurnInbox(): void {
  activeTurnInbox = null;
}

export function deliverToActiveTurn(raw: string, parts?: readonly ContentPart[]): boolean {
  const text = String(raw ?? "").trim();
  if (!activeTurnInbox || !text || text.startsWith("/") || parseShellInput(String(raw ?? ""))) return false;
  activeTurnInbox.push(parts ?? text);
  return true;
}

export function createSerialReadlineQueue(options: SerialReadlineQueueOptions): SerialReadlineQueue {
  let tail: Promise<void> = Promise.resolve();
  let stopped = false;
  let active: AbortController | null = null;

  const report = (error: unknown): void => {
    try {
      options.onError?.(error);
    } catch {
    }
  };

  const runOne = async (raw: string): Promise<void> => {
    if (stopped) return;

    const controller = new AbortController();
    active = controller;
    let removeAbort: (() => void) | undefined;
    let result: ReadlineLineResult = undefined;

    try {
      try {
        removeAbort = options.installAbort?.(() => controller.abort());
      } catch (error) {
        report(error);
      }

      try {
        result = await options.processLine(raw, controller.signal);
      } catch (error) {
        if (!stopped && !controller.signal.aborted) report(error);
      }
    } finally {
      try {
        removeAbort?.();
      } catch (error) {
        report(error);
      }
      if (active === controller) active = null;
    }

    if (stopped) return;
    if (result === "quit") {
      stopped = true;
      try {
        options.requestClose();
      } catch (error) {
        report(error);
      }
      return;
    }

    try {
      options.prompt();
    } catch (error) {
      report(error);
    }
  };

  return {
    enqueue(raw: string): Promise<void> {
      if (stopped) return tail;
      if (active && options.deliverToActive?.(raw)) return tail;
      const scheduled = tail.then(() => runOne(raw));
      tail = scheduled.catch((error) => report(error));
      return tail;
    },
    close(): void {
      if (stopped) return;
      stopped = true;
      active?.abort();
    },
    idle(): Promise<void> {
      return tail;
    },
  };
}

export async function startRepl(deps: ReplDeps): Promise<Harness | void> {
  let nextWorkspace: Harness | undefined, workspaceShutdown: Promise<unknown> | undefined;
  const workspaceCleanup: (() => void)[] = [];
  if (deps.recoverQueue && !deps.harness.session.head) {
    const recovered = recoverableQueue(deps.harness.config.sessionDir);
    if (recovered) deps.harness.loadSession(recovered);
  }
  const { harness } = deps;
  const env = harness.env;

  let commandNames: readonly string[] = [];

  let commit: (text: string) => void = (t) => stdout.write(t);
  let peerWatch: import("../core/workspace-sessions.js").WorkspaceInboxWatch | undefined;

  harness.host.bind({
    mode: "tui",
    ui: {
      confirm: async () => false,
      select: async () => null,
      input: async () => null,
      notify: (m, t) => commit(`\n  ${t === "error" ? "✗" : t === "warn" ? "!" : "·"} ${m}\n`),
      setStatus: () => {},
      setWidget: () => {},
    },
  });
  await bindDesktopNotifications(harness, harness.env);
  await harness.host.emit("session_start", { reason: "startup" });

  const store = loadThemes(harness.config.cwd, env, harness.projectTrusted, harness.packages.themeDirs);
  let autoTheme = !harness.config.ui.theme || harness.config.ui.theme === "auto";
  let detectedMode: ThemeMode | null = null;
  const autoThemeName = (): string => automaticThemeName(detectedMode, env, store.themes, harness.config.ui);
  let activeName = autoTheme ? autoThemeName() : harness.config.ui.theme;
  let activeSpec = findTheme(store.themes, activeName) ?? findTheme(store.themes, defaultThemeName(env));
  let theme = makeTheme(harness.config.ui, activeSpec);
  const liveTheme = followTheme(() => theme);
  const memorySource = themedMemorySource(harness.config.memoryDir, () => theme);
  const memoryDetails = memoryDetailsOf(memorySource);

  const taskColumnFill = (): string | undefined => {
    const spec = themeCtl.spec();
    return spec ? tokenAnsi(spec, "rowBg", true) : undefined;
  };
  const taskColumnRule = (): string | undefined => {
    const spec = themeCtl.spec();
    return spec ? columnRuleAnsi(spec) : undefined;
  };
  const themeCtl: ThemeControl = {
    available: store.themes,
    activeName: () => autoTheme ? "auto" : activeName,
    spec: () => activeSpec,
    autoSpec: () => findTheme(store.themes, autoThemeName()),
    apply: (name, persist = true) => {
      const auto = name === "auto";
      const resolved = auto ? autoThemeName() : name;
      const spec = findTheme(store.themes, resolved);
      if (!spec) return false;
      activeName = resolved;
      activeSpec = spec;
      autoTheme = auto;
      theme = makeTheme(harness.config.ui, spec);
      if (persist) saveGlobalSettings(env, { ui: { theme: name } });
      return true;
    },
  };

  harness.host.configuration.register({ key: "theme", label: tr("Tema", "Theme"), kind: "choice", provider: { plugin: "engine", tier: "core" },
    options: () => ["auto", ...themeCtl.available.map(theme => theme.name)], read: () => themeCtl.activeName(), write: (value, signal) => {
      signal.throwIfAborted();
      if (globalConfigPath(env) && !saveGlobalSettings(env, { ui: { theme: String(value) } })) throw new Error(tr("Tema non salvato", "Theme not saved"));
      if (!themeCtl.apply(String(value), false)) throw new Error(tr("Tema non disponibile", "Theme not available"));
      harness.config = { ...harness.config, ui: { ...harness.config.ui, theme: String(value) } };
    } });

  for (const [key, mode] of [["themeLight", "light"], ["themeDark", "dark"]] as const) harness.host.configuration.register({ key, label: key, kind: "choice", provider: { plugin: "engine", tier: "core" },
    options: () => themeCtl.available.filter(spec => spec.mode === mode).map(spec => spec.name), read: () => harness.config.ui[key] ?? AUTOMATIC_THEMES[mode], write: (value, signal) => {
      signal.throwIfAborted();
      const name = String(value);
      if (!findTheme(store.themes, name)) throw new Error(tr("Tema non disponibile", "Theme not available"));
      if (globalConfigPath(env) && !saveGlobalSettings(env, { ui: { [key]: name } })) throw new Error(tr("Tema non salvato", "Theme not saved"));
      harness.config = { ...harness.config, ui: { ...harness.config.ui, [key]: name } };
      if (autoTheme) themeCtl.apply("auto", false);
    } });

  for (const [name, path] of Object.entries(store.paths)) {
    try {
      const watcher = watch(path, { persistent: false }, () => {
        const fresh = parseThemeFile(path);
        if (fresh && name === activeName) {
          activeSpec = fresh;
          theme = makeTheme(harness.config.ui, fresh);
        }
      });
      workspaceCleanup.push(() => watcher.close());
    } catch {
    }
  }

  if (stdout.isTTY) {
    const onThemeResize = () => {
      if (!autoTheme) return;
      const want = autoThemeName();
      if (want === activeName) return;
      const spec = findTheme(store.themes, want);
      if (spec) {
        activeName = want;
        activeSpec = spec;
        theme = makeTheme(harness.config.ui, spec);
      }
    };
    stdout.on("resize", onThemeResize); workspaceCleanup.push(() => stdout.off("resize", onThemeResize));
  }

  const extraTemplatePaths = [
    ...(env["TALOS_PROMPT_TEMPLATES"] ?? "").split(",").map((p) => p.trim()).filter(Boolean),
    ...harness.packages.prompts,
  ];
  const templates = loadTemplates(harness.config.cwd, extraTemplatePaths, harness.projectTrusted);
  const bindCommandCatalog = (target: Harness): void => target.host.bind({ commandCatalog: () => allCommandNames(target, templates).filter(name => !target.host.commands.has(name)).map(name => {
    const builtin = BUILTIN_COMMANDS.find(command => command.name === name || command.aliases?.includes(name));
    const skill = target.skills.find(skill => skill.name === name || `skill:${skill.name}` === name);
    const template = templates.find(template => template.name === name);
    return { name, description: builtin?.desc ?? skill?.description ?? template?.description ?? "", source: builtin ? "builtin" : skill ? "skill" : template ? "prompt" : "mcp",
      ...(builtin?.hint ? { argumentHint: builtin.hint } : {}) };
  }) });
  bindCommandCatalog(harness);
  let commandDescriptions: ReadonlyMap<string, string> | undefined, describedRevision = "", describingCommands = false;
  const commandDescriptionsLifetime = new AbortController();
  const gobidgroup = new GobidGroupRuntime(harness.config.cwd, "sticky");
  commandNames = allCommandNames(harness, templates);

  const getPermMode = (): PermMode => harness.config.permMode;

  const terminalColumns = () => stdout.columns || 100;

  const costTracker: CostTracker = createCostTracker(env);
  const stats = new SessionUsageState(costTracker);
  stats.restore(harness.config.sessionDir, harness.session.id, harness.session.tree().find(n => n.message.role === "assistant")?.ts);
  const review = new ReviewStore();
  review.sessions.priceWith(costTracker.price);
  review.sessions.conversations.configure((control, width, now) => makeSink(theme, () => width,
    harness.config.cwd, env, control, undefined, "session", name => harness.host.toolOwner(name), harness.config.memoryDir, now), () => theme);
  review.reset(sessionConversation(harness.session));
  review.sessions.restoreMain(readSessionUsage(harness.config.sessionDir, harness.session.id));
  const reviewContext = () => {
    const cost = costTracker.snapshot(harness.config.model);
    const tasks = gobidgroup.state().kingdom.castles.flatMap(c => c.tasks);
    return {
      cwd: harness.config.cwd, model: harness.config.model,
      permissions: permModeLabel(getPermMode()), sessionId: harness.session.id,
      usage: tr("Sessione · {p0}{p1} token · input {p2} · output {p3}", "Session · {p0}{p1} tokens · input {p2} · output {p3}", { p0: (stats.incomplete || stats.missing ? "almeno " : ""), p1: formatTokenCount(cost.totalProviderTokens), p2: formatTokenCount(cost.totalPromptTokens), p3: formatTokenCount(cost.totalOutputTokens) }) +
        (cost.anyPriced ? ` · ${formatCost(cost.totalCost)}` : ""),
      context: `~${formatTokenCount(stimaSessione().tokens)} ${tr("token stimati localmente · /context per i dettagli", "locally estimated tokens · /context for details")}`,
      plan: tasks.length ? tr("{p0}/{p1} attività completate · /piano per il dettaglio", "{p0}/{p1} tasks completed · /plan for details", { p0: tasks.filter(t => t.status === "completed").length, p1: tasks.length }) : undefined,
    };
  };

  const stimaSessione = () => {
    const reading = stats.context.read(harness);
    return { ...reading, nodi: reading.nodes };
  };

  const uiMeta = (status: string) => {
    const current = harness.providers.resolve(harness.config.model);
    const stima = stimaSessione();
    const cacheHitRate = current ? stats.cacheHitRate(current.provider.id, current.modelId) : undefined;
    const audit = cachePrefixAudit.last(harness.config.sessionDir + "\n" + harness.session.id);
    const missCause = audit ? cacheMissCause(audit, undefined, getLanguage() !== "it") ?? "" : "";
    return {
      provider: current ? providerLabel(current.provider) : tr("non configurato", "not configured"),
      sessionId: harness.session.id,
      sessionNodes: stima.nodi,
      headId: harness.session.head,
      status,
      contextTokens: stima.tokens,
      contextWindow: stima.window,
      contextArchive: stima.archived,
      contextAutoCompactAt: stima.autoCompactAt,
      cacheHitRate,
      ...(missCause ? { cacheMissCause: missCause } : {}),
    };
  };

  const argHintFor = (name: string): string => {
    const b = BUILTIN_COMMANDS.find((c) => c.name === name);
    if (b) return b.hint;
    const t = templates.find((tp) => tp.name === name);
    if (t) return t.argumentHint;
    if (name.startsWith("skill:")) return "[argomenti]";
    return "";
  };

  const slashHint = (line: string): string => {
    if (!line.startsWith("/")) return "";
    if (line.includes(" ")) {
      const name = line.slice(1, line.indexOf(" "));
      const typed = line.slice(line.indexOf(" ") + 1);
      const ah = argHintFor(name);
      return ah && !typed.trim() ? theme.dim(`  ${ah}`) : "";
    }
    const frag = line.slice(1).toLowerCase();
    const matches = allCommandNames(harness, templates).filter((n) => n.toLowerCase().startsWith(frag));
    if (!matches.length) return "";
    const exact = matches.find((m) => `/${m}` === line);
    if (exact) {
      const ah = argHintFor(exact);
      const others = matches.filter((m) => `/${m}` !== line).slice(0, 6).map((m) => `/${m}`);
      const parts = [ah ? `  ${ah}` : "", others.length ? `   ${others.join("  ")}` : ""].filter(Boolean).join("");
      return parts ? theme.dim(parts) : "";
    }
    return theme.dim("   " + matches.slice(0, 8).map((m) => `/${m}`).join("  ") + "  · Tab");
  };

  const completion = (line: string): string | null => {
    if (!line.startsWith("/") || line.includes(" ")) return null;
    const frag = line.slice(1).toLowerCase();
    const matches = allCommandNames(harness, templates).filter((c) => c.toLowerCase().startsWith(frag));
    const best = matches[0];
    if (!best) return null;
    const full = `/${best}`;
    return full.toLowerCase() === line.toLowerCase() ? null : full;
  };

  const startupMeta = (): StartupMeta => {
    const resolved = harness.providers.resolve(harness.config.model);
    return {
      provider: resolved ? providerLabel(resolved.provider) : tr("non configurato", "not configured"),
      sessionId: harness.session.id,
      sessionNodes: harness.session.tree().length,
      headId: harness.session.head,
    };
  };

  const startupBanner = (): string =>
    renderStartup(harness.config, startupMeta(), { columns: terminalColumns(), compact: true }, activeSpec);

  const ingressoPrimaDellaTui = (): Promise<void> => firstRun(env);

  const imageRegistry = new ImageRegistry({ saveDir: () => sessionImagesDir(env, harness.config.sessionDir, harness.session.id) });
  const pasteRegistry = new PasteRegistry();
  const mentionSources = harnessMentions(harness);
  const expandForModel = (text: string): string =>
    expandFileMentions(pasteRegistry.expandMarked(imageRegistry.withPaths(text)), harness.config.cwd, harness.fsRoots) + sourceBlocks(text, mentionSources);

  const resetSessionUi = (ctl: InputControl): void => {
    kingdomLive.clearAll();
    ctl.clearConversation?.();
    review.reset(sessionConversation(harness.session));
    review.sessions.restoreMain(readSessionUsage(harness.config.sessionDir, harness.session.id));
    imageRegistry.clear();
    pasteRegistry.reset();
    ctl.restoreQueue?.();
    stats.restore(harness.config.sessionDir, harness.session.id, harness.session.tree().find(n => n.message.role === "assistant")?.ts);
    for (const channel of collapsibleChannels.values()) ctl.removeFold(channel.foldId);
    collapsibleChannels.clear();
    ctl.setKingdomBoard(null);
    ctl.setKingdomVassals(null);
    ctl.setTokens(0, 0, 0);
    ctl.refresh?.();
  };

  const onPasteInput = (text: string): string | null => {
    const src = detectImageSource(text, harness.config.cwd);
    if (src) return imageRegistry.add(src).ref;
    const pdf = pdfMention(text, harness.config.cwd);
    if (pdf) return pdf;
    if (!shouldCollapsePaste(text)) { pasteRegistry.noteShort(text); return null; }
    return pasteRegistry.add(text).ref;
  };

  const onCaptureImage = async (ctl: InputControl): Promise<string | null> => {
    const res = await (await loadClipboardImage()).readClipboardImage();
    if (!res.ok) {
      if (res.reason !== "empty") {
        notifyStatus(ctl, theme.yellow(`\n  clipboard: ${res.detail}\n`));
      } else {
        notifyStatus(ctl, theme.dim(`\n  clipboard: ${res.detail}\n`));
      }
      return null;
    }
    const att = imageRegistry.addData(res.bytes, res.mime, "clipboard");
    return att.ref;
  };

  const attachImage = async (line: string, ctl: InputControl): Promise<boolean> => {
    const imgCmd = /^\/img(?:\s+(.+))?$/i.exec(line);
    if (!imgCmd) return false;
    const arg = (imgCmd[1] ?? "").trim();
    if (!arg) {
      const ref = await onCaptureImage(ctl);
      if (ref) notifyStatus(ctl, theme.accent(`\n  + ${ref}`) + theme.dim(` ${tr("· scrivilo nel messaggio per usarlo", "· mention it in your message to use it")}\n`));
      return true;
    }
    const src = detectImageSource(arg, harness.config.cwd);
    if (!src) {
      notifyStatus(ctl, theme.yellow(`\n  ${tr("Non è un'immagine: {p0}", "Not an image: {p0}", { p0: truncateCells(arg, 60) })}\n`) +
        theme.dim(`  ${tr("Indica il percorso di un'immagine esistente (png, jpg, gif, webp o bmp).", "Give the path of an existing image (png, jpg, gif, webp or bmp).")}\n`));
      return true;
    }
    const att = imageRegistry.add(src);
    notifyStatus(ctl, theme.accent(`\n  + ${att.ref}`) + theme.dim(` ${tr("· {p0} · scrivilo nel messaggio per usarlo", "· {p0} · mention it in your message to use it", { p0: att.label })}\n`));
    return true;
  };

  const processLine = async (raw: string, ctl: InputControl, signal: AbortSignal, fromQueue = false, queued?: QueuedPrompt): Promise<"quit" | void> => {
    const line = raw.trim();
    if (!line) return;
    try {
      if (line === RUNTIME_EVENT_WAKE) {
        if (runtimeEvents.has(harness.session.id)||harness.workspaceSession?.pending(1).length) await drive(deps, RUNTIME_EVENT_WAKE, ctl, liveTheme, terminalColumns, stats, signal, getPermMode);
        return;
      }
      const shell = parseShellInput(raw);
      if (shell) {
        if (!shell.command) return;
        const result = await runShellLine({ shell, ctl, theme, columns: terminalColumns, session: harness.session,
          config: harness.config, env: harness.env, signal });
        if (result && !shell.silent && !result.aborted && !result.backgrounded && !signal.aborted) {
          await drive(deps, formatShellMessage(result, { ...harness.config, sessionId: harness.session.id, env: harness.env }), ctl, liveTheme,
            terminalColumns, stats, signal, getPermMode, undefined, line);
        }
        return;
      }
      if (!line.startsWith("/")) {
        const userSession=harness.session.id;
        const userDrawing=new ModChatRender({registry:harness.tools.middleware,signal,context:()=>harness.host.currentContext().createToolContext?.(signal),
          theme:()=>theme,columns:()=>ctl.conversationWidth?.()??terminalColumns(),alive:()=>harness.session.id===userSession,
          write:({event,display})=>{if(event.type==='user_message'){const start=ctl.logLength();ctl.write(display!==undefined?(display?display+'\n':''):renderUserMessage(event.text,theme,ctl.conversationWidth?.()??terminalColumns(),messageLabel(Date.now(),fromQueue?tr("Coda","Queued"):undefined)));ctl.registerPromptEcho?.(start,ctl.logLength(),signal);}}});
        userDrawing.push({type:'user_message',id:randomUUID(),text:line,at:Date.now()});await userDrawing.finish();
        if(signal.aborted||harness.session.id!==userSession)return;
        const imageParts = queued ? queued.parts.filter(part => part.type === "image") : imageRegistry.imagePartsFor(line);
        const prepared = gobidgroup.prepareUserInput(queued ? pendingText(queued) : await expandFileMentionsWith(pasteRegistry.expandMarked(imageRegistry.withPaths(line)),
          harness.config.cwd, harness.fsRoots, modMentionGate(harness.tools.middleware, signal)) + await readSourceBlocks(line, mentionSources, harnessResourceReader(harness, signal)));
        if (signal.aborted) return;
        await drive(deps, prepared.input, ctl, liveTheme, terminalColumns, stats, signal, getPermMode, prepared.active ? gobidgroup : undefined, line, imageParts);
        return;
      }
      const reviewCommand = /^\/(?:review|revisione)(?:\s+(.*))?$/i.exec(line);
      if (reviewCommand) {
        const section = (reviewCommand[1] ?? "").trim();
        if (ctl.showReview) ctl.showReview(section);
        else ctl.write(reviewText(review, reviewContext(), theme, terminalColumns(), section));
        return;
      }
      if (/^\/(?:agents|agenti)\s*$/i.test(line)) {
        ctl.showAgents?.();
        return;
      }
      if (await attachImage(line, ctl)) return;
      const handled = await handleSlash(
        line === "/" ? "/commands" : line,
        deps, ctl, theme, terminalColumns, themeCtl, templates, gobidgroup, stats, signal,
        () => resetSessionUi(ctl),
      );
      if (handled === "quit") return "quit";
      if (handled !== null) {
        await drive(deps, handled.input, ctl, liveTheme, terminalColumns, stats, signal, getPermMode, handled.gobidgroup ? gobidgroup : undefined, undefined, undefined, handled.skill, handled.inspection, handled.mcpPrompt);
      }
    } catch (err) {
      ctl.pauseQueuedMessages?.();
      notifyStatus(ctl, tr("Errore: {p0}", "Error: {p0}", { p0: (err as Error).message }), true);
    } finally {
      endActiveTurnInbox();
    }
  };

  const screenReader = harness.config.ui.screenReader === true && Boolean(stdin.isTTY && stdout.isTTY);
  if (screenReader) setReducedMotion({ setting: "on" });
  await ingressoPrimaDellaTui();
  let terminalReports: TerminalReports | undefined;

  if (BottomInput.supported() && env["TALOS_CLASSIC_INPUT"] !== "1" && !screenReader) {
    takeInstantFrame();
    const answers = await queryTerminal();
    detectedMode = answers.mode;
    terminalReports = await startTerminalReports({ harness, answered: answers.programStatus, token: resumeToken(), launch: deps.launch,
      launchCwd: process.cwd(), userEnv: process.env, write: text => { stdout.write(text); } });
    const want = autoTheme && detectedMode ? autoThemeName() : null;
    if (want && want !== activeName) {
      const spec = findTheme(store.themes, want);
      if (spec) {
        activeName = want;
        activeSpec = spec;
        theme = makeTheme(harness.config.ui, spec);
      }
    }
  }

  if (BottomInput.supported() && env["TALOS_CLASSIC_INPUT"] !== "1" && !screenReader) {
    gobidgroup.loadPlan(harness.config.sessionDir, harness.session.id);

    let statusOrder = harness.config.statusLine;
    let statusExt: StatusExt = await loadStatusExt(harness.config.cwd, harness.projectTrusted);
    const statusOpts = () => ({ order: statusOrder, custom: statusExt.custom, render: statusExt.render });
    for (const f of statusLineFiles(harness.config.cwd, harness.projectTrusted)) {
      try {
        watch(f, { persistent: false }, () => {
          void loadStatusExt(harness.config.cwd, harness.projectTrusted).then((ext) => { statusExt = ext; });
        });
      } catch {
      }
    }
    for (const cf of harness.config.loadedConfigFiles) {
      try {
        watch(cf, { persistent: false }, () => {
          try {
            const raw = JSON.parse(readFileSync(cf, "utf8")) as { statusLine?: unknown };
            if (Array.isArray(raw.statusLine)) statusOrder = raw.statusLine.map(String);
          } catch {
          }
        });
      } catch {
      }
    }
    let activeInput: BottomInput | undefined;
    startReducedMotion(env, harness.config.ui.reducedMotion, () => activeInput?.refresh());
    useUiPreferences(harness.config.ui);
    const updateReminder = new UpdateReminderSlot();
    let stopRuntimeWake = () => {};
    let scheduleRuntimeWake: (delay?: number) => void = () => {};
    let planVersion = "";
    const activityLifecycle = new ActivityLifecycle();
    const activityGroups = () => {
      const version = harness.session.id + "\0" + GobidGroupPlanStore.version(harness.config.sessionDir, harness.session.id);
      if (version !== planVersion) {
        gobidgroup.loadPlan(harness.config.sessionDir, harness.session.id);
        planVersion = version;
      }
      const groups = gobidgroup.state().kingdom.castles;
      activityLifecycle.observe(groups);
      return groups;
    };
    const petsVisible = () => harness.config.ui.pets !== false && theme.bold("x") !== "x";
    const petTick = () => Math.floor(motionClock() / PET_TICK_MS);
    const parallelChats = new ParallelChatHost({
      main: () => harness,
      sessions: () => review.sessions,
      activeId: () => activeInput?.viewedSession ?? "main",
      mainState: () => { const main = review.sessions.get("main"); return { running: !!main?.running, preview: main?.running ? main.activity : "" }; },
      confirm: chatPermissionGate({ ctl: () => activeInput, theme: () => theme, terminalColumns, mode: () => getPermMode(), bypassLevel: () => harness.config.bypassLevel }),
      turnDeps: turn => ({ ...turn, guardToolCall: call => guardPermissionMode(getPermMode(), call) }),
      refresh: () => activeInput?.refresh(),
      onTeamEvent: event => review.record(event),
      onWorkerEvent: (actor, event) => { if (event.type !== "kingdom" && event.type !== "usage") review.recordActor(actor, event); },
      replay: (session, control, width) => replaySession(session, control, theme, width),
      prepare: bindCommandCatalog,
    });
    bindChatControls({ send: (id, value) => parallelChats.chats.send(id, value), stop: id => parallelChats.chats.stop(id), close: id => parallelChats.close(id) });
    process.once("exit", () => parallelChats.dispose());
    const chatNav: ChatNavigation = {
      host: () => parallelChats,
      view: id => activeInput?.viewAgent(id) ?? false,
      viewed: () => activeInput?.viewedSession ?? "main",
      notify: (text, failed) => activeInput?.setRoomStatus(text, failed ? "failed" : "done"),
    };
    const splitNav: SplitNavigation = { ...chatNav, split: () => env["TALOS_NATIVE_SCROLL"] === "1" ? undefined : activeInput?.split, columns: terminalColumns, refresh: () => activeInput?.refresh() };
    void startLiveControl({ harness: () => harness, input: () => activeInput, sessions: () => review.sessions, nav: chatNav, sidebar: () => sessionSidebar,
      model: () => harness.config.model, permissions: () => getPermMode(), person: livePerson({ ctl: () => activeInput, theme: () => theme, terminalColumns }),
      colors: () => { const palette = themePanel(theme); return { background: palette.base, foreground: palette.text }; },
      extensionCommands: () => [...harness.host.commands.values()].map(command => ({ name: command.name, description: command.description ?? "" })) }, process.env)
      .catch(() => undefined);
    const viewedHarness = (): Harness => parallelChats.harnessFor(activeInput?.viewedSession ?? "main") ?? harness;
    const sessionSidebar = new SessionSidebarSource({
      chats: () => parallelChats.sidebar(),
      viewed: () => activeInput?.viewedSession ?? "main",
      title: () => viewedHarness().session.name,
      started: () => Boolean(viewedHarness().session.head),
      cwd: () => harness.config.cwd,
      branch: cwd => currentBranch(cwd),
      context: () => stats.context?.read(viewedHarness()),
      compaction: () => { const h = viewedHarness(), s = contextSettingsSummary(h.config, h.env); return { enabled: s.enabled, requested: s.requested, at: s.autoCompactAt }; },
      cost: () => viewedHarness() === harness ? costTracker.snapshot(harness.config.model).totalCost : 0,
      mcp: () => [harness.mcp, harness.plugins?.mcp].filter((runtime): runtime is NonNullable<typeof runtime> => !!runtime),
      groups: () => { if (viewedHarness() !== harness) return []; const groups = currentActivityGroups(activityGroups()); return activityLifecycle.visible ? groups : []; },
      refresh: () => activeInput?.refresh(),
      permissions: () => getPermMode(),
    });
    const processTasks = () => backgroundManager.snapshots(harness.session.id);
    const statusData = () => {
      const m = uiMeta("pronto");
      const castles = currentActivityGroups(activityGroups());
      const all = castles.flatMap((c) => c.tasks);
      const regno = castles.length
        ? { done: all.filter((t) => t.status === "completed").length, total: all.length, castles: castles.length }
        : null;
      return {
        model: harness.config.fusion ? `Fusion: Jev + ${harness.config.model}` : harness.config.model,
        provider: m.provider,
        cwd: harness.config.cwd,
        effort: harness.config.effort || "default",
        fast: Boolean(harness.config.fast && harness.providers.resolve(harness.config.model)?.provider.supportsFastMode),
        vibeMode: harness.config.vibeMode,
        permissions: getPermMode(),
        sessionLabel: harness.session.name || undefined,
        contextTokens: m.contextTokens,
        contextWindow: m.contextWindow,
        contextArchive: m.contextArchive,
        contextAutoCompactAt: m.contextAutoCompactAt,
        regno: activityLifecycle.visible ? regno : null,
        cost: costTracker.snapshot(harness.config.model),
        shell: (() => {
          const l = processTasks().filter(task => task.placement === "background");
          return l.length ? { running: l.filter((t) => t.status === "running").length, total: l.length } : null;
        })(),
        width: activeInput?.conversationWidth() ?? terminalColumns(),
      };
    };
    const composerBelowLines = (data = statusData(), started = !!harness.session.head): string[] => {
      const width = activeInput?.conversationWidth() ?? terminalColumns();
      const modes = modSites.sessionMode(getPermMode() === "normal" ? [] : [permModeLabel(getPermMode())], width);
      const plugins = [...updateReminder.lines(width, theme, Date.now(), !harness.session.head),
        ...(modes ? [theme.dim(fitLine(modes, Math.max(1, width - 1)))] : []), ...modStatus.lines(width, theme)];
      if (!started) return [...plugins, buildStartupRuntime(data, theme)];
      const providerId = harness.providers.resolve(harness.config.model)?.provider.id ?? "";
      return [...plugins, ...buildUsageFooter(data, theme, stats, providerId, { ...statusOpts(), quotaInComposer: true }).slice(1)];
    };
    const chatBelowLines = (session: AgentSession): string[] => {
      const chat = parallelChats.harnessFor(session.id);
      const reading = chat ? stats.context.read(chat) : undefined;
      return composerBelowLines({ ...statusData(), sessionLabel: session.actor,
        contextTokens: reading?.tokens ?? session.context?.tokens ?? 0, contextWindow: reading?.window ?? session.context?.window ?? 0,
        contextArchive: reading?.archived ?? [], contextAutoCompactAt: reading?.autoCompactAt }, true);
    };
    const abovePrompt=new ModAbovePromptHost(()=>theme,()=>input.refresh(),(plugins,state)=>modSites.abovePromptList(plugins,state));
    workspaceCleanup.push(()=>abovePrompt.dispose());
    const modStatus=new ModStatusLines(()=>activeInput?.refresh());
    const siteLifetime=new AbortController();workspaceCleanup.push(()=>siteLifetime.abort());
    const modSites=createModSites(new ModSiteCache({registry:harness.tools.middleware,lifetime:siteLifetime.signal,context:signal=>harness.host.currentContext().createToolContext?.(signal),
      theme:()=>theme,changed:()=>activeInput?.refresh()}));
    const promptChanges=new PromptChangeFeed(harness.tools.middleware,siteLifetime.signal);
    const sessionStates=new LatestModEvent<{status:string;waitingFor?:string}>(harness.tools.middleware,"session.state",siteLifetime.signal);
    const fileSuggestions = new FileSuggestions({ roots: () => [harness.config.cwd, ...harness.fsRoots], lifetime: siteLifetime.signal, changed: () => activeInput?.refresh() });
    const sourceSuggestions = new SourceSuggestions({ sources: mentionSources, resources: server => harnessResources(harness, server), changed: () => activeInput?.refresh() });
    const themeFollow = new ThemeFollow({ wanted: () => autoTheme, answers: () => detectedMode !== null, write: text => { stdout.write(text); }, changed: mode => {
      detectedMode = mode;
      if (autoThemeName() !== activeName && themeCtl.apply("auto", false)) activeInput?.refresh();
    } });
    const shellSuggestions = new ShellSuggestions({ cwd: () => harness.config.cwd, env: harness.env, recent: () => activeInput?.sentLines ?? [], changed: () => activeInput?.refresh(),
      history: () => import("./prompt-history.js").then(async ({ pastPrompts }) => (await pastPrompts(harness.config.sessionDir, siteLifetime.signal)).map(prompt => prompt.text)) });
    const argumentSuggestions = new ArgumentSuggestions(argumentSources(harness, () => {
      return modelChoices(harness).map(option => ({ value: option.value, description: option.detail }));
    }));
    const modAutocomplete=new ModAutocomplete({registry:harness.tools.middleware,lifetime:siteLifetime.signal,changed:()=>activeInput?.refresh()});
    const tipChoice=new ModTipChoice({registry:harness.tools.middleware,lifetime:siteLifetime.signal,changed:()=>activeInput?.refresh()});
    const modSitesWithTip={...modSites,tip:(slot:number,candidates:readonly {id:string;label:string}[])=>tipChoice.choose(slot,candidates)};
    const placedRows=new ModPlacedRows({registry:harness.tools.middleware,session:()=>harness.session.id,context:signal=>harness.host.currentContext().createToolContext?.(signal),
      theme:()=>theme,columns:()=>input.conversationWidth(),write:text=>input.write(text)});
    const backgroundCompletions = new BackgroundCompletionCards();
    const finishBackgroundRow = (task: import("../core/background.js").BgTask): boolean => {
      const row = backgroundRows.get(task.id);
      if (!row || task.status === "running" || input.getLogLine(row.index) !== row.header) return false;
      backgroundRows.delete(task.id);
      const lines = task.output.trimEnd() ? plainText(task.output).trimEnd().split("\n").length : 0;
      const outcome = task.status === "done" ? tr("completato", "completed") + (task.exitCode ? " · " + tr("uscita", "exit") + " " + task.exitCode : "")
        : task.terminationReason === "timeout" ? tr("fermato per limite di tempo", "stopped at time limit")
        : task.status === "killed" ? tr("interrotto", "stopped") : tr("fallito", "failed") + (task.exitCode !== undefined ? " · " + tr("uscita", "exit") + " " + task.exitCode : "");
      const state = task.status === "done" && !task.exitCode ? "ok" : task.status === "killed" ? "stopped" : "error";
      input.setLogLine(row.index, commandHeader(row.firstRow, state, theme, row.columns, `${outcome} · ${tr("{count} righe", "{count} lines", { count: lines })}`));
      backgroundCompletions.markShown(task);
      return true;
    };
    const input: BottomInput = new BottomInput({
      abovePrompt,
      review,
      titleContext: () => {
        const groups = currentActivityGroups(activityGroups());
        return { name: harness.session.head ? harness.session.name || undefined : undefined, tasks: activityLifecycle.visible ? groups.flatMap(group => group.tasks) : [] };
      },
      onPromptChange:promptChanges.push,
      onState:state=>{sessionStates.push(state);terminalReports?.state(state);},
      onRendered:()=>terminalReports?.rendered(),
      maxWidth:()=>harness.config.ui.maxWidth,
      onStop:event=>observeModEvent(harness.tools.middleware,"session.stop",{...event},siteLifetime.signal),
      modCompletions:(buffer,cursor)=>modAutocomplete.suggestions(buffer,cursor),
      onShellTab: (buffer, cursor, place) => { void shellSuggestions.complete(buffer, cursor, place).catch(() => {}); },
      fileSuggestions: (buffer, cursor) => { const shell = shellSuggestions.suggestions(buffer, cursor); if (shell.length) return shell; const values = argumentSuggestions.suggestions(buffer, cursor); return values.length ? values : sourceSuggestions.merge(fileSuggestions.suggestions(buffer, cursor), buffer, cursor); },
      onPromptEdit:async event=>{
        if(!harness.tools.middleware.has("prompt.edit"))return{text:event.text.slice(0,event.start)+event.inputText+event.text.slice(event.end),cursor:event.start+event.inputText.length};
        const controller=new AbortController();
        try{return await promptLifecycleEvent(harness.tools.middleware,"prompt.edit",event,controller.signal,harness.host.currentContext().createToolContext?.(controller.signal)) as unknown as {text:string;cursor:number};}finally{controller.abort();}
      },
      onTurnStart: line => {
        if (!line.trimStart().startsWith("/")) {
          activityLifecycle.reset();
          if (harness.session.archived) harness.session.setArchived(false);
        }
      },
      activityButton: () => {
        if (!activityLifecycle.visible) return null;
        const tasks = currentActivityGroups(activityGroups()).flatMap(group => group.tasks);
        return tasks.length ? `${tr("Attività", "Activities")} ${tasks.filter(task => task.status === "completed").length}/${tasks.length}` : null;
      },
      taskSidebar: (width, height) => {
        if (!petsVisible()) return sessionSidebar.rows(width, height, theme, taskColumnFill());
        const palette = themeLandscapePalette(activeSpec);
        const sidebarTheme = activeSpec?.mode === "light" ? { ...skySidebarTheme(theme, palette), accent: theme.accent } : theme;
        const rows = sessionSidebar.rows(width, height, sidebarTheme, undefined, "welcome");
        return rows ? skySidebarRows(rows.map(row => " " + row), width + 3, palette) : rows;
      },
      taskSidebarBleed: () => petsVisible(),
      onSidebarToggle: section => sessionSidebar.toggle(section),
      onChatLink: href => { void handleChatLink(chatNav, href); },
      onChatKey: key => handleChatKey(chatNav, key),
      onSplit: action => { if (action === "swap") swapSplit(splitNav); else void toggleSplit(splitNav); },
      onVoiceKey: () => {
        const target = activeInput;
        if (!target) return false;
        void loadDivePanel().then(dive => dive.toggleDiveTalk(harness, target)).catch(() => {});
        return true;
      },
      onChatCommand: (argument, sidebarVisible) => {
        const value = argument.toLowerCase();
        if (value === "new" || value === "nuova") { void newParallelChat(chatNav); return; }
        const closing = /^(?:close|chiudi)(?:\s+([1-9]))?$/.exec(value);
        if (closing) {
          const id = closing[1] ? parallelChats.ids()[Number(closing[1]) - 1] : chatNav.viewed();
          if (!id || !closeChat(chatNav, id)) chatNav.notify(tr("Nessuna chat da chiudere: la principale resta aperta", "No chat to close: the main one stays open"), true);
          return;
        }
        if (/^[1-9]$/.test(value)) { if (!handleChatKey(chatNav, Number(value) - 1)) chatNav.notify(tr("Nessuna chat {n}", "No chat {n}", { n: value }), true); return; }
        sessionSidebar.setView("chats");
        if (!sidebarVisible) activeInput?.showAgents();
      },
      verbosity: () => harness.config.ui.verbosity ?? DEFAULT_VERBOSITY,
      createChatPicker: (backdrop, close, run) => createChatPicker({ chats: () => parallelChats.sidebar(), backdrop, close, run, palette: () => theme.memory ?? DEFAULT_MEMORY_PALETTE }),
      createCompactionScreen: (backdrop, close, run) => new CompactionModalScreen({ backdrop, close, run, palette: () => theme.memory ?? DEFAULT_MEMORY_PALETTE,
        summary: () => contextSettingsSummary(harness.config, harness.env) }),
      createMcpScreen: (backdrop, close, manage) => new McpOverviewScreen({ backdrop, close, manage, palette: () => theme.memory ?? DEFAULT_MEMORY_PALETTE, panel: () => themePanel(theme),
        servers: () => mcpOverviewEntries([harness.mcp, harness.plugins?.mcp].filter((runtime): runtime is NonNullable<typeof runtime> => !!runtime), harness.tools.names()) }),
      taskSidebarFill: () => petsVisible() ? undefined : taskColumnFill(),
      taskSidebarRule: () => taskColumnRule(),
      onOpenActivityArchive: href => {
        try {
          const archive = readActivityArchive(harness.config.sessionDir, href);
          input.showScreen(new ActivityScreen(() => archive.groups, () => theme, undefined, { working: () => false, copy: text => copyText(text), refresh: () => input.refresh() }));
        } catch { input.setRoomStatus(tr("Piano archiviato non disponibile", "Archived plan unavailable"), "failed"); }
      },
      createProcessScreen: id => new ProcessScreen(backgroundManager, processTasks, () => theme, id),
      backgroundButtons: () => processTasks().filter(task => task.placement === "background").sort((a, b) => Number(b.status === "running") - Number(a.status === "running") || b.startedAt - a.startedAt)
        .map(task => ({ id: task.id, label: `${task.id} · ${task.status} · ${oneLine(task.command)}`, status: task.status })),
      onSessionSubmit: sendWorker,
      bindSessionInbox: bindWorkerInbox,
      wakeSession: wakeWorker,
      onSessionStop: stopWorker,
      onSessionDelete: deleteWorker,
      onSessionBackground: session => ({ ok: !!backgroundManager.requestBackground(session.id) }),
      sessionFooter: (session, width) => session.chat ? [] : workerFooter(session, width, theme, stats,
        model => harness.providers.resolve(model)?.provider.id ?? "").slice(0, 1),
      sessionBelowInput: (session, width) => session.chat ? chatBelowLines(session) : workerFooter(session, width, theme, stats,
        model => harness.providers.resolve(model)?.provider.id ?? "").slice(1),
      createReviewScreen: (section, store) => new ReviewScreen(store ?? review, () => theme, reviewContext, section),
      nativeScroll: env["TALOS_NATIVE_SCROLL"] === "1",
      headerLines: () => buildTerminalHeader(statusData(), theme),
      startupLines: () => buildTerminalStartup(statusData(), theme),
      welcomeLines: (width, height, frame, otherChat) => {
        if (harness.session.head && !otherChat) return null;
        const sky = petsVisible() ? skyWelcome(width, height, petTick(), welcomePalette(activeSpec)) : [];
        return sky.length ? sky : animatedWelcome(width, height, frame, theme);
      },
      promptText: (buffer) => buffer && parseShellInput(buffer) ? shellPromptText(theme) : theme.bold((theme.chat ? theme.accent : theme.silver)(harness.config.ui.prompt)),
      placeholder: () => {
        const prompt = theme.muted(tr("Chiedi a Talos di fare qualcosa", "Ask Talos to do anything"));
        const providerId = harness.providers.resolve(harness.config.model)?.provider.id ?? "";
        const usage = composerUsageHint(stats, providerId, theme, Date.now(), Math.max(1, input.conversationWidth() - terminalWidth(prompt) - 9));
        return prompt + (usage ? theme.dim(" · ") + usage : "");
      },
      buttonPalette: () => chatButtonPalette(activeSpec),
      composerPadding: () => true,
      composerStyle: (s) => theme.composerText?.(s) ?? theme.chatText(s),
      composerEdge: (row, frame, working) => theme.chat?.edge(row, frame, working) ?? " ",
      statusGlow: (light, text) => (theme.chat?.glow ?? frostPaint)(light, text),
      surfaceStyle: s => theme.surface?.(s) ?? s,
      appearanceKey: () => activeName + JSON.stringify(activeSpec?.colors),
      appearanceSpec: () => activeSpec,
      attachmentStyle: (s, reference) => theme.attachmentRef?.(s, reference) ?? s,
      commandStyle: s => highlightCommand(s, theme),
      ...(theme.stripe ? { rowStripe: (s: string, index: number) => theme.stripe!(s, index) } : {}),
      toolCardRows: (callId, name, input, columns) => {
        const memory = savedMemoryInput(name, input);
        if (!memory) return undefined;
        const card = memoryCard(memory, columns, theme, memoryDetails(callId, memory));
        return card ? memoryCardRows(card) : undefined;
      },
      codeLine: (line, path) => paintFileLine(line, path, theme),
      operationRow: (state, label, width, old, trailing) => paintOperation(label, state === "ok" ? "success" : state === "error" || state === "stopped" ? "failure" : "running", width, theme, old, trailing),
      statusMetric: (kind, s) => kind === "time" ? theme.accent(s) : kind === "tokens" ? theme.green(s) : theme.yellow(s),
      statusSpinner: (frame, columns, mood) => statusWave(frame, columns < 100 ? COMPACT_WAVE_WIDTH : WAVE_WIDTH, mood, chapterInk(theme).rail),
      statusTrack: frame => activityLifecycle.visible ? stepTrack(taskSteps(currentActivityGroups(activityGroups())), frame,
        { done: theme.accent, failed: theme.red, todo: theme.dark, label: theme.muted, glow: chapterInk(theme).rail }) : "",
      chapterInk: () => chapterInk(theme),
      currentModel: () => harness.config.model,
      limitWarningStyle: s => theme.yellow(s),
      belowInputLines: () => composerBelowLines(),
      footerLines: () => [],
      warningLines: () => storageWarning(storageHealth.snapshot(harness.config.sessionDir), terminalColumns(), theme.yellow),
      completion,
      commandSuggestions: buffer => {
        const names = allCommandNames(harness, templates);
        const revision = JSON.stringify([harness.host.commandRevision, names]);
        if (!describingCommands && describedRevision !== revision) {
          describingCommands = true;
          void harness.host.listCommands(AbortSignal.any([commandDescriptionsLifetime.signal, AbortSignal.timeout(5000)])).then(rows => {
            if (commandDescriptionsLifetime.signal.aborted) return;
            commandDescriptions = new Map(rows.map(row => [row.name, row.description]));
            describedRevision = revision; input.refresh();
          }).catch(() => { describedRevision = revision; }).finally(() => { describingCommands = false; });
        }
        return slashCommandSuggestions(names, buffer, name => harness.host.commands.get(name)?.description ?? "")
          .filter(row => !commandDescriptions || commandDescriptions.has(row.name))
          .map(row => ({ ...row, description: commandDescriptions?.get(row.name) ?? row.description }));
      },
      hint: (buffer) => {
        const original = parseShellInput(buffer) ? shellModeHint(theme, buffer.startsWith("!!")) : slashHint(buffer);
        const working = activeInput?.isWorking ?? false, width = activeInput?.conversationWidth() ?? terminalColumns();
        const hint = modSites.promptHint(original, !!buffer.trim(), working, width);
        return hint || buffer || working || (process.stdout.rows ?? 24) < HINT_MIN_ROWS ? hint : composerHints(theme, width - 1);
      },
      modSites: modSitesWithTip,
      composerBadge: () => {
        const room = Math.max(4, Math.floor((activeInput?.conversationWidth() ?? terminalColumns()) / 3));
        const cells = modSites.besidePrompt(room, activeInput?.isWorking ?? false, {});
        return cells.length ? fitLine(cells.join(" │ "), room) : "";
      },
      statusStyle: (s) => theme.dark(s),
      boxStyle: (s) => theme.chatBorder(s),
      onHotkey: (name) => (name === "todo" || name === "regno" ? "/todo" : null),
      onFind: () => { void import("./chat-search.js").then(({ showChatSearch }) => showChatSearch(input, { ctl: input, theme: liveTheme, terminalColumns })).catch(() => {}); },
      onEditMessage: () => { void import("./external-editor.js").then(({ editMessage }) => editMessage(input, env, new AbortController().signal)).catch(() => {}); },
      onSuspend: () => { void import("./suspend.js").then(({ suspendTalos, terminalSuspendIo }) => suspendTalos(input, terminalSuspendIo(env["TALOS_NATIVE_SCROLL"] === "1"), new AbortController().signal)).catch(() => {}); },
      themeFollow,
      onReturn: report => { input.write(renderAwayReport(report, theme, terminalColumns() - 1)); },
      onStashDraft: async list => {
        const [{ showDrafts, stashDraft }, { DraftStash }, { portableDraft, restoredDraft }] = await Promise.all([import("./draft-menu.js"), import("./draft-stash.js"), import("./draft-attachments.js")]);
        await (list ? showDrafts : stashDraft)({ ctl: input, stash: new DraftStash(harness.config.sessionDir), frame: { ctl: input, theme: liveTheme, terminalColumns },
          portable: text => portableDraft(text, imageRegistry, pasteRegistry), restored: draft => restoredDraft(draft, imageRegistry) });
      },
      onPromptHistory: () => { void import("./prompt-history.js").then(({ showPromptHistory }) => showPromptHistory(input, { ctl: input, theme: liveTheme, terminalColumns }, harness.config.sessionDir)).catch(() => {}); },
      onShowPlan: task => {
        const viewed = viewedHarness(), main = viewed === harness, chat = input.viewedSession;
        input.showScreen(new ActivityScreen(main ? activityGroups : storedPlanReader(() => viewed), () => theme, task, {
          working: () => main ? input.isWorking || review.sessions.list().some(session => session.id !== "main" && !session.chat && session.running) : parallelChats.chats.busy(chat),
          chapters: () => input.viewedChapters(), jump: (group, id) => input.showTaskInChat(group, id), copy: text => copyText(text), refresh: () => input.refresh(),
          ...(main ? { clear: () => { if (input.isWorking) return false; gobidgroup.resetPlan(harness.config.sessionDir, harness.session.id); return true; } } : {}),
        }));
      },
      onCycleMode: () => {
        const permMode = nextPermMode(getPermMode(), permittedModes(harness.env)); harness.config = { ...harness.config, permMode };
        saveGlobalSettings(env, { permMode });
        input.setRoomStatus(tr("Permessi: {mode}", "Permissions: {mode}", { mode: permissionModeLabel(permMode) }), "done");
      },
      onDictate: () => { const target = activeInput; if (target) void loadDictation().then(voice => voice.toggleDictation(harness, target)).catch(() => {}); },
      onCycleEffort: busy => cycleEffort(harness, input, busy),
      onBackground: () => {
        const task = backgroundManager.requestBackground(harness.session.id);
        if (task) input.write(theme.dim(`\n  ⤓ in background [${task.id}]: ${truncateCells(task.command, 60)}\n`));
        else input.showScreen(new ProcessScreen(backgroundManager, processTasks, () => theme));
      },
      onBackgroundCompletion: id => {
        const task = backgroundManager.get(id);
        if (!task || task.sessionId !== harness.session.id) return false;
        return finishBackgroundRow(task) || backgroundCompletions.present(task,theme,terminalColumns(),text=>input.write(text));
      },
      backgroundReadTask: id => {
        const task = backgroundManager.get(id);
        return task?.sessionId === harness.session.id ? task : undefined;
      },
      foregroundProcesses: () => processTasks().filter(task => task.status === "running" && task.placement === "foreground"),
      onDetachProcess: id => {
        if (!processTasks().some(task => task.id === id && task.status === "running" && task.placement === "foreground")) return;
        const task = backgroundManager.requestTaskBackground(id);
        if (task) input.setRoomStatus(tr("Comando spostato in background", "Command moved to background"), "done");
      },
      runningHint: () => backgroundManager.hasForeground(harness.session.id) ? "Ctrl+B sfondo" : null,
      prepareQueuedInput: text => [{ type: "text", text: expandForModel(text) }, ...imageRegistry.imagePartsFor(text)],
      queuePersistence: () => new PromptQueueFile(harness.config.sessionDir, harness.session.id),
      restoreQueuedInput: entry => restoreQueuedInput(entry, imageRegistry),
      errorStyle: s => theme.red(s),
      queueStyle: { heading: s => theme.accent(s), muted: s => theme.muted(s), selected: s => theme.selected(s), text: s => theme.silver(s), panel: s => theme.questionPanel?.(s) ?? s, palette: () => themePanel(theme), colors: true },
      onSubmit: async (line, signal, fromQueue, queued) => {
        if (line!==RUNTIME_EVENT_WAKE&&!peerWatch?.isWake(line)) peerWatch?.humanTurn();
        const userTurn = !line.trimStart().startsWith("/");
        const sessionId = harness.session.id;
        if (userTurn) {
          activityLifecycle.reset(); planVersion = "";
          activityLifecycle.begin(activityGroups());
          input.refresh();
        }
        try {
          const result = await processLine(line, input, signal, fromQueue, queued);
          if (result === "quit") input.requestQuit();
        } finally {
          if (userTurn && sessionId === harness.session.id) {
            planVersion = "";
            const groups = activityGroups();
            if (activityLifecycle.finish(groups)) {
              try {
                const archive = saveActivityArchive(harness.session, groups);
                if (archive) input.write(renderAssistantSegment(activityArchiveLink(archive), theme, input.conversationWidth()));
              } catch { input.setRoomStatus(tr("Impossibile salvare il collegamento alle attività", "Unable to save the activity link"), "failed"); }
            }
          } else {
            if (sessionId !== harness.session.id) activityLifecycle.reset();
          }
          scheduleRuntimeWake(); harness.host.scheduleCommandDrain(0);
        }
      },
      onCommandDuringRun: async (line, signal) => {
        const ctl = new Proxy(input, {
          get(target, prop, receiver) {
            if (prop === "busyCommands") return true;
            const value = Reflect.get(target, prop, receiver);
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
        input.updateTaskChapters(chapters => pauseChapter(chapters, input.transcriptPosition(), Date.now()));
        const result = await handleSlash(line === "/" ? "/commands" : line, deps, ctl, liveTheme,
          terminalColumns, themeCtl, templates, gobidgroup, stats, signal, () => {});
        if (input.isWorking) input.updateTaskChapters(chapters => resumeChapter(chapters, input.transcriptPosition(), Date.now()));
        if (result === "quit") input.requestQuit();
      },
      onSessionCommand: async (session, line, signal, folds) => {
        const mainBusy = () => review.sessions.get("main")?.running === true;
        const chat = chatCommandContext(session.id, chatNav, () => harness, mainBusy);
        if (!chat) return;
        const ctl = chatCommandControl(input, folds, mainBusy);
        if (await attachImage(line, ctl)) return;
        const { config, session: conversation } = chat.harness;
        const usage = new SessionUsageState(createCostTracker(env), stats.limits);
        usage.restore(config.sessionDir, conversation.id);
        const plan = new GobidGroupRuntime(config.cwd, "sticky");
        const result = await handleSlash(line === "/" ? "/commands" : line, { ...deps, harness: chat.harness, chat }, ctl, liveTheme,
          terminalColumns, themeCtl, templates, plan, usage, signal, () => {});
        if (result === "quit") input.requestQuit();
        else if (result) parallelChats.chats.send(session.id, result.input, { line, skill: result.skill, mcpPrompt: result.mcpPrompt, inspection: result.inspection });
      },
      queueCommandDuringRun: line => {
        const command = harness.host.commands.get(line.trim().slice(1).split(/\s+/)[0]!);
        return Boolean(command && !(command.immediate && command.mode === "local" && !command.prepare));
      },
      onPaste: onPasteInput,
      onCaptureImage: () => onCaptureImage(input),
      onBackspaceToken: (buffer, cursor) => {
        const span = imageTokenSpanAt(buffer, cursor) ?? pasteTokenSpanAt(buffer, cursor);
        return span ? { start: span.start, end: span.end } : null;
      },
      onReady: () => {

        if (harness.session.head) replaySession(harness.session, input, liveTheme, input.conversationWidth());
        writeOpenElsewhere(harness, input, liveTheme);
        writeMemoryIndexWarning(harness, input, liveTheme);
        if (deps.draft) input.fillPromptBox(deps.draft, "replace");
        if (needsSetup(harness.env, Boolean(stdin.isTTY && stdout.isTTY))) {
          void input.runStartup(async signal => {
            await processLine("/setup", input, signal);
            if (deps.resumePicker && !signal.aborted) await processLine("/resume", input, signal);
          }).catch(error => input.setRoomStatus(runtimeError(String(error)), "failed"));
        } else if (deps.resumePicker) void processLine("/resume", input, new AbortController().signal);
      },
      beforeQuit: () => {
        if (nextWorkspace) return Promise.resolve(true);
        const sessionIds = () => harness.workSessionIds?.() ?? [harness.session.id];
        const resources = () => [
          ...backgroundManager.snapshots().filter(task => task.status === "running")
            .map(task => ({ id: task.id, label: task.description ?? task.command, kind: "shell" as const })),
          ...sessionIds().flatMap(id => workflowJobs.list(id)).filter(job => job.status === "running").map(job => ({ id: job.id, label: job.name, kind: "workflow" as const })),
          ...sessionIds().flatMap(id => monitors.list(id)).filter(item => item.status === "running" && !item.shell).map(item => ({ id: item.id, label: item.source, kind: "monitor" as const })),
          ...[harness.mcp, harness.plugins.mcp].flatMap(runtime => sessionIds().flatMap(id => runtime?.tasks(id) ?? []).filter(task => ["working", "input_required", "unknown"].includes(task.status)).map(task => ({ id: task.id, label: `${task.server}: ${task.message ?? task.status}`, kind: "mcp" as const }))),
          ...kingdomLive.activeWorkers().map(worker => ({ id: worker.slug, label: tr("Sub agent in esecuzione", "Sub agent running"), kind: "agent" as const })),
        ];
        if (!resources().length) return Promise.resolve(true);
        return new Promise<boolean>(resolve => input.showScreen(new ExitScreen({
          theme: () => theme, resources,
          manage: () => new ProcessScreen(backgroundManager, () => backgroundManager.snapshots(), () => theme),
          cancel: () => { input.dismissScreen(); resolve(false); },
          ...(resources().some(item => item.kind === "mcp") ? { leaveAndExit: async () => {
            for (const id of sessionIds()) { workflowJobs.stopSession(id); monitors.stopSession(id); }
            await stopExitWork(backgroundManager, () => kingdomLive.clearAll(), () => { input.requestStop(); }); resolve(true);
          } } : {}),
          stopAndExit: async () => {
            for (const id of sessionIds()) { workflowJobs.stopSession(id); monitors.stopSession(id); }
            const cancellation = new AbortController(); const timer = setTimeout(() => cancellation.abort(), 10000);
            try { await Promise.all([harness.mcp, harness.plugins.mcp].flatMap(runtime => sessionIds().flatMap(id => runtime?.tasks(id) ?? [])
              .filter(task => ["working", "input_required", "unknown"].includes(task.status)).map(task => runtime!.cancelTask(task.server, task.id, task.sessionId, cancellation.signal)))); }
            finally { clearTimeout(timer); }
            await stopExitWork(backgroundManager, () => kingdomLive.clearAll(), () => { input.requestStop(); });
            resolve(true);
          },
        })));
      },
      onQuit: () => {
        terminalReports?.close();
        stopRuntimeWake();
        kingdomLive.clearAll();
        review.sessions.conversations.reset();
        const shutdown = harness.host.emit("session_shutdown", { reason: nextWorkspace ? "workspace_switch" : "prompt_input_exit" });
        if (nextWorkspace) { workspaceShutdown = shutdown.finally(() => harness.dispose?.()); return; }
        const esci = () => { harness.dispose?.(); stdout.write("\n"); process.exit(0); };
        if (sessioneRemota()) void Promise.race([Promise.all([fermaRemoto(), shutdown]), new Promise(r => setTimeout(r, 2_500))]).finally(esci);
        else if (harness.host.hasHandlers("session_shutdown")) void Promise.race([shutdown, new Promise(resolve => setTimeout(resolve, 2500))]).finally(esci);
        else esci();
      },
    });
    activeInput = input;
    input.setVimKeys(switchEnabled(harness.env, VIM_KEYS));
    input.setSendKey(savedSendKey(harness.env));
    const keyIssues = startupKeyBindings(harness.env);
    if (keyIssues.length) input.setRoomStatus(keyIssues.map(issueText).join(" · ") + " · /keys", "done", 12_000);
    const requireIdleWorkspace = (): void => {
      if (sessioneRemota() || parallelChats.chats.list().some(chat => parallelChats.chats.busy(chat.id)) || backgroundManager.list().some(task => task.status === "running") || kingdomLive.activeWorkers().length
        || (harness.workSessionIds?.() ?? [harness.session.id]).some(id => workflowJobs.list(id).some(job => job.status === "running") || monitors.list(id).some(item => item.status === "running")
          || [harness.mcp, harness.plugins.mcp].some(runtime => runtime?.tasks(id).some(task => ["working", "input_required", "unknown"].includes(task.status))))) throw new Error(tr("Ferma i lavori attivi e la sessione remota prima di cambiare progetto", "Stop the active work and the remote session before switching project"));
    };
    const confirmWorkspace = (ctl: InputControl, signal: AbortSignal) => async (_action: string, detail: string) => (await selectOption({ ctl, theme, terminalColumns, signal, commandList: true, fullHeight: true, wide: true, striped: true,
        title: "/workspace", hint: detail, options: [{ label: tr("Annulla", "Cancel"), detail: tr("Resta nel progetto attuale", "Stay in the current project"), value: false }, { label: tr("Conferma", "Confirm"), detail, value: true }] }))?.value === true;
    const enterWorkspace = (replacement: Harness | undefined): void => {
      if (replacement && replacement !== harness) { nextWorkspace = replacement; input.requestQuit(); }
    };
    deps = { ...deps,
      switchWorkspace: async (path, ctl, signal) => {
        requireIdleWorkspace();
        enterWorkspace(await harness.openWorkspace(path, confirmWorkspace(ctl, signal), signal));
      },
      moveChat: async (name, ctl, signal) => {
        requireIdleWorkspace();
        const { moveChat, moveChoices } = await loadMoveCommand();
        enterWorkspace(await moveChat(name, { harness, signal, confirm: confirmWorkspace(ctl, signal), choose: async plan => {
          const { hint, options } = moveChoices(plan);
          return (await selectOption({ ctl, theme, terminalColumns, signal, commandList: true, fullHeight: true, wide: true, striped: true, title: "/move", hint, options: [...options] }))?.value;
        } }));
      },
      splitChats: argument => runSplitCommand(splitNav, argument) };
    workspaceCleanup.push(() => parallelChats.dispose());
    workspaceCleanup.push(runtimeEvents.subscribe(event => {
      if (event.sessionId !== harness.session.id || event.source !== "team_message") return;
      const data = event.data as {from?: unknown; teamId?: unknown; seq?: unknown};
      if (typeof data?.from !== "string" || typeof data.teamId !== "string") return;
      const sent = resolveKingdomBus(harness.env, harness.config.sessionDir).history(data.teamId).find(message => message.seq === data.seq);
      if (!sent) return;
      const message = { from: sent.from, to: sent.to ?? "", text: plainText(redactSecrets(sent.text)) };
      if (!seenTeamMessages.unseen([message]).length) return;
      seenTeamMessages.add(message);
      input.batchTranscript(() => writeTeamMessage(input, message, input.transcriptWidth(), theme));
    }));
    workspaceCleanup.push(configureModReplay(input, {registry:harness.tools.middleware,current:()=>harness.session,
      context:signal=>harness.host.currentContext().createToolContext?.(signal),
      subscribe:(session,changed,signal)=>harness.plugins.subscribeModState(session,changed,signal)}));
    workspaceCleanup.push(watchTeamMailbox(() => ({session: harness.session, directory: harness.config.sessionDir, env: harness.env})));
    let runtimeWakeTimer: ReturnType<typeof setTimeout> | undefined;
    scheduleRuntimeWake = (delay = 0) => {
      if (runtimeWakeTimer) return;
      runtimeWakeTimer = setTimeout(() => {
        runtimeWakeTimer = undefined;
        runtimeEvents.wake(harness.session.id, () => input.wakeRuntime());
        if (runtimeEvents.has(harness.session.id)) scheduleRuntimeWake(500);
      }, delay);
      runtimeWakeTimer.unref();
    };
    const unsubscribeRuntimeWake = runtimeEvents.subscribe(event => { if (event.sessionId === harness.session.id) scheduleRuntimeWake(); });
    scheduleRuntimeWake();
    stopRuntimeWake = () => { unsubscribeRuntimeWake(); if (runtimeWakeTimer) clearTimeout(runtimeWakeTimer); runtimeWakeTimer = undefined; scheduleRuntimeWake = () => {}; };
    for (const runtime of [harness.mcp, harness.plugins?.mcp]) runtime?.setAuthenticationHandler(async (name, signal) => {
      await (await loadMcpAuthMenu()).mcpManagement({ harness, ctl: input, theme, terminalColumns, signal, tools: async () => {} }).authenticate(name);
    });
    commit = (t) => input.write(t);
    peerWatch = watchWorkspaceInbox({
      channel: () => harness.workspaceSession,
      busy: () => input.isBusy(),
      wake: (prompt) => input.submitExternal(prompt),
      wakeNotification:()=>input.wakeRuntime(),
      onPending: messages => {
        for (const message of messages) {
          if (message.kind === "agent") continue;
          const card = peerMessageCard(oneLinePreview(oneLine(message.fromLabel || message.fromSession), 60), message.text, input.transcriptWidth(), theme);
          input.write("\n" + card.header + "\n");
          const start = input.logLength();
          input.write(card.body.join("\n") + "\n");
          input.fold(start, input.logLength(), card.summary);
        }
      },
      onLimit: (messages) => input.write(theme.muted(`  ${tr("{p0} messaggi da altre sessioni in attesa: scrivi qualcosa per farli leggere a Talos", "{p0} messages from other sessions waiting: write something so Talos reads them", { p0: messages.length })}\n`)),
    });
    harness.host.bind({
      mode: "tui",
      startQueuedCommand: task => input.runQueuedCommand(task),
      abortTurn: source => input.stopTurn(source),
      modTheme: {
        set: (colors, override) => {
          const base = activeSpec ?? GOBIDGROUP_DARK, { spec, applied } = modThemeSpec(base, colors, override);
          if (!applied) return { reason: tr("nessun colore riconosciuto dal terminale", "no color the terminal recognizes") };
          theme = makeTheme(harness.config.ui, spec); input.refresh();
          return { applied };
        },
        clear: () => { theme = makeTheme(harness.config.ui, activeSpec ?? GOBIDGROUP_DARK); input.refresh(); },
      },
      promptBox: { sessionId: () => harness.session.id, read: () => input.readPromptBox(),
        fill: (text, mode, origin) => input.fillPromptBox(text, mode, origin), suggest: text => input.suggestPromptBox(text) },
      commandRunner: {
        submit: async (text, origin, signal, accepted) => {
          input.write(renderAssistantSegment(`Plugin ${origin.name}\n${typeof text === "string" ? text : text.flatMap(part=>part.type === "text" ? [part.text] : []).join("\n")}`, theme, input.conversationWidth()));
          await drive(deps, typeof text === "string" ? text : text.flatMap(part=>part.type === "text" && !part.attachment ? [part.text] : []).join("\n"), input, liveTheme, terminalColumns, stats, signal, getPermMode,
            undefined, undefined, undefined, undefined, undefined, undefined, origin, undefined, accepted, typeof text === "string" ? undefined : text);
        },
        identity: name => commandInputIdentity(name, { host: harness.host, skills: harness.skills, templates, prompts: mcpPromptCommands(harness) })
          ?? BUILTIN_COMMANDS.find(command => command.name === name || command.aliases?.includes(name)),
        canonical: name => harness.host.commands.has(name) ? name : BUILTIN_COMMANDS.find(command => command.name === name || command.aliases?.includes(name))?.name ?? name,
        sessionId: () => harness.session.id,
        presentation: () => ({ isFullscreen: true, columns: terminalColumns() }),
        available: name => {
          const command = harness.host.commands.get(name);
          return Boolean(command) || BUILTIN_COMMANDS.some(command => command.name === name || command.aliases?.includes(name))
            || hasCommandInput(name, { host: harness.host, skills: harness.skills, templates, prompts: mcpPromptCommands(harness) });
        },
        execute: async (request, signal, revalidate) => {
          const command = harness.host.commands.get(request.command);
          if (command?.mode === "local" && !command.prepare) {
            const text = await command.run(request.args, harness.host.publicApi()); return text ? { text } : {};
          }
          if (hasCommandInput(request.command, { host: harness.host, skills: harness.skills, templates, prompts: mcpPromptCommands(harness) })) {
            const prepared = await prepareCommandInput(request, { host: harness.host, sessionId: harness.session.id, skills: harness.skills, templates, prompts: mcpPromptCommands(harness), revalidate }, signal);
            if (prepared.input !== null) {
              revalidate?.();
              input.write(renderAssistantSegment(`Plugin ${request.origin.name}\n/${request.command}${request.args ? " " + request.args : ""}`, theme, input.conversationWidth()));
              await drive(deps, prepared.input, input, liveTheme, terminalColumns, stats, signal, getPermMode, undefined, undefined, undefined,
                prepared.skill, prepared.inspection, prepared.mcpPrompt, request.origin, revalidate);
            }
            return {};
          }
          let text = "";
          const commandCtl = new Proxy(input as InputControl, { get(target, key) {
            if (key === "write") return (value: string) => { if (text.length + value.length > 300000) throw new Error(tr("Il comando ha prodotto troppo testo", "The command produced too much text")); text += value; };
            const value = Reflect.get(target, key); return typeof value === "function" ? value.bind(target) : value;
          } });
          const result = await handleSlash(`/${request.command}${request.args ? " " + request.args : ""}`, deps, commandCtl, liveTheme,
            terminalColumns, themeCtl, templates, gobidgroup, stats, signal, () => resetSessionUi(input), request.origin);
          if (result && result !== "quit" && result.input) await drive(deps, result.input, input, liveTheme, terminalColumns, stats, signal, getPermMode,
            undefined, undefined, undefined, result.skill, result.inspection, result.mcpPrompt, request.origin, revalidate);
          if (result === "quit") input.requestQuit();
          return text ? { text } : {};
        },
        recordContext: (context, origin, signal) => { signal.throwIfAborted(); return appendPluginContext(harness.session, origin.name, context,
          { env: harness.env, cwd: harness.config.cwd, fsRoots: harness.fsRoots, filePolicy: harness.filePolicy }); },
        publish: async (result, origin) => { if (result.text) {
          await appendPluginOutput(harness.session, origin.name, result.text, { env: harness.env, cwd: harness.config.cwd, fsRoots: harness.fsRoots, filePolicy: harness.filePolicy });
          input.write(renderAssistantSegment(plainText(result.text), theme, input.conversationWidth()));
        } },
      },
      ui: {
        setAbovePrompt:pane=>abovePrompt.set(pane),
        place:(plugin,id)=>placedRows.place(plugin,id),
        view:agentId=>activeInput?.viewAgent(agentId)??false,
        openPane: pane => {
          const screen = new ModPaneScreen(pane, () => theme, () => input.refresh(), undefined, () => input.dismissScreen(screen));
          input.showScreen(screen);
        },
        confirm: async (title, message, signal, origin) => {
          const notices = toolNotices.lines(hookToolContext.getStore()?.currentToolCall?.().id);
          const c = await selectOption<boolean>({
            title,
            hint: [...notices.map(line => "· " + line), message].join("\n"),
            permission: !!origin?.permission,permissionPrompt: origin?.permission,
            options: [
              { key: "yes", label: "Sì", detail: "", value: true },
              { key: "no", label: "No", detail: "", value: false },
            ],
            currentKey: "yes",
            ctl: input, theme, terminalColumns, signal,
          });
          return c?.value === true;
        },
        select: async (title, items) => {
          const c = await selectOption({
            title,
            hint: tr("↑/↓ scegli · Invio conferma · Esc annulla", "↑/↓ choose · Enter confirm · Esc cancel"),
            options: items.map((it, i) => ({ key: String(i), label: it.label, detail: "", value: it.value })),
            ctl: input, theme, terminalColumns,
          });
          return c ? c.value : null;
        },
        input: async (title) => input.promptInput(title),
        notify: (m, t) => commit(`\n  ${t === "error" ? "✗" : t === "warn" ? "!" : "·"} ${m}\n`),
        setStatus: (id, text) => modStatus.set(id, text),
        setWidget: () => {},
      },
    });
    workspaceCleanup.push(backgroundManager.onChange(reason => input.backgroundChanged(reason)));
    workspaceCleanup.push(backgroundManager.onFinish((t) => {
      if (!t.detached) return;
      if (t.sessionId && t.sessionId !== harness.session.id) { review.sessions.notify(t.sessionId, backgroundNoticeText(t)); input.refresh(); return; }
      if (!finishBackgroundRow(t)) backgroundCompletions.present(t,theme,terminalColumns(),text=>input.write(text));
    }));
    const idleCompaction = new IdleCacheCompaction(() => {
      const resolved = harness.providers.resolve(harness.config.model);
      return {
      sessionId: harness.session.id,
      model: resolved ? `${resolved.provider.id}/${resolved.modelId}` : harness.config.model,
      head: harness.session.head,
      enabled: harness.config.compaction.enabled && env["TALOS_IDLE_COMPACT"] !== "0",
      idle: input.canIdleCompact() && !stats.restingCache.active && !backgroundManager.list().some(task => task.status === "running")
        && !review.sessions.list().some(session => session.id !== "main" && session.running),
      record: stats.lastMainUsage,
      };
    }, async reason => input.runMaintenance(async signal => {
      const session = harness.session;
      const model = harness.config.model;
      const done = await compactNow(harness.deps(async () => false), signal, event => {
        if (event.type === "usage") stats.observe(event);
        if (event.type === "context_window" && session === harness.session && model === harness.config.model) stats.context.observe(harness, event.ledger);
        if (event.type === "compacting") input.setCompacting(true, event.reason);
        if (event.type === "compaction_end") input.setCompacting(false);
      }, undefined, [], "idle");
      if (done && session === harness.session) {
        input.write("\n " + theme.muted("• " + (reason === "cache"
          ? tr("Contesto compattato durante l’inattività, prima della scadenza prevista della cache.", "Compacted while idle, before the expected prompt cache expiry.")
          : tr("Contesto compattato durante l’inattività.", "Compacted while idle."))) + "\n");
        input.refresh();
      }
    }), record => idleCompactionPolicy(record, env));
    const idleTimer = setInterval(() => { void idleCompaction.tick().catch(error => {
      input.setRoomStatus(tr("Compattazione idle non riuscita: {detail}", "Idle compaction failed: {detail}", { detail: runtimeError(String(error)) }), "failed");
    }); }, 15_000);
    idleTimer.unref();
    const unsubscribeStorage = storageHealth.subscribe(() => input.refresh());
    let monitorGeneration = "", startingMonitors = false;
    const monitorTimer = setInterval(() => {
      if (startingMonitors || monitorGeneration === `${harness.plugins.generation}:${harness.session.id}` || !input.canIdleCompact()) return;
      startingMonitors = true;
      void input.runMaintenance(async signal => {
        monitorGeneration = `${harness.plugins.generation}:${harness.session.id}`;
        await harness.plugins.startMonitors({ cwd: harness.config.cwd, env: harness.env, tools: harness.tools, sessionId: harness.session.id, sessionDir: harness.config.sessionDir, signal, fsRoots: harness.fsRoots, executionTarget: harness.executionTarget,
          guardToolCall: call => guardPermissionMode(getPermMode(), call),
          permissionDecision: call => permissionDecision(loadPermissionRules(harness.env, harness.config.cwd, harness.projectTrusted), call, harness.config.cwd, harness.env),
          confirm: async (action, detail) => {
            if (getPermMode() === "plan" || getPermMode() === "dontAsk") return false;
            if (getPermMode() === "bypassPermissions" && bypassAccepts(harness.config.bypassLevel, action)) return true;
            const approved = (await selectOption({ ctl: input, theme, terminalColumns, signal, title: tr("Il plugin vuole tenere d'occhio qualcosa", "The plugin wants to watch something"), hint: detail, fullHeight: true, commandList: true, wide: true,
              options: [{ label: tr("Avvia", "Start"), detail: tr("Attivo solo in questa sessione", "Active in this session only"), value: true }, { label: tr("Annulla", "Cancel"), detail: tr("Non avviarlo", "Do not start it"), value: false }] }))?.value === true;
            return approved && !["plan", "dontAsk"].includes(getPermMode());
          },
        });
      }).catch(error => input.setRoomStatus(String(error), "failed")).finally(() => { startingMonitors = false; });
    }, 500); monitorTimer.unref();
    const running = input.start();
    void loadRemoteTextsMenu().then(menu => menu.announceRemoteTexts(harness.env, siteLifetime.signal, text => { input.setRoomStatus(text, "done", MCP_STARTUP_NOTICE_MS); input.refresh(); })).catch(() => {});
    const stopPrewarm = schedulePromptMemoryPrewarm({ sessionDir: harness.config.sessionDir, sessionId: harness.session.id, memoryDir: harness.config.memoryDir, roomStoreId: harness.config.roomStoreId }, { env: harness.env });
    void harness.mcpStartup?.then(() => {
      const notice = mcpStartupNotice(failedMcpServers(harness.mcp, harness.plugins?.mcp));
      if (notice) { input.setRoomStatus(notice, "done", MCP_STARTUP_NOTICE_MS); input.refresh(); }
    }).catch(() => {});
    void pendingUpdateNotice().then(notice => {
      if (!notice) return;
      updateReminder.show(notice);
      input.refresh();
      setTimeout(() => input.refresh(), UPDATE_REMINDER_MS + 50).unref();
    }).catch(() => {});
    const releaseTerminalPrompt = setTerminalPromptHandler((label, secret, promptSignal) => input.promptInput(plainText(label), {
      panelTitle: tr("Autenticazione", "Authentication"), secret, maxLength: 8000, signal: promptSignal }));
    try { await running; }
    finally { stopPrewarm(); releaseTerminalPrompt(); harness.host.commandQueue.close(); commandDescriptionsLifetime.abort(); stats.restingCache.stop(); clearInterval(idleTimer); clearInterval(monitorTimer); unsubscribeStorage(); peerWatch?.dispose();  for (const cleanup of workspaceCleanup) cleanup(); }
    if (nextWorkspace) { await workspaceShutdown; return nextWorkspace; }
    return;
  }

  const linearOutput = screenReader ? new LinearWriter(text => { stdout.write(text); }) : undefined;
  stdout.write(screenReader ? screenReaderWelcome(harness.config.model, harness.config.cwd) : startupBanner());
  if (harness.session.head) replaySession(harness.session, linearOutput ?? { write: text => stdout.write(text) }, theme, terminalColumns());
  const startupOutput = linearOutput ?? { write: (text: string) => stdout.write(text) };
  writeOpenElsewhere(harness, startupOutput, theme);
  writeMemoryIndexWarning(harness, startupOutput, theme);
  const rl = readline.createInterface({ input: stdin, output: stdout });
  const reportStorage = () => {
    const rows = storageWarning(storageHealth.snapshot(harness.config.sessionDir), terminalColumns(), theme.yellow);
    if (rows.length) stdout.write("\n" + rows.join("\n") + "\n");
  };
  const unsubscribeStorage = storageHealth.subscribe(reportStorage);
  reportStorage();
  const plainControl: InputControl = {
    review,
    pause: () => rl.pause(),
    resume: () => rl.resume(),
    write: (t) => stdout.write(t),
    clearConversation: () => { if (stdout.isTTY) stdout.write("\x1b[0m\x1b[2J\x1b[3J\x1b[H"); },
    setStatus: () => {},
    setTokens: () => {},
    setOverlay: () => {},
    promptInput: (label, options) => new Promise<string | null>((resolve) => {
      if (options?.signal?.aborted || options?.secret) { resolve(null); return; }
      const abort = () => resolve(null);
      options?.signal?.addEventListener("abort", abort, { once: true });
      rl.question(theme.silver(`  ${label} `), { signal: options?.signal }, (ans) => { options?.signal?.removeEventListener("abort", abort); resolve(ans.length ? ans : null); });
    }),
    logLength: () => -1,
    fold: () => -1,
    openFold: () => -1,
    updateFoldSummary: () => {},
    updateFold: () => {},
    closeFold: () => {},
    expandFold: () => false,
    expandAllFolds: () => 0,
    removeFold: () => false,
    setKingdomVassals: () => {},
    setKingdomBoard: () => {},
    hasKingdomBoard: () => false,
  };
  const ctl = screenReader ? screenReaderControl(plainControl, rl, text => { stdout.write(text); }) : plainControl;
  const prompt = () => {
    if (screenReader) { rl.setPrompt(tr("Messaggio:", "Message:") + " "); rl.prompt(); return; }
    stdout.write(renderInputPrompt(harness.config, uiMeta("pronto"), theme, terminalColumns()));
    rl.setPrompt(theme.silver(`  ${harness.config.ui.prompt}`));
    rl.prompt();
  };
  prompt();
  const lineQueue = createSerialReadlineQueue({
    processLine: (raw, signal) => processLine(raw, ctl, signal),
    prompt,
    requestClose: () => rl.close(),
    onError: (error) => notifyStatus(ctl, theme.red(`\n  ${tr("Errore", "Error")}: ${runtimeError((error as Error).message)}\n`)),
    installAbort: (abort) => {
      const onSigint = () => abort();
      process.once("SIGINT", onSigint);
      return () => process.removeListener("SIGINT", onSigint);
    },
    deliverToActive: (raw) => {
      try {
        return deliverToActiveTurn(raw, [{ type: "text", text: expandForModel(raw) }, ...imageRegistry.imagePartsFor(raw)]);
      } catch (error) {
        notifyStatus(ctl, theme.red(`\n  ${error instanceof Error ? error.message : String(error)}\n`));
        return true;
      }
    },
  });
  rl.on("line", (raw) => {
    void lineQueue.enqueue(raw);
  });
  rl.on("close", () => {
    unsubscribeStorage();
    lineQueue.close();
    void Promise.race([harness.host.emit("session_shutdown", { reason: "prompt_input_exit" }),
      new Promise(resolve => setTimeout(resolve, 2500))]).finally(() => {
      harness.dispose?.();
      stdout.write("\n");
      process.exit(0);
    });
  });
}

async function drive(
  deps: ReplDeps,
  input: string,
  ctl: InputControl,
  theme: TuiTheme,
  terminalColumns: () => number,
  stats: { last?: Usage; cost?: CostTracker; observe?: SessionUsageState["observe"]; context?: ContextMeter; restingCache?: SessionUsageState["restingCache"] },
  signal: AbortSignal,
  getPermMode: () => PermMode,
  gobidgroup?: GobidGroupRuntime,
  rawGoal?: string,
  imageParts?: readonly import("../core/types.js").ImagePart[],
  skill?: import("../core/agent.js").AgentDeps["skill"],
  inspection?: { readonly context: string },
  mcpPrompt?: McpPromptRequest,
  promptOrigin?: PromptOrigin,
  revalidateCommand?: () => void,
  onPromptAccepted?: (text: string) => void,
  submittedParts?: readonly ContentPart[],
): Promise<void> {
  const env = deps.harness.env;
  if (!deps.harness.providers.resolve(deps.harness.config.model)) {
    ctl.write(
      theme.yellow(`\n  ${tr("Modello non configurato: {p0}", "Model not configured: {p0}", { p0: deps.harness.config.model })}\n`) +
        theme.dim(`  ${tr("Scegli un modello disponibile per continuare.", "Choose an available model to continue.")}\n`),
    );
    const selected = await pickModel(deps.harness, ctl, theme, terminalColumns,signal);
    if (!selected) return;
  }

  if (input !== RUNTIME_EVENT_WAKE && !await confirmAccountChange(deps.harness, { ctl, theme, terminalColumns, signal })) return;

  const memoryQuery = rawGoal ?? input;
  let relatedMemoryIndex = "";
  if(input!==RUNTIME_EVENT_WAKE&&!isShellMessage(memoryQuery))try {
    const candidates = findPromptMemories({ sessionDir: deps.harness.config.sessionDir,
      sessionId: deps.harness.session.id, memoryDir: deps.harness.config.memoryDir,
      roomStoreId: deps.harness.config.roomStoreId }, memoryQuery);
    if (/^(1|true|on|yes)$/i.test(env["TALOS_RELATED_MEMORY"] ?? "")) relatedMemoryIndex = promptMemoryIndex(memoryQuery, candidates);
    if (candidates.length) {
      const start = ctl.logLength(), width = ctl.conversationWidth?.() ?? terminalColumns();
      const summary = promptAttachmentRow(theme, theme.muted(tr("{count} riferimenti", "{count} references", { count: candidates.length })));
      if (ctl.fold) {
        ctl.write(candidates.map(c => fitLine("   " + theme.dim(c.kind) + "  " + theme.muted(oneLine(plainText(c.title))), Math.max(1, width - 1))).join("\n") + "\n");
        ctl.fold(start, ctl.logLength(), summary);
      } else ctl.write(summary + "\n");
      ctl.registerPromptEcho?.(start, ctl.logLength(), signal);
    }
  } catch { }

  const confirm = async (action: string, detail: string, requestSignal = signal, origin?: import("../core/types.js").ConfirmOrigin): Promise<boolean> => {
    const mode = getPermMode();
    const hookAsks = action === "hook_permission_request" || action === "sandbox_escape" || action === "permission_rule_ask";
    if (mode === "bypassPermissions" && bypassAccepts(deps.harness.config.bypassLevel, action)) return true;
    if (!hookAsks && autoApproves(mode, action)) return true;
    if (mode === "dontAsk") return false;
    if (mode === "plan") return action === "bash" && /^(?:pwd|git status(?: --short)?|git diff(?: --stat)?|git log -\d+)$/.test(detail.trim());
    if (!hookAsks && mode === "auto") {
      const provider = deps.harness.providers.resolve(deps.harness.config.model);
      if (provider) {
        const tracked = trackSessionUsage(provider.provider, deps.harness.config.sessionDir, deps.harness.session.id, event => {
          if (event.type === "usage") stats.observe?.(event);
        });
        const decision = await judgeWithMods(deps.harness.tools.middleware, hookToolContext.getStore()?.currentToolCall?.(), requestSignal,
          async () => (await loadPermissionReview()).reviewPermission({ provider: tracked, model: provider.modelId,
            cwd: deps.harness.config.cwd, action, detail, history: deps.harness.session.history(), goal: rawGoal ?? input, signal: requestSignal, env: deps.harness.env }));
        if (requestSignal.aborted) return false;
        if (getPermMode() !== mode) return confirm(action, detail, requestSignal, origin);
        if (decision.decision === "allow") return true;
        notifyStatus(ctl, (decision.decision === "deny" ? theme.red : theme.yellow)("Auto: " + (decision.reason ?? decision.decision)));
        if (decision.decision === "deny") return false;
      }
    }
    return confirmInTui(action, detail, requestSignal, origin);
  };
  const confirmInTui = async (action: string, detail: string, requestSignal: AbortSignal, origin?: import("../core/types.js").ConfirmOrigin): Promise<boolean> => {
    const choice = await selectOption<boolean | PermMode | typeof REFUSE_WITH_NOTE>({
      signal: requestSignal,
      permissionText: !isCommandPermission(action),
      get title() { return permissionQuestion(action) + " · " + tr("modalità {mode}", "{mode} mode", { mode: permModeLabel(getPermMode()) }); },
      permission: true,
      permissionPrompt: origin?.permission,
      permissionFolders: origin?.folders,
      hint: detail,
      onCycleMode: !origin?.permission && action!=="hook_permission_request" && ctl.cyclePermissionMode ? () => {
        ctl.cyclePermissionMode!();
        if (getPermMode() === "auto") return { label: "Auto", detail: "", value: "auto" as const };

        return autoApproves(getPermMode(), action)
          ? { label: tr("Consentito dalla modalità corrente", "Allowed by the current mode"), detail: "", value: true }
          : undefined;
      } : undefined,
      options: [
        { key: "yes", label: tr("Sì, esegui", "Yes, run it"), detail: tr("solo per questa volta", "just this once"), value: true },
        ...(!origin?.permission && action!=="hook_permission_request" && ctl.cyclePermissionMode ? [
          ...(autoApproves("acceptEdits", action) ? [{ key: "edits", label: tr("Accetta le modifiche ai file", "Accept edits for me"),
            detail: tr("approva le modifiche successive; chiedi per i comandi", "approve future edits; ask for commands"), value: "acceptEdits" as const }] : []),
          { key: "auto", label: tr("Auto — valuta e approva per me", "Auto — review and approve for me"),
            detail: tr("un revisore controlla le prossime azioni al posto tuo", "a reviewer checks the next actions for you"), value: "auto" as const },
          { key: "bypass", label: tr("Bypass permessi — nessuna revisione", "Bypass permissions — no review"),
            detail: tr("non chiede più conferme: usalo solo se ti fidi del progetto", "never asks again: use it only in projects you trust"), value: "bypassPermissions" as const, enterOnly: true },
        ] : []),
        { key: "no", label: tr("No, annulla", "No, cancel"), detail: tr("blocca l'azione", "block the action"), value: false },
        ...refusalOptions(),
      ].filter(option => typeof option.value !== "string" || option.value === REFUSE_WITH_NOTE || permittedModes(deps.harness.env).includes(option.value)),
      currentKey: "yes",
      ctl,
      theme,
      terminalColumns,
    });
    if (choice?.value === REFUSE_WITH_NOTE) return await askRefusalNote(ctl, requestSignal) === "back" ? confirmInTui(action, detail, requestSignal, origin) : false;
    if (typeof choice?.value === "string") {
      for (let i = 0; i < PERMISSION_MODES.length && getPermMode() !== choice.value; i++) ctl.cyclePermissionMode?.();
      return confirm(action, detail, requestSignal, origin);
    }
    if (getPermMode() === "plan" || getPermMode() === "dontAsk") return false;
    return choice?.value === true;
  };

  const ask = async (question: string, options?: readonly string[], requestSignal = signal, request?: AskRequest): Promise<string | null> => {
    const session=deps.harness.session.id,questionSignal=AbortSignal.any([signal,requestSignal]);
    const drawing=new ModChatRender({registry:deps.harness.tools.middleware,signal:questionSignal,
      context:()=>deps.harness.host.currentContext().createToolContext?.(questionSignal),theme:()=>theme,
      columns:()=>ctl.conversationWidth?.()??terminalColumns(),alive:()=>deps.harness.session.id===session,write:()=>{}});
    const originalQuestion=question,questionId=randomUUID();
    const presentation=await drawing.questionPresentation(originalQuestion,options,questionId);
    question=presentation.title;
    if(presentation.tree&&!request?.multiple&&ctl.showScreen&&ctl.dismissScreen){
      try{
        const result=await (await loadModQuestion()).showModQuestion({owner:ctl,title:question,tree:presentation.tree,choices:options,signal:questionSignal,theme,
          show:screen=>ctl.showScreen!(screen),dismiss:screen=>ctl.dismissScreen!(screen),refresh:()=>ctl.refresh?.(),
          render:()=>drawing.questionPresentation(originalQuestion,options,questionId),subscribe:(changed,signal)=>{
            const releases=[deps.harness.plugins.subscribeModState(session,changed,signal),subscribeModUiInvalidation(deps.harness.tools.middleware,changed,signal),deps.harness.tools.middleware.subscribeChanges(changed)];
            return()=>{for(const release of releases)release();};
          }});
        questionSignal.throwIfAborted();if('answer'in result)return result.answer;
      }catch{questionSignal.throwIfAborted();}
    }
    questionSignal.throwIfAborted();
    if (ctl.queueQuestion) return plainAnswer(await ctl.queueQuestion(question, options, questionSignal, request?.multiple), request);
    if (options?.length && request?.multiple) question = severalAnswersPrompt(question, options, tr("Puoi indicarne più di una.", "You can name more than one."));
    else if (options && options.length) {
      const choice = await selectOption<string>({
        signal: questionSignal,
        title: question,
        question: true,
        options: options.map((o) => ({ label: o, detail: "", value: o })),
        ctl,
        theme,
        terminalColumns,
      });
      return choice?.value ?? null;
    }
    ctl.write(renderQuestion(question, theme, terminalColumns()));
    return ctl.promptInput(tr("rispondi qui (Invio conferma · Esc annulla)", "Reply here (Enter confirm · Esc cancel)"));
  };

  const onWorkerEvent = (actor: string, event: AgentEvent): void => {
    if (event.type !== "kingdom" && event.type !== "usage") ctl.review?.recordActor(actor, event);
  };
  const spawnKingdom = Object.assign(async (
    castles: readonly SpawnAgentSpec[],
    kopts?: SpawnKingdomOptions & { goal?: string },
  ): Promise<string> => {
    if (kopts?.detach) return (await loadKingdomRun()).runKingdomForHost({
      harness: deps.harness, castles, signal: kopts.notify ? new AbortController().signal : kopts.signal ?? signal, sink: wrappedSink, confirm, ask, env, detach: true, retainSessions: "queued",
      onWorkerEvent,
      ...(kopts.baseBranch ? { baseBranch: kopts.baseBranch } : {}),
      ...(kopts.kingdomId ? { kingdomId: kopts.kingdomId, resume: true } : {}),
      ...(kopts.resumeSessions ? { resumeSessions: kopts.resumeSessions } : {}),
      ...(kopts.notify ? { notify: true } : {}),
    });
    const kingdomGoal = (kopts?.goal ?? rawGoal ?? "").trim();
    const conc = warmConcurrency(env);
    const total = castles.length;
    const wt = worktreeMode(env);
    kingdomBus.clear(`kw-${deps.harness.session.id}`);
    (await loadKingdomChannel()).resolveKingdomBus(env, deps.harness.config.sessionDir).clear(`kw-${deps.harness.session.id}`);
    notifyStatus(ctl, `${total} gruppi · max ${conc} collaboratori`);
    for (const c of castles) {
      const dep = c.after && c.after.length ? theme.yellow(`  ⟸ dopo ${c.after.join(", ")}`) : theme.dim("  · base");
      ctl.refresh?.();
    }
    const live = createKingdomLive(ctl, theme, castles);
    const reports = await runKingdomWarm({
      harness: deps.harness,
      kingdomId: `kw-${deps.harness.session.id}`,
      castles,
      signal: kopts?.signal ?? signal,
      confirm,
      concurrency: conc,
      ask,
      onEvent: live.onEvent,
      retainSessions: "queued",
      worktree: wt,
      ...(kopts?.baseBranch ? { baseBranch: kopts.baseBranch } : {}),
      onNotice: (text) => notifyStatus(ctl, theme.accent("    ⎇ ") + theme.dim(text) + "\n"),
    });
    live.finish();
    const isolated = reports.some((r) => r.branch);
    const lines = reports
      .map((r) => {
        const mg = r.merge ? (r.merge.ok ? " · merge ✓" : ` · merge ✗ (${r.merge.conflict ? "conflitto" : tr("errore", "error")}, ramo ${r.branch} conservato)`) : "";
        return `[${r.slug}] ${r.ok ? "✓" : "✗"} (${r.rooms} attivita)${r.error ? ` errore: ${r.error}` : ""}${mg}: ${truncateCells(r.summary, 300)}`;
      })
      .join("\n");
    let index = "";
    try {
      const mem = RoomMemory.open(deps.harness.config.sessionDir, `kw-${deps.harness.session.id}`);
      const block = mem.indexBlock();
      if (block.trim()) index = `\n\nATTIVITA DEL PIANO (recall per il dettaglio):\n${block}`;
    } catch { }
    const conflicts = collectConflicts(reports);
    const stashList = formatConflictList(conflicts);
    const gitNote = isolated
      ? `\n\n[NOTA_GIT]
@stato[rami]: ogni collaboratore in worktree isolato; rami merge-ati nel ramo base
@conflitti[merge]: ${conflicts.length ? `${conflicts.map((r) => r.slug).join(", ")} NON merge-ati (rami conservati, risoluzione manuale)` : "nessuno"}
@azione[consegna]: verifica diff e controlli nel ramo base; push solo se richiesto dall'utente`
      : `\n\n[NOTA_GIT]
@stato[modifiche]: nel working tree, NON committate (i collaboratori non fanno git: working dir condivisa)
@azione[consegna]: verifica diff e controlli; commit e push solo se richiesti dall'utente`;
    const stashNote = stashList ? `\n\n${stashList}` : "";

    if (selfImproveEnabled(env) && reports.length && !signal.aborted) {
      ctl.setStatus(tr("verifica finale del piano", "final plan review"));
      try {
        const idxBlock = index ? index.replace(/^[\s\S]*?:\n/, "") : "";
        const verdict = await (await loadKingdomKpi()).runKingdomGate({
          harness: deps.harness,
          reports,
          goal: kingdomGoal,
          ...(idxBlock ? { roomIndex: idxBlock } : {}),
          signal,
        });
        ctl.setStatus(null);
        ctl.write("\n  " + (await loadKingdomKpi()).formatKingdomGate(verdict).split("\n").join("\n  ") + "\n");
      } catch {
        ctl.setStatus(null);
      }
    }

    return `PIANO COMPLETATO · ${reports.length} gruppi\n${lines}${index}${gitNote}${stashNote}`;
  },{supportsStarted:true});

  const sdir = deps.harness.config.sessionDir;
  const sid = deps.harness.session.id;
  const baseSink = makeSink(theme, terminalColumns, deps.harness.config.cwd, env, ctl, gobidgroup ? { sdir, sid } : undefined, false, name => deps.harness.host.toolOwner(name), deps.harness.config.memoryDir);
  const displaySession=deps.harness.session.id;
  const chatRender=new ModChatRender({registry:deps.harness.tools.middleware,signal,
    context:()=>deps.harness.host.currentContext().createToolContext?.(signal),theme:()=>theme,columns:()=>ctl.transcriptWidth?.()??ctl.conversationWidth?.()??terminalColumns(),
    alive:()=>deps.harness.session.id===displaySession,write:({event,display,groupTitle})=>baseSink(event,display,groupTitle)});
  ctl.review?.begin(rawGoal ?? input);
  ctl.setStatus(tr("avvio", "starting"));
  let turnFailed = false;
  let authFailure: AuthRecovery | undefined;
  const generation = new GenerationProgressTracker();
  const wrappedSink = (event: AgentEvent): void => {
    const progress = generation.observe(event);
    if(progress !== undefined)ctl.setGenerationProgress?.(progress);
    if (event.type === "error") authFailure = authenticationRecovery(event.providerId ?? deps.harness.providers.resolve(deps.harness.config.model)?.provider.id, event.message);
    if (event.type === "prompt_suggestion" && event.sessionId === deps.harness.session.id) ctl.setPromptSuggestion?.(event.prompt);
    if (event.type === "next_steps" && event.sessionId === deps.harness.session.id) ctl.setPromptSuggestion?.(event.steps.options[0]?.prompt ?? null);
    if (event.type === "turn_start" || event.type === "error"
      || event.type === "turn_end" && event.stopReason === "error") ctl.setPromptSuggestion?.(null);
    if (event.type === "error" || (event.type === "turn_end" && event.stopReason === "error")) turnFailed = true;
    ctl.review?.record(event);
    if (event.type === "usage" && stats.observe) stats.observe(event);
    if (event.type === "context_window") stats.context?.observe(deps.harness, event.ledger);
    if (event.type === "turn_end" && deps.harness.tools.middleware.has("session.measure")) sessionMeasureFor(deps.harness.tools.middleware, () => {
      const context = deps.harness.host.currentContext(), probe = new AbortController();
      try { return createModSession(context, () => context.createToolContext?.(probe.signal), () => deps.harness.session.id).usage({}) as { context?: unknown }; }
      finally { probe.abort(); }
    }).observe();
    if (event.type === "turn_end" && event.usage && !stats.observe) {
      stats.last = event.usage;
      stats.cost?.record(deps.harness.config.model, event.usage);
    }
    chatRender.push(event);
  };
  const inbox = ctl.userInbox ?? beginActiveTurnInbox();
  try {
    const turnInput = submittedParts ?? (imageParts && imageParts.length
      ? [{ type: "text" as const, text: input }, ...imageParts]
      : input);
    const vaultSessionId = deps.harness.session.id;
    const turnDeps = { ...deps.harness.deps(confirm), ...(onPromptAccepted ? { onPromptAccepted } : {}), restingCache: stats.restingCache?.forChat(deps.harness) };
    revalidateCommand?.();
    await runTurn({ ...commandTurnDeps(turnDeps, { skill, mcpPrompt, inspection }), ...(promptOrigin ? { promptOrigin } : {}), interactiveDisplay: true, ...(input === RUNTIME_EVENT_WAKE ? { runtimeEventOnly: true } : {}), ephemeralContext: relatedMemoryIndex, guardToolCall: call => guardPermissionMode(getPermMode(), call), handTerminal: terminalHandover({ ctl, theme, terminalColumns, signal, nativeScroll: env["TALOS_NATIVE_SCROLL"] === "1" }), requestVaultSecret:(request,requestSignal)=>requestVaultSecret({cwd:deps.harness.config.cwd,env,name:request.name,reason:request.reason,signal:AbortSignal.any([signal,requestSignal]),alive:()=>deps.harness.session.id===vaultSessionId,prompt:(label,options)=>ctl.promptInput(label,options)}), env: cloneRuntimeEnvironment(env, { TALOS_AUTO_TITLE: input === RUNTIME_EVENT_WAKE || promptOrigin?.kind === "plugin" ? "0" : "1" }), ask, spawnKingdom, onWorkerEvent, inbox }, input === RUNTIME_EVENT_WAKE ? "" : turnInput, wrappedSink, signal);
    if (turnFailed || signal.aborted) {
      if (authFailure && !signal.aborted && stdin.isTTY && stdout.isTTY) {
        await chatRender.finish();
        ctl.setStatus(null);
        await recoverProviderSignIn(authFailure, deps.harness, ctl, theme, terminalColumns, signal);
      }
      return;
    }

    if (!signal.aborted) await (await import("./sandbox-network-card.js")).offerDeniedSandboxHosts((question, options) => ask(question, options), env);

    if (gobidgroup && !signal.aborted) {
      const { finishOpenWork } = await import("../gobidgroup/end-of-work.js");
      await finishOpenWork({ harness: deps.harness, plan: gobidgroup, sessionId: sid, request: rawGoal ?? input, ...(rawGoal ? { goal: rawGoal } : {}), env, signal, inbox,
        reorganize: () => runTeamReviewer(deps, gobidgroup, sdir, sid, ctl, theme, terminalColumns, signal),
        notify: endOfWorkNotices(ctl, theme),
        resume: async (prompt) => {
          await runTurn({ ...deps.harness.deps(confirm), promptOrigin: { kind: "system" }, interactiveDisplay: true, ephemeralContext: relatedMemoryIndex, guardToolCall: call => guardPermissionMode(getPermMode(), call), ask, spawnKingdom, inbox }, prompt, wrappedSink, signal);
          return !turnFailed && !signal.aborted;
        } });
    }
  } catch (err) {
    if (signal.aborted) {
      ctl.setRoomStatus?.(null);
    } else {
      const message = err instanceof Error ? err.message : String(err);
      const providerId = deps.harness.providers.resolve(deps.harness.config.model)?.provider.id;
      const recovery = authenticationRecovery(providerId, message);
      ctl.review?.record({ type: "error", message, ...(providerId ? { providerId } : {}) });
      notifyStatus(ctl, theme.red(`\n  ${recovery ? authRecoveryNotice(recovery) : `${tr("Errore", "Error")}: ${runtimeError(message)}`}\n`));
      if (recovery && stdin.isTTY && stdout.isTTY) {
        await chatRender.finish(); ctl.setStatus(null);
        await recoverProviderSignIn(recovery, deps.harness, ctl, theme, terminalColumns, signal);
      }
    }
  } finally {
    await chatRender.finish();
    baseSink.close();
    ctl.review?.finish(signal.aborted);
    ctl.setStatus(null);
    if (gobidgroup) {
      gobidgroup.loadPlan(sdir, sid);
      const box = ctl.hasKingdomBoard() ? "" : renderGobidGroupStatus(gobidgroup.state(), theme, terminalColumns());
      if (box.trim()) ctl.refresh?.();
      const v = validateKingdom(gobidgroup.state());
      if (v.total > 0) {
        if (v.ok) {
          notifyStatus(ctl, theme.green(`\n  ${tr("✓ Lista verificata: {p0}/{p1} attività completate", "✓ List checked: {p0}/{p1} tasks completed", { p0: v.done, p1: v.total })}\n`));
        } else {
          const pending = v.pending.map((p) => tr("{name} da completare", "{name} to complete", { name: p }));
          const ko = v.failed.map((f) => tr("{name} non riuscita", "{name} failed", { name: f }));
          ctl.refresh?.();
        }
      }
    }
  }
}

async function runTeamReviewer(
  deps: ReplDeps,
  gobidgroup: GobidGroupRuntime,
  sdir: string,
  sid: string,
  ctl: InputControl,
  theme: TuiTheme,
  terminalColumns: () => number,
  signal: AbortSignal,
): Promise<void> {
  const digest = (await loadReviewer()).buildRoomMetricsDigest(gobidgroup.state());
  notifyStatus(ctl, theme.accent(`\n  ${tr("◳ Riordino il lavoro del team", "◳ Reorganizing the team's work")}`) + theme.dim(` ${tr("· guardo com'è andata finora e sistemo le attività rimaste", "· looking at how it went so far and adjusting the remaining tasks")}\n`));
  const base = deps.harness.deps(async () => true);
  const allow = new Set(["recall", "read_file", "list_dir", "glob", "grep", "web_fetch", "gobidgroup_note", "gobidgroup_skill", "gobidgroup_addtasks"]);
  const tools = new ToolRegistry();
  for (const name of base.tools.names()) {
    if (allow.has(name)) { const t = base.tools.get(name); if (t) tools.register(t); }
  }
  const session = Session.create(base.config.sessionDir, `rev-${sid}-${Date.now()}`);
  const config = { ...base.config, roomStoreId: sid, compaction: { ...base.config.compaction, perRoom: false } };
  const rdeps = { ...base, tools, session, config };
  let buf = "";
  const revCalls = new Map<string, ToolCallPart>();
  const sink = (event: AgentEvent): void => {
    ctl.review?.recordActor("revisore", event);
    if (event.type === "text") { buf += event.delta; ctl.setStatus(tr("revisione", "reviewing")); }
    else if (event.type === "tool_call") {
      if (buf.trim()) { notifyStatus(ctl, theme.dim("  " + buf.trim().split("\n").join("\n  ")) + "\n"); buf = ""; }
      revCalls.set(event.call.id, event.call);
      notifyStatus(ctl, theme.dim(`  ◦ [revisore] ${toolLabel(event.call.name)}(${toolArg(event.call)})`));
    } else if (event.type === "tool_result") {
      const rcall = revCalls.get(event.result.callId);
      const rsum = event.result.isError ? readableFailure(rcall, event.result.output) ?? firstLinePreview(event.result.output) : ((rcall ? toolHeadline(rcall, event.result.output, false) : null) ?? firstLinePreview(event.result.output));
      notifyStatus(ctl, theme.dim(` ⎿ ${rsum}`));
    } else if (event.type === "done") {
      if (buf.trim()) { notifyStatus(ctl, theme.dim("  " + buf.trim().split("\n").join("\n  ")) + "\n"); buf = ""; }
    }
  };
  try {
    await runTurn(rdeps, (await loadReviewer()).buildReviewerPrompt(digest), sink, signal);
  } catch (err) {
    notifyStatus(ctl, theme.dim(`  revisore interrotto: ${(err as Error).message}\n`));
  }
  gobidgroup.loadPlan(sdir, sid);
}

export type TranscriptControl = Partial<Pick<InputControl, "replaceTail" | "handlesInterruptionNotice" | "showBackgroundCompletion" | "setBackgroundRead" | "clearBackgroundRead" | "registerCommandBackground" | "clearCommandBackground" | "markResponseStarted" | "setStreamingPreview" | "batchTranscript" | "fold" | "openFold" | "closeFold" | "updateFold" | "updateFoldSummary" | "registerToolRegion" | "submitExternal">> & Pick<InputControl, "write" | "setStatus" | "setTokens" | "logLength" | "refresh"
  | "setCompacting" | "setStatusTool" | "setRoomStatus" | "setSessionNaming" | "setLogLine" | "getLogLine"
  | "acceptQueuedMessage" | "pauseQueuedMessages" | "queueQuestion" | "turnFinished" | "review"> & Partial<Pick<InputControl, "conversationWidth" | "quietDiscovery" | "appendCommandOutput" | "setLiveRows" | "clearLiveRows"
  | "transcriptWidth" | "transcriptPosition" | "updateTaskChapters" | "setTurnActive">>;

const SETS_UP_TASKS = /^(?:gobidgroup_\w+|resolve|execute|tool_invoke|run_program|ask_user|suggest_prompt|bash_output)$/;

export function makeSink(theme: TuiTheme, physicalColumns: () => number, cwd: string, env: NodeJS.ProcessEnv,
  ctl: TranscriptControl, plan?: { sdir: string; sid: string }, mode: boolean | "session" = false, extensionOwner?: (name: string) => string | undefined, memoryDir?: string, now: () => number = Date.now) {
  const replay = mode !== false, past = mode === true;
  const terminalColumns = () => ctl.transcriptWidth?.() ?? ctl.conversationWidth?.() ?? physicalColumns();
  const position = (): number => ctl.transcriptPosition?.() ?? 0;
  const pauseTask = (): void => ctl.updateTaskChapters?.(chapters => pauseChapter(chapters, position(), now()));
  const continueTask = (): void => ctl.updateTaskChapters?.(chapters => resumeChapter(chapters, position(), now()));
  const markedAt = new Map<string, number>(), planTotals = new Map<string, number>();
  const taskTotal = (group: string): number | undefined => planTotals.get(group)
    ?? (plan ? GobidGroupPlanStore.open(plan.sdir, plan.sid).castle(group)?.tasks.length : undefined);
  const followMarks = (output: string, at: number): void => {
    for (const mark of taskMarks(output)) {
      const total = taskTotal(mark.task.group);
      ctl.updateTaskChapters?.(chapters => applyTaskMark(chapters, { ...mark, task: { ...mark.task, ...(total ? { total } : {}) } }, at, now()));
    }
  };
  const memorySource = themedMemorySource(memoryDir, () => theme);
  const memoryDetails = memoryDetailsOf(memorySource);
  let extensionTree = false;
  const turnSummary = new TurnSummary(now);
  const activities = new OpenActivities();
  const reasoning = new ReasoningTranscript(ctl,theme,terminalColumns,replay);
  let textBuffer = "";
  let assistantSegments = 0;
  let worked = false;
  let turnOpen = false;
  let assistantStarted = false;
  let assistantClosed = false;
  const writeNotice = (text: string, failed = false): void => {
    notifyStatus(ctl, text, failed);
  };
  const writeWarning = (text: string): void => {
    ctl.setRoomStatus?.(null);
    const rows = wrapText(text, Math.max(8, terminalColumns() - 4), true);
    ctl.write("\n" + rows.map(row => theme.yellow(`  ${row}`)).join("\n") + "\n");
  };
  const calls = new Map<string, ToolCallPart>();
  const preContent = new Map<string, string>();
  const commandCards = new Map<string, { index: number; firstRow: string; columns: number; end: number; header: string }>();
  const wrappers = new Map<string, { child: boolean; output?: string; isError?: boolean }>();
  const mcpCards = new Map<string, { index: number; end: number; header: string }>();
  const toolCards = new Map<string, { index: number; end: number; header: string; failedHeader: string; painted?: { prefix: string; label: string; width: number } }>();
  const workflowCards = new Map<string, WorkflowLiveCard>();
  const teamCards = new Map<string, TeamLiveCard>();
  const skillCards = new Map<string, { index: number; header: string; name: string }>();
  const discoveryCards = new Map<string, { index: number; header: string }>();
  const backgroundPolls = new Map<string, string>();
  let newInputTok = 0;
  let cacheTok = 0;
  let outTok = 0;
  let lastTruncated = false;
  const roomStart = new Map<string, number>();
  const summarized = new Set<string>();
  const PREVIEW_MS = 120, PREVIEW_CHARS = 4000;
  let previewTimer: ReturnType<typeof setTimeout> | undefined, previewAt = 0;
  const clearPreview = (): void => {
    if (previewTimer) { clearTimeout(previewTimer); previewTimer = undefined; }
    ctl.setStreamingPreview?.(null);
  };
  const publishPreview = (): void => {
    previewTimer = undefined; previewAt = Date.now();
    const raw = stripIncompleteToolMarkup(textBuffer);
    if (!raw) { ctl.setStreamingPreview?.(null); return; }
    let tail = raw;
    if (tail.length > PREVIEW_CHARS) { const cut = tail.indexOf("\n", tail.length - PREVIEW_CHARS); tail = cut < 0 ? tail.slice(-PREVIEW_CHARS) : tail.slice(cut + 1); }
    const rows = renderAssistantSegment(tail, theme, terminalColumns(), { cwd, env }, "progress", assistantSegments + 1).replace(/^\n+|\n+$/g, "").split("\n");
    ctl.setStreamingPreview?.(rows);
  };
  const schedulePreview = (): void => {
    if (replay || !ctl.setStreamingPreview || previewTimer) return;
    previewTimer = setTimeout(publishPreview, Math.max(0, PREVIEW_MS - (Date.now() - previewAt)));
    previewTimer.unref?.();
  };
  const flushText = (phase: "progress" | "final" = "progress"): void => {
    const text = stripToolMarkup(textBuffer).trimEnd();
    if (!text && !textBuffer) { if (previewTimer) clearPreview(); }
    if (text) {
      turnSummary.answer(text);
      clearPreview();
      if (!replay) ctl.markResponseStarted?.();
      const sequence = assistantSegments + 1;
      const kind = !assistantStarted
        ? (phase === "final" ? "only" : "start")
        : phase === "final" ? "final" : "progress";
      if (phase === "final" && worked) ctl.write(renderAnswerRule(theme, terminalColumns()));
      ctl.write(renderAssistantSegment(text, theme, terminalColumns(), { cwd, env }, kind, sequence));
      assistantSegments = sequence;
      assistantStarted = true;
    }
    textBuffer = "";
  };
  const closeAssistant = (status: "completed" | "error" = "completed"): void => {
    if (assistantClosed || !assistantStarted) return;
    const ending = renderAssistantTurnEnd(theme, assistantSegments, status);
    if (ending) ctl.write(ending);
    assistantClosed = true;
  };
  const ensureAssistantStarted = (): void => {
    if (assistantStarted) return;
    ctl.write(renderAssistantTurnStart(theme, terminalColumns()));
    assistantStarted = true;
  };
  let liveDot: { index: number; name: string; tail: string } | null = null;
  let liveFrame = 0;
  let dotTimer: ReturnType<typeof setInterval> | undefined;
  const stopDot = (settle = true): void => {
    if (dotTimer) { clearInterval(dotTimer); dotTimer = undefined; }
    if (settle && liveDot && ctl.setLogLine) {
      ctl.setLogLine(liveDot.index, fitLine(" " + theme.muted("◇ ") + liveDot.tail, terminalColumns() - 1));
    }
    liveDot = null;
  };
  const startDot = (index: number, name: string, tail: string): void => {
    stopDot(false);
    if (!ctl.setLogLine || replay) return;
    liveDot = { index, name, tail };
    liveFrame = 0;
    dotTimer = setInterval(() => {
      if (!liveDot || !ctl.setLogLine) return;
      liveFrame += motionStep();
      ctl.setLogLine(liveDot.index, fitLine(" " + pulseDot(liveDot.name, liveFrame) + " " + liveDot.tail, terminalColumns() - 1));
    }, 140);
  };
  const beginCommand = (): void => {
    flushText();
    ensureAssistantStarted();
    stopDot();
    ctl.write("\n");
  };
  const renderEvent = (event: AgentEvent,display?:string): void => {
    switch (event.type) {
      case "context_window":
        ctl.refresh?.();
        break;
      case "turn_start":
        turnOpen = true;
        if (!past) ctl.setTurnActive?.(true);
        if (assistantClosed) {
          assistantSegments = 0;
          assistantStarted = false;
          assistantClosed = false;
        }
        turnSummary.start();
        activities.reset();
        ctl.setStatus(tr("Pensa al prossimo passo", "Planning the next step"));
        ctl.setStatusTool?.(null);
        stopDot();
        break;
      case "turn_end":
        if (event.usage) {
          newInputTok += event.usage.inputTokens;
          cacheTok += (event.usage.cacheReadTokens ?? 0) + (event.usage.cacheWriteTokens ?? 0);
          outTok += event.usage.outputTokens;
          ctl.setTokens(newInputTok, cacheTok, outTok);
        }
        lastTruncated = event.stopReason === "max_tokens";
        if (event.stopReason === "max_tokens") {
          notifyStatus(ctl, theme.dim(`\n  ${tr("Output al limite del modello: continuo automaticamente…", "Model output limit reached: continuing automatically…")}\n`));
        }
        break;
      case "budget_warning": flushText(); writeWarning(budgetWarningText(event)); break;
      case "status":
        if(display!==undefined){if(display)ctl.write("\n"+display+"\n");break;}
        if (event.category === "context") break;
        if (event.category === "fallback") { flushText(); writeWarning(fallbackNotice(event)); break; }
        if (event.category === "sleep") { flushText(); ctl.write(sleepNotice(event.sleptMs ?? 0, terminalColumns(), theme.dim)); break; }
        ctl.setStatus(event.label);
        {
          const limit = event.label.match(/^Limite sessione di 5 ore raggiunto · reset alle (.+?) · riprendo automaticamente al reset · Esc per annullare$/);
          if (limit) {
            flushText();
            const time = limit[1]!;
            writeWarning(tr("Limite della sessione raggiunto · reset alle {time}", "You've hit your session limit · resets {time}", { time }));
            writeWarning(tr("Ripresa automatica alle {time} · Esc per annullare", "Continuing automatically at {time} · esc to cancel", { time: time.replace(/\s*\([^)]*\)$/, "") }));
          }
        }
        break;
      case "reasoning":
        flushText();ensureAssistantStarted();reasoning.append(event.delta);
        break;
      case "advisor": {
        if (event.phase === "start") { ctl.setStatus(tr("Consulto l'advisor · {model}", "Advising · {model}", { model: event.model })); break; }
        const line = advisorTranscriptLine(event);
        if (line) { flushText(); ctl.write("\n" + (event.phase === "unavailable" ? theme.yellow("  " + line) : theme.dim(" └ " + line)) + "\n"); }
        break;
      }
      case "next_steps":
        flushText();
        ctl.write(renderAssistantSegment(nextStepsMarkdown(event.steps), theme, terminalColumns()));
        break;
      case "text":
        if(display!==undefined){flushText();ensureAssistantStarted();if(display){if(!replay)ctl.markResponseStarted?.();ctl.write(display+"\n");}break;}
        ctl.setStatus(tr("Scrive la risposta", "Writing response"));
        ctl.setStatusTool?.(null);
        stopDot();
        textBuffer += event.delta;
        schedulePreview();
        break;
      case "tool_call": {
        if (event.parentId) {
          const parent = wrappers.get(event.parentId);
          if (parent) parent.child = true;
        }
        worked = true;
        calls.set(event.call.id, event.call);
        if (event.call.name === "bash_output") {
          const id = typeof event.call.input.id === "string" ? event.call.input.id.trim() : "";
          if (!past && id) ctl.setBackgroundRead?.(event.call.id, id);
          ctl.setStatus(tr("Controllo comando", "Checking command"));
          break;
        }
        if (event.call.name === "execute" || event.call.name === "tool_invoke" || event.call.name === "run_program" || event.call.name === "apply_patch") {
          if (textBuffer.trim()) { flushText(); }
          wrappers.set(event.call.id, { child: false });
          ctl.setStatus(activities.start(event.call));
          break;
        }
        if(display!==undefined){
          beginCommand();if(display)ctl.write(display+'\n');
          ctl.setStatus(activities.start(event.call));ctl.setStatusTool?.(event.call.name);
          if(!replay&&event.call.name==='write_file'&&event.call.input.vault_env===undefined&&typeof event.call.input.path==='string'){
            const path=isAbsolute(event.call.input.path)?event.call.input.path:resolve(cwd,event.call.input.path);preContent.set(event.call.id,existsSync(path)?safeRead(path):'');
          }
          break;
        }
        if (event.call.name === "resolve") {
          flushText();
          ensureAssistantStarted();
          const header = discoveryNotice(event.call, terminalColumns(), theme.dim);
          const quiet = ctl.quietDiscovery?.() ?? false;
          if (!quiet) ctl.write("\n" + header + "\n");
          discoveryCards.set(event.call.id, { index: quiet ? -1 : ctl.logLength() - 1, header });
          ctl.setStatus(activities.start(event.call));
          ctl.setStatusTool?.(event.call.name);
          break;
        }
        const skillName = loadedSkill(event.call);
        if (skillName !== undefined) {
          beginCommand();
          const rows = skillPreview(skillName, theme, terminalColumns());
          const index = ctl.logLength();
          ctl.write(rows.join("\n") + "\n");
          skillCards.set(event.call.id, { index, header: rows[0]!, name: skillName });
          ctl.setStatus(tr("Lettura skill {name}", "Reading skill {name}", { name: skillName }));
          ctl.setStatusTool?.(event.call.name);
          break;
        }
        if (event.call.name === "ask_user" && ctl.queueQuestion) {
          flushText();
          ctl.setStatus(tr("Risposta in attesa", "Awaiting answer"));
          break;
        }
        if (mcpName(event.call.name)) {
          beginCommand();
          const rows = mcpPreview(event.call, theme, terminalColumns());
          const index = ctl.logLength();
          ctl.write(rows.join("\n") + "\n");
          mcpCards.set(event.call.id, { index, end: ctl.logLength(), header: rows[0]! });
          ctl.setStatus(tr("Esegue {name}", "Calling {name}", { name: mcpName(event.call.name) ?? event.call.name }));
          ctl.setStatusTool?.(event.call.name);
          break;
        }
        const source = event.call.name === "bash" ? commandSource(event.call) : undefined;
        if (source !== undefined) {
          beginCommand();
          const columns = terminalColumns();
          const preview = commandPreview(source, theme, columns, "running", commandDescription(event.call));
          ctl.write(preview.lines.join("\n") + "\n");
          commandCards.set(event.call.id, { index: ctl.logLength() - preview.lines.length,
            firstRow: preview.firstRow, columns, end: ctl.logLength(), header: preview.lines[0]! });
          if (!past) ctl.registerCommandBackground?.(event.call.id, ctl.logLength(), source);
          ctl.setStatus(activities.start(event.call));
          ctl.setStatusTool?.(event.call.name);
          break;
        }
        if (event.call.name === "gobidgroup_mark") {
          if (textBuffer.trim()) { flushText(); }
          calls.set(event.call.id, event.call);
          markedAt.set(event.call.id, position());
          if (ctl.updateTaskChapters) break;
          const task = String(event.call.input["task"] ?? "");
          const slug = String(event.call.input["group"] ?? event.call.input["castle"] ?? "master");
          const st = String(event.call.input["status"] ?? "completed");
          const where = slug === "master" ? "" : `${slug}/`;
          if (st === "running") ctl.setRoomStatus?.(taskActivityLabel(`${where}${task}`, "running"), "running");
          else if (st === "failed") ctl.setRoomStatus?.(taskActivityLabel(`${where}${task}`, "failed"), "failed");
          else ctl.setRoomStatus?.(taskActivityLabel(`${where}${task}`, "completed"), "done");
          break;
        }
        flushText();
        ensureAssistantStarted();
        if (!extensionTree) ctl.write("\n");
        const gitSum = event.call.name === "bash" ? gitSummary(String(event.call.input["command"] ?? "")) : null;
        ctl.setStatus(activities.start(event.call));
        ctl.setStatusTool?.(event.call.name);
        calls.set(event.call.id, event.call);
        if (!replay && event.call.name === "write_file" && event.call.input.vault_env === undefined) {
          const p = event.call.input["path"];
          if (typeof p === "string" && p) {
            const abs = isAbsolute(p) ? p : resolve(cwd, p);
            preContent.set(event.call.id, existsSync(abs) ? safeRead(abs) : "");
          }
        }
        const pathArg = event.call.input["path"];
        const label = gitSum ? "Git" : toolLabel(event.call.name);
        const argText = livePreview(gitSum ?? toolArg(event.call), terminalColumns() - terminalWidth(label) - 9);
        const argRendered = typeof pathArg === "string" && pathArg && argText === fileLabel(pathArg)
          ? fileLink(isAbsolute(pathArg) ? pathArg : resolve(cwd, pathArg), theme.dim(argText))
          : theme.dim(argText);
        const nameRendered = theme.bold(theme.silver(label));
        const tail = nameRendered + " " + argRendered;
        const colored = theme.bold("x") !== "x" && event.call.name !== "ask_user" && !(typeof pathArg === "string" && pathArg && argText === fileLabel(pathArg));
        const painted = colored ? { prefix: extensionTree ? " ├─ " : " ", label: label + (label.includes(" ") ? "  " : " ") + plainText(argText), width: Math.max(1, terminalColumns() - (extensionTree ? 5 : 2)) } : undefined;
        const header = painted ? painted.prefix + paintOperation(painted.label, "running", painted.width, theme)
          : fitLine(" " + theme.accent(extensionTree ? "├─ " : "▸ ") + tail, terminalColumns() - 1);
        const index = ctl.logLength();
        ctl.write(header + "\n");
        toolCards.set(event.call.id, { index, end: ctl.logLength(), header, failedHeader: fitLine(" " + theme.red(extensionTree ? "├─ " : "× ") + tail, terminalColumns() - 1), ...(painted ? { painted } : {}) });
        if (!past && event.call.name === "workflow" && event.call.input["action"] === "run" && typeof event.call.input["name"] === "string") {
          workflowCards.get(event.call.id)?.stop();
          workflowCards.set(event.call.id, new WorkflowLiveCard({ key: event.call.id, index, name: event.call.input["name"], target: ctl, source: commandWorkflowJobs, style: theme }));
        }
        if (!past && (event.call.name === "team_engage" || event.call.name === "agent")) {
          const slugs = teamSlugs(event.call.name, event.call.input), description = event.call.input["description"];
          teamCards.get(event.call.id)?.stop();
          teamCards.set(event.call.id, new TeamLiveCard({ key: event.call.id, index, target: ctl, source: teamChanges, style: theme,
            owns: member => event.call.name === "agent" ? member.description === description : slugs.includes(member.slug),
            activity: slug => ctl.review?.sessions.activityOf(slug) }));
        }
        if (event.call.name === "ask_user") startDot(ctl.logLength() - 1, event.call.name, tail);
        break;
      }
      case "tool_output":
        if (mcpCards.has(event.callId)) mcpCards.set(event.callId, showMcpProgress(ctl, mcpCards.get(event.callId)!, event.chunk, theme, terminalColumns()));
        else if (!past) ctl.appendCommandOutput?.(event.callId, event.chunk);
        break;
      case "tool_result": {
        ctl.clearCommandBackground?.(event.result.callId);
        ctl.clearBackgroundRead?.(event.result.callId);
        ctl.setStatus(activities.finish(event.result.callId));
        stopDot();
        const call = calls.get(event.result.callId);
        if (call?.name === "gobidgroup_mark") followMarks(event.result.output, markedAt.get(call.id) ?? position());
        markedAt.delete(event.result.callId);
        const planned = call?.name === "gobidgroup_plan" ? plannedTasks(event.result.output) : undefined;
        if (planned) planTotals.set(planned.group, planned.total);
        const before = preContent.get(event.result.callId);
        if (call?.name === "bash") turnSummary.command();
        const launched = backgroundTaskId(event.result.output);
        if (call && launched) rememberProcess(launched, call, replay ? "replay" : "live");
        rememberComputerTargets(event.result.output);
        calls.delete(event.result.callId);
        preContent.delete(event.result.callId);
        const liveCard = workflowCards.get(event.result.callId) ?? teamCards.get(event.result.callId);
        workflowCards.get(event.result.callId)?.result(event.result.isError ? "" : event.result.output);
        workflowCards.delete(event.result.callId);
        teamCards.get(event.result.callId)?.result(Boolean(event.result.isError) || call?.name === "agent" && call.input["background"] === false);
        teamCards.delete(event.result.callId);
        const toolCard = toolCards.get(event.result.callId);
        toolCards.delete(event.result.callId);
        if (event.parentId) {
          const parent = wrappers.get(event.parentId);
          if (parent) { parent.output = event.result.output; parent.isError = event.result.isError; }
        }
        if(display!==undefined){
          flushText();ensureAssistantStarted();
          skillCards.delete(event.result.callId);mcpCards.delete(event.result.callId);commandCards.delete(event.result.callId);
          if(call?.name==='write_file'&&call.input.vault_env===undefined&&!event.result.isError)ctl.review?.change(call.id,{before:call.input.append===true?'':before,after:String(call.input.content??''),scope:call.input.append===true?'append':'file'});
          if(display)ctl.write(display+'\n');break;
        }
        const discoveryCard = discoveryCards.get(event.result.callId);
        if (discoveryCard) {
          discoveryCards.delete(event.result.callId);
          const missing = event.result.isError ? discoveryMissing(event.result.output) : null;
          if (call && event.result.isError && !discoveryCorrection(event.result.output)) {
            const width = terminalColumns();
            const notice = missing ? discoveryNotice(call, width, theme.yellow, "partial", missing) : discoveryNotice(call, width, theme.red, "failed");
            if (discoveryCard.index < 0) ctl.write("\n" + notice + "\n");
            else if (!ctl.getLogLine || ctl.getLogLine(discoveryCard.index) === discoveryCard.header) ctl.setLogLine?.(discoveryCard.index, notice);
          }
          break;
        }
        if (call?.name === "bash_output") {
          const id = String(call.input["id"] ?? call.id);
          const snapshot = JSON.stringify([event.result.isError ?? false, event.result.output, event.result.media]);
          if (backgroundPolls.get(id) === snapshot) break;
          backgroundPolls.set(id, snapshot);
          if(!event.result.isError&&isRunningBackgroundOutput(event.result.output))break;
          const terminal = /^(shell\d+|bg\d+) \[(done|failed|killed)(?: · uscita -?\d+)?\]/.exec(plainText(event.result.output).trimStart());
          if (terminal && (!event.result.isError || terminal[2] !== "done") && ctl.showBackgroundCompletion?.(terminal[1]!)) break;
          flushText();
          ensureAssistantStarted();
          ctl.write("\n" + processRow(call, event.result, theme, terminalColumns(), replay ? "replay" : "live") + "\n");
          break;
        }
        const skillCard = skillCards.get(event.result.callId);
        if (skillCard) {
          skillCards.delete(event.result.callId);
          const failed = Boolean(event.result.isError || /^(?:errore:|skill sconosciuta:)/i.test(event.result.output));
          const state = failed ? "error" : "ok";
          const retained = !ctl.getLogLine || ctl.getLogLine(skillCard.index) === skillCard.header;
          if (retained && ctl.setLogLine) ctl.setLogLine(skillCard.index, skillHeader(state, theme, terminalColumns()));
          else ctl.write("\n" + skillPreview(skillCard.name, theme, terminalColumns(), state).join("\n") + "\n");
          if (failed) ctl.write(commandOutput(event.result.output, theme, terminalColumns(), true).join("\n") + "\n");
          break;
        }
        const wrapper = wrappers.get(event.result.callId);
        if (wrapper) {
          wrappers.delete(event.result.callId);
          if (wrapper.child && (!event.result.isError || wrapper.isError && wrapper.output === event.result.output)) break;
          flushText();
          ensureAssistantStarted();
          const code = call && programCode(call);
          const source = code === undefined ? call && commandSource(call) : undefined;
          const note = source !== undefined ? backgroundNote(event.result.output, event.result.isError) : undefined;
          if (note) {
            ctl.write("\n" + commandHeader(commandPreview(source!, theme, terminalColumns(), "background", commandDescription(call)).firstRow, "background", theme, terminalColumns(), note) + "\n");
            break;
          }
          if (code !== undefined) {
            ctl.write("\n" + commandHeader(programTitle(code), commandResultState(event.result.output, event.result.isError),
              theme, terminalColumns(), undefined, programLabel()) + "\n");
          } else if (source !== undefined) {
            ctl.write("\n" + commandPreview(source, theme, terminalColumns(),
              commandResultState(event.result.output, event.result.isError), commandDescription(call)).lines.join("\n") + "\n");
          } else {
            ctl.write("\n" + fitLine((event.result.isError ? theme.red("  × ") : theme.green("  ● "))
              + toolLabel(call?.name ?? "execute"), terminalColumns() - 1) + "\n");
          }
          ctl.write(commandOutput(userQuestionOutput(call, event.result), theme, terminalColumns(), event.result.isError).join("\n") + "\n");
          break;
        }
        const mcpCard = mcpCards.get(event.result.callId);
        if (mcpCard && call) {
          flushText();
          const state = event.result.isError ? "error" : "ok";
          const retained = !ctl.getLogLine || ctl.getLogLine(mcpCard.index) === mcpCard.header;
          if (retained) ctl.setLogLine?.(mcpCard.index, mcpHeader(state, theme, terminalColumns()));
          if (!retained || !ctl.setLogLine || ctl.logLength() !== mcpCard.end) {
            ctl.write("\n" + mcpPreview(call, theme, terminalColumns(), state).join("\n") + "\n");
          }
          ctl.write(mcpOutput(event.result.output, event.result.isError, theme, terminalColumns()).join("\n") + "\n");
          mcpCards.delete(event.result.callId);
          break;
        }
        const card = commandCards.get(event.result.callId);
        if (card && call) {
          const state = commandResultState(event.result.output, event.result.isError);
          const retained = !ctl.getLogLine || (ctl.getLogLine(card.index) === card.header
            && ctl.getLogLine(card.index + 1) === commandPreview(commandSource(call)!, theme, card.columns, "running", commandDescription(call)).lines[1]);
          const note = backgroundNote(event.result.output, event.result.isError);
          if (note && retained && ctl.setLogLine && ctl.logLength() === card.end) {
            const header = commandHeader(card.firstRow, state, theme, card.columns, note);
            ctl.setLogLine(card.index, header);
            const task = backgroundTaskId(event.result.output);
            if (task && !replay) backgroundRows.set(task, { index: card.index, firstRow: card.firstRow, columns: card.columns, header });
            commandCards.delete(event.result.callId);
            break;
          }
          if (note) {
            flushText();
            ctl.write("\n" + commandHeader(card.firstRow, state, theme, terminalColumns(), note) + "\n");
            commandCards.delete(event.result.callId);
            break;
          }
          if (retained) ctl.setLogLine?.(card.index, commandHeader(card.firstRow, state, theme, card.columns));
          if (ctl.logLength() !== card.end || !ctl.setLogLine || !retained) {
            flushText();
            ctl.write("\n" + commandPreview(commandSource(call)!, theme, terminalColumns(), state, commandDescription(call)).lines.join("\n") + "\n");
          }
          ctl.write(commandOutput(userQuestionOutput(call, event.result), theme, terminalColumns(), event.result.isError).join("\n") + "\n");
          commandCards.delete(event.result.callId);
          break;
        }
        if (call && !event.result.isError && call.name === "write_file" && call.input.vault_env === undefined) {
          ctl.review?.change(call.id, { before: call.input["append"] === true ? "" : before,
            after: String(call.input["content"] ?? ""), scope: call.input["append"] === true ? "append" : "file" });
        }
        if (plan && call && call.name === "gobidgroup_mark" && !event.result.isError) {
          trackRoomTokens(plan, call, event.result.output, outTok, roomStart, summarized, ctl, theme, terminalColumns());
        }
        if (call && call.name === "gobidgroup_mark" && !event.result.isError) {
          const task = String(call.input["task"] ?? "");
          const slug = String(call.input["group"] ?? call.input["castle"] ?? "master");
          const st = String(call.input["status"] ?? "completed");
          const where = slug === "master" ? "" : `${slug}/`;
          if (ctl.updateTaskChapters) break;
          if (st === "running") ctl.setRoomStatus?.(taskActivityLabel(`${where}${task}`, "running"), "running");
          else if (st === "failed") ctl.setRoomStatus?.(taskActivityLabel(`${where}${task}`, "failed"), "failed");
          else ctl.setRoomStatus?.(taskActivityLabel(`${where}${task}`, "completed"), "done");
          break;
        }
        const notice = call && !event.result.isError
          ? renderGobidGroupToolNotice(call, event.result.output, theme, terminalColumns())
          : null;
        if (notice) {
          if (toolCard?.painted && ctl.setLogLine && (!ctl.getLogLine || ctl.getLogLine(toolCard.index) === toolCard.header))
            ctl.setLogLine(toolCard.index, operationRows(toolCard.painted.label, "", false, toolCard.painted.width, toolCard.painted.prefix, theme)[0]);
          notifyStatus(ctl, notice);
          break;
        }
        const diff = call && !event.result.isError
          ? fileChangeDiff(call, before ?? "", event.result.output, theme, terminalColumns())
          : undefined;
        if (diff) {
          turnSummary.change(String(call!.input["path"] ?? ""), diff.added, diff.deleted);
          const retained = Boolean(toolCard && (!ctl.getLogLine || ctl.getLogLine(toolCard.index) === toolCard.header));
          const change = fileChangeRows(diff, theme, terminalColumns());
          if (toolCard && retained && ctl.setLogLine && toolCard.end === ctl.logLength()) ctl.setLogLine(toolCard.index, change.header);
          else ctl.write("\n" + change.header + "\n");
          const draw = (): void => {
            ctl.write(change.visible.join("\n") + "\n");
            if (!change.hidden.length) return;
            if (ctl.fold && ctl.logLength() >= 0) {
              const start = ctl.logLength();
              ctl.write(change.hidden.join("\n") + "\n");
              ctl.fold(start, ctl.logLength(), change.summary);
            } else ctl.write(fitLine(change.summary + withKeys(" · Ctrl+O"), terminalColumns() - 1) + "\n");
          };
          if (ctl.batchTranscript) ctl.batchTranscript(draw); else draw();
          break;
        }
        let finalHeader = toolCard?.header;
        const memoryInput = call && !event.result.isError ? savedMemoryInput(call.name, call.input) : undefined;
        const savedMemory = memoryInput ? memoryCard(memoryInput, terminalColumns(), theme, memoryDetails(event.result.callId, memoryInput)) : null;
        const drawMemory = (): void => { if (savedMemory) { writeMemoryCard({ write: text => ctl.write(text) }, savedMemory); ctl.write("\n"); } };
        const drawTeamMessages = (): void => {
          if (!call || event.result.isError) return;
          const messages = teamMessagesOf(call.name, call.input, plainText(event.result.output)), shown = replay ? messages : seenTeamMessages.unseen(messages);
          const draw = (): void => { for (const message of shown) { writeTeamMessage(ctl, message, terminalColumns(), theme); if (message.from) seenTeamMessages.add(message); } };
          if (shown.length) { if (ctl.batchTranscript) ctl.batchTranscript(draw); else draw(); }
        };
        if (toolCard?.painted) {
          const publicOutput = !event.result.isError && call && teamToolSummary(call.name, event.result.output) || userQuestionOutput(call, event.result);
          const summary = event.result.isError ? readableFailure(call, publicOutput) : call ? toolHeadline(call, publicOutput, false) : null;
          const [header, details] = operationRows(toolCard.painted.label, summary ?? liveResultSummary(publicOutput, null, terminalColumns()),
            operationFailed(call, event.result.output, event.result.isError), toolCard.painted.width, toolCard.painted.prefix, theme);
          finalHeader = header;
          if (toolCard.end === ctl.logLength() && ctl.setLogLine && (!ctl.getLogLine || ctl.getLogLine(toolCard.index) === toolCard.header)) ctl.setLogLine(toolCard.index, savedMemory ? "" : finalHeader);
          else if (!savedMemory) ctl.write("\n" + finalHeader + "\n");
          if (details.length && !savedMemory && !liveCard?.following) ctl.write(details.map(row => (extensionTree ? " │ " : "") + row).join("\n") + "\n");
          drawMemory();
          drawTeamMessages();
          break;
        }
        if (toolCard && event.result.isError) {
          finalHeader = toolCard.failedHeader;
          if (toolCard.end === ctl.logLength() && (!ctl.getLogLine || ctl.getLogLine(toolCard.index) === toolCard.header)) ctl.setLogLine?.(toolCard.index, finalHeader);
        }
        if (toolCard && toolCard.end !== ctl.logLength()) ctl.write("\n" + finalHeader + "\n");
        const answer = userAnswerText(call, event.result);
        if (!toolCard && call?.name === "ask_user") ctl.write("\n" + userQuestionRows(call.input["question"], terminalColumns(), theme).join("\n") + "\n");
        if (call && answer) {
          ctl.write(userAnswerRows(answer, userAnswerHref(event.result.callId, call.input["question"], answer), terminalColumns(), theme, extensionTree ? " │ " : "").join("\n") + "\n");
        } else {
          const publicOutput = !event.result.isError && call && teamToolSummary(call.name, event.result.output) || userQuestionOutput(call, event.result);
          const summary = liveResultSummary(publicOutput,
            event.result.isError ? readableFailure(call, publicOutput) : call ? toolHeadline(call, publicOutput, false) : null, terminalColumns() - (extensionTree ? 3 : 0));
          ctl.write(
            theme.dark(extensionTree ? " │  └ " : " └ ") + (extensionTree && event.result.isError ? theme.red("× ") : "") +
              (event.result.isError ? theme.red(summary) : theme.dim(summary)) + "\n",
          );
        }
        drawMemory();
        drawTeamMessages();
        break;
      }
      case "session_naming":
        ctl.setSessionNaming?.(event.phase, event.title);
        break;
      case "compacting":
        stopDot();
        flushText();
        ctl.setCompacting?.(true, event.reason);
        break;
      case "compaction_end":
        ctl.setCompacting?.(false);
        break;
      case "compacted": {
        stopDot();
        flushText();
        const head = "\n " + theme.dim("✻ ") + theme.silver(tr("Chat riassunta per fare spazio", "Chat summarized to free up space"))
          + theme.dim(` · ${formatTokenCount(event.tokensBefore)} → ${formatTokenCount(event.tokensAfter)} token`);
        const fold = (ctl as Partial<Pick<InputControl, "fold">>).fold;
        if (event.summary && fold) {
          const width = Math.max(20, terminalColumns() - 6);
          const body = event.summary.split("\n").flatMap(line => line ? wrapPlain(line, width) : [""])
            .map(row => theme.dim(`    ${row}`)).join("\n");
          ctl.write(head + "\n");
          const start = ctl.logLength();
          ctl.write(body + "\n");
          fold.call(ctl, start, ctl.logLength(), theme.dim("  " + moreLinesLabel(body.split("\n").length)));
        } else ctl.write(head + "\n");
        break;
      }
      case "team_message":
        flushText();
        break;
      case "workspace_message":
        if(event.message.kind==="agent")break;
        flushText();
        writeNotice(tr("Messaggio da {from} · letto dall'agente", "Message from {from} · read by the agent", { from: oneLinePreview(oneLine(event.message.fromLabel || event.message.fromSession), 60) }));
        break;
      case "user_message":
        stopDot();
        flushText();
        closeAssistant();
        pauseTask();
        if(display!==undefined){ctl.acceptQueuedMessage?.(event.id);if(display)ctl.write(display+'\n');}
        else ctl.write(renderUserMessage(ctl.acceptQueuedMessage?.(event.id) ?? event.text, theme, terminalColumns(),
          messageLabel(Date.now(), mode === "session" && !turnOpen ? undefined : event.immediate ? tr("Subito", "Sent now") : tr("Coda", "Queued"))));
        worked = false;
        assistantSegments = 0;
        assistantStarted = false;
        assistantClosed = false;
        break;
      case "error":
        turnOpen = false;
        for (const card of mcpCards.values()) {
          if (!ctl.getLogLine || ctl.getLogLine(card.index) === card.header) ctl.setLogLine?.(card.index, mcpHeader("stopped", theme, terminalColumns()));
        }
        mcpCards.clear();
        ctl.pauseQueuedMessages?.();
        stopDot();
        worked = false;
        pauseTask();
        flushText("final");
        ctl.setTurnActive?.(false);
        if (!replay && !isUserInterruption(event.message)) ctl.turnFinished?.(turnSummary.finished(true));
        turnSummary.reset();
        closeAssistant();
        for (const card of commandCards.values()) {
          if (!ctl.getLogLine || ctl.getLogLine(card.index) === card.header) ctl.setLogLine?.(card.index, commandHeader(card.firstRow, "stopped", theme, card.columns));
        }
        for (const id of commandCards.keys()) ctl.clearCommandBackground?.(id);
        commandCards.clear();
        for (const [id, call] of calls) if (call.name === "bash_output") ctl.clearBackgroundRead?.(id);
        if (isUserInterruption(event.message)) {
          if (!ctl.handlesInterruptionNotice) writeWarning(tr("Interrotto · puoi inviare un nuovo messaggio per continuare.", "Interrupted · send a new message to continue."));
        } else if (!replay && ctl.queueQuestion && ctl.submitExternal && incompletePlanTasks(event.message).length) {
          const tasks = incompletePlanTasks(event.message), question = incompletePlanQuestion(tasks);
          writeWarning(question.title);
          void ctl.queueQuestion(question.title, question.options).then(answer => {
            const prompt = incompletePlanPrompt(answer, tasks);
            if (prompt) ctl.submitExternal?.(prompt);
          }, () => {});
        } else {
          const recovery = authenticationRecovery(event.providerId, event.message);
          ctl.write("\n" + fitLine(" " + theme.red("× " + failureTrace(event.message)), terminalColumns() - 1) + "\n");
          writeNotice(recovery ? authRecoveryNotice(recovery) : `${tr("Errore", "Error")}: ${runtimeError(event.message)}`, true);
        }
        break;
      case "done":
        turnOpen = false;
        for (const card of mcpCards.values()) {
          if (!ctl.getLogLine || ctl.getLogLine(card.index) === card.header) ctl.setLogLine?.(card.index, mcpHeader("stopped", theme, terminalColumns()));
        }
        mcpCards.clear();
        stopDot();
        pauseTask();
        flushText("final");
        ctl.setTurnActive?.(false);
        worked = false;
        closeAssistant();
        if (!past) {
          const summary = turnSummary.render(theme, terminalColumns() - 1);
          if (summary) ctl.write("\n" + summary + "\n");
          ctl.turnFinished?.(turnSummary.finished(false));
        }
        turnSummary.reset();
        for (const card of commandCards.values()) {
          if (!ctl.getLogLine || ctl.getLogLine(card.index) === card.header) ctl.setLogLine?.(card.index, commandHeader(card.firstRow, "stopped", theme, card.columns));
        }
        for (const id of commandCards.keys()) ctl.clearCommandBackground?.(id);
        commandCards.clear();
        for (const [id, call] of calls) if (call.name === "bash_output") ctl.clearBackgroundRead?.(id);
        if (lastTruncated) {
          notifyStatus(ctl, theme.yellow(`\n  ${tr("Output ancora al limite dopo le continuazioni automatiche: suddividi il compito o aumenta TALOS_MAX_AUTOCONTINUE.", "Output still at the limit after automatic continuations: split the task or increase TALOS_MAX_AUTOCONTINUE.")}\n`));
        }
        break;
    }
  };
  const toolStarts = new Map<string, { start: number; end: number }>();
  const compactNames = COMPACT_ACTIVITY_TOOLS;
  let group: { start: number; completed: number; pending: Set<string>; fold?: number; labels: string[]; exploration: boolean; header?: number;memory:boolean;memoryCounts:MemoryActivityCounts;code:boolean;codeCounts:CodeActivityCounts;team:boolean;discovery:boolean;corrections:number;title?:string;extension?:string } | undefined;
  const activityTitle=(count:number,running=false)=>group?.title??(group?.extension?extensionActivityTitle(group.extension,count,running):group?.memory?memoryActivityTitle(count,group.memoryCounts,running):group?.code?codeActivityTitle(count,group.codeCounts,running):group?.discovery?discoveryActivityTitle(count,group.corrections,running):group?.team?teamActivityTitle(count,running):toolActivityTitle(group?.exploration??false,count,running));
  const savedOnly = (): boolean => !!group?.memory && group.completed === 1 && group.memoryCounts.created + group.memoryCounts.updated === 1;
  const aloneInGroup = (): boolean => !!group && group.title === undefined && !group.memory && !group.code && !group.team && !group.extension && !group.discovery && group.completed + group.pending.size <= 1;
  const finishActivityGroup = (failed = false): void => {
    failed ||= Boolean(group?.memory && group.memoryCounts.failed || group?.code && group.codeCounts.failed);
    if (group?.fold !== undefined) ctl.updateFoldSummary?.(group.fold, activityTitle(group.completed));
    if (group?.header !== undefined && group.fold === undefined) ctl.setLogLine?.(group.header, !failed && savedOnly() || aloneInGroup() ? "" :
      " " + (failed ? theme.red("× ") : theme.accent("• ")) + theme.bold(failed
        ? group.memory||group.code?activityTitle(Math.max(1,group.completed)):group.team?tr("Attività collaboratori interrotta","Agent activity stopped"):group.extension?activityTitle(Math.max(1,group.completed)):tr("Non trovato o non leggibile", "Not found or not readable") : activityTitle(Math.max(1, group.completed))));
    group = undefined;
  };
  const sink = (event: AgentEvent,display?:string,groupTitle?:string): void => {
    if(!keepsReasoningOpen(event.type)||event.type==="status"&&(display!==undefined||event.label.startsWith("Limite sessione")))reasoning.finish();
    const resultTool = event.type === "tool_result" ? calls.get(event.result.callId)?.name : undefined;
    const correction=event.type==="tool_result"&&resultTool==="resolve"&&discoveryCorrection(event.result.output);
    if (event.type === "done") finishActivityGroup(Boolean(group?.pending.size));
    if (event.type === "reasoning" || event.type === "text" || event.type === "next_steps" || event.type === "team_message" || event.type === "user_message" || event.type === "error" || event.type === "compacting") finishActivityGroup(event.type === "error");
    if (event.type === "tool_call") {
      flushText();
      if (!SETS_UP_TASKS.test(event.call.name)) continueTask();
      const extension = extensionOwner?.(event.call.name);
      if (event.call.name !== "resolve" && (extension||compactNames.has(event.call.name)||TEAM_ACTIVITY_TOOLS.has(event.call.name)||MEMORY_ACTIVITY_TOOLS.has(event.call.name)||CODE_ACTIVITY_TOOLS.has(event.call.name)) && event.call.input["background"] !== true) {
        const team=TEAM_ACTIVITY_TOOLS.has(event.call.name);
        const memory=MEMORY_ACTIVITY_TOOLS.has(event.call.name);
        const code=CODE_ACTIVITY_TOOLS.has(event.call.name);
        const discovery=event.call.name==="resolve";
        if(group&&(group.team!==team||group.discovery!==discovery||group.memory!==memory||group.code!==code||group.extension!==extension))finishActivityGroup();
        const exploration = isExplorationTool(event.call.name, event.call.input);
        if (!group) {
          ensureAssistantStarted();
          group = { start: ctl.logLength(), completed: 0, pending: new Set(), labels: [], exploration,team,discovery,memory,code,extension,memoryCounts:emptyMemoryActivity(),codeCounts:emptyCodeActivity(),corrections:0 };
          if(groupTitle)group.title=groupTitle;
          if (extension||memory||code||exploration && event.call.name !== "bash") {
            ctl.write("\n " + theme.accent("• ") + theme.bold(activityTitle(1,true)) + "\n");
            group.header = ctl.logLength() - 1;
          }
        }
        group.title=groupTitle;
        group.exploration &&= exploration;
        if (group.header !== undefined && group.fold === undefined) ctl.setLogLine?.(group.header,
          " " + theme.accent("• ") + theme.bold(activityTitle(group.completed+group.pending.size+1,true)));
        if (group.fold !== undefined) ctl.updateFoldSummary?.(group.fold, activityTitle(group.completed+group.pending.size+1,true));
        group.pending.add(event.call.id);
        const label = code ? codeActivityLabel(event.call.name, event.call.input) : memory ? String(event.call.input["name"] ?? event.call.input["query"] ?? tr("indice", "index")) : event.call.name === "bash" ? String(event.call.input["command"] ?? "") : toolLabel(event.call.name);
        group.labels.push(label);
      } else if (!["execute", "tool_invoke", "run_program", "apply_patch"].includes(event.call.name)) finishActivityGroup();
    }
    if(event.type==='tool_result'&&group?.pending.has(event.result.callId))group.title=groupTitle;
    if (event.type === "tool_call") toolStarts.set(event.call.id, { start: ctl.logLength(), end: ctl.logLength() });
    const extensionChild = Boolean((group?.extension || group?.memory) && (event.type === "tool_call" && group.pending.has(event.call.id)
      || event.type === "tool_result" && group.pending.has(event.result.callId)));
    if (event.type === "tool_result" && group?.team) {
      const call = calls.get(event.result.callId);
      if (call && seenTeamMessages.unseen(teamMessagesOf(call.name, call.input, plainText(event.result.output))).length) finishActivityGroup();
    }
    if (event.type === "tool_result" && (event.result.isError&&!correction&&!group?.memory&&!group?.code || /^comando in background \[/i.test(event.result.output.trimStart()))) finishActivityGroup(Boolean(event.result.isError));
    const hiddenWrapper = event.type === "tool_result" && wrappers.get(event.result.callId)?.child && !event.result.isError;
    const beforeRender = ctl.logLength();
    extensionTree = extensionChild;
    try {renderEvent(event,display);} finally {extensionTree = false;}
    if (event.type === "tool_call") {
      const region = toolStarts.get(event.call.id);
      if (region) region.end = ctl.logLength();
    }
    if (event.type === "tool_result") {
      const start = toolStarts.get(event.result.callId);
      toolStarts.delete(event.result.callId);
      if (!hiddenWrapper && start && resultTool !== "resolve") {
        if (start.end > start.start) ctl.registerToolRegion?.(start.start, start.end, event.result.callId);
        if (ctl.logLength() > beforeRender) ctl.registerToolRegion?.(beforeRender, ctl.logLength(), event.result.callId);
      }
      if (group?.pending.delete(event.result.callId)) {
        group.completed++;
        if (group.memory) group.memoryCounts = recordMemoryActivity(group.memoryCounts, resultTool ?? "", event.result);
        if (group.code) group.codeCounts = recordCodeActivity(group.codeCounts, resultTool ?? "", calls.get(event.result.callId)?.input, event.result.isError);
        if(correction)group.corrections++;
        if (group.header !== undefined && group.fold === undefined && !group.pending.size) ctl.setLogLine?.(group.header, savedOnly() || aloneInGroup() ? "" :
          " " + theme.accent("• ") + theme.bold(activityTitle(group.completed)));
        if (!group.pending.size && group.completed >= (group.extension ? 1 : 2) && ctl.fold) {
          const summary = " " + theme.accent("▸ ") + theme.silver(activityTitle(group.completed))
            + (group.memory || group.team ? "" : theme.muted(" · " + group.labels.slice(-2).join(" · ")));
          if (group.fold === undefined) {
            if (group.header !== undefined) ctl.setLogLine?.(group.header, "");
            group.fold = ctl.fold(group.start, ctl.logLength(), summary);
          }
          else ctl.updateFold?.(group.fold, ctl.logLength(), summary);
        }
      }
    }
  };
  return Object.assign(sink, { close: () => { clearPreview(); reasoning.finish(); pauseTask(); ctl.setTurnActive?.(false); for (const card of [...workflowCards.values(), ...teamCards.values()]) card.stop(); workflowCards.clear(); teamCards.clear(); for (const [id, call] of calls) if (call.name === "bash_output") ctl.clearBackgroundRead?.(id); for (const id of commandCards.keys()) ctl.clearCommandBackground?.(id); }, preview: (): string => {
    reasoning.flush();
    const text = stripToolMarkup(textBuffer).trimEnd();
    return text ? renderAssistantSegment(text, theme, terminalColumns(), { cwd, env },
      assistantStarted ? "progress" : "start", assistantSegments + 1) : "";
  } });
}

function trackRoomTokens(
  plan: { sdir: string; sid: string },
  call: ToolCallPart,
  output: string,
  outTok: number,
  roomStart: Map<string, number>,
  summarized: Set<string>,
  ctl: TranscriptControl,
  theme: TuiTheme,
  columns: number,
): void {
  const slug = String(call.input["group"] ?? call.input["castle"] ?? "master");
  const m = /\]\s+(T\d+)\s+0x[0-9a-f]+\s*->\s*(\w+)/i.exec(output);
  if (!m) return;
  const id = m[1] as string;
  const status = (m[2] ?? "").toLowerCase();
  const key = `${slug}/${id}`;
  if (status === "running") {
    roomStart.set(key, outTok);
    summarized.delete(slug);
    return;
  }
  if (status !== "completed" && status !== "failed") return;
  const start = roomStart.get(key);
  const store = GobidGroupPlanStore.open(plan.sdir, plan.sid);
  if (start !== undefined) {
    store.setRoomTokens(slug, id, Math.max(0, outTok - start));
    roomStart.delete(key);
  }
  const castle = store.castle(slug);
  if (!castle || summarized.has(slug)) return;
  const open = castle.tasks.some((t) => t.status === "pending" || t.status === "running");
  if (open) return;
  summarized.add(slug);
  notifyStatus(ctl, renderCastleTokens(castle, theme, columns));
}

function renderCastleTokens(
  castle: { slug: string; title: string; tasks: readonly { id: string; title: string; status: string; tokens?: number }[] },
  theme: TuiTheme,
  columns: number,
): string {
  const total = castle.tasks.reduce((s, t) => s + (t.tokens ?? 0), 0);
  const failed = castle.tasks.filter((task) => task.status !== "completed").length;
  const available = Math.max(20, columns - 56);
  const title = castle.title.length > available ? castle.title.slice(0, available - 1) + "…" : castle.title;
  const result = failed ? theme.yellow(`${castle.tasks.length - failed}/${castle.tasks.length}`) : theme.green(`${castle.tasks.length}/${castle.tasks.length}`);
  return theme.green(`\n  ◆ ${title}`) + theme.dim(` ${tr("· completato ·", "· completed ·")} `) + result +
    theme.dim(` ${withKeys(tr("attività · {p0} token · Ctrl+G dettagli", "tasks · {p0} tokens · Ctrl+G details", { p0: compactTokenCount(total) }))}\n`);
}

function renderPlanSnapshot(state: GobidGroupState, theme: TuiTheme, columns: number): string {
  const castles = state.kingdom.castles;
  if (!castles.length) {
    return theme.dim(`\n  ${tr("Nessuna attività: la lista compare quando Talos divide il lavoro in passi.", "No tasks: the list appears when Talos splits the work into steps.")}\n`);
  }
  const width = Math.max(30, columns - 6);
  const all = castles.flatMap((c) => c.tasks);
  const done = all.filter((t) => t.status === "completed").length;
  let cur: { slug: string; task: { id: string; title: string } } | null = null;
  for (const c of castles) { const r = c.tasks.find((t) => t.status === "running"); if (r) { cur = { slug: c.slug, task: r }; break; } }
  if (!cur) for (const c of castles) { const r = c.tasks.find((t) => t.status === "pending"); if (r) { cur = { slug: c.slug, task: r }; break; } }

  const out: string[] = [];
  out.push(theme.accent(`\n  ${tr("◆ Attività", "◆ Tasks")}`) + theme.dim(` ${tr("· {p2}/{p3} completate · gruppi: {p0}", "· {p2}/{p3} completed · groups: {p0}", { p0: castles.length, p2: done, p3: all.length })}`));
  for (const c of castles) {
    const cd = c.tasks.filter((t) => t.status === "completed").length;
    const dep = c.after ? theme.dim(` · dopo ${c.after}`) : "";
    out.push(theme.silver(`    ◆ ${c.title || c.slug}`) + theme.dim(` [${c.slug}] · ${cd}/${c.tasks.length}`) + dep);
    for (const t of c.tasks) {
      const isCur = cur && cur.slug === c.slug && cur.task.id === t.id;
      const tok = t.tokens !== undefined ? theme.dim(` ↓${compactTokenCount(t.tokens)}`) : "";
      const title = t.title.length > width - 18 ? t.title.slice(0, width - 21) + "…" : t.title;
      const row = `      ${gobidgroupRoomGlyph(t.status)} ${t.id} ${title}${tok}`;
      out.push(isCur ? theme.accent(`    →`) + theme.silver(row.slice(5)) : theme.dim(row));
    }
  }
  if (cur) {
    out.push(theme.accent(`  ${tr("→ in corso:", "→ in progress:")} `) + theme.silver(`[${cur.slug}] ${cur.task.id} — ${cur.task.title}`));
  } else {
    out.push(theme.green(`  ${tr("✓ Tutte le attività completate", "✓ All tasks completed")}`));
  }
  return out.join("\n") + "\n";
}

async function showBackgroundPanel(
  ctl: InputControl,
  theme: TuiTheme,
  terminalColumns: () => number,
): Promise<void> {
  if (ctl.showScreen) {
    ctl.showScreen(new ProcessScreen(backgroundManager, () => backgroundManager.snapshots(), () => theme));
    return;
  }
  const list = backgroundManager.list();
  const width = Math.max(40, terminalColumns());
  const lines = list.length
    ? list.map((t) => {
        const mark = t.status === "running" ? "●" : t.status === "done" ? "✓" : "✗";
        const dur = t.endedAt
          ? `${Math.round((t.endedAt - t.startedAt) / 1000)}s`
          : `${Math.round((Date.now() - t.startedAt) / 1000)}s`;
        return `${mark} ${t.id}  ${t.status} · ${dur}  ${truncateCells(t.command, Math.max(24, width - 30))}`;
      })
    : [tr("Nessun comando in background.", "No commands in background.")];
  await showReadonlyOverlay({
    title: list.length ? tr("Comandi in background · {p0}", "Background commands · {p0}", { p0: list.length }) : tr("Comandi in background", "Background commands"),
    lines,
    ctl,
    theme,
    terminalColumns,
  });
}

export function gitSummary(command: string): string | null {
  const m = /\bgit\s+(?:-C\s+\S+\s+)?([a-z][\w-]*)/i.exec(command);
  if (!m) return null;
  const sub = (m[1] ?? "").toLowerCase();
  const withTarget = new Set(["push", "pull", "fetch", "checkout", "switch", "merge", "rebase", "branch", "clone", "remote"]);
  if (withTarget.has(sub)) {
    const after = command.slice(m.index + m[0].length).split(/&&|;|\||\n/)[0] ?? "";
    const tokens = after.split(/\s+/).filter((t) => t && !t.startsWith("-")).slice(0, 2);
    return tokens.length ? `${sub} ${tokens.join(" ")}` : sub;
  }
  return sub;
}

export function oneLinePreview(text: string, max: number): string {
  const line = String(text ?? "").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

function stripToolMarkup(text: string): string {
  if (!/<(?:antml:)?(?:invoke|function_calls)\b/.test(text)) return text;
  return text
    .replace(/<(?:antml:)?function_calls>[\s\S]*?<\/(?:antml:)?function_calls>/g, "")
    .replace(/<(?:antml:)?invoke\s+name="[^"]*"\s*>[\s\S]*?<\/(?:antml:)?invoke>/g, "")
    .replace(/^\s*call\s*$/gm, "")
    .trim();
}

const TOOL_MARKUP_OPENERS = ["<function_calls", "<invoke", "<function_calls", "<invoke"];
function stripIncompleteToolMarkup(text: string): string {
  let out = stripToolMarkup(text);
  const open = /<(?:antml:)?(?:invoke|function_calls)\b/.exec(out);
  if (open) out = out.slice(0, open.index);
  const lt = out.lastIndexOf("<");
  if (lt >= 0 && out.length - lt <= 24) {
    const tail = out.slice(lt);
    if (TOOL_MARKUP_OPENERS.some(opener => opener.startsWith(tail))) out = out.slice(0, lt);
  }
  return out.trimEnd();
}

function safeRead(abs: string): string {
  try {
    return readFileSync(abs, "utf8");
  } catch {
    return "";
  }
}

function renderGobidGroupToolNotice(call: ToolCallPart, output: string, theme: TuiTheme, columns: number): string | null {
  if (call.name === "gobidgroup_plan") {
    const title = String(call.input["title"] ?? "");
    const slug = String(call.input["group"] ?? call.input["castle"] ?? "master");
    const tasks = Array.isArray(call.input["tasks"]) ? (call.input["tasks"] as unknown[]).map(String) : [];
    const m = /(?:piano|regno):\s*(\d+)/.exec(output);
    const kingdom = m ? Number(m[1]) : 1;
    return renderCastleBorn({ title, slug, tasks, kingdomCount: kingdom }, theme, columns);
  }
  if (call.name === "gobidgroup_mark") {
    const task = String(call.input["task"] ?? "");
    const slug = String(call.input["group"] ?? call.input["castle"] ?? "master");
    const st = String(call.input["status"] ?? "completed");
    const where = slug === "master" ? "" : `${slug}/`;
    if (st === "running") return renderGobidGroupNotice("start", taskActivityLabel(`${where}${task}`, "running"), theme);
    if (st === "failed") return renderGobidGroupNotice("fail", taskActivityLabel(`${where}${task}`, "failed"), theme);
    return renderGobidGroupNotice("done", taskActivityLabel(`${where}${task}`, "completed"), theme);
  }
  return null;
}

function createKingdomLive(
  ctl: InputControl,
  theme: TuiTheme,
  castles: readonly SpawnAgentSpec[],
): { onEvent: (slug: string, e: AgentEvent) => void; finish: () => void } {
  const total = castles.length;
  const order = castles.map((c) => c.slug);
  const afterOf = new Map<string, readonly string[]>(castles.map((c) => [c.slug, c.after ?? []]));
  type VState = "pending" | "active" | "done" | "error";
  const vstate = new Map<string, { st: VState; act: string }>(order.map((s) => [s, { st: "pending", act: "" }]));
  const msgs: string[] = [];
  const startAt = Date.now();
  const started = new Set<string>();
  let done = 0;
  const logs = new Map<string, string[]>(order.map((s) => [s, [] as string[]]));
  const textBuf = new Map<string, string>();
  const pushLine = (slug: string, line: string): void => {
    const a = logs.get(slug);
    if (!a) return;
    a.push(line);
    if (a.length > 400) a.splice(0, a.length - 400);
  };
  const flushVassalText = (slug: string): void => {
    const t = (textBuf.get(slug) ?? "").trim();
    if (t) { for (const l of t.split("\n")) pushLine(slug, theme.dim(`  ${l}`)); textBuf.set(slug, ""); }
  };
  const refreshView = (): void => ctl.setKingdomVassals(order.map((s) => ({ slug: s, lines: logs.get(s) ?? [] })));
  const refreshStatus = (slug: string, act: string): void =>
    ctl.setStatus(`esecuzione parallela · ${done}/${total} gruppi · ${started.size} attivi · [${slug}] ${act}`);
  const slugW = Math.min(22, Math.max(6, ...order.map((s) => s.length)));
  const fmtClock = (sec: number): string => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  const buildBoard = (): string[] => {
    const states = order.map((s) => (vstate.get(s) ?? { st: "pending" as VState, act: "" }).st);
    const active = states.filter((st) => st === "active").length;
    const ko = states.filter((st) => st === "error").length;
    const pend = states.filter((st) => st === "pending").length;
    const el = Math.round((Date.now() - startAt) / 1000);
    const barW = 14;
    const fill = total > 0 ? Math.round((done / total) * barW) : 0;
    const bar = theme.yellow("━".repeat(fill)) + theme.dim("─".repeat(Math.max(0, barW - fill)));
    const counters = [
      active ? theme.accent(`▸${active}`) : "",
      pend ? theme.dim(`◇${pend}`) : "",
      ko ? theme.red(`✗${ko}`) : "",
      theme.yellow(`✦${done}`),
    ].filter(Boolean).join(theme.dim(" "));
    const innerW = slugW + 2 + 56;
    const out: string[] = [
      theme.accent("  ◆ esecuzione parallela") +
        theme.dim(`  ${bar}  `) + theme.silver(`${done}/${total}`) +
        theme.dim(`  ${counters}`) + (el >= 1 ? theme.dim(`  ⏱ ${fmtClock(el)}`) : ""),
      theme.dim("  " + "┄".repeat(Math.min(innerW, 64))),
    ];
    for (const s of order) {
      const v = vstate.get(s) ?? { st: "pending" as VState, act: "" };
      const icon =
        v.st === "done" ? theme.yellow("✦") :
        v.st === "error" ? theme.red("✗") :
        v.st === "active" ? theme.accent("▸") : theme.dim("◇");
      const nameColor = v.st === "active" ? theme.silver : theme.dim;
      const name = nameColor(`${s}`.padEnd(slugW).slice(0, slugW));
      let detail: string;
      if (v.st === "pending") {
        const af = afterOf.get(s) ?? [];
        detail = af.length ? theme.yellow(tr("⟸ dopo {names}", "⟸ after {names}", { names: af.join(", ") })) : theme.dim(tr("in coda", "queued"));
      } else if (v.st === "done") detail = theme.yellow(tr("completato", "completed"));
      else if (v.st === "error") detail = theme.red(truncateCells(v.act || tr("errore", "error"), 52));
      else detail = theme.silver(truncateCells(v.act || "…", 54));
      out.push(`  ${icon} ${name} ${theme.dim("·")} ${detail}`);
    }
    if (msgs.length) {
      out.push(theme.dim("  " + "┄".repeat(Math.min(innerW, 64))));
      out.push(theme.accent("  ✉ cooperazione"));
      for (const m of msgs.slice(-3)) out.push(theme.dim(`    ${m}`));
    }
    out.push(theme.dim("  " + "┄".repeat(Math.min(innerW, 64))));
    out.push(theme.dim(withKeys("  Ctrl+G dettaglio collaboratore · Esc ferma")));
    return out;
  };
  const refreshBoard = (): void => ctl.setKingdomBoard(buildBoard());
  ctl.setStatus(`esecuzione parallela · 0/${total} gruppi`);
  refreshView();
  refreshBoard();
  const vassalCalls = new Map<string, ToolCallPart>();
  const onEvent = (slug: string, e: AgentEvent): void => {
    ctl.review?.recordActor(slug, e);
    if (!started.has(slug)) { started.add(slug); vstate.set(slug, { st: "active", act: "avvio" }); pushLine(slug, theme.accent("▸ avviato")); refreshBoard(); }
    if (e.type === "text") { textBuf.set(slug, (textBuf.get(slug) ?? "") + e.delta); return; }
    if (e.type === "tool_call") {
      flushVassalText(slug);
      vassalCalls.set(e.call.id, e.call);
      pushLine(slug, theme.accent(`● ${toolLabel(e.call.name)}`) + theme.dim(`(${toolArg(e.call)})`));
      const arg = toolArg(e.call);
      vstate.set(slug, { st: "active", act: `${toolLabel(e.call.name)}${arg ? ` ${arg}` : ""}` });
      if (e.call.name === "kingdom_send") {
        const to = typeof e.call.input["to"] === "string" && e.call.input["to"] ? e.call.input["to"] : "tutti";
        msgs.push(`✉ ${slug}→${to}  ${truncateCells(String(e.call.input["text"] ?? ""), 54)}`);
        if (msgs.length > 16) msgs.splice(0, msgs.length - 16);
      }
      refreshStatus(slug, e.call.name); refreshBoard();
    } else if (e.type === "tool_result") {
      const vcall = vassalCalls.get(e.result.callId);
      const vsum = e.result.isError ? readableFailure(vcall, e.result.output) ?? firstLinePreview(e.result.output) : ((vcall ? toolHeadline(vcall, e.result.output, false) : null) ?? firstLinePreview(e.result.output));
      pushLine(slug, (e.result.isError ? theme.red("  ⎿ ") : theme.dim("  ⎿ ")) + theme.dim(vsum));
    } else if (e.type === "turn_start") {
      const v = vstate.get(slug); if (v && v.st === "active") vstate.set(slug, { st: "active", act: "ragiona" });
      refreshStatus(slug, "ragiona"); refreshBoard();
    } else if (e.type === "done") {
      flushVassalText(slug); done += 1; vstate.set(slug, { st: "done", act: "" }); pushLine(slug, theme.yellow(tr("✓ ha finito", "✓ finished"))); refreshBoard();
    } else if (e.type === "error") {
      flushVassalText(slug); done += 1; vstate.set(slug, { st: "error", act: e.message }); pushLine(slug, theme.red(`✗ ${e.message}`)); refreshBoard();
    }
    refreshView();
  };
  const finish = (): void => {
    ctl.setKingdomBoard(null);
    ctl.setKingdomVassals(null);
    ctl.setStatus(null);
  };
  return { onEvent, finish };
}

function fmtAge(ts: number): string {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return tr("{count}s fa", "{count}s ago", { count: s });
  const m = Math.round(s / 60); if (m < 60) return tr("{count}m fa", "{count}m ago", { count: m });
  const h = Math.round(m / 60); if (h < 24) return tr("{count}h fa", "{count}h ago", { count: h });
  return tr("{count}g fa", "{count}d ago", { count: Math.round(h / 24) });
}

function sessionOptions(list: readonly SessionSummary[]): SelectOption<string>[] {
  return list.map((s) => ({
    key: s.id,
    label: pinnedLabel(sessionTitle(s.name ?? "") || s.preview || s.id, s.pinned),
    detail: `${fmtAge(s.updatedAt)} · ${s.messages} msg · ${s.id}`,
    value: s.id,
    age: fmtAge(s.updatedAt),
  }));
}

async function resumeInto(
  harness: Harness,
  gobidgroup: GobidGroupRuntime,
  id: string,
  ctl: InputControl,
  theme: TuiTheme,
  tcols: () => number,
  resetSessionUi: () => void,
  signal: AbortSignal,
): Promise<boolean> {
  let loaded: Session;
  const previousModel = harness.config.model;
  try {
    if (!existsSync(sessionFilePath(harness.config.sessionDir, id))) throw new Error(tr("sessione non trovata", "session not found"));
    loaded = await changeConversation(harness, { id }, signal);
    if (loaded.archived) loaded.setArchived(false);
  } catch (err) {
    ctl.write(theme.yellow("\n  " + tr("impossibile aprire la sessione {id}: {error}", "Unable to open session {id}: {error}", { id, error: (err as Error).message }) + "\n"));
    return false;
  }
  gobidgroup.loadPlan(harness.config.sessionDir, loaded.id);
  resetSessionUi();
  replaySession(loaded, ctl, theme, tcols());
  if (harness.config.model !== previousModel) notifyStatus(ctl, tr(
    "Sessione ripresa con il suo modello: {model}", "Session resumed with its model: {model}", { model: harness.config.model }));
  try {
    const warning = resumeCacheWarning(readSessionUsage(harness.config.sessionDir, loaded.id).records, loaded.id, harness.env);
    if (warning) ctl.write(theme.yellow("\n  " + warning.text + "\n"));
  } catch { }
  writeOpenElsewhere(harness, ctl, theme);
  if (loaded.historyIncomplete()) ctl.write(theme.yellow("\n  " + tr(
    "Parte della conversazione non si è potuta caricare (riga mancante o file troncato): la cronologia mostrata e quella mandata al modello iniziano più tardi.",
    "Part of this conversation could not be loaded (missing line or truncated file): the history shown and sent to the model starts later.") + "\n"));
  ctl.refresh?.();
  return true;
}

function firstLinePreview(s: string): string {
  const line = s.split("\n")[0] ?? "";
  return line.length > 100 ? line.slice(0, 97) + "..." : line;
}

const collapsibleChannels = new Map<string, { foldId: number; body: string; summary: string }>();

function showCollapsible(ctl: InputControl, channel: string, summary: string, body: string): number {
  ctl.write(summary + "\n" + body + "\n");
  return -1;
}

function controlCollapsible(ctl: InputControl, channel: string, action: "open" | "close" | "toggle"): boolean {
  const cur = collapsibleChannels.get(channel);
  if (!cur) return false;
  if (action === "close") {
    ctl.removeFold(cur.foldId);
    collapsibleChannels.delete(channel);
    return true;
  }
  if (action === "toggle") return ctl.expandFold(cur.foldId) || true;
  return ctl.expandFold(cur.foldId) || true;
}

async function handleSlash(
  line: string,
  deps: ReplDeps,
  ctl: InputControl,
  theme: TuiTheme,
  terminalColumns: () => number,
  themeCtl: ThemeControl,
  templates: readonly PromptTemplate[],
  gobidgroup: GobidGroupRuntime,
  stats: { last?: Usage; cost: CostTracker; limits?: SessionUsageState["limits"]; incomplete?: boolean; missing?: number; unsaved?: boolean; observe?: SessionUsageState["observe"]; context?: ContextMeter },
  signal: AbortSignal,
  resetSessionUi: () => void,
  promptOrigin?: PromptOrigin,
): Promise<SlashModelInput | "quit" | null> {
  const extension = deps.harness.host.commands.get(line.trim().slice(1).split(/\s+/)[0]!);
  const name = line.trim().slice(1).split(/\s+/)[0] ?? "";
  const blocked = deps.chat && (commandTarget(name) === "main" || !liveCommandAllowed(line)) ? deps.chat.blocked(name) : undefined;
  if (blocked) { notifyStatus(ctl, blocked); return null; }
  if (!deps.chat && ctl.busyCommands && !liveCommandAllowed(line) && !(extension?.immediate && extension.mode === "local" && !extension.prepare)) {
    notifyStatus(ctl, tr("{command}: disponibile a fine turno. Non inviato al modello; attendi o premi Esc per interrompere.",
      "{command}: available after the turn. Not sent to the model; wait or press Esc to interrupt.", { command: line.split(/\s+/)[0]! }));
    return null;
  }
  return withCommandFeedback(ctl, commandCtl => handleSlashCommand(
    line, deps, commandCtl, theme, terminalColumns, themeCtl, templates, gobidgroup, stats, signal, resetSessionUi, promptOrigin,
  ), lines => showReadonlyOverlay({ title: line.split(/\s+/)[0]!, lines, ctl, theme, terminalColumns })).finally(() => deps.chat?.settled(name));
}

async function handleSlashCommand(
  line: string,
  deps: ReplDeps,
  ctl: InputControl,
  theme: TuiTheme,
  terminalColumns: () => number,
  themeCtl: ThemeControl,
  templates: readonly PromptTemplate[],
  gobidgroup: GobidGroupRuntime,
  stats: { last?: Usage; cost: CostTracker; limits?: SessionUsageState["limits"]; incomplete?: boolean; missing?: number; unsaved?: boolean; observe?: SessionUsageState["observe"]; context?: ContextMeter },
  signal: AbortSignal,
  resetSessionUi: () => void,
  promptOrigin?: PromptOrigin,
): Promise<SlashModelInput | "quit" | null> {
  const [cmd, ...rest] = line.slice(1).split(/\s+/);
  const args = rest.join(" ");

  const { chat } = deps, harness = chat ? commandTarget(cmd ?? "") === "shared" ? chat.main : chat.harness : deps.harness;
  const redraw = (): void => {
    if (chat) { chat.redraw(); return; }
    resetSessionUi(); replaySession(harness.session, ctl, theme, terminalColumns());
  };
  const resume = async (id: string): Promise<boolean> => {
    if (!chat) return resumeInto(harness, gobidgroup, id, ctl, theme, terminalColumns, resetSessionUi, signal);
    if (existsSync(sessionFilePath(harness.config.sessionDir, id))) return chat.open(id);
    notifyStatus(ctl, tr("impossibile aprire la sessione {id}: {error}", "Unable to open session {id}: {error}", { id, error: tr("sessione non trovata", "session not found") }), true);
    return false;
  };
  switch (cmd) {
    case "voult": case "vault": {
      if (args) { notifyStatus(ctl,tr("Usa /vault senza argomenti: inserisci i valori nel pannello privato.","Use /vault without arguments: enter values in the private panel.")); return null; }
      await (await loadVaultMenu()).showVaultMenu({cwd:harness.config.cwd,env:harness.env,theme,signal,terminalColumns,ctl});
      return null;
    }
    case "workspace": case "add-dir": case "remove-dir": case "cd": {
      await (await loadWorkspaceMenu()).showWorkspaceMenu(harness, { ctl, theme, terminalColumns, signal, switchWorkspace: deps.switchWorkspace ? path => deps.switchWorkspace!(path, ctl, signal) : undefined },
        cmd === "add-dir" ? "add" : cmd === "remove-dir" ? "remove" : cmd === "cd" ? "switch" : "", args);
      return null;
    }
    case "move": case "sposta": {
      if (!deps.moveChat) throw new Error(tr("Il progetto si cambia dal terminale interattivo", "The project can be changed in the interactive terminal"));
      await deps.moveChat(args.trim(), ctl, signal);
      return null;
    }
    case "split": case "affianca": {
      if (deps.splitChats) await deps.splitChats(args);
      else notifyStatus(ctl, tr("Le due chat affiancate non sono disponibili in questo terminale", "Side-by-side chats are not available in this terminal"), true);
      return null;
    }
    case "setup": case "onboarding": {
      const { themePickerEntries } = await loadThemeMenu();
      const setup = await (await loadSetupMenu()).showSetupMenu({ harness, ctl, theme: () => makeTheme(harness.config.ui, themeCtl.spec()), terminalColumns, signal,
        themes: { entries: () => themePickerEntries(themeCtl.available, themeCtl.autoSpec()), current: themeCtl.activeName, spec: () => themeCtl.spec() ?? GOBIDGROUP_DARK, apply: name => themeCtl.apply(name) },
        connect: id => connectAccess(id, harness, quietControl(ctl), makeTheme(harness.config.ui, themeCtl.spec()), terminalColumns),
        chooseModel: async () => { await pickModel(harness, ctl, makeTheme(harness.config.ui, themeCtl.spec()), terminalColumns); },
        chooseTheme: async () => {
          const name = await (await loadThemeMenu()).showThemeMenu({ available: themeCtl.available, current: themeCtl.activeName(), auto: themeCtl.autoSpec(), ui: harness.config.ui, ctl, terminalColumns, signal });
          if (!name) return false;
          const applied = themeCtl.apply(name); ctl.refresh?.(); return applied;
        },
      });
      if (setup.prompt && !signal.aborted) ctl.fillPromptBox?.(setup.prompt, "replace");
      return null;
    }
    case "workflow": case "workflows": { const input = await (await loadCommandWorkflowsMenu()).showCommandWorkflowsMenu(harness, { ctl, theme, terminalColumns, signal }); return input ? { input } : null; }
    case "sandbox": case "permissions": { await (await loadSecurityMenu()).showSecurityMenu(cmd, harness, { ctl, theme, terminalColumns, signal }); return null; }
    case "goal": case "loop": { await (await loadAutomationMenu()).showAutomationMenu(cmd, args, harness, { ctl, theme, terminalColumns, signal }); return null; }
    case "monitor": { await (await loadMonitorsMenu()).showMonitorsMenu(harness.session.id, { ctl, theme, terminalColumns, signal }); return null; }
    case "rewind": {
      if (await (await loadRewindMenu()).showRewindMenu(harness, { ctl, theme, terminalColumns, signal })) { redraw(); ctl.refresh?.(); }
      return null;
    }
    case "redo": {
      const outcome = await (await loadRewindMenu()).redoRewind(harness, { ctl, theme, terminalColumns, signal });
      if (outcome) { redraw(); ctl.refresh?.(); notifyStatus(ctl, outcome); }
      return null;
    }
    case "instructions": { await (await loadRemoteTextsMenu()).showRemoteTextsMenu(harness, { ctl, theme, terminalColumns, signal }); return null; }
    case "mcp-tasks": { await (await loadMcpTasksMenu()).showMcpTasksMenu(harness, { ctl, theme, terminalColumns, signal }); return null; }
    case "mcp": {
      const management = (await loadMcpAuthMenu()).mcpManagement({ harness, ctl, theme, terminalColumns, signal,
        tools: name => showMcpMenu({ tools: harness.tools, server: name, ctl, theme, terminalColumns, signal,
          show: (title, lines) => showReadonlyOverlay({ title, lines, ctl, theme, terminalColumns }) }) });
      if (/^reconnect\s+all$/i.test(args.trim())) {
        const { reconnected, failed } = await management.reconnectAll();
        if (!reconnected.length && !failed.length) notifyStatus(ctl, tr("Tutti i server MCP sono già collegati.", "All MCP servers are already connected."));
        else notifyStatus(ctl, tr("MCP: collegati {ok}; ancora da sistemare {ko}", "MCP: connected {ok}; still failing {ko}", {
          ok: reconnected.join(", ") || "—", ko: failed.map(f => `${f.name} (${f.error})`).join(", ") || "—" }), failed.length > 0);
        return null;
      }
      await showMcpMenu({ tools: harness.tools, server: args.trim() || undefined, ctl, theme, terminalColumns, signal,
        managedServers: management.servers, onManageServer: management.open, onAdd: management.add,
        project: { env: harness.env, cwd: harness.config.cwd, runtime: harness.mcp },
        connectionErrors: harness.mcp?.errors,
        onImport: () => showMcpImportMenu({ ctl, theme, terminalColumns, signal, env: harness.env,
          cwd: harness.config.cwd, runtime: harness.mcp }),
        show: (title, lines) => showReadonlyOverlay({ title, lines, ctl, theme, terminalColumns }) });
      return null;
    }
    case "skills": {
      const inventory = skillList(harness.skills, harness.skillCommandsEnabled);
      if (!stdin.isTTY || !stdout.isTTY) {
        await showReadonlyOverlay({ ...inventory, ctl, theme, terminalColumns });
        return null;
      }
      const invocation = await (await loadSkillsMenu()).showSkillsMenu({ uses: await (await import("./skill-usage.js")).skillUsage(harness.config.sessionDir, signal), skills: harness.skills, commandsEnabled: harness.skillCommandsEnabled, title: inventory.title,
        ctl, theme, terminalColumns, signal,
        onImport: async () => {
          const { showSkillImportMenu } = await import("./skill-import-menu.js");
          const result = await showSkillImportMenu({ ctl, theme, terminalColumns, signal, env: harness.env, cwd: harness.config.cwd, installed: harness.skills });
          return result?.imported.length ? harness.reloadSkills() : null;
        } });
      return invocation ? handleSlashCommand(invocation, deps, ctl, theme, terminalColumns, themeCtl, templates, gobidgroup, stats, signal, resetSessionUi, promptOrigin) : null;
    }
    case "memory":
    case "memoria": {
      const dir = harness.config.memoryDir ?? "";
      if (dir && (rest[0] === "open" || rest[0] === "apri")) {
        try {
          mkdirSync(dir, { recursive: true });
          const { cmd: opener, args: openerArgs } = browserCommand(process.platform, dir);
          const child = spawn(opener, [...openerArgs], { stdio: "ignore", detached: true, windowsHide: true });
          child.on("error", () => ctl.write(theme.yellow(`\n  ${tr("Apertura non riuscita", "Could not open")}: ${dir}\n`)));
          child.unref();
          ctl.write(theme.dim(`\n  ${dir}\n`));
        } catch (err) {
          ctl.write(theme.yellow(`\n  ${(err as Error).message}\n`));
        }
        return null;
      }
      await (await loadMemoryMenu()).showMemoryMenu({ dir, cwd: harness.config.cwd, env: harness.env, ctl, theme, terminalColumns, signal });
      return null;
    }
    case "review":
    case "revisione": {
      if (ctl.showReview) ctl.showReview(args);
      else if (ctl.review) ctl.write(reviewText(ctl.review, {
        cwd: harness.config.cwd, model: harness.config.model,
        permissions: harness.config.permMode, sessionId: harness.session.id,
      }, theme, terminalColumns(), args));
      return null;
    }
    case "diff": {
      await (await import("./diff-command.js")).showWorkspaceDiff({ harness, ctl, theme: () => theme, signal, args });
      return null;
    }
    case "feedback": {
      await (await loadFeedbackMenu()).showFeedbackMenu({ ctl, theme, terminalColumns, signal, description: args,
        draft: (description, bound) => composeFeedbackDraft(harness, description, bound) });
      return null;
    }
    case "vim": {
      const enabled = !switchEnabled(harness.env, VIM_KEYS);
      saveGlobalSettings(harness.env, { vimKeys: enabled });
      ctl.setVimKeys?.(switchEnabled(harness.env, VIM_KEYS));
      notifyStatus(ctl, switchEnabled(harness.env, VIM_KEYS) ? tr("Tasti Vim accesi: Esc per i comandi, i per scrivere", "Vim keys on: Esc for commands, i to type") : tr("Tasti Vim spenti", "Vim keys off"));
      return null;
    }
    case "keys":
    case "tasti":
    case "keybindings": {
      await runKeysCommand(args, { env: harness.env, refresh: () => ctl.refresh?.(), notify: (text, failed) => notifyStatus(ctl, text, failed),
        ...(stdin.isTTY && stdout.isTTY ? { frame: { ctl, theme, terminalColumns, signal }, prompt: (label, options) => ctl.promptInput(label, options) } : {}) });
      return null;
    }
    case "editor": {
      const { editMessage } = await import("./external-editor.js");
      await editMessage(ctl, harness.env, signal, args);
      return null;
    }
    case "history": {
      const { showPromptHistory } = await import("./prompt-history.js");
      await showPromptHistory(ctl, { ctl, theme, terminalColumns, signal }, harness.config.sessionDir, args);
      return null;
    }
    case "suspend": {
      const { suspendTalos, terminalSuspendIo } = await import("./suspend.js");
      await suspendTalos(ctl, terminalSuspendIo(harness.env["TALOS_NATIVE_SCROLL"] === "1"), signal);
      return null;
    }
    case "drafts": {
      await ctl.openDrafts?.();
      return null;
    }
    case "find": {
      const { showChatSearch } = await import("./chat-search.js");
      await showChatSearch(ctl, { ctl, theme, terminalColumns, signal }, args);
      return null;
    }
    case "pr": {
      const { pullRequestPanel } = await import("./pull-request-panel.js");
      const request = await pullRequestPanel(harness.config.cwd, { ctl, theme, terminalColumns, signal });
      return request ? { input: request } : null;
    }
    case "code-review": {
      const { codeReviewInput } = await import("./code-review-command.js");
      const outcome = await codeReviewInput(args, harness.config.cwd);
      if ("error" in outcome) { notifyStatus(ctl, outcome.error); return null; }
      return { input: outcome.input };
    }
    case "changelog":
    case "release-notes": {
      const [{ runChangelogCommand }, { fetchReleaseNotes }, { TALOS_VERSION }] = await Promise.all([import("./changelog-command.js"), import("../core/release-notes.js"), import("../core/version.js")]);
      await runChangelogCommand(args, { env: harness.env, currentVersion: TALOS_VERSION, load: () => fetchReleaseNotes({ env: harness.env, cwd: harness.config.cwd }), write: text => ctl.write("\n" + text) });
      return null;
    }
    case "doctor":
    case "checkup": {
      const hookErrors: { scope: string; error: string }[] = [];
      let hookCount = 0;
      for (const scope of ["managed", "user", "project"] as const) {
        try { hookCount += readHooks(harness.env, harness.config.cwd, scope).length; }
        catch (error) { hookErrors.push({ scope, error: (error as Error).message }); }
      }
      const mcp = harness.mcp;
      const configurations = mcp ? mcp.configurations() : {};
      const findings = runConfigDoctor({
        cwd: harness.config.cwd, model: harness.config.model,
        providerConfigured: Boolean(harness.providers.resolve(harness.config.model)),
        ...(mcp ? { mcp: { configured: Object.keys(configurations), connected: name => mcp.available(name), errors: mcp.errors,
          authRequired: mcp.authRequired, disabled: Object.entries(configurations).filter(([, c]) => c.enabled === false).map(([n]) => n) } } : {}),
        hookErrors, hookCount, skills: harness.skills, ...hiddenProblems(harness.env), unreachableRules: await unreachableRuleLines(harness),
        instructionFiles: harness.config.contextSources?.memoryFiles ?? [],
        brokenFiles: auditConfigFiles({ cwd: harness.config.cwd, env: harness.env, trusted: harness.projectTrusted, tr }),
      });
      const advice = auditInstructions({ cwd: harness.config.cwd, files: harness.config.contextSources?.memoryFiles ?? [], memoryDir: harness.config.memoryDir, tr });
      await showReadonlyOverlay({ title: "/doctor", lines: doctorLines([...findings, ...advice]), ctl, theme, terminalColumns });
      return null;
    }
    case "btw": {
      const question = args.trim();
      if (!question) { notifyStatus(ctl, tr("Scrivi la domanda dopo /btw.", "Type your question after /btw."), true); return null; }
      const current = harness.providers.resolve(harness.config.model);
      if (!current) { notifyStatus(ctl, tr("Nessun provider configurato per il modello corrente.", "No provider configured for the current model."), true); return null; }
      const provider = trackSessionUsage(current.provider, harness.config.sessionDir, harness.session.id, event => {
        if (event.type === "usage") stats.observe?.(event);
      }, "auxiliary");
      ctl.setStatus(tr("Rispondo alla domanda a lato…", "Answering the side question…"));
      let answer: string;
      try {
        answer = await askSideQuestion(provider, { model: current.modelId, question, history: harness.session.history(), signal, sessionId: harness.session.id });
      } catch (error) {
        if (!signal.aborted) notifyStatus(ctl, tr("Domanda a lato non riuscita: {e}", "Side question failed: {e}", { e: (error as Error).message }), true);
        return null;
      } finally { ctl.setStatus(null); }
      await showReadonlyOverlay({ title: "/btw · " + truncateCells(question, 60), lines: answer.split("\n"), ctl, theme, terminalColumns });
      return null;
    }
    case "copy": {
      const typed = line.replace(/^\/copy(?:\s+|$)/, "");
      const answer = lastAssistantText(harness.session.history());
      const code = requestedCode(typed, answer);
      if (code && !code.found) {
        ctl.write(theme.dim(`\n  ${code.count ? tr("L'ultima risposta ha {count} blocchi di codice: usa /copy code 1-{count}.", "The last response has {count} code blocks: use /copy code 1-{count}.", { count: code.count })
          : tr("L'ultima risposta non ha blocchi di codice.", "The last response has no code blocks.")}\n`));
        return null;
      }
      const text = code ? code.code : typed || answer;
      if (!text) { ctl.write(theme.dim(`\n  ${tr("Nessuna risposta da copiare. Usa /copy una frase.", "No response to copy. Use /copy some text.")}\n`)); return null; }
      const copied = await copyText(text);
      ctl.write(copied
        ? theme.green(`\n  ${clipboardIsRemote(harness.env) ? tr("Testo mandato agli appunti del tuo terminale. Se non arriva, il terminale non accetta OSC 52.", "Text sent to your terminal's clipboard. If it does not arrive, the terminal does not accept OSC 52.") : code ? tr("Codice copiato negli appunti.", "Code copied to the clipboard.") : tr("Testo copiato negli appunti.", "Text copied to the clipboard.")}\n`)
        : theme.yellow(`\n  ${tr("Appunti non disponibili. Seleziona con Shift+trascina e copia dal terminale (Ctrl+Shift+C o Cmd+C).", "Clipboard unavailable. Select with Shift+drag and copy from the terminal (Ctrl+Shift+C or Cmd+C).")}\n`));
      return null;
    }
    case "active": case "attivi": {
      const { activeWork, activeWorkLines } = await import("./active-work.js");
      await showReadonlyOverlay({ title: "/active", lines: activeWorkLines(activeWork(deps.harness, [harness.session.id])), ctl, theme, terminalColumns });
      return null;
    }
    case "export":
    case "esporta": {
      const { runExportCommand } = await import("./export-command.js");
      const outcome = runExportCommand(args, harness.session, harness.config.cwd);
      ctl.write((outcome.failed ? theme.yellow : theme.green)(`\n  ${outcome.text}\n`));
      return null;
    }
    case "rename": {
      let title = args.trim();
      const panelFlow = !title;
      const showSavedTitle = async (message?: string) => {
        await selectOption({ title: tr("Rinomina chat", "Rename chat"), commandList: true,
          messageView: true, initialDetails: true, wide: true, fullHeight: true,
          options: [{ label: "", detail: message ?? tr("Nome della chat: {name}", "Chat name: {name}", { name: harness.session.name || "" }), value: "close" }],
          ctl, theme, terminalColumns, signal });
      };
      if (!title) {
        const choice = await selectOption({
          title: tr("Rinomina chat", "Rename chat"),
          commandList: true, wide: true, fullHeight: true, striped: true, coloredRows: true,
          filterable: true, searchPlaceholder: tr("Cerca un'opzione", "Search options"),
          hint: tr("Nome attuale: {name}", "Current name: {name}", { name: harness.session.name || tr("Senza titolo", "Untitled") }),
          options: [
            { key: "generate", label: tr("Rigenera dall'ultimo prompt", "Regenerate from the latest prompt"),
              detail: tr("Usa il modello selezionato per scegliere il titolo.", "Use the selected model to choose the title."), value: "generate" },
            { key: "manual", label: tr("Imposta manualmente", "Set manually"),
              detail: tr("Scrivi il nuovo nome della chat.", "Type the new chat name."), value: "manual" },
          ],
          ctl, theme, terminalColumns, signal,
        });
        if (!choice || signal.aborted) return null;
        if (choice.value === "manual") {
          const entered = await ctl.promptInput(tr("Nome della chat", "Chat name"), {
            panelTitle: tr("Rinomina chat", "Rename chat"), initialValue: harness.session.name || "", maxLength: 120,
          });
          if (!entered?.trim() || signal.aborted) return null;
          title = entered.trim();
        }
      }
      if (!title) {
        const last = [...harness.session.history()].reverse().find(message => message.role === "user"&&!message.isMeta&&message.origin?.kind!=="plugin"&&!hiddenConversationMessage(message));
        const prompt = last?.content.filter(part => part.type === "text").map(part => part.text).join(" ") || "";
        if (!prompt) {
          if (panelFlow) await showSavedTitle(tr("Invia prima un messaggio per generare il titolo.", "Send a message before generating a title."));
          else notifyStatus(ctl, tr("Invia prima un messaggio per generare il titolo.", "Send a message first to generate the title."));
          return null;
        }
        const progress = () => {
          const rows = renderSelector({ title: tr("Rinomina chat", "Rename chat"), commandList: true,
            messageView: true, details: true, options: [{ label: "", detail: tr("Generazione del nome in corso…", "Generating a chat name…"), value: "wait" }],
            index: 0, pageSize: 1, columns: terminalColumns(), rows: stdout.rows || 24, theme });
          rows[rows.length - 1] = theme.muted(" " + tr("Esc annulla", "Esc cancel"));
          ctl.setOverlay(rows);
        };
        if (panelFlow) { progress(); stdout.on("resize", progress); }
        try {
          await nameSession(harness.deps(async () => false), prompt, event => {
            if (event.type === "usage") stats.observe?.(event);
            if (event.type === "session_naming") ctl.setSessionNaming?.(event.phase, event.title);
          }, signal, true);
        } finally { if (panelFlow) { stdout.off("resize", progress); ctl.setOverlay(null); } }
        ctl.refresh?.();
        if (panelFlow && !signal.aborted) await showSavedTitle();
        return null;
      }
      if (title.length > 120) {
        ctl.write(theme.dim(`\n  ${tr("Scrivi il nuovo nome dopo il comando: /rename Nome della chat (massimo 120 caratteri).", "Write the new name after the command: /rename Chat name (up to 120 characters).")}\n`));
        return null;
      }
      harness.session.setName(title);
      if (panelFlow) { ctl.refresh?.(); await showSavedTitle(); }
      else ctl.write(theme.green(`\n  ${tr("Nome della chat: {p0}", "Chat name: {p0}", { p0: title })}\n`));
      return null;
    }
    case "help":
    case "commands":
    case "cmd": {
      const descriptions = new Map((await harness.host.listCommands(signal)).map(command => [command.name, command]));
      const grouped = commandsByCategory().map(group => ({ ...group, commands: group.commands.flatMap(command => {
        const description = descriptions.get(command.name);
        return description ? [{ ...command, desc: description.description, hint: description.argumentHint ?? command.hint }] : [];
      }) })).filter(group => group.commands.length);
      const builtinItems: SelectOption<string>[] = grouped.flatMap((g) =>
        g.commands.map((c) => ({
          key: c.name,
          label: `/${c.name}`,
        detail: c.desc,
          group: g.label,
          hint: c.hint,
          value: c.name,
        })),
      );
      const rawExtraItems: SelectOption<string>[] = [
        ...mcpPromptCommands(harness).map(prompt => ({ key: promptCommandName(prompt), label: `/${promptCommandName(prompt)}`, detail: prompt.description, group: "MCP", value: promptCommandName(prompt) })),
        ...[...harness.host.commands.values()].map((c) => ({
          key: c.name,
          label: `/${c.name}`,
          detail: c.description,
          group: tr("estensione", "extension"),
          value: c.name,
        })),
        ...templates.map((t) => ({
          key: t.name,
          label: `/${t.name}`,
          detail: t.description,
          group: "template",
          hint: t.argumentHint,
          value: t.name,
        })),
        ...harness.skills.filter(s => s.userInvocable !== false).map((s) => ({
          key: `skill:${s.name}`,
          label: `/skill:${s.name}`,
          detail: s.description,
          group: "skill",
          value: `skill:${s.name}`,
        })),
      ];
      const extraItems = rawExtraItems.flatMap(option => {
        const description = descriptions.get(option.value);
        return description ? [{ ...option, detail: description.description, hint: description.argumentHint ?? option.hint }] : [];
      });
      const items: SelectOption<string>[] = [...builtinItems, ...(ctl.pressShortcut && !chat ? paletteOptions() : []), ...extraItems];
      if (!stdin.isTTY || !stdout.isTTY) {
        ctl.write(theme.bold("\n  comandi\n"));
        for (const g of grouped) {
          ctl.write(theme.accent(`\n  ${g.label}\n`));
          for (const c of g.commands) {
            ctl.write(theme.dim(`    /${c.name}${c.hint ? ` ${c.hint}` : ""}`) + theme.dark(`  ${c.desc}`) + "\n");
          }
        }
        if (extraItems.length) {
          ctl.write(theme.accent("\n  estensioni, template e skill\n"));
          for (const it of extraItems) ctl.write(theme.dim(`    ${it.label}${it.hint ? ` ${it.hint}` : ""}`) + theme.dark(`  ${it.detail}`) + "\n");
        }
        ctl.write("\n");
        return null;
      }
      const selected = await selectOption({
        title: tr("Comandi", "Commands"),
        commandList: true,
        options: items,
        filterable: true,
        ...(args.trim() ? { initialQuery: args.trim() } : {}),
        fullHeight: true,
        wide: true,
        striped: true,
        labelRatio: .3,
        mouse: true,
        ctl,
        theme,
        terminalColumns,
      });
      if (!selected || ["help", "commands"].includes(selected.value)) return null;
      const shortcut = paletteShortcut(selected.value);
      if (shortcut) { ctl.pressShortcut?.(shortcut); return null; }
      return handleSlash(
        `/${selected.value}`, deps, ctl, theme, terminalColumns, themeCtl, templates, gobidgroup, stats, signal,
        resetSessionUi,
      );
    }
    case "remote":
    case "remoto": {
      await (await loadRemoteCommand()).comandoRemoto(args, ctl, theme, harness.env, harness.config.cwd, harness.providers.resolve(harness.config.model)?.provider.id, (testo) => {
        if (ctl.setRoomStatus) ctl.setRoomStatus(testo, "done");
      });
      return null;
    }
    case "quit":
    case "exit":
      return "quit";
    case "cwd":
    case "cd": {
      const showState = async (verb: string): Promise<void> => {
        const root = await repoRoot(harness.config.cwd);
        const branch = await currentBranch(harness.config.cwd);
        const th = makeTheme(harness.config.ui, themeCtl.spec());
        ctl.write(
          th.green(`\n  ${verb}: ${harness.config.cwd}\n`) +
            theme.dim(`  repo: ${root ?? tr("nessun repository git", "no git repository")}${branch ? ` · ramo ${branch}` : ""}\n`),
        );
      };
      if (!args.trim()) {
        await showState("progetto seguito");
        ctl.write(theme.dim(`  ${tr("Usa /cwd <cartella> per passare a un altro progetto", "Use /cwd <folder> to switch to another project")}\n`));
        return null;
      }
      const target = isAbsolute(args) ? args : resolve(harness.config.cwd, args);
      if (!existsSync(target)) {
        ctl.write(theme.yellow(`\n  ${tr("Cartella non trovata: {p0}", "Folder not found: {p0}", { p0: target })}\n`));
        return null;
      }
      ctl.write(
        theme.yellow(`\n  ${tr("Per cambiare progetto serve riaprire Talos.", "Switching project requires reopening Talos.")}\n`) +
          theme.dim(`  ${tr("Riapri con: talos -C {p0} --continue", "Reopen with: talos -C {p0} --continue", { p0: JSON.stringify(resolve(target)) })}\n`) +
          theme.dim(`  ${tr("Così istruzioni, skill, estensioni e sessioni del progetto vengono caricate tutte insieme.", "This way the project's instructions, skills, extensions and sessions load together.")}\n`),
      );
      return null;
    }
    case "dive": {
      const dive = await loadDivePanel();
      const result = args ? await dive.applyDiveArgs(harness, ctl, args) : undefined;
      if (result) notifyStatus(ctl, result, true);
      else if (result === undefined) await dive.showDivePanel({ harness, ctl, theme, signal, terminalColumns });
      return null;
    }
    case "model": case "models": {
      if (!args) {
        await pickModel(harness, ctl, theme, terminalColumns, signal);
        return null;
      }
      if (await runModelSetting(args, {
        env: harness.env, notify: (message, error) => notifyStatus(ctl, message, error), save: patch => saveGlobalSettings(harness.env, patch),
        fullName: model => { const resolved = harness.providers.resolve(model); return resolved ? fullModelName(resolved) : undefined; },
        ...(stdin.isTTY && stdout.isTTY ? { pick: async (title: string, current: string, first: readonly ModelSettingChoice[], withModels: boolean) => (await selectOption({ ctl, theme, terminalColumns, signal, title,
          commandList: true, wide: true, striped: true, filterable: true, searchPlaceholder: tr("Cerca un modello", "Search models"),
          currentKey: current, options: [...first, ...(withModels ? modelChoices(harness) : [])] }))?.value ?? null } : {}),
        providers: () => harness.providers.list(),
      })) ctl.refresh?.();
      else if (args.trim().toLowerCase() === "fusion") await (await loadFusionMenu()).pickFusion(harness, ctl, theme, terminalColumns);
      else await applyModelChoice(args, harness, ctl, theme, terminalColumns);
      return null;
    }
    case "theme":
    case "themes": {
      if (args) {
        if (themeCtl.apply(args)) {
          ctl.write(makeTheme(deps.harness.config.ui, themeCtl.spec()).green(("\n  " + tr("tema impostato: {p0}", "Theme set: {p0}", { p0: args }) + "\n")));
        } else {
          ctl.write(theme.yellow(("\n  " + tr("tema sconosciuto: {p0}", "Unknown theme: {p0}", { p0: args }))) +
            theme.dim(("  " + tr("disponibili: {p0}", "available: {p0}", { p0: ["auto", ...themeCtl.available.map((t) => t.name)].join(", ") }) + "\n")));
        }
        return null;
      }
      const selected = await (await loadThemeMenu()).showThemeMenu({ available: themeCtl.available, current: themeCtl.activeName(), auto: themeCtl.autoSpec(), ui: harness.config.ui,
        ctl, terminalColumns, signal });
      if (selected && themeCtl.apply(selected)) {
        ctl.write(makeTheme(deps.harness.config.ui, themeCtl.spec()).green(("\n  " + tr("tema impostato: {p0}", "Theme set: {p0}", { p0: selected }) + "\n")));
      }
      return null;
    }
    case "login": {
      stats.limits?.clear();
      await loginMenu(harness, ctl, theme, terminalColumns);
      return null;
    }
    case "usage":
    case "tokens": {
      const screen = new (await loadUsageEntryScreen()).UsageEntryScreen({ state: stats, model: harness.config.model,
        name: harness.session.name || harness.session.id, providers: harness.providers.list(),
        theme, env: harness.env, sessionDirectory: harness.config.sessionDir, refresh: () => ctl.refresh?.(),
        warnings: () => { const cost = stats.cost.snapshot(harness.config.model); return usageWarnings({ effort: harness.config.effort,
          history: harness.session.history(), promptTokens: cost.totalPromptTokens, cacheReadTokens: cost.totalCacheReadTokens }); } });
      if (ctl.showScreen) ctl.showScreen(screen);
      else ctl.write(screen.render(terminalColumns(), 40).join("\n") + "\n");
      return null;
    }
    case "arch":
    case "architettura": {
      const sub = args.trim();
      if (sub === "close") { controlCollapsible(ctl, "arch", "close"); return null; }
      const depthArg = Number(sub);
      const depth = Number.isFinite(depthArg) && depthArg >= 1 ? Math.floor(depthArg) : undefined;
      try {
        const map = scanArchitectureMap(harness.config.cwd, depth !== undefined ? { moduleDepth: depth } : {});
        if (!map.files) {
          ctl.write(theme.yellow(`\n  ${tr("Nessun file di codice riconosciuto in questo progetto", "No code files recognized in this project")}\n`));
          return null;
        }
        if (stdin.isTTY && stdout.isTTY) {
          await (await loadArchitectureMenu()).showArchitectureMenu(map, { ctl, theme, terminalColumns, signal });
          return null;
        }
        const body = renderArchitectureMap(map)
          .split("\n")
          .map((row) => (row.startsWith("#") ? theme.bold(`  ${row.replace(/^#+\s*/, "")}`) : theme.dim(`    ${row}`)))
          .join("\n");
        ctl.write(body + "\n");
      } catch (err) {
        ctl.write(theme.yellow(`\n  ${tr("Analisi del codice non riuscita: {p0}", "Code analysis failed: {p0}", { p0: (err as Error).message })}\n`));
      }
      return null;
    }
    case "settings":
    case "config": {
      const csub = args.trim();
      if (csub === "close" || csub === "open" || csub === "toggle") {
        if (!controlCollapsible(ctl, "config", csub) && csub === "close") {
          ctl.write(theme.dim(("\n  " + tr("nessuna config da chiudere: usa /config", "No configuration view to close: use /config") + "\n\n")));
        } else if (csub === "close") {
          ctl.write(theme.dim(("\n  " + tr("config chiusa (output rimosso dalla chat)", "Configuration closed (output removed from chat)") + "\n\n")));
        }
        return null;
      }
      if (!csub && stdin.isTTY && stdout.isTTY) {
        const cfg = harness.config;
        const resolved = harness.providers.resolve(cfg.model);
        const provider = resolved
          ? providerLabel(resolved.provider)
          : tr("non configurato", "not configured");
        const baseSettings: SelectOption<string>[] = [
          { key: "model", label: tr("Modello", "Model"), detail: tr("Modello della chat", "Chat model") + ` · ${cfg.model}`, value: "model" },
          { key: "effort", label: tr("Ragionamento", "Reasoning effort"), detail: tr("Intensità del ragionamento", "Reasoning intensity"), value: "effort" },
          { key: "provider", label: tr("Provider e accessi", "Providers and sign-ins"), detail: tr("Collega o scollega i servizi AI", "Connect or disconnect AI services") + ` · ${provider}`, value: "models" },

          { key: "vibe", label: tr("Profilo operativo", "Work profile"), detail: tr("Scegli il modo di lavorare", "Choose how Talos works"), value: "vibe" },
          { key: "theme", label: tr("Tema", "Theme"), detail: tr("Aspetto del terminale", "Terminal appearance"), value: "theme" },
          ...automaticThemeSettings(),
          { key: "language", label: tr("Lingua", "Language"), detail: tr("Lingua dell’interfaccia", "Interface language"), value: "language" },
          { key: "dive", label: tr("Voce", "Voice"), detail: tr("Guida il computer parlando", "Guide the computer by speaking")
            + ` · ${cfg.userGuide?.enabled ? tr("attiva", "on") : tr("spenta", "off")}`, value: "dive" },
          { key: "cwd", label: tr("Progetto", "Project"), detail: tr("Cartella del progetto", "Project directory") + ` · ${fileLabel(cfg.cwd)}`, value: "cwd" },
          { key: "sessions", label: tr("Sessioni", "Sessions"), detail: tr("Riprendi e gestisci le conversazioni salvate", "Resume and manage saved conversations"), value: "sessions" },
          { key: "extensions", label: tr("Estensioni", "Extensions"), detail: tr("Gestisci le estensioni · {p0} caricate", "Manage extensions · {p0} loaded", { p0: harness.host.inventory().filter((item) => item.loaded).length }), value: "extensions" },
          { key: "window", label: tr("Finestra di contesto", "Context window"), detail: tr("Quanto testo il modello tiene a mente", "How much text the model keeps in mind"), value: "window" },
          { key: "context", label: tr("Contesto", "Context"), detail: tr("Quanto ricorda, quando riassume e cosa non deve dimenticare", "How much it remembers, when it summarizes and what it must keep"), value: "context" },
          { key: "usage", label: tr("Utilizzo e contesto", "Usage and context"), detail: tr("Quanti token hai usato e quanto spazio resta", "How many tokens you used and how much space is left"), value: "usage" },
          { key: "autocompact", label: tr("Compattazione automatica", "Auto-compact"), detail: tr("Riassume da solo le parti vecchie della chat", "Summarizes the older parts of the chat by itself"), value: "autocompact" },
          { key: "updates", label: tr("Aggiornamenti", "Updates"), detail: tr("disable: mai · notify: ti avvisa e chiede · auto: installa alla chiusura", "disable: never · notify: tells you and asks · auto: installs when you quit"), value: "updates" },
          { key: "chatWidth", label: tr("Larghezza della chat", "Chat width"), detail: tr("Quante colonne usa il testo sugli schermi larghi · auto: tutte", "How many columns the text uses on wide screens · auto: all"), value: "chatWidth" },
          { key: "sendKey", label: tr("Tasto di invio", "Send key"), detail: tr("enter: Invio manda, Ctrl+J va a capo · ctrl-enter: Invio va a capo, Ctrl+Invio, Ctrl+J o Alt+Invio manda", "enter: Enter sends, Ctrl+J adds a line · ctrl-enter: Enter adds a line, Ctrl+Enter, Ctrl+J or Alt+Enter sends"), value: "sendKey" },
          ...preferenceSettings(),
          { key: "vimKeys", label: tr("Tasti Vim", "Vim keys"), detail: tr("Nel campo di scrittura: Esc per i comandi, i per scrivere", "In the message field: Esc for commands, i to type"), value: "vimKeys" },
          { key: "keepAwake", label: tr("PC sveglio", "Keep awake"), detail: tr("Mentre Talos lavora il computer non si sospende da solo", "While Talos works the computer does not go to sleep by itself"), value: "keepAwake" },
          { key: "cacheWarm", label: tr("Cache calda", "Warm cache"), detail: tr("Con Claude: piccole richieste a pagamento durante le attese lunghe, per non ripagare tutta la chat", "With Claude: small paid requests during long waits, so the chat is not billed in full again"), value: "cacheWarm" },
          { key: "details", label: tr("Dettagli tecnici", "Technical details"), detail: tr("Valori in uso e file da cui arrivano", "Values in use and the files they come from"), value: "config details" },
        ];
        const configKey = (value: string) => value === "autocompact" ? "autoCompact" : value;
        const described = await harness.host.configuration.list(signal, new Map(baseSettings.map(row =>
          [configKey(row.value), { label: row.label, description: row.detail }])));
        const describedByKey = new Map(described.map(row => [row.key, row]));
        const settings = baseSettings.flatMap(option => {
          if (!harness.host.configuration.has(configKey(option.value))) return [option];
          const row = describedByKey.get(configKey(option.value));
          return row ? [{ ...option, label: row.label, detail: row.description ?? option.detail }] : [];
        });
        for (const row of described) if (row.provider.plugin !== "engine") settings.push({ key: row.key,
          label: row.label, detail: `${row.description ?? ""} · ${row.provider.plugin}${row.isLocked ? tr(" · bloccata", " · locked") : ""}`, value: row.key });
        let languageChoice = languagePreference(leggiOnboarding(harness.env), harness.env);
        const values = (option: SelectOption<string>): readonly string[] => {
          const row = describedByKey.get(option.value);
          if (row?.provider.plugin !== "engine" && row) return row.isLocked ? [] : row.kind === "boolean" ? ["off", "on"] : row.kind === "choice" ? row.options ?? [] : [];
          if (option.value === "effort") return modelEfforts(harness.config.model, cachedModelCatalog(harness.env).get(harness.config.model));
          if (option.value === "theme") return themeCtl.available.map(theme => theme.name);
          if (option.value === "language") return ["system", ...LANGUAGES.map(language => language.id)];
          if (option.value === "vibe") return listVibeModes(harness.env).map(mode => mode.id);
          if (option.value === "autocompact") return ["off", "on"];
          if (option.value === "keepAwake" || option.value === "vimKeys" || option.value === "cacheWarm") return row?.isLocked ? [] : ["off", "on"];
          if (isPreference(option.value) && row?.kind === "boolean") return ["off", "on"];
          if (isPreference(option.value) || ["updates", "chatWidth", "sendKey"].includes(option.value)) return row?.isLocked ? [] : row?.options ?? [];
          if (option.value === "window") return ["auto", ...[...new Set([128000, 200000, 500000, 1000000,
            ...(harness.config.contextWindow > 0 ? [harness.config.contextWindow] : [])])].sort((a, b) => a - b).map(String)];
          return [];
        };
        const current = (option: SelectOption<string>): string => {
          const row = describedByKey.get(option.value);
          if (row?.provider.plugin !== "engine" && row) return row.kind === "boolean" ? row.value ? "on" : "off" : String(row.value);
          if (option.value === "effort") return values(option).includes(harness.config.effort) ? harness.config.effort : "";
          if (option.value === "theme") return themeCtl.activeName();
          if (option.value === "language") return languageChoice;
          if (option.value === "vibe") return harness.config.vibeMode;
          if (option.value === "autocompact") return harness.config.compaction.enabled ? "on" : "off";
          if (isPreference(option.value) && row?.kind === "boolean") return row.value ? "on" : "off";
          if (isPreference(option.value) || ["updates", "chatWidth", "sendKey"].includes(option.value)) return String(row?.value ?? "");
          if (option.value === "keepAwake" || option.value === "vimKeys" || option.value === "cacheWarm") return row?.value ? "on" : "off";
          if (option.value === "window") return harness.config.contextWindow > 0 ? String(harness.config.contextWindow) : "auto";
          return "";
        };
        const change = async (option: SelectOption<string>, value: string, changeSignal = signal): Promise<void> => {
          if (!values(option).includes(value)) return;
          const key = option.value === "autocompact" ? "autoCompact" : option.value;
          if (harness.host.configuration.has(key)) {
            const result = await harness.host.configuration.set({ key, value: key === "autoCompact" || describedByKey.get(key)?.kind === "boolean" ? value === "on" : value }, {
              signal: changeSignal, origin: { kind: "composer" }, confirm: async () => true });
            if (result.deny) throw new Error(String(result.deny));
            if (isPreference(key)) { useUiPreferences(harness.config.ui); ctl.applyPreferences?.(); }
            if (key === "vimKeys") ctl.setVimKeys?.(value === "on");
            if (key === "sendKey") ctl.setSendKey?.(parseSendKey(value) ?? SEND_KEYS[0]);
            const row = describedByKey.get(key); if (row && Object.hasOwn(result, "value")) describedByKey.set(key, { ...row, value: result.value as typeof row.value });
            ctl.refresh?.(); return;
          }
          let saved = true;
          if (option.value === "language") {
            const preference = normalizePreference(value);
            if (!preference) return;
            saved = saveLanguagePreference(harness.env, preference);
            if (saved) languageChoice = preference;
          }
          if (!saved) notifyStatus(ctl, tr("Impostazione non salvata nella configurazione globale.", "Setting was not saved to global configuration."), true);
          ctl.refresh?.();
        };
        const selected = await selectOption({
          title: `/${cmd}`,
          hint: tr("Scegli una voce per cambiarla", "Choose an item to change it"),
          commandList: true,
          rowControls: { values, current, change, label: value => /^\d+$/.test(value) ? shortTokens(Number(value)) : value || "default" },
          striped: true,
          coloredRows: true,
          accentRows: true,
          labelRatio: .3,
          filterable: true,
          searchPlaceholder: tr("Cerca un’impostazione", "Search settings"),
          signal,
          options: settings,
          fullHeight: true,
          wide: true,
          ctl,
          theme,
          terminalColumns,
        });
        if (!selected) return null;
        const pluginRow = describedByKey.get(selected.value);
        if (pluginRow && pluginRow.provider.plugin !== "engine") {
          if (!pluginRow.isLocked) {
            const entered = await ctl.promptInput(pluginRow.label, { panelTitle: `/${cmd}` });
            if (entered !== null) {
              const value = pluginRow.kind === "number" ? Number(entered) : Array.isArray(pluginRow.value) ? JSON.parse(entered) : entered;
              const result = await harness.host.configuration.set({ key: pluginRow.key, value }, { signal, origin: { kind: "composer" }, confirm: async () => true });
              if (result.deny) notifyStatus(ctl, String(result.deny), true);
            }
          }
          return handleSlash(`/${cmd}`, deps, ctl, theme, terminalColumns, themeCtl, templates, gobidgroup, stats, signal, resetSessionUi, promptOrigin);
        }
        if (selected.value === "chatWidth" || isPreference(selected.value)) return null;
        if (selected.value === "autocompact") {
          await change(selected, harness.config.compaction.enabled ? "off" : "on");
          return null;
        }
        return handleSlash(
          `/${selected.value}`, deps, ctl, theme, terminalColumns, themeCtl, templates, gobidgroup, stats, signal,
          resetSessionUi,
        );
      }
      const cfg = harness.config;
      const files = cfg.loadedConfigFiles.length
        ? cfg.loadedConfigFiles.map((file) => `    ${file}`).join("\n")
        : ("    " + tr("nessun file caricato", "no files loaded"));
      const body =
        theme.dim(("    " + tr("modello: {p0}", "model: {p0}", { p0: cfg.model }) + "\n")) +
        theme.dim(`    maxTokens: ${cfg.maxTokens > 0 ? cfg.maxTokens : tr("auto (max del modello)", "auto (model maximum)")}\n`) +
        theme.dim(`    vibeMode: ${cfg.vibeMode}\n`) +
        theme.dim(`    contextWindow: ${shortTokens(contextSettingsSummary(cfg, harness.env).window)}${cfg.contextWindow > 0 ? "" : tr(" (dal modello)", " (from the model)")} · /window\n`) +
        theme.dim(`    autoCompact: ${cfg.compaction.enabled ? (cfg.compaction.autoCompactTokens > 0
          ? tr("attiva a {p0} token", "on at {p0} tokens", { p0: shortTokens(contextSettingsSummary(cfg, harness.env).autoCompactAt ?? 0) })
          : tr("attiva al {pct}% della finestra utile", "on at {pct}% of the usable window", { pct: Math.round(contextPolicy(harness.env).autoCompactFraction * 100) })) : tr("disattivata", "off")} · /autocompact\n`) +
        theme.dim(`    sessionDir: ${cfg.sessionDir}\n`) +
        theme.dim(`    contextFiles: ${cfg.contextFiles.join(", ")}\n`) +
        theme.dim(`    skill: ${harness.skills.length}${harness.skillCommandsEnabled ? "" : (" " + tr("(comandi off)", "(commands off)"))}${harness.skills.length ? ` (${harness.skills.map((s) => s.name).join(", ")})` : ""}\n`) +
        theme.dim(("    " + tr("progetto fidato: {p0}", "trusted project: {p0}", { p0: harness.projectTrusted ? tr("si", "yes") : tr("no (risorse locali non caricate)", "no (local resources not loaded)") }) + "\n")) +
        theme.bold(("\n  " + tr("tema", "theme") + "\n")) +
        theme.dim(("    " + tr("attivo: {p0}{p1}", "active: {p0}{p1}", { p0: themeCtl.activeName(), p1: themeCtl.spec() ? ` (${themeCtl.spec()?.mode === "light" ? tr("chiaro", "light") : tr("scuro", "dark")})` : "" }) + "\n")) +
        theme.dim(("    " + tr("disponibili: {p0}", "available: {p0}", { p0: ["auto", ...themeCtl.available.map((t) => t.name)].join(", ") }) + "\n")) +
        theme.dim(`    banner: ${cfg.ui.banner}\n`) +
        theme.dim(`    prompt: ${JSON.stringify(cfg.ui.prompt)}\n`) +
        theme.bold("\n  file\n") +
        theme.dim(`${files}`);
      await showReadonlyOverlay({ title: `/${cmd} · ${tr("Dettagli tecnici", "Technical details")}`,
        lines: body.split("\n"), ctl, theme, terminalColumns });
      return null;
    }
    case "vibe":
    case "profile": {
      const setMode = (value: string): boolean => {
        const parsed = parseVibeMode(value);
        if (!parsed || !listVibeModes(harness.env).some(mode => mode.id === parsed)) return false;
        harness.config = { ...harness.config, vibeMode: parsed };
        saveGlobalSettings(harness.env, { vibeMode: parsed });
        return true;
      };
      const requested = args.trim().toLowerCase();
      if (requested) {
        if (!setMode(requested)) {
          ctl.write(theme.yellow(`\n  ${tr("Profilo sconosciuto: {p0}", "Unknown profile: {p0}", { p0: requested })}\n`) +
            theme.dim(`  ${tr("Disponibili: {p0}", "Available: {p0}", { p0: listVibeModes(harness.env).map((mode) => mode.id).join(", ") })}\n`));
          return null;
        }
        const spec = listVibeModes(harness.env).find(mode => mode.id === harness.config.vibeMode);
        ctl.write(theme.green(`\n  ${tr("Profilo di lavoro: {p0}", "Work profile: {p0}", { p0: harness.config.vibeMode })}\n`) +
          theme.dim(`  ${spec?.summary ?? tr("Comportamento standard: usa il profilo classic", "Standard behavior: uses the classic profile")}\n`));
        ctl.refresh?.();
        return null;
      }
      if (!stdin.isTTY || !stdout.isTTY) {
        ctl.write(listVibeModes(harness.env).map(mode => `${mode.id} · ${mode.summary}`).join("\n") + "\n");
        return null;
      }
      await (await loadVibeMenu()).showVibeMenu({ env: harness.env, ctl, theme, terminalColumns, signal,
        current: () => harness.config.vibeMode, select: setMode });
      return null;
    }
    case "context":
    case "ctx": {
      const parts = args.trim().split(/\s+/).filter(Boolean);
      const sub = (parts[0] ?? "").toLowerCase();
      if (!sub || sub === "settings") {
        await (await loadContextSettingsMenu()).showContextSettings({ ctl, theme, signal, terminalColumns, editable: !ctl.busyCommands,
          state: () => {
            const reading = (stats.context ?? new ContextMeter()).read(harness);
            const frame = loadContextFrame(harness.config.sessionDir, harness.session.id, contextProjectKey(harness.config.cwd), true);
            return { settings: contextSettingsSummary(harness.config, harness.env), active: reading.tokens,
              archived: reading.archived.reduce((sum, block) => sum + block.tokens, 0), profile: harness.config.vibeMode,
              pins: frame?.leases.filter(lease => lease.source === "pinned").map(lease => lease.term) ?? [] };
          },
          action: async command => { await handleSlashCommand(command, deps, ctl, theme, terminalColumns, themeCtl, templates, gobidgroup, stats, signal, resetSessionUi, promptOrigin); },
          show: (title, lines) => showReadonlyOverlay({ title, lines, ctl, theme, terminalColumns }),
        });
        return null;
      }

      if (sub === "close" || sub === "open" || sub === "toggle") {
        if (!controlCollapsible(ctl, "context", sub) && sub === "close") {
          ctl.write(theme.dim(`\n  ${tr("Nessun dettaglio aperto da chiudere: usa /context", "No open details to close: use /context")}\n`));
        }
        return null;
      }
      if (sub === "reset") {
        resetContextFrame({
          sessionDir: harness.config.sessionDir,
          frameId: harness.session.id,
          cwd: harness.config.cwd,
          selection: harness.config.vibeMode,
        });
        ctl.write(theme.green(`\n  ${tr("Contesto azzerato: dalla prossima richiesta si riparte da capo.", "Context cleared: the next request starts fresh.")}\n`));
        return null;
      }
      if (sub === "pin" || sub === "unpin") {
        const value = parts.slice(1).join(" ");
        if (!value) {
          ctl.write(theme.yellow(`\n  ${tr("Scrivi cosa conservare: /context {p0} <parola o file>", "Write what to keep: /context {p0} <word or file>", { p0: sub })}\n`));
          return null;
        }
        const updated = updateContextPins({
          sessionDir: harness.config.sessionDir,
          frameId: harness.session.id,
          cwd: harness.config.cwd,
          ...(sub === "pin" ? { add: [value] } : { remove: [value] }),
        });
        ctl.write(updated
          ? theme.green(`\n  context ${sub === "pin" ? "pin" : "unpin"}: ${value}\n`)
          : theme.yellow(`\n  ${tr("Ancora nessun contesto: invia prima una richiesta.", "No context yet: send a request first.")}\n`));
        return null;
      }
      if (sub === "export") {
        const { contextNumbers, runContextExport } = await import("./context-export.js");
        const outcome = runContextExport(args.trim().slice(sub.length), contextNumbers((stats.context ?? new ContextMeter()).read(harness), contextSettingsSummary(harness.config, harness.env)), harness.config.cwd);
        ctl.write((outcome.failed ? theme.yellow : theme.green)(`\n  ${outcome.text}\n`));
        return null;
      }
      if (sub && sub !== "explain" && sub !== "status" && sub !== "details") {
        ctl.write(theme.yellow(`\n  ${tr("Puoi usare: /context [status|explain|pin <parola>|unpin <parola>|reset|close]", "You can use: /context [status|explain|pin <word>|unpin <word>|reset|close]")}\n`));
        return null;
      }
      const frame = loadContextFrame(
        harness.config.sessionDir,
        harness.session.id,
        contextProjectKey(harness.config.cwd),
        true,
      );
      await showContextDetails({ ctl, theme, signal, terminalColumns,
        state: () => ({ reading: (stats.context ?? new ContextMeter()).read(harness),
          settings: contextSettingsSummary(harness.config, harness.env),
          model: harness.config.model, profile: harness.config.vibeMode, frame }),
      });
      return null;
    }
    case "queue":
    case "coda":
      if (ctl.showQueue) ctl.showQueue();
      else ctl.write(theme.dim(`\n  ${tr("La coda dei messaggi si gestisce solo nel terminale interattivo.", "The message queue can only be managed in the interactive terminal.")}\n`));
      return null;
    case "regno":
    case "castello":
    case "castelli":
    case "todo":
    case "tasks":
    case "attivita":
    case "piano": {
      if (ctl.showPlan && stdin.isTTY && stdout.isTTY) { ctl.showPlan(); return null; }
      gobidgroup.loadPlan(harness.config.sessionDir, harness.session.id);
      const castles = gobidgroup.state().kingdom.castles;
      if (!castles.length) {
        ctl.write(
          theme.dim(`\n  ${tr("Nessuna attività.", "No tasks.")}\n`) +
            theme.dim(`  ${tr("Talos le crea da solo quando il lavoro ha più passi.", "Talos creates them by itself when the work has several steps.")}\n\n`),
        );
        return null;
      }
      const total = castles.flatMap((c) => c.tasks).length;
      const done = castles.flatMap((c) => c.tasks).filter((t) => t.status === "completed").length;
      ctl.write(theme.bold(`\n  ${tr("Attività · {p2}/{p3} completate · gruppi: {p0}", "Tasks · {p2}/{p3} completed · groups: {p0}", { p0: castles.length, p2: done, p3: total })}\n`));
      for (const c of castles) {
        ctl.write(theme.silver(`    ◆ ${c.title || c.slug} [${c.slug}]\n`));
        for (const t of c.tasks) ctl.write(theme.dim(`      ${gobidgroupRoomGlyph(t.status)} ${t.title} · ${TASK_STATUS_LABELS[t.status]}\n`));
      }
      ctl.write("\n");
      return null;
    }
    case "bg":
    case "shell": {
      const parts = args.trim().split(/\s+/).filter(Boolean);
      if (parts[0] === "timeout" || parts[0] === "limit") {
        const id = parts[1] ?? "", limit = parseBackgroundDuration(parts[2] ?? ""), task = backgroundManager.get(id);
        if (limit === undefined || !task || task.sessionId && task.sessionId !== harness.session.id || !backgroundManager.setBackgroundTimeout(id, limit))
          notifyStatus(ctl, tr("Usa /shell timeout <id> <30m|2h|0> su una shell attiva; massimo 24h.", "Use /shell timeout <id> <30m|2h|0> for a running background shell; maximum 24h."), true);
        else notifyStatus(ctl, tr("Limite di {id}: {limit} dal passaggio in background.", "Limit for {id}: {limit} from background start.", { id, limit: limit ? parts[2]! : tr("nessuno", "none") }));
        return null;
      }
      if (!parts.length) {
        await showBackgroundPanel(ctl, theme, terminalColumns);
        return null;
      }
      if (parts[0] === "kill") {
        const id = parts[1] ?? "";
        ctl.write(backgroundManager.kill(id) ? theme.green(`\n  ${tr("Comando {p0} fermato", "Command {p0} stopped", { p0: id })}\n`) : theme.yellow(`\n  ${tr("Nessun comando in corso con questo nome: {p0}", "No running command with this name: {p0}", { p0: (id || tr("nome mancante", "missing name")) })}\n`));
        return null;
      }
      const t = backgroundManager.get(parts[0] ?? "");
      if (!t) { ctl.write(theme.yellow(`\n  ${tr("Comando non trovato: {p0} · /shell mostra l'elenco", "Command not found: {p0} · /shell shows the list", { p0: parts[0] ?? "" })}\n`)); return null; }
      if (ctl.showScreen) {
        ctl.showScreen(new ProcessScreen(backgroundManager, () => backgroundManager.snapshots(), () => theme, t.id));
        return null;
      }
      const dur = t.endedAt ? `${Math.round((t.endedAt - t.startedAt) / 1000)}s` : `${Math.round((Date.now() - t.startedAt) / 1000)}s`;
      await showReadonlyOverlay({
        title: `${t.id} · ${t.status}${t.exitCode != null ? ` ${tr("· uscita {p0}", "· exit {p0}", { p0: t.exitCode })}` : ""} · ${dur}`,
        lines: [t.command, "", ...(t.output || tr("(nessun output)", "(no output)")).replace(/\n+$/, "").split("\n")],
        ctl,
        theme,
        terminalColumns,
      });
      return null;
    }
    case "reload":
    case "reload-ext": {
      if (!harness.projectTrusted) {
        ctl.write(theme.yellow(`\n  ${tr("Estensioni spente: prima indica che ti fidi di questo progetto", "Extensions are off: first mark this project as trusted")}\n`));
        return null;
      }
      ctl.setStatus(tr("ricarico le estensioni…", "reloading extensions…"));
      try {
        const diff = await harness.host.reload();
        ctl.setStatus(null);
        const parts: string[] = [theme.green(`\n  ${tr("Estensioni ricaricate · {p0} strumenti", "Extensions reloaded · {p0} tools", { p0: diff.after.length })}`)];
        if (diff.added.length) parts.push(theme.dim(`  +${diff.added.join(", ")}`));
        if (diff.removed.length) parts.push(theme.dim(`  -${diff.removed.join(", ")}`));
        if (!diff.added.length && !diff.removed.length) parts.push(theme.dim(`  ${tr("nessuna novità negli strumenti", "no change in tools")}`));
        ctl.write(parts.join("") + "\n");
      } catch (err) {
        ctl.setStatus(null);
        ctl.write(theme.red(`\n  ${tr("Estensioni non ricaricate: {p0}", "Extensions not reloaded: {p0}", { p0: (err as Error).message })}\n`));
      }
      return null;
    }
    case "hook":
    case "hooks": {
      await (await loadHooksMenu()).showHooksMenu({ harness, ctl, theme, terminalColumns, signal, args });
      return null;
    }
    case "reload-plugins": {
      ctl.setStatus(tr("ricarico i plugin...", "reloading plugins..."));
      const outcome = await (await import("./reload-plugins.js")).reloadPlugins(harness.plugins, () => harness.reloadSkills(), signal);
      ctl.setStatus(null);
      ctl.write((outcome.ok ? theme.green : theme.yellow)("\n  " + outcome.text.replaceAll("\n", "\n  ")) + "\n");
      return null;
    }
    case "plugins":
    case "plugin": {
      await (await loadPluginsMenu()).showPluginsMenu({ harness, ctl, theme, terminalColumns, signal, args });
      return null;
    }
    case "extensions":
    case "ext": {
      const parts = args.trim().split(/\s+/).filter(Boolean);
      const sub = (parts[0] ?? "").toLowerCase();
      if (!sub) { await (await loadPluginsMenu()).showPluginsMenu({ harness, ctl, theme, terminalColumns, signal }); return null; }
      if (sub === "on" || sub === "off" || sub === "enable" || sub === "disable") {
        const idArg = parts[1];
        if (!idArg) {
          ctl.write(theme.yellow(`\n  ${tr("Scrivi quale estensione: /extensions on|off <nome>", "Write which extension: /extensions on|off <name>")}\n`));
          return null;
        }
        const id = harness.host.resolveId(idArg);
        if (!id) {
          ctl.write(theme.red(`\n  ${tr("Estensione non trovata: {p0}", "Extension not found: {p0}", { p0: idArg })}\n`));
          return null;
        }
        const enable = sub === "on" || sub === "enable";
        ctl.setStatus(tr("aggiorno le estensioni…", "updating extensions…"));
        const r = await harness.host.setEnabled(id, enable);
        ctl.setStatus(null);
        ctl.write(
          r.ok
            ? theme.green(`\n  ${id} ${enable ? "abilitata" : "disabilitata"}\n`)
            : theme.red(`\n  ${r.reason ?? tr("Operazione non riuscita", "It did not work")}\n`),
        );
        return null;
      }
      if (sub === "set") {
        const [, idArg, key, ...rest] = parts;
        if (!idArg || !key || !rest.length) {
          ctl.write(theme.yellow(`\n  ${tr("Scrivi estensione, opzione e valore: /extensions set <nome> <opzione> <valore>", "Write extension, option and value: /extensions set <name> <option> <value>")}\n`));
          return null;
        }
        const id = harness.host.resolveId(idArg);
        if (!id) {
          ctl.write(theme.red(`\n  ${tr("Estensione non trovata: {p0}", "Extension not found: {p0}", { p0: idArg })}\n`));
          return null;
        }
        const rawVal = rest.join(" ");
        let value: unknown = rawVal;
        try {
          value = JSON.parse(rawVal);
        } catch {
        }
        ctl.setStatus(tr("aggiorno le estensioni…", "updating extensions…"));
        const r = await harness.host.setOption(id, key, value);
        ctl.setStatus(null);
        ctl.write(
          r.ok
            ? theme.green(`\n  ${id}: ${key} = ${JSON.stringify(value)}\n`)
            : theme.red(`\n  ${r.reason ?? tr("Operazione non riuscita", "It did not work")}\n`),
        );
        return null;
      }
      const inv = harness.host.inventory();
      if (!inv.length) {
        ctl.write(theme.dim(`\n  ${tr("Nessuna estensione installata in questo progetto", "No extensions installed in this project")}\n`));
        return null;
      }
      const out: string[] = [theme.bold("\n  Estensioni (.talos/extensions)")];
      for (const e of inv) {
        const badge = e.enabled
          ? e.loaded
            ? theme.green("on")
            : theme.yellow("on*")
          : theme.red("off");
        out.push(`\n  ${badge} ${theme.bold(e.id)}`);
        const reg: string[] = [];
        if (e.tools.length) reg.push(`tool ${e.tools.join(",")}`);
        if (e.commands.length) reg.push(`cmd /${e.commands.join(" /")}`);
        if (e.shortcuts.length) reg.push(`key ${e.shortcuts.join(",")}`);
        if (e.events.length) reg.push(`ev ${e.events.join(",")}`);
        if (e.systemHooks) reg.push(`hook ${e.systemHooks}`);
        if (reg.length) out.push(theme.dim(`     ${reg.join(" · ")}`));
        if (Object.keys(e.options).length) out.push(theme.dim(`     set ${JSON.stringify(e.options)}`));
      }
      out.push(theme.dim("\n  gestisci: /extensions on|off <id> · /extensions set <id> <chiave> <valore>\n"));
      ctl.write(out.join("\n") + "\n");
      return null;
    }
    case "expand": {
      if (args.trim().toLowerCase() === "all") {
        const n = ctl.expandAllFolds();
        ctl.write(n ? theme.dim(`\n  ${tr("Dettagli aperti: {p0}", "Details opened: {p0}", { p0: n })}\n`) : theme.dim(`\n  ${tr("Non c'è niente da aprire", "Nothing to open")}\n`));
      } else {
        const ok = ctl.expandFold();
        ctl.write(ok ? theme.dim(`\n  ${tr("Dettagli aperti", "Details opened")}\n`) : theme.dim(`\n  ${tr("Non c'è niente da aprire", "Nothing to open")}\n`));
      }
      return null;
    }
    case "gobidgroup-clear": {
      gobidgroup.resetPlan(harness.config.sessionDir, harness.session.id);
      const result = gobidgroup.handleCommand("clear");
      ctl.write(theme.green(`\n  ${result.message}\n`));
      return null;
    }
    case "finestra":
    case "window": {
      const parsed = parseWindowArg(args);
      if (parsed.kind === "invalid") {
        notifyStatus(ctl, tr("Valore non valido: {p0}. Esempi: /window 1m, /window 500k, /window auto",
          "Invalid value: {p0}. Examples: /window 1m, /window 500k, /window auto", { p0: args.trim() }), true);
        return null;
      }
      let saved = true;
      if (parsed.kind === "set") {
        harness.config = { ...harness.config, contextWindow: parsed.tokens };
        saved = saveGlobalSettings(harness.env, { contextWindow: parsed.tokens });
        ctl.refresh?.();
      }
      const s = contextSettingsSummary(harness.config, harness.env);
      notifyStatus(ctl, tr("Finestra di contesto: {p0}{p1} · utile {p2}.", "Context window: {p0}{p1} · usable {p2}.", {
        p0: shortTokens(s.window), p1: s.windowOverride ? "" : tr(" (dal modello)", " (from the model)"), p2: shortTokens(s.usable) })
        + (s.autoCompactAt !== null ? tr(" Autocompact a {p0}.", " Auto-compact at {p0}.", { p0: shortTokens(s.autoCompactAt) }) : "")
        + (s.clamped ? tr(" La soglia /autocompact supera la finestra utile: ridotta.", " The /autocompact threshold exceeds the usable window: reduced.") : "")
        + (saved ? "" : tr(" Non salvata nella configurazione globale.", " Not saved to the global configuration.")));
      return null;
    }
    case "dictate": {
      await (await loadDictation()).toggleDictation(harness, ctl);
      return null;
    }
    case "screen-reader": {
      changeScreenReader(harness.config, harness.env, args, ctl);
      return null;
    }
    case "reduced-motion": {
      harness.config = changeMotion(harness.config, harness.env, args, ctl);
      ctl.refresh?.();
      return null;
    }
    case "verbosity": {
      const current = harness.config.ui.verbosity ?? DEFAULT_VERBOSITY;
      const requested = args.trim();
      const level = requested ? parseVerbosity(requested) : nextVerbosity(current);
      if (!level) {
        notifyStatus(ctl, tr("Valore non valido: {p0}. Usa /verbosity low, medium o high", "Invalid value: {p0}. Use /verbosity low, medium or high", { p0: requested }), true);
        return null;
      }
      harness.config = { ...harness.config, ui: { ...harness.config.ui, verbosity: level } };
      const saved = saveGlobalSettings(harness.env, { ui: { verbosity: level } });
      ctl.refresh?.();
      notifyStatus(ctl, tr("Dettaglio della chat: {level}", "Transcript detail: {level}", { level: verbosityLabel(level) })
        + (saved ? "" : tr(" Non salvata nella configurazione globale.", " Not saved to the global configuration.")));
      return null;
    }
    case "autocompact": {
      const parsed = parseAutoCompactArg(args);
      if (parsed.kind === "invalid") {
        notifyStatus(ctl, tr("Valore non valido: {p0}. Esempi: /autocompact 300k, /autocompact 800000, /autocompact auto, /autocompact off",
          "Invalid value: {p0}. Examples: /autocompact 300k, /autocompact 800000, /autocompact auto, /autocompact off", { p0: args.trim() }), true);
        return null;
      }
      let saved = true;
      if (parsed.kind === "tokens") {
        const cfgNow = harness.config;
        harness.config = { ...cfgNow, compaction: { ...cfgNow.compaction, autoCompactTokens: parsed.tokens, enabled: true } };
        saved = saveGlobalSettings(harness.env, { autoCompactTokens: parsed.tokens, autoCompact: true });
        ctl.refresh?.();
      } else if (parsed.kind === "enabled") {
        const cfgNow = harness.config;
        harness.config = { ...cfgNow, compaction: { ...cfgNow.compaction, enabled: parsed.enabled } };
        saved = saveGlobalSettings(harness.env, { autoCompact: parsed.enabled });
        ctl.refresh?.();
      }
      const s = contextSettingsSummary(harness.config, harness.env);
      const text = s.autoCompactAt === null
        ? tr("Autocompact disattivato: /compact resta disponibile.", "Auto-compact off: /compact is still available.")
        : tr("Autocompact e checkpoint a {p0} token{p1} su {p2} utili (finestra {p3}).",
          "Auto-compact and checkpoints at {p0} tokens{p1} of {p2} usable (window {p3}).", {
            p0: shortTokens(s.autoCompactAt), p1: s.requested > 0 ? "" : tr(" (automatico)", " (automatic)"),
            p2: shortTokens(s.usable), p3: shortTokens(s.window) })
          + (s.clamped ? tr(" Il valore richiesto ({p0}) supera la finestra utile: usato il massimo. Usa /window per allargarla.",
            " The requested value ({p0}) exceeds the usable window: using the maximum. Use /window to enlarge it.", { p0: shortTokens(s.requested) }) : "");
      notifyStatus(ctl, text + (saved ? "" : tr(" Non salvata nella configurazione globale.", " Not saved to the global configuration.")));
      return null;
    }
    case "compact": {
      const hasModel = Boolean(harness.providers.resolve(harness.config.model));
      if (chat && hasModel) { chat.compact(args || undefined); return null; }
      let feedback = tr("Nessun modello configurato: il contesto resta com'è.", "No model configured: the context stays as it is.");
      let failed = false;

      if (hasModel) {
        const meter = stats.context ?? new ContextMeter();
        const before = meter.read(harness).tokens;
        const controller = new AbortController();
        const onSigint = () => controller.abort();
        if (signal.aborted) controller.abort();
        signal.addEventListener("abort", onSigint, { once: true });
        process.once("SIGINT", onSigint);
        try {
          const done = await compactNow(
            harness.deps(async () => false),
            controller.signal,
            (e) => {
              if (e.type === "usage") stats.observe?.(e);
              if (e.type === "compacting") ctl.setCompacting?.(true, e.reason);
              if (e.type === "compaction_end") ctl.setCompacting?.(false);
            },
            args || undefined,
            [],
            "manual",
          );
          if (done) {
            const after = meter.read(harness);
            feedback = tr("Contesto compattato: ~{before} -> ~{after} token", "Context compacted: ~{before} -> ~{after} tokens", { before: formatTokenCount(before), after: formatTokenCount(after.tokens) });
          } else {
            feedback = controller.signal.aborted
              ? tr("Compattazione interrotta; contesto conservato.", "Compaction interrupted; context preserved.")
              : tr("Nessuna compattazione necessaria; contesto conservato.", "No compaction needed; context preserved.");
          }
        } catch (err) {
          feedback = tr("Compattazione non riuscita: {detail}", "Compaction failed: {detail}", { detail: runtimeError((err as Error).message) });
          failed = true;
        } finally {
          process.removeListener("SIGINT", onSigint);
          signal.removeEventListener("abort", onSigint);
          ctl.setCompacting?.(false);
          ctl.setStatus(null);
        }
      }

      notifyStatus(ctl, feedback, failed);
      return null;
    }
    case "tree": {
      const sub = args.trim();
      if (sub === "close" || sub === "open" || sub === "toggle") {
        if (!controlCollapsible(ctl, "tree", sub)) {
          ctl.write(theme.dim(`\n  ${tr("Nessun albero aperto: usa /tree", "No open tree: use /tree")}\n\n`));
        } else if (sub === "close") {
          ctl.write(theme.dim(`\n  ${tr("Albero chiuso", "Tree closed")}\n\n`));
        }
        return null;
      }
      if (sub) {
        const [targetId = "", keep] = sub.split(/\s+/), summarize = /^(?:summary|riassunto|resumen|zusammenfassung)$/i.test(keep ?? "");
        if (!harness.session.tree().some(node => node.id === targetId)) {
          ctl.write(theme.yellow(`\n  ${tr("Punto della chat non trovato: {p0}", "Point in the chat not found: {p0}", { p0: targetId })}\n`));
          return null;
        }
        const { canSummarize, moveTo } = await import("./branch-choice.js"), leaving = canSummarize(harness, targetId);
        await moveTo(harness, targetId, { summarize: summarize && leaving, filesRestored: false }, { ctl, signal });
        if (leaving) ctl.write(theme.dim(`  ${tr("Sei tornato al punto {p0}; il resto della chat è conservato.", "You are back at point {p0}; the rest of the chat is kept.", { p0: targetId })}\n`));
        ctl.write(theme.green(`\n  ${tr("Sei tornato al punto {p0}", "You are back at point {p0}", { p0: targetId })}\n`));
        redraw();
        return null;
      }
      if (ctl.showScreen && ctl.dismissScreen) {
        const move = await (await import("./tree-command.js")).showChatTree(harness, { ctl, theme, terminalColumns, signal });
        if (move) { redraw(); if (move.prompt) ctl.fillPromptBox?.(move.prompt, "replace"); }
        return null;
      }
      const nodes = harness.session.tree();
      const lines: string[] = [];
      for (const n of nodes) {
        const head = n.id === harness.session.head ? theme.green(" ←") : "";
        const preview = n.message.content
          .map((p) => (p.type === "text" ? p.text : `[${p.type}]`))
          .join(" ")
          .slice(0, 50);
        lines.push(theme.dim(`    ${n.id} ${n.message.role}: `) + preview + head);
      }
      lines.push(theme.dim(`    ${tr("/tree <id> torna a quel punto · /tree close nasconde l'elenco", "/tree <id> goes back to that point · /tree close hides the list")}`));
      showCollapsible(
        ctl,
        "tree",
        theme.bold(`\n  ${tr("Punti della chat: {p0}", "Points in the chat: {p0}", { p0: nodes.length })}`) + theme.dim(` ${tr("· /tree close per nascondere", "· /tree close to hide")}`),
        lines.join("\n"),
      );
      return null;
    }
    case "sessions": {
      const ssub = args.trim();
      if (ssub === "close" || ssub === "open" || ssub === "toggle") {
        if (!controlCollapsible(ctl, "sessions", ssub) && ssub === "close") {
          ctl.write(theme.dim(`\n  ${tr("Nessun elenco aperto: usa /sessions", "No open list: use /sessions")}\n\n`));
        } else if (ssub === "close") {
          ctl.write(theme.dim(`\n  ${tr("Elenco chiuso", "List closed")}\n\n`));
        }
        return null;
      }
      const list = pinnedFirst(listSessions(harness.config.sessionDir));
      if (!list.length) { ctl.write(theme.dim(`\n  ${tr("Nessuna chat salvata", "No saved chats")}\n\n`)); return null; }
      const lines: string[] = [];
      for (const s of list) {
        const cur = s.id === harness.session.id ? theme.green(" ← corrente") : "";
        lines.push(theme.dim(`    ${s.id}  `) + (s.pinned ? theme.accent(PINNED_MARK + " ") : "") + (s.name ? theme.silver(`${s.name} `) : "") + theme.dark(`${fmtAge(s.updatedAt)} · ${s.messages} msg`) + cur);
        if (s.preview) lines.push(theme.dark(`      ${truncateCells(s.preview, terminalColumns() - 8)}`));
      }
      lines.push(theme.dim(`    ${tr("/resume <id> per riprenderne una · /sessions close per nascondere", "/resume <id> to resume one · /sessions close to hide")}`));
      showCollapsible(
        ctl,
        "sessions",
        theme.bold(`\n  ${tr("Chat salvate: {p0}", "Saved chats: {p0}", { p0: list.length })}`) + theme.dim(` ${tr("· /sessions close per nascondere", "· /sessions close to hide")}`),
        lines.join("\n"),
      );
      return null;
    }
    case "language":
    case "lang":
    case "lingua":
    case "idioma":
    case "sprache": {
      const choices = [
        { key: "system", label: tr("Automatico (sistema)", "Automatic (system)"), detail: "", value: "system" as LanguagePreference },
        ...LANGUAGES.map(language => ({ key: language.id, label: language.nome, detail: "", value: language.id as LanguagePreference })),
      ];
      let preference = normalizePreference(args.trim().toLowerCase());
      if (!args.trim()) {
        if (!stdin.isTTY || !stdout.isTTY) {
          ctl.write(tr("Uso: /language system|it|en|es|de", "Usage: /language system|it|en|es|de") + "\n");
          return null;
        }
        const selected = await selectOption({ title: "/language", options: choices,
          commandList: true, fullHeight: true, wide: true, filterable: true, signal,
          searchPlaceholder: tr("Cerca una lingua", "Search languages"), currentKey: languagePreference(leggiOnboarding(harness.env), harness.env), ctl, theme, terminalColumns });
        if (!selected) return null;
        preference = selected.value;
      }
      if (!preference) {
        notifyStatus(ctl, tr("Uso: /language system|it|en|es|de", "Usage: /language system|it|en|es|de"), true);
      } else if (!saveLanguagePreference(harness.env, preference)) {
        notifyStatus(ctl, tr("Impossibile salvare la preferenza della lingua", "Unable to save the language preference"), true);
      } else {
        notifyStatus(ctl, tr("Lingua salvata", "Language saved"));
        ctl.refresh?.();
      }
      return null;
    }
    case "import": {
      const imported = await (await loadImportMenu()).importMenu(args, { ctl, theme, terminalColumns, signal, env: harness.env,
        cwd: harness.config.cwd, sessionDir: harness.config.sessionDir });
      if (imported && await resume(imported.id)) {
        ctl.write(theme.dim(tr("\nConversazione importata · {count} messaggi · puoi continuare qui.\n", "\nConversation imported · {count} messages · continue here.\n", { count: imported.history().length })));
      }
      return null;
    }
    case "new":
    case "clear": {
      if (chat) { await chat.fresh(cmd === "clear"); return null; }
      const previousId = harness.session.id;
      const fresh = await changeConversation(harness, { fresh: true }, signal);
      resetContextFrame({
        sessionDir: harness.config.sessionDir,
        frameId: fresh.id,
        cwd: harness.config.cwd,
        selection: harness.config.vibeMode,
        preservePins: false,
      });
      gobidgroup.resetPlan(harness.config.sessionDir, fresh.id);
      gobidgroup.handleCommand("clear");
      gobidgroup.loadPlan(harness.config.sessionDir, fresh.id);
      resetSessionUi();
      if (cmd === "clear") ctl.clearConversation?.();
      else ctl.write(tr("nuova sessione {id} · chat precedente salvata: /resume {previous}", "New session {id} · previous chat saved: /resume {previous}", { id: fresh.id, previous: previousId }) + "\n");
      return null;
    }
    case "fork": {
      const source = args.trim() || harness.session.id;
      let forked: string;
      try {
        forked = forkSession(harness.config.sessionDir, source);
      } catch (err) {
        ctl.write(theme.yellow("\n  " + tr("impossibile duplicare la sessione {id}: {error}", "Unable to fork session {id}: {error}", { id: source, error: (err as Error).message }) + "\n"));
        return null;
      }
      if (await resume(forked)) {
        ctl.write(tr("chat duplicata in {id} · originale: /resume {source}", "Chat forked into {id} · original: /resume {source}", { id: forked, source }) + "\n");
      }
      return null;
    }
    case "chats":
    case "resume": {
      if (args.trim()) {
        await resume(args.trim());
        return null;
      }
      if (!listSessions(harness.config.sessionDir, { includeArchived: true }).length) { ctl.write(theme.dim("\n  " + tr("Non ci sono ancora chat salvate in questo progetto", "There are no saved chats in this project yet") + "\n\n")); return null; }
      if (!stdin.isTTY || !stdout.isTTY) {
        ctl.write(theme.dim(`\n  ${tr("Scrivi quale chat: /resume <id> · /sessions mostra l'elenco", "Write which chat: /resume <id> · /sessions shows the list")}\n\n`));
        return null;
      }
      type ResumeChoice = { kind: "session"; id: string } | { kind: "view" } | { kind: "sort" } | { kind: "archive" | "pin"; id: string };
      let view: "active" | "archived" | "all" = "active", sort: "updated" | "name" = "updated", query = "";
      while (true) {
        const all = listSessions(harness.config.sessionDir, { includeArchived: true });
        const visible = all.filter(item => view === "all" || !!item.archived === (view === "archived"));
        if (sort === "name") visible.sort((a, b) => (a.name || a.preview).localeCompare(b.name || b.preview));
        const previews = new Map<string, readonly string[]>();
        const previewRedraws = new Set<() => void>();
        const viewLabel = view === "active" ? tr("Attive", "Active") : view === "archived" ? tr("Archiviate", "Archived") : tr("Tutte", "All");
        const selected = await selectOption<ResumeChoice>({
          title: tr("Riprendi una sessione precedente", "Resume a previous session"),
          hint: tr("Scrivi per cercare · filtri con Tab · anteprima Ctrl+T", "Type to search · Tab filters · Ctrl+T preview"),
          filterable: true, sessionList: true, fullHeight: true, initialQuery: query, onQueryChange: value => { query = value; },
          currentKey: harness.session.id,
          sessionControls: {
            buttons: [{ label: "Cwd" }, { label: viewLabel, option: { label: "view", detail: "", value: { kind: "view" } } },
              { label: sort === "updated" ? tr("Aggiornate", "Updated") : tr("Nome", "Name"), option: { label: "sort", detail: "", value: { kind: "sort" } } }],
            archive: option => option.value.kind === "session" ? { label: "archive", detail: "", value: { kind: "archive", id: option.value.id } } : undefined,
            pin: option => option.value.kind === "session" ? { label: "pin", detail: "", value: { kind: "pin", id: option.value.id } } : undefined,
            preview: option => {
              if (option.value.kind !== "session") return [];
              const id = option.value.id;
              const cached = previews.get(id);
              if (cached) return cached;
              const loading = [tr("Caricamento dell'anteprima...", "Loading preview...")];
              previews.set(id, loading);
              void Session.loadAsync(harness.config.sessionDir, id, { signal })
                .then(session => sessionPreview(session), () => [tr("Anteprima non disponibile", "Preview unavailable")])
                .then(rows => { previews.set(id, rows); for (const redraw of previewRedraws) redraw(); });
              return loading;
            },
            subscribe: redraw => { previewRedraws.add(redraw); return () => previewRedraws.delete(redraw); },
          },
          options: sessionOptions(pinnedFirst(visible)).map(option => ({ ...option, key: option.value,
            value: { kind: "session" as const, id: option.value },
            detail: option.detail + (option.value === harness.session.id ? " · " + tr("corrente", "current") : "") })),
          ctl, theme, terminalColumns,
        });
        if (!selected) return null;
        const choice = selected.value;
        if (choice.kind === "view") { view = view === "active" ? "archived" : view === "archived" ? "all" : "active"; continue; }
        if (choice.kind === "sort") { sort = sort === "updated" ? "name" : "updated"; continue; }
        if (choice.kind === "archive" || choice.kind === "pin") {
          const session = choice.id === harness.session.id ? harness.session : await Session.loadAsync(harness.config.sessionDir, choice.id, { signal });
          if (choice.kind === "pin") session.setPinned(!session.pinned); else session.setArchived(!session.archived);
          continue;
        }
        await resume(choice.id);
        break;
      }
      return null;
    }
    case "fast": {
      const supported = harness.providers.resolve(harness.config.model)?.provider.supportsFastMode === true;
      runFastCommand(args, { model: harness.config.model, supported, enabled: Boolean(harness.config.fast),
        setEnabled: fast => {
          harness.config = { ...harness.config, fast };
          saveGlobalSettings(harness.env, { fast });
        },
        notify: (message, error) => notifyStatus(ctl, message, error),
      });
      ctl.refresh?.();
      return null;
    }
    case "notification": case "notifications": case "notifiche": {
      const notificationHost = { env: harness.env, notifier: new DesktopNotifier({ env: harness.env }), notify: (message: string, error?: boolean) => notifyStatus(ctl, message, error) };
      if (!args.trim() && ctl.showScreen && ctl.dismissScreen) {
        const screen = notificationModal(notificationHost, () => ctl.dismissScreen!(screen), () => theme.memory ?? DEFAULT_MEMORY_PALETTE);
        ctl.showScreen(screen);
      } else runNotificationCommand(args, notificationHost);
      return null;
    }
    case "init": case "learn": return { input: (await import("../core/instructions-prompts.js")).instructionsPrompt(cmd, args) };
    case "style": case "output-style": case "stile": case "reply-language": {
      const commands = await loadResponseCommands();
      await (cmd === "reply-language" ? commands.runReplyLanguageCommand : commands.runStyleCommand)(args, { env: harness.env, notify: (message, error) => notifyStatus(ctl, message, error),
        ...(stdin.isTTY && stdout.isTTY ? { pick: async (options, current, hint) => (await selectOption({ ctl, theme, terminalColumns, signal,
          title: cmd === "reply-language" ? "/reply-language" : "/style", commandList: true, wide: true, striped: true, hint, currentKey: current, options: options.map(option => ({ ...option })) }))?.value ?? null } : {}) });
      return null;
    }
    case "fallback": {
      const fullName = (model: string) => { const resolved = harness.providers.resolve(model); return resolved ? fullModelName(resolved) : undefined; };
      await runFallbackCommand(args, { mainModel: fullName(harness.config.model) ?? harness.config.model, current: harness.config.fallbackModel ?? "", fullName,
        save: value => { harness.config = { ...harness.config, fallbackModel: value }; saveGlobalSettings(harness.env, { fallbackModel: value }); },
        notify: (message, error) => notifyStatus(ctl, message, error),
        ...(stdin.isTTY && stdout.isTTY ? { pick: async current => (await selectOption({ ctl, theme, terminalColumns, signal,
          title: "/fallback", commandList: true, wide: true, striped: true, filterable: true,
          searchPlaceholder: tr("Cerca un modello", "Search models"),
          hint: tr("Prende il posto del modello scelto quando è sovraccarico o la quota è finita, poi si torna al primo", "Takes over when the chosen model is overloaded or out of quota, then the first one returns"),
          currentKey: current, options: [noFallbackChoice(), ...modelChoices(harness)] }))?.value ?? null } : {}) });
      ctl.refresh?.();
      return null;
    }
    case "advisor": {
      const resolved = harness.providers.resolve(harness.config.model);
      const interactive = stdin.isTTY && stdout.isTTY;
      await runAdvisorCommand(args, { mainModel: resolved?.modelId ?? harness.config.model,
        anthropic: Boolean(resolved && ADVISOR_PROVIDERS.includes(resolved.provider.id)),
        disabled: advisorDisabled(harness.env), current: harness.config.advisorModel ?? "",
        setAdvisor: value => {
          harness.config = { ...harness.config, advisorModel: value };
          saveGlobalSettings(harness.env, { advisorModel: value });
        },
        notify: (message, error) => notifyStatus(ctl, message, error),
        ...(interactive ? { pick: async (options, current) => (await selectOption({ ctl, theme, terminalColumns, signal,
          title: "/advisor", commandList: true, wide: true, striped: true, filterable: true,
          searchPlaceholder: tr("Cerca un modello", "Search models"),
          hint: tr("Nei momenti importanti il modello chiede consiglio a questo. Ogni consiglio usa token del tuo piano", "At important moments the model asks this one for advice. Each advice uses tokens from your plan"),
          currentKey: current, options: options.map(option => ({ ...option })) }))?.value ?? null } : {}) });
      ctl.refresh?.();
      return null;
    }
    case "effort": {
      const resolved = harness.providers.resolve(harness.config.model);
      const fullModel = resolved ? `${resolved.provider.id}/${resolved.modelId}` : harness.config.model;
      await loadModelsDev(harness.env);
      const levels = modelEfforts(fullModel, cachedModelCatalog(harness.env).get(fullModel));
      const arg = args.trim().toLowerCase();
      const effort = arg ? (["default", "auto"].includes(arg) ? "" : arg) : await pickEffort(fullModel, harness, ctl, theme, terminalColumns);
      if (effort === null) return null;
      if (!levels.includes(effort as ModelEffort)) {
        notifyStatus(ctl, tr("Livello non disponibile per questo modello: {p0}. Puoi scegliere: default{p1}", "Level not available for this model: {p0}. You can choose: default{p1}", { p0: arg, p1: (levels.filter(Boolean).length ? ", " + levels.filter(Boolean).join(", ") : "") }), true);
        return null;
      }
      applyEffort(harness, ctl, effort as ModelEffort);
      ctl.refresh?.();
      return null;
    }
    case "collab":
    case "collaboratori":
    case "kingdoms":
    case "warm": {
      const collaborationArgs = args.trim() || await (await loadCollabMenu()).showCollabMenu({ ctl, theme, signal, terminalColumns });
      if (!collaborationArgs || signal.aborted) return null;
      const parsed = parseCastles(collaborationArgs);
      let castles = parsed.castles;
      if (!castles.length) return null;
      for (const w of parsed.warnings) ctl.write(theme.yellow(`\n  attenzione: ${w}\n`));
      if (castles.length === 1 && !collaborationArgs.includes(";")) {
        ctl.write(theme.dim(`\n  ${tr("Divido l'obiettivo in parti…", "Splitting the goal into parts…")}\n`));
        const decomposed = await decomposeKingdom({ harness, goal: collaborationArgs.trim(), signal });
        if (decomposed.length > 1) {
          castles = decomposed;
          for (const c of castles) ctl.write(theme.silver(`    · ${c.slug}`) + theme.dim(`  ${truncateCells(c.goal, 70)}`) + "\n");
        } else {
          ctl.write(theme.dim(`    ${tr("L'obiettivo resta un unico lavoro.", "The goal stays a single piece of work.")}\n`));
        }
      }
      const threshold = kingdomThreshold(harness.env);
      const conc = warmConcurrency(harness.env);
      let parallel = castles.length >= threshold;
      if (parallel) {
        const choice = await selectOption<boolean>({
          title: `/collab · ${tr("Esecuzione", "Execution")} · ${castles.length} ${tr("gruppi", "groups")}`,
          signal, mouse: true, wide: true, commandList: true, fullHeight: true,
          striped: true, coloredRows: true, accentRows: true, labelRatio: .3,
          hint: tr("Fino a {p0} collaboratori insieme, con memoria condivisa", "Up to {p0} agents together, with shared memory", { p0: conc }),
          options: [
            { key: "yes", label: tr("Sì, in parallelo", "Yes, in parallel"), detail: tr("{p0} collaboratori insieme", "{p0} agents together", { p0: Math.min(conc, castles.length) }), value: true },
            { key: "no", label: tr("No, uno alla volta", "No, one at a time"), detail: tr("Più lento, ma ogni parte vede la precedente finita", "Slower, but each part sees the previous one finished"), value: false },
          ],
          currentKey: "yes",
          ctl,
          theme,
          terminalColumns,
        });
        if (!choice || signal.aborted) return null;
        parallel = choice.value;
      }
      const kingdomId = `kw-${harness.session.id}`;
      const concurrency = parallel ? conc : 1;
      ctl.write(
        theme.accent(`\n  ${tr("Lavoro in parallelo", "Parallel work")}`) +
          theme.dim(` · ${castles.length} gruppi · ${parallel ? `${Math.min(conc, castles.length)} collaboratori paralleli` : "sequenziale"} · memoria condivisa\n`),
      );
      const live = createKingdomLive(ctl, theme, castles);
      const reports = await runKingdomWarm({
        harness,
        kingdomId,
        castles,
        signal,
        confirm: async () => true,
        concurrency,
        onEvent: live.onEvent,
      });
      live.finish();
      ctl.write(renderKingdomReport(reports, theme, terminalColumns()));
      if (selfImproveEnabled(harness.env) && reports.length && !signal.aborted) {
        try {
          let roomIndex = "";
          try {
            const block = RoomMemory.open(harness.config.sessionDir, kingdomId).indexBlock();
            if (block.trim()) roomIndex = block;
          } catch { }
          const verdict = await (await loadKingdomKpi()).runKingdomGate({
            harness,
            reports,
            goal: collaborationArgs.trim(),
            ...(roomIndex ? { roomIndex } : {}),
            signal,
          });
          ctl.write("\n  " + (await loadKingdomKpi()).formatKingdomGate(verdict).split("\n").join("\n  ") + "\n");
        } catch { }
      }
      return null;
    }
    default: {
      if (harness.skillCommandsEnabled && (cmd === "skill" || (cmd ?? "").startsWith("skill:") || harness.skills.some(s => s.name === cmd && s.userInvocable !== false))) {
        const skillName = cmd === "skill" ? (rest[0] ?? "") : (cmd ?? "").startsWith("skill:") ? (cmd ?? "").slice("skill:".length) : cmd ?? "";
        const skillArgs = cmd === "skill" ? rest.slice(1).join(" ") : args;
        if (!skillName) {
          const names = harness.skills.map((s) => s.name).join(", ") || tr("nessuna", "none");
          ctl.write(theme.dim(`\n  ${tr("Skill disponibili: {p0}", "Available skills: {p0}", { p0: names })}\n`));
          return null;
        }
        const skill = findSkill(harness.skills, skillName) ?? findSkill(harness.reloadSkills(), skillName);
        if (!skill || skill.userInvocable === false) {
          ctl.write(theme.yellow(`\n  ${tr("Skill non trovata: {p0}", "Skill not found: {p0}", { p0: skillName })}\n`));
          return null;
        }
        ctl.write("\n" + skillPreview(skill.name, theme, terminalColumns(), "ok").join("\n") + "\n");
        return { input: renderSkillInvocation(skill, skillArgs), skill: { definition: skill, args: skillArgs, origin: "user", originalPrompt: line } };
      }
      const checkExpansion = (source: string) => inspectPromptExpansion(harness.host, { prompt: line, name: cmd ?? "", args, source, origin: promptOrigin, ...(source === "mcp_prompt" ? { type: "mcp_prompt" as const } : {}) }, harness.session.id, signal);
      const tpl = findTemplate(templates, cmd ?? "");
      if (tpl) {
        const context = await checkExpansion("template");
        return { input: renderTemplate(tpl, args), inspection: { context } };
      }
      const ext = harness.host.commands.get(cmd ?? "");
      if (ext) {
        if (ext.prepare) { const context = await checkExpansion("plugin"); const prepared = await ext.prepare(args, harness.host.publicApi()); return { ...prepared, inspection: { context }, ...(prepared.skill ? { skill: { ...prepared.skill, originalPrompt: line } } : {}) }; }
        const context = await checkExpansion("plugin");
        const output = await ext.run(args, harness.host.publicApi());
        if (ext.mode === "local") {
          if (output) {
            await harness.host.recordCommandOutput(ext.sourcePlugin ?? "extension", output);
            const owner=harness.session.id;
            const view=new ModChatRender({registry:harness.tools.middleware,signal,context:()=>harness.host.currentContext().createToolContext?.(signal),theme:()=>theme,
              columns:()=>ctl.conversationWidth?.()??terminalColumns(),alive:()=>harness.session.id===owner,write:()=>{}});
            const drawing=await view.commandOutput(cmd??'',output);
            ctl.write(drawing.display!==undefined?drawing.display:drawing.event.type==='status'?drawing.event.label:output);
          }
          return null;
        }
        return output ? { input: output, inspection: { context } } : null;
      }
      const mcpPrompt = resolvePromptCommand(mcpPromptCommands(harness), cmd ?? "", args);
      if (mcpPrompt) { const context = await checkExpansion("mcp_prompt"); return { input: line, mcpPrompt, inspection: { context } }; }
      const known = [
        ...visibleBuiltinNames(),
        ...[...harness.host.commands.keys()],
        ...templates.map((t) => t.name),
        ...harness.skills.filter(s => s.userInvocable !== false).flatMap(s => [s.name, `skill:${s.name}`]),
      ];
      const guesses = suggestCommands(cmd ?? "", known);
      ctl.write(theme.red(`\n  ${tr("Questo comando non esiste: /{p0}", "This command does not exist: /{p0}", { p0: cmd ?? "" })}`));
      if (guesses.length) {
        ctl.write(theme.dim(`  ${tr("Forse intendevi {p0}", "Did you mean {p0}", { p0: guesses.map((g) => `/${g}`).join(", ") })}`));
      } else {
        ctl.write(theme.dim(`  ${tr("/help mostra tutti i comandi", "/help shows all commands")}`));
      }
      ctl.write("\n");
      return null;
    }
  }
}

async function recoverProviderSignIn(recovery: AuthRecovery, harness: Harness, ctl: InputControl,
  theme: TuiTheme, columns: () => number, signal: AbortSignal): Promise<void> {
  const picked = await selectOption<AuthRecoveryAction>({ ctl, theme, terminalColumns: columns, signal,
    title: tr("Ripristina accesso · {provider}", "Restore sign-in · {provider}", { provider: recovery.label }),
    hint: tr("La sessione è conservata · Esc torna alla chat", "Your session is preserved · Esc return to chat"),
    commandList: true, wide: true, options: authRecoveryOptions(recovery) });
  if (!picked || signal.aborted) return;
  if (picked.value === "providers") { await loginMenu(harness, ctl, theme, columns); return; }
  if (picked.value === "login" && recovery.command) {
    if (!await runInteractiveLogin(recovery.command, harness, ctl, theme)) return;
  }
  if (signal.aborted) return;
  harness.reloadProviders();
  const row = loginRows(harness.env, harness.providers).find(row => row.id === recovery.provider);
  const configured = row ? row.configured && !row.needsRefresh : Boolean(harness.providers.get(recovery.provider));
  ctl.write((configured ? theme.green : theme.yellow)("\n  " + (configured
    ? tr("Credenziali rilette. Invia continua per riprendere; la validita' sarà verificata dal provider alla prossima richiesta.",
      "Credentials reloaded. Send continue to resume; the provider will validate them on the next request.")
    : tr("Non trovo credenziali aggiornate. Completa il login oppure usa /login per configurare il provider.",
      "No updated credentials found. Complete sign-in or use /login to configure the provider.")) + "\n"));
}

async function loginMenu(
  harness: Harness,
  ctl: InputControl,
  theme: TuiTheme,
  terminalColumns: () => number,
): Promise<void> {
  ctl = providerPanelControl(ctl, theme, terminalColumns);
  for (;;) {
    const rows = loginRows(harness.env, harness.providers);
    const picked = await selectOption<LoginRow>({
      title: tr("Accesso ai modelli", "Model sign-in"),
      commandList: true, wide: true, fullHeight: true, striped: true, coloredRows: true,
      searchPlaceholder: tr("Cerca un provider", "Search providers"),
      hint: tr("Scegli con quale servizio Talos deve lavorare", "Choose which service Talos should work with"),
      options: rows.map((row) => ({
        key: row.id,
        label: row.label,
        detail: `${loginStatusLabel(row)} · ${row.detail}`,
        value: row,
      })),
      ctl,
      theme,
      terminalColumns,
      filterable: true,
    });
    if (!picked) return;
    const row = picked.value;
    if (row.id === "custom") {
      if (await (await loadCustomProviderMenu()).showCustomProviderMenu({ harness, ctl, theme, terminalColumns })) return;
      continue;
    }
    if (row.id === "api-keys") {
      await providerMenu(harness, ctl, theme, terminalColumns);
      continue;
    }
    if (row.id === "openrouter") {
      const provider = providerRows(harness.env, harness.providers, harness.config.model)
        .find((item) => item.id === "openrouter");
      if (provider) await providerActions(provider, harness, ctl, theme, terminalColumns);
      continue;
    }
    const action = await selectOption<"login" | "reload" | "model">({
      commandList: true, wide: true, fullHeight: true, striped: true, coloredRows: true,
      filterable: true, searchPlaceholder: tr("Cerca un'azione", "Search actions"),
      title: `${row.label} · ${loginStatusLabel(row)}`,
      hint: row.command ? tr("comando: {p0}", "command: {p0}", { p0: row.command.join(" ") }) : "",
      options: [
        { key: "reload", label: tr("Ho già fatto login: rileggi le credenziali", "Already signed in: reload credentials"),
          detail: tr("Aggiorna l'accesso senza riavviare Talos", "Update sign-in without restarting Talos"), value: "reload" },
        {
          key: "login",
          label: row.configured && !row.needsRefresh ? tr("accedi di nuovo", "sign in again") : tr("accedi ora", "sign in"),
          detail: tr("apre la procedura di accesso nel terminale corrente", "opens the sign-in flow in the current terminal"),
          value: "login",
        },
        ...(row.configured && !row.needsRefresh
          ? [{
            key: "model",
            label: tr("scegli un modello", "choose a model"),
            detail: tr("usa questo abbonamento nel prossimo turno", "use this subscription on the next turn"),
            value: "model" as const,
          }]
          : []),
      ],
      ctl,
      theme,
      terminalColumns,
    });
    if (!action) continue;
    if (action.value === "reload") { harness.reloadProviders(); return; }
    if (action.value === "model") {
      if (await pickModel(harness, ctl, theme, terminalColumns)) return;
      continue;
    }
    if (!row.command) continue;
    const completed = await runInteractiveLogin(row.command, harness, ctl, theme);
    harness.reloadProviders();
    const refreshed = loginRows(harness.env, harness.providers).find((item) => item.id === row.id);
    if (completed && refreshed?.configured && !refreshed.needsRefresh) {
      ctl.write(theme.green(("\n  " + tr("{p0}: accesso rilevato e modelli aggiornati.", "{p0}: sign-in detected and models updated.", { p0: row.label }) + "\n")));
    } else if (completed) {
      ctl.write(theme.yellow(("\n  " + tr("{p0}: il comando è terminato, ma non trovo ancora una sessione valida.", "{p0}: the command finished, but no valid session was found.", { p0: row.label }) + "\n")));
    }
  }
}

function quietControl(control: InputControl): InputControl {
  return new Proxy(control, { get(target, key) {
    if (key === "write") return () => {};
    const value = Reflect.get(target, key, target);
    return typeof value === "function" ? value.bind(target) : value;
  } });
}

async function connectAccess(id: LoginRow["id"], harness: Harness, ctl: InputControl, theme: TuiTheme, terminalColumns: () => number): Promise<void> {
  if (id === "custom") await (await loadCustomProviderMenu()).showCustomProviderMenu({ harness, ctl, theme, terminalColumns });
  else if (id === "api-keys") await providerMenu(harness, ctl, theme, terminalColumns);
  else if (id === "openrouter") {
    const provider = providerRows(harness.env, harness.providers, harness.config.model).find(item => item.id === id);
    if (provider) await providerActions(provider, harness, ctl, theme, terminalColumns);
  } else {
    const command = loginRows(harness.env, harness.providers).find(item => item.id === id)?.command;
    if (command) await runInteractiveLogin(command, harness, ctl, theme);
  }
  harness.reloadProviders();
}

async function runInteractiveLogin(
  command: readonly string[],
  harness: Harness,
  ctl: InputControl,
  theme: TuiTheme,
): Promise<boolean> {
  const [executable, ...args] = command;
  if (!executable) return false;
  if (!stdin.isTTY || !stdout.isTTY) {
    ctl.write(theme.dim(("\n  " + tr("esegui in un terminale: {p0}", "Run in a terminal: {p0}", { p0: command.join(" ") }) + "\n")));
    return false;
  }
  if (executable === "claude" && args[0] === "auth" && args[1] === "login" && (await loadClaudeLogin()).claudeLoginLaunch(command) && ctl.showScreen && ctl.dismissScreen) {
    const result = await (await loadClaudeLogin()).runClaudeLogin({command,env:harness.env,theme,control:{
      showScreen:screen=>ctl.showScreen!(screen),dismissScreen:screen=>ctl.dismissScreen!(screen),
      refresh:()=>ctl.refresh?.(),setOverlay:lines=>ctl.setOverlay(lines),setStatus:label=>ctl.setStatus(label),
    }});
    if (result.code !== 0 && !result.cancelled) ctl.write(theme.yellow("\n  " + tr("Accesso Claude Code non completato. Verifica che il CLI sia installato e riprova da /login.","Claude Code sign-in did not complete. Check the CLI installation and retry from /login.") + "\n"));
    return result.code === 0;
  }
  ctl.write(theme.bold(("\n  " + tr("avvio {p0}", "Starting {p0}", { p0: command.join(" ") }) + "\n")));
  ctl.write(theme.dim(("  " + tr("completa l'accesso; al termine tornerai automaticamente a Talos.", "Complete sign-in; you will return to Talos automatically.") + "\n\n")));
  ctl.pause();
  ctl.setOverlay(null);
  ctl.setStatus(null);
  stdout.write("\x1b[0m\x1b[2J\x1b[H");
  const wasRaw = stdin.isRaw;
  if (typeof stdin.setRawMode === "function") stdin.setRawMode(false);
  stdin.resume();
  stdout.write(theme.dim(tr("Completa l'accesso qui o nel browser. Ctrl+C per tornare a Talos.", "Complete sign-in here or in the browser. Ctrl+C to return to Talos.")) + "\n\n");
  const keepTalosOpen = (): void => {};
  process.on("SIGINT", keepTalosOpen);
  try {
    const code = await new Promise<number>((resolve) => {
      const child = spawn(executable, args, {
        env: interactiveTerminalEnv(harness.env),
        stdio: "inherit",
        shell: process.platform === "win32",
      });
      child.once("error", () => resolve(-1));
      child.once("exit", (value) => resolve(value ?? -1));
    });
    if (code !== 0) {
      ctl.write(theme.yellow(("\n  " + tr("login non completato (uscita {p0}). Verifica che `{p1}` sia installato.", "Sign-in incomplete (exit {p0}). Check that `{p1}` is installed.", { p0: code, p1: executable }) + "\n")));
      return false;
    }
    return true;
  } finally {
    process.off("SIGINT", keepTalosOpen);
    if (typeof stdin.setRawMode === "function") stdin.setRawMode(Boolean(wasRaw));
    ctl.resume();
    ctl.refresh?.();
  }
}

async function providerMenu(
  harness: Harness,
  ctl: InputControl,
  theme: TuiTheme,
  terminalColumns: () => number,
): Promise<void> {
  ctl = providerPanelControl(ctl, theme, terminalColumns);
  for (;;) {
    const rows = providerRows(harness.env, harness.providers, harness.config.model);
    const options: SelectOption<ProviderRow | null>[] = rows.map((row) => ({
      key: row.id,
      label: `${row.label}${row.active ? "  ←" : ""}`,
      detail: `${rowStatusLabel(row)}${row.modelCount ? (" " + tr("· {p0} modelli", "· {p0} models", { p0: row.modelCount })) : ""}`,
      value: row,
    }));
    options.unshift({ key: "add-custom", label: tr("Aggiungi provider personalizzato", "Add custom provider"),
      detail: tr("Endpoint compatibile OpenAI e API key", "OpenAI-compatible endpoint and API key"), value: null });
    const configured = rows.filter((r) => r.configured).length;
    const picked = await selectOption<ProviderRow | null>({
      commandList: true, wide: true, fullHeight: true, striped: true, coloredRows: true,
      searchPlaceholder: tr("Cerca un provider", "Search providers"),
      title: tr("provider — {p0} configurati su {p1}", "providers — {p0} of {p1} configured", { p0: configured, p1: rows.length }),
      hint: tr("Scegli un servizio per collegarlo o gestirlo", "Choose a service to connect or manage it"),
      options,
      ctl,
      theme,
      terminalColumns,
      filterable: true,
    });
    if (!picked) return;
    if (!picked.value) { await (await loadCustomProviderMenu()).showCustomProviderMenu({ harness, ctl, theme, terminalColumns }); continue; }
    const done = await providerActions(picked.value, harness, ctl, theme, terminalColumns);
    if (done === "model-set") return;
  }
}

async function providerActions(
  row: ProviderRow,
  harness: Harness,
  ctl: InputControl,
  theme: TuiTheme,
  terminalColumns: () => number,
): Promise<"back" | "model-set"> {
  ctl = providerPanelControl(ctl, theme, terminalColumns);
  for (;;) {
    const fresh = providerRows(harness.env, harness.providers, harness.config.model).find((r) => r.id === row.id) ?? row;
    const actions = actionsFor(harness.env, fresh);
    const choice = await selectOption({
      title: `${fresh.label} · ${rowStatusLabel(fresh)}`,
      commandList: true, wide: true, fullHeight: true, striped: true, coloredRows: true,
      filterable: true, searchPlaceholder: tr("Cerca un'azione", "Search actions"),
      hint: fresh.baseUrl ? `endpoint: ${fresh.baseUrl}` : "",
      options: actions.map((a) => ({ key: a.action, label: a.label, detail: a.detail, value: a.action })),
      ctl,
      theme,
      terminalColumns,
    });
    if (!choice || choice.value === "back") return "back";
    switch (choice.value) {
      case "set-key": {
        const ok = await setKeyFlow(fresh, harness, ctl, theme);
        if (ok) ctl.write(theme.green(("\n  " + tr("{p0}: chiave salvata e provider attivato.", "{p0}: key saved and provider activated.", { p0: fresh.label }) + "\n")));
        break;
      }
      case "set-endpoint": {
        await setEndpointFlow(fresh, harness, ctl, theme);
        break;
      }
      case "oauth": {
        await oauthFlow(fresh, harness, ctl, theme, terminalColumns);
        break;
      }
      case "login": {
        if (!fresh.login) break;
        const completed = await runInteractiveLogin(fresh.login, harness, ctl, theme);
        harness.reloadProviders();
        if (completed && harness.providers.get(fresh.id)) {
          ctl.write(theme.green(("\n  " + tr("{p0}: accesso rilevato e modelli aggiornati.", "{p0}: sign-in detected and models updated.", { p0: fresh.label }) + "\n")));
        } else if (completed) {
          ctl.write(theme.yellow(("\n  " + tr("{p0}: il comando è terminato, ma non trovo ancora una sessione valida.", "{p0}: the command finished, but no valid session was found.", { p0: fresh.label }) + "\n")));
        }
        break;
      }
      case "use-model": {
        const set = await pickModel(harness, ctl, theme, terminalColumns);
        if (set) return "model-set";
        break;
      }
      case "remove": {
        const confirmed = await selectOption<boolean>({
          title: tr("rimuovere la credenziale di {p0}?", "Remove the credential for {p0}?", { p0: fresh.label }),
          commandList: true, wide: true, fullHeight: true, striped: true, coloredRows: true,
          filterable: true, searchPlaceholder: tr("Cerca un'opzione", "Search options"),
          hint: tr("la chiave salvata verrà eliminata dal config", "The saved key will be deleted from configuration"),
          options: [
            { key: "no", label: tr("No, mantieni", "No, keep it"), detail: "", value: false },
            { key: "yes", label: tr("Sì, rimuovi", "Yes, remove it"), detail: "", value: true },
          ],
          currentKey: "no",
          ctl,
          theme,
          terminalColumns,
        });
        if (confirmed?.value) {
          const res = removeProvider(harness.env, fresh.id);
          if (res.ok) {
            harness.reloadProviders();
            ctl.write(theme.green(("\n  " + tr("{p0}: credenziale rimossa.", "{p0}: credential removed.", { p0: fresh.label }) + "\n")));
          } else {
            ctl.write(theme.yellow(`\n  ${res.error ?? tr("rimozione non riuscita", "removal failed")}\n`));
          }
          return "back";
        }
        break;
      }
    }
  }
}

async function setKeyFlow(
  row: ProviderRow,
  harness: Harness,
  ctl: InputControl,
  theme: TuiTheme,
): Promise<boolean> {
  ctl.write(theme.dim(`\n  ${providerKeyHint(row.spec)}\n`));
  const key = await ctl.promptInput(tr("API key per {p0}", "API key for {p0}", { p0: row.label }), { panelTitle: row.label, secret: true });
  if (!key) return false;
  const trimmed = key.trim();
  if (row.id === "openrouter" && !looksLikeApiKey(trimmed)) {
    ctl.write(theme.yellow(("\n  " + tr("attenzione: la chiave non sembra una OpenRouter key (sk-or-...). Provo comunque.", "Warning: the key does not look like an OpenRouter key (sk-or-...). Trying anyway.") + "\n")));
  }
  if (row.id === "openrouter") {
    ctl.setStatus(tr("verifico la chiave su OpenRouter…", "Checking the key on OpenRouter…"));
    try {
      const v = await validateApiKey(trimmed);
      ctl.setStatus(null);
      if (!v.ok) {
        ctl.write(theme.yellow(("\n  " + tr("chiave non valida: {p0}. Non salvata.", "Invalid key: {p0}. Not saved.", { p0: v.error ?? tr("verifica fallita", "verification failed") }) + "\n")));
        return false;
      }
      const credit = v.limitRemaining === null || v.limitRemaining === undefined
        ? tr("credito illimitato", "unlimited credit")
        : tr("credito residuo {p0}", "remaining credit {p0}", { p0: v.limitRemaining.toFixed(2) });
      ctl.write(theme.green(("\n  " + tr("chiave valida{p0} · {p1}", "valid key{p0} · {p1}", { p0: v.label ? ` (${v.label})` : "", p1: credit }) + "\n")));
    } catch {
      ctl.setStatus(null);
    }
  }
  const res = saveProviderKey(harness.env, row.id, trimmed);
  if (!res.ok) {
    ctl.write(theme.yellow(`\n  ${res.error ?? tr("salvataggio non riuscito", "save failed")}\n`));
    return false;
  }
  const norm = row.id.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  harness.env[`TALOS_${norm}_API_KEY`] = trimmed;
  harness.reloadProviders();
  return true;
}

async function setEndpointFlow(
  row: ProviderRow,
  harness: Harness,
  ctl: InputControl,
  theme: TuiTheme,
): Promise<void> {
  ctl.write(theme.dim(("\n  " + tr("endpoint attuale: {p0}  ·  vuoto = ripristina default", "Current endpoint: {p0}  ·  empty = restore default", { p0: row.baseUrl ?? tr("(default del provider)", "(provider default)") }) + "\n")));
  const url = await ctl.promptInput(tr("baseUrl per {p0} (Invio conferma · Esc annulla)", "baseUrl for {p0} (Enter confirm · Esc cancel)", { p0: row.label }));
  if (url === null) return;
  const res = saveProviderBaseUrl(harness.env, row.id, url);
  if (!res.ok) {
    ctl.write(theme.yellow(`\n  ${res.error ?? tr("salvataggio non riuscito", "save failed")}\n`));
    return;
  }
  const norm = row.id.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  if (url.trim()) harness.env[`TALOS_${norm}_BASE_URL`] = url.trim();
  else delete harness.env[`TALOS_${norm}_BASE_URL`];
  harness.reloadProviders();
  ctl.write(theme.green(("\n  " + tr("{p0}: endpoint {p1}.", "{p0}: endpoint {p1}.", { p0: row.label, p1: url.trim() ? tr("aggiornato", "updated") : tr("ripristinato al default", "restored to default") }) + "\n")));
}

async function oauthFlow(
  row: ProviderRow,
  harness: Harness,
  ctl: InputControl,
  theme: TuiTheme,
  terminalColumns: () => number,
): Promise<void> {
  if (row.id !== "openrouter") {
    transientNotice(ctl, tr("OAuth non disponibile per questo provider.", "OAuth is not available for this provider."), "failed", theme);
    return;
  }

  let authUrl = "";
  let authState = tr("avvio il server locale…", "Starting the local server…");
  const drawOAuth = (): void => {
    const lines = [authState];
    if (authUrl) lines.push("", tr("Se il browser non si apre, copia questo link:", "If the browser does not open, copy this link:"), authUrl);
    lines.push("", tr("Questa schermata si chiudera' automaticamente.", "This screen will close automatically."));
    ctl.setOverlay([
      theme.bold(("  " + tr("OpenRouter · accesso via browser", "OpenRouter · browser sign-in"))),
      theme.dark(`  ${"─".repeat(Math.max(12, terminalColumns() - 4))}`),
      ...lines.flatMap((line) => wrapPlain(line || " ", Math.max(20, terminalColumns() - 4)))
        .map((line) => `  ${theme.silver(line)}`),
    ]);
  };
  drawOAuth();

  const onEvent = (ev: OrchestratorEvent): void => {
    switch (ev.phase) {
      case "url_built":
        authUrl = ev.detail ?? authUrl;
        authState = tr("apro il browser per autorizzare…", "Opening the browser for authorization…");
        break;
      case "browser_opened":
        authState = tr("browser aperto · in attesa dell'autorizzazione…", "Browser opened · waiting for authorization…");
        break;
      case "browser_failed":
        authState = tr("apri il link manualmente · in attesa dell'autorizzazione…", "Open the link manually · waiting for authorization…");
        break;
      case "awaiting_code":
        authState = tr("in attesa dell'autorizzazione nel browser…", "Waiting for authorization in the browser…");
        break;
      case "exchanging":
        authState = tr("autorizzazione ricevuta · attivo la API key…", "Authorization received · activating the API key…");
        break;
      default:
        break;
    }
    drawOAuth();
  };

  try {
    const result = await (await loadOauthOrchestrator()).orchestrateOAuth(harness.env, {
      startServer: startCallbackServer,
      buildAuthUrl: (redirectUri, challenge) => {
        const u = new URL(redirectUri);
        return buildAuthUrlForPort(Number(u.port), challenge, u.hostname);
      },
      openBrowser: async (url) => {
        const res = await openUrl(url, { print: () => {} });
        return { opened: res.opened, error: res.error };
      },
      onEvent,
    });
    ctl.setStatus(null);
    ctl.setOverlay(null);

    if (result.ok && result.apiKey) {
      saveProviderKey(harness.env, row.id, result.apiKey);
      harness.env["TALOS_OPENROUTER_API_KEY"] = result.apiKey;
      harness.reloadProviders();
      transientNotice(ctl, tr("OpenRouter collegato e attivato", "OpenRouter connected and activated"), "done", theme);
      return;
    }

    const reason = result.error ?? tr("callback automatico non riuscito", "automatic callback failed");
    const manualFlow = startOAuthFlow(harness.env, callbackUrlForPort());
    const manualLines: string[] = [];
    const manual = await (await loadOpenrouterManualFallback()).runManualCodeFallback(
      {
        print: (line) => { manualLines.push(line); },
        prompt: async (label) => {
          await showReadonlyOverlay({
            title: tr("OpenRouter · autorizzazione manuale", "OpenRouter · manual authorization"),
            lines: manualLines,
            ctl,
            theme,
            terminalColumns,
          });
          return ctl.promptInput(label);
        },
      },
      manualFlow,
      { reason, translate: tr },
    );
    if (!manual.ok || !manual.apiKey) {
      if (manual.error === "cancelled") {
        transientNotice(ctl, tr("OAuth annullato", "OAuth cancelled"), "done", theme);
      } else {
        transientNotice(ctl, tr("OAuth non riuscito: {p0}", "OAuth failed: {p0}", { p0: manual.error ?? tr("scambio fallito", "exchange failed") }), "failed", theme);
      }
      return;
    }
    saveProviderKey(harness.env, row.id, manual.apiKey);
    harness.env["TALOS_OPENROUTER_API_KEY"] = manual.apiKey;
    harness.reloadProviders();
    transientNotice(ctl, tr("OpenRouter collegato e attivato", "OpenRouter connected and activated"), "done", theme);
  } catch (err) {
    ctl.setStatus(null);
    ctl.setOverlay(null);
    transientNotice(ctl, tr("errore OAuth: {p0}", "OAuth error: {p0}", { p0: (err as Error).message }), "failed", theme);
  }
}

function transientNotice(
  ctl: InputControl,
  label: string,
  state: "done" | "failed",
  theme: TuiTheme,
): void {
  notifyStatus(ctl, label, state === "failed");
}

async function pickModel(
  harness: Harness,
  ctl: InputControl,
  theme: TuiTheme,
  terminalColumns: () => number,
  signal?:AbortSignal,
): Promise<boolean> {
  const fusion: SelectOption<ModelChoice> = { key: "fusion", label: "Fusion",
    detail: tr("Jev decide (modello, focus, permessi), l'agente esegue · piani a pagamento", "Jev decides (model, focus, permissions), the agent executes · paid plans"),
    value: { providerId: "fusion", modelId: "", fullModel: "fusion" } };
  let preferences = loadModelPreferences(harness.env);
  const pinned = preferences, current = canonicalModel(harness.config.model);
  const build = (): readonly SelectOption<ModelChoice>[] => {
    const providers = harness.providers.list(), catalog = cachedModelCatalog(harness.env);
    const policy = managedPolicy(harness.env), visible = modelVisibility(harness.env, current ? [current.fullModel] : []);
    return sectionedModelOptions([fusion, ...modelOptions(providers, dynamicModels(providers, catalog, cachedOpenRouterModels()), catalog)]
      .filter(option => permittedModel(harness.env, option.value.fullModel, policy) && visible(option.value.fullModel)), pinned);
  };
  let options = build();
  let open = true;
  const rebuild = (): void => { if (open) options = build(); };
  void harness.refreshModels({ force: true, signal }).then(rebuild, () => {});
  void loadModelsDev(harness.env).then(rebuild, () => {});
  if (harness.providers.get("openrouter")) void fetchOpenRouterModels(harness.env).then(rebuild, () => {});
  const efforts = new Map<string, ModelEffort>();
  const levels = (option: SelectOption<ModelChoice>) => option.value.providerId === "fusion" ? []
    : modelEfforts(option.value.fullModel, cachedModelCatalog(harness.env).get(option.value.fullModel));
  const effort = (option: SelectOption<ModelChoice>): ModelEffort => efforts.get(option.value.fullModel)
    ?? (levels(option).includes(harness.config.effort) ? harness.config.effort : "");
  const accessOption = (providerId: string): SelectOption<ModelChoice> => ({ label: providerId, detail: "",
    value: { providerId, modelId: "", fullModel: providerId } });
  const selected = await selectOption({
    title: tr("Modelli", "Models"),
    modelList: true,
    modelControls: {
      connect: accessOption("access:providers"),
      isFavorite: option => preferences.favorites.includes(option.value.fullModel),
      onFavorite: option => {
        if (option.value.providerId === "fusion") return;
        preferences = withFavoriteToggled(preferences, option.value.fullModel);
        saveModelPreferences(harness.env, preferences);
      },
      efforts: levels, effort,
      onEffort: (option, value) => { if (levels(option).includes(value as ModelEffort)) efforts.set(option.value.fullModel, value as ModelEffort); },
    },
    fullHeight: true,
    options,
    refreshOptions: () => options,
    currentKey: current?.fullModel,
    ctl,
    theme,
    terminalColumns,
    filterable: true,
  });
  open = false;
  if (!selected) return false;
  if (selected.value.providerId === "fusion") return (await loadFusionMenu()).pickFusion(harness, ctl, theme, terminalColumns);
  if (selected.value.providerId === "access:providers") {
    await providerMenu(harness, ctl, theme, terminalColumns);
    return pickModel(harness, ctl, theme, terminalColumns,signal);
  }
  if (selected.value.providerId === "access:custom") {
    await (await loadCustomProviderMenu()).showCustomProviderMenu({ harness, ctl, theme, terminalColumns });
    return pickModel(harness, ctl, theme, terminalColumns,signal);
  }
  if (selected.value.providerId === "access:antigravity") {
    await (await loadCustomProviderMenu()).showCustomProviderMenu({ harness, ctl, theme, terminalColumns, initialLabel: "Antigravity" });
    return pickModel(harness, ctl, theme, terminalColumns,signal);
  }
  if (selected.value.providerId.startsWith("access:")) {
    await loginMenu(harness, ctl, theme, terminalColumns);
    return pickModel(harness, ctl, theme, terminalColumns,signal);
  }
  if (selected.value.providerId.startsWith("manage:")) {
    const id = selected.value.providerId.slice(7);
    const provider = providerRows(harness.env, harness.providers, harness.config.model).find(row => row.id === id);
    if (provider) await providerActions(provider, harness, ctl, theme, terminalColumns);
    return pickModel(harness, ctl, theme, terminalColumns,signal);
  }
  const auth = await pickAuthMethod(selected.value, harness, ctl, theme, terminalColumns);
  if (!auth) return false;
  const applied = await applyModelChoice(auth.value, harness, ctl, theme, terminalColumns, selectOption, effort(selected));
  if (applied) saveModelPreferences(harness.env, withRecentModel(preferences, selected.value.fullModel));
  return applied;

}

export function sectionedModelOptions(options: readonly SelectOption<ModelChoice>[], preferences: ModelPreferences): readonly SelectOption<ModelChoice>[] {
  const byKey = new Map(options.map(option => [option.key, option]));
  const pinned = (models: readonly string[], section: string) => models.flatMap(model => {
    const option = byKey.get(model);
    return option && option.value.providerId !== "fusion" ? [{ ...option, section }] : [];
  });
  const favorites = pinned(preferences.favorites, tr("Preferiti", "Favorites"));
  const taken = new Set(favorites.map(option => option.key));
  const recent = pinned(preferences.recent.filter(model => !taken.has(model)), tr("Recenti", "Recent"));
  for (const option of recent) taken.add(option.key);
  const fusion = options.filter(option => option.value.providerId === "fusion");
  return [...favorites, ...recent, ...fusion, ...options.filter(option => option.value.providerId !== "fusion" && !taken.has(option.key))];
}

async function pickAuthMethod(
  choice: ModelChoice,
  harness: Harness,
  ctl: InputControl,
  theme: TuiTheme,
  terminalColumns: () => number,
): Promise<SelectOption<string> | null> {
  const options = authOptions(choice, harness.providers.list());
  const subscription = authProviderIds(choice.providerId).map((id) => harness.providers.get(id))
    .find((provider) => provider && (provider.id === "claude-code" || provider.id === "chatgpt"));
  if (!options.length && subscription) {
    ctl.write(theme.yellow(("\n  " + tr("{p0} non è disponibile con l'abbonamento collegato: aggiorna il CLI ufficiale o scegli un altro modello.", "{p0} is not available with the connected subscription: update the official CLI or choose another model.", { p0: choice.modelId }) + "\n")));
    return null;
  }
  if (!options.length) {
    ctl.write(theme.yellow(("\n  " + tr("nessun metodo di accesso configurato per {p0}.", "No sign-in method configured for {p0}.", { p0: choice.fullModel }) + "\n")));
    ctl.write(theme.dim(authHint(choice.providerId) + "\n"));
    return null;
  }
  return preferredModelAccess(options, harness.config.model);
}

interface DynModel {
  readonly id: string;
  readonly detail?: string;
  readonly modelInfo?: SelectOption<unknown>["modelInfo"];
}

function modelChoices(harness: Harness): readonly ModelSettingChoice[] {
  const visible = modelVisibility(harness.env);
  const providers = harness.providers.list(), catalog = cachedModelCatalog(harness.env), policy = managedPolicy(harness.env);
  return modelOptions(providers, dynamicModels(providers, catalog, cachedOpenRouterModels()), catalog)
    .map(option => ({ key: option.value.fullModel, label: option.label, detail: option.group ?? "", value: option.value.fullModel }))
    .filter(option => permittedModel(harness.env, option.value, policy) && visible(option.value));
}

export function modelOptions(
  providers: readonly Provider[],
  dynamic?: ReadonlyMap<string, readonly DynModel[]>,
  catalog?:ModelCatalog,
): readonly SelectOption<ModelChoice>[] {
  const byId = new Map(providers.map((provider) => [provider.id, provider]));
  const out: SelectOption<ModelChoice>[] = [];
  for (const spec of PROVIDER_CATALOG) {
    const authProviders = authProviderIds(spec.id).map((id) => byId.get(id)).filter((p): p is Provider => Boolean(p));
    if (!authProviders.length) continue;
    const dyn = dynamic?.get(spec.id) ?? [];
    const dynById = new Map(dyn.map((d) => [d.id, d]));
    const models = distinct([
      ...authProviders.flatMap((provider) => provider.models),
      ...spec.models,
      ...dyn.map((d) => d.id),
    ]).filter((model) => {
      const info=catalog?.get(`${spec.id}/${model}`);
      return authProviders.some(provider=>supportsModel(provider,model))&&info?.toolCall!==false&&(!info?.outputModalities.length||info.outputModalities.includes('text'));
    });
    for (const model of models) {
      const full = `${spec.id}/${model}`;
      const detail = dynById.get(model)?.detail;
      out.push({
        key: full,
        label: model,
        group: spec.label,
        modelInfo: dynById.get(model)?.modelInfo,
        detail: `${authSummary(spec.id, authProviders)}${detail ? ` · ${detail}` : ""}`,
        value: { providerId: spec.id, modelId: model, fullModel: full },
      });
    }
  }
  const covered = new Set(PROVIDER_CATALOG.flatMap(spec => [...authProviderIds(spec.id)]));
  for (const provider of providers) {
    if (covered.has(provider.id)) continue;
    for (const model of provider.models) {
      const fullModel = `${provider.id}/${model}`;
      out.push({ key: fullModel, label: model, group: provider.label ?? provider.id,
        detail: provider.label ?? provider.id, value: { providerId: provider.id, modelId: model, fullModel } });
    }
  }
  return out;
}

export function dynamicModels(
  providers: readonly Provider[],
  catalog: ModelCatalog,
  openRouter: readonly OpenRouterModel[],
): ReadonlyMap<string, readonly DynModel[]> {
  const map = new Map<string, readonly DynModel[]>();
  for (const spec of PROVIDER_CATALOG) {
    if (!providers.some(p => authProviderIds(spec.id).includes(p.id))) continue;
    map.set(spec.id, catalog.list(spec.id)
      .filter(m => m.status !== "deprecated" && m.outputModalities.includes("text") && m.toolCall !== false)
      .map(m => ({ id: m.id, detail: modelDetail(m), modelInfo: { context: m.context,
        reasoning: m.reasoning, cost: m.cost } })));
  }
  if (openRouter.length && providers.some((p) => p.id === "openrouter")) {
    const existing = new Map((map.get("openrouter") ?? []).map(m => [m.id, m]));
    for (const m of openRouter) if (!existing.has(m.id)) existing.set(m.id, { id: m.id, detail: openRouterDetail(m) });
    map.set("openrouter", [...existing.values()]);
  }
  return map;
}

function authOptions(choice: ModelChoice, providers: readonly Provider[]): readonly SelectOption<string>[] {
  const byId = new Map(providers.map((provider) => [provider.id, provider]));
  return authProviderIds(choice.providerId)
    .map((id) => byId.get(id))
    .filter(isProvider)
    .filter((provider) => supportsModel(provider, choice.modelId))
    .map((provider) => ({
      key: `${provider.id}/${choice.modelId}`,
      label: authLabel(choice.providerId, provider.id),
      detail: providerLabel(provider),
      value: `${provider.id}/${choice.modelId}`,
    }));
}

function isProvider(provider: Provider | undefined): provider is Provider {
  return provider !== undefined;
}

function authProviderIds(providerId: string): readonly string[] {
  if (providerId === "anthropic") return ["claude-code", "anthropic"];
  if (providerId === "openai") return ["chatgpt", "openai"];
  if (providerId === "google") return ["gemini-cli", "google"];
  return [providerId];
}

function authLabel(canonicalProviderId: string, actualProviderId: string): string {
  if (canonicalProviderId === "anthropic" && actualProviderId === "claude-code") return tr("OAuth abbonamento", "OAuth subscription");
  if (canonicalProviderId === "anthropic" && actualProviderId === "anthropic") return "API key";
  if (canonicalProviderId === "openai" && actualProviderId === "chatgpt") return tr("OAuth abbonamento", "OAuth subscription");
  if (canonicalProviderId === "openai" && actualProviderId === "openai") return "API key";
  if (canonicalProviderId === "google" && actualProviderId === "gemini-cli") return tr("OAuth account Google", "Google account OAuth");
  return actualProviderId === "ollama" ? tr("locale", "local") : "API key";
}

function authSummary(providerId: string, providers: readonly Provider[]): string {
  return providers.map((provider) => authLabel(providerId, provider.id)).join(" / ");
}


function supportsModel(provider: Provider, modelId: string): boolean {
  if(provider.modelsSource==="live")return provider.models.includes(modelId);
  if (provider.id !== "chatgpt" && provider.id !== "claude-code") return true;
  return provider.models.length === 0 || provider.models.includes(modelId);
}

function canonicalModel(model: string): ModelChoice | undefined {
  const slash = model.indexOf("/");
  if (slash <= 0) return undefined;
  const providerId = canonicalProviderId(model.slice(0, slash));
  const modelId = model.slice(slash + 1);
  return { providerId, modelId, fullModel: `${providerId}/${modelId}` };
}

function authHint(providerId: string): string {
  if (providerId === "anthropic") return ("  " + tr("Configura CLAUDE_CODE OAuth con `claude` oppure ANTHROPIC_API_KEY.", "Configure CLAUDE_CODE OAuth with `claude` or ANTHROPIC_API_KEY."));
  if (providerId === "openai") return ("  " + tr("Configura ChatGPT OAuth con `codex` oppure OPENAI_API_KEY.", "Configure ChatGPT OAuth with `codex` or OPENAI_API_KEY."));
  if (providerId === "google") return ("  " + tr("Accedi con `gemini` (account Google) oppure imposta GEMINI_API_KEY.", "Sign in with `gemini` (Google account) or set GEMINI_API_KEY."));
  const spec = PROVIDER_CATALOG.find((item) => item.id === providerId);
  return spec?.envKey ? ("  " + tr("Configura {p0}.", "Configure {p0}.", { p0: spec.envKey })) : ("  " + tr("Verifica la configurazione del provider.", "Check the provider configuration."));
}

async function showReadonlyOverlay(opts: {
  readonly title: string;
  readonly lines: readonly string[];
  readonly ctl: InputControl;
  readonly theme: TuiTheme;
  readonly terminalColumns: () => number;
}): Promise<void> {
  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== "function") {
    opts.ctl.write(`\n  ${opts.title}\n${opts.lines.map(line => `    ${line}`).join("\n")}\n`);
    return;
  }
  await selectOption({ title: opts.title, commandList: true, messageView: true,
    initialDetails: true, wide: true, fullHeight: true,
    options: [{ label: "", detail: opts.lines.join("\n"), value: "close" }],
    ctl: opts.ctl, theme: opts.theme, terminalColumns: opts.terminalColumns,
  });
}

function parseCastles(args: string): { castles: CastleSpec[]; warnings: string[] } {
  const pieces = args.split(/[;\n]+/).map((s) => s.trim()).filter(Boolean);
  const warnings: string[] = [];
  const used = new Set<string>();
  const castles = pieces.map((piece, i) => {
    const m = /^([A-Za-z][\w-]{0,23}):\s*(.+)$/.exec(piece);
    let slug = m && m[2] ? (m[1] as string) : `c${i + 1}`;
    const goal = m && m[2] ? m[2] : piece;
    if (used.has(slug)) {
      const base = slug;
      let n = 2;
      while (used.has(`${base}-${n}`)) n++;
      slug = `${base}-${n}`;
      warnings.push(`slug "${base}" duplicato, rinominato in "${slug}"`);
    }
    used.add(slug);
    return { slug, goal };
  });
  return { castles, warnings };
}

function kingdomThreshold(env: NodeJS.ProcessEnv): number {
  const n = Number(env["TALOS_KINGDOM_THRESHOLD"]);
  return Number.isInteger(n) && n > 0 ? n : 3;
}

function renderKingdomReport(reports: readonly VassalReport[], theme: TuiTheme, columns: number): string {
  const width = Math.max(40, Math.min(96, columns - 4));
  const ok = reports.filter((r) => r.ok).length;
  const out: string[] = [
    "",
    theme.accent("  report al Imperatore") + theme.dim(`  ${ok}/${reports.length} gruppi ok`),
  ];
  for (const r of reports) {
    const mark = r.ok ? theme.green("  ✓ ") : theme.red("  ✗ ");
    const head = `${r.slug}` + (r.rooms ? ` ${tr("· {p0} attività", "· {p0} tasks", { p0: r.rooms })}` : "") + (r.error ? ` · ${r.error}` : "");
    out.push(mark + theme.silver(head));
    const line = (r.summary.split("\n").find((l) => l.trim()) ?? "").slice(0, width - 6);
    if (line) out.push(theme.dim(`      ${line}`));
  }
  const conflicts = collectConflicts(reports);
  if (conflicts.length) {
    out.push("");
    out.push(theme.yellow(`  ${tr("⚠ Rami da unire a mano: {p0}", "⚠ Branches to merge by hand: {p0}", { p0: conflicts.length })}`));
    for (const c of conflicts) {
      out.push(theme.red("  • ") + theme.silver(c.slug) + theme.dim(` · ${c.branch} · ${c.conflict ? tr("modifiche in contrasto", "conflicting changes") : tr("errore", "error")}`));
      out.push(theme.dim(`      git merge --no-ff ${c.branch}   # ${tr("risolvi, poi", "resolve, then")} git add -A && git commit`));
    }
  }
  out.push("");
  return out.join("\n") + "\n";
}

function gobidgroupRoomGlyph(status: string): string {
  if (status === "completed") return "✦";
  if (status === "running") return "▸";
  if (status === "failed") return "✗";
  if (status === "suspended") return "‖";
  return "·";
}

import { runtimeEvents, RUNTIME_EVENT_WAKE } from "../core/runtime-events.js";
import { distinct } from "../core/values.js";
import { columnRuleAnsi, themePanel } from "./panel-kit.js";
import { ParallelChatHost } from "./parallel-chat-host.js";
import { runSplitCommand, swapSplit, toggleSplit, type SplitNavigation } from "./split-command.js";
import { chatPermissionGate, closeChat, handleChatKey, handleChatLink, newParallelChat, type ChatNavigation } from "./parallel-chat-wiring.js";
import { createChatPicker } from "./chat-picker.js";
import { confirmAccountChange } from "./account-change-prompt.js";
import { PINNED_MARK, pinnedFirst, pinnedLabel } from "../core/session-order.js";
import { writeOpenElsewhere } from "./session-notices.js";
import { writeMemoryIndexWarning } from "./memory-index-warning.js";
import { auditConfigFiles } from "../core/config-file-audit.js";
import { auditInstructions } from "../core/instructions-audit.js";
import { chatCommandContext, chatCommandControl, commandTarget, commandTurnDeps, type ChatCommandContext } from "./chat-commands.js";
import type { AgentSession } from "./agent-sessions.js";
import { startLiveControl } from "./live-wiring.js";
import { livePerson } from "./live-schedule-consent.js";
import { compactTokenCount } from "./token-format.js";
import { globalConfigPath } from "../core/global-config-file.js";

const loadArchitectureMenu = () => import("./architecture-menu.js");
const loadAutomationMenu = () => import("./automation-menu.js");
const loadClaudeLogin = () => import("./claude-login.js");
const loadClipboardImage = () => import("./clipboard-image.js");
const loadCollabMenu = () => import("./collab-menu.js");
const loadContextSettingsMenu = () => import("./context-settings-menu.js");
const loadCustomProviderMenu = () => import("./custom-provider-menu.js");
const loadFeedbackMenu = () => import("./feedback-menu.js");
const loadFusionMenu = () => import("./fusion-menu.js");
const loadDivePanel = () => import("./dive-panel.js");
const loadDictation = () => import("./dictation.js");
const loadHooksMenu = () => import("./hooks-menu.js");
const loadImportMenu = () => import("./import-menu.js");
const loadKingdomChannel = () => import("../gobidgroup/kingdom-channel.js");
const loadKingdomKpi = () => import("../gobidgroup/kingdom-kpi.js");
const loadKingdomRun = () => import("../gobidgroup/kingdom-run.js");
const loadMcpAuthMenu = () => import("./mcp-auth-menu.js");
const loadMcpTasksMenu = () => import("./mcp-tasks-menu.js");
const loadRemoteTextsMenu = () => import("./remote-texts-menu.js");
const loadMemoryMenu = () => import("./memory-menu.js");
const loadModQuestion = () => import("./mod-question.js");
const loadMonitorsMenu = () => import("./monitors-menu.js");
const loadOauthOrchestrator = () => import("../providers/oauth-orchestrator.js");
const loadOpenrouterManualFallback = () => import("../providers/openrouter-manual-fallback.js");
const loadPermissionReview = () => import("../core/permission-review.js");
const loadPluginsMenu = () => import("./plugins-menu.js");
const loadRemoteCommand = () => import("./remote-command.js");
const loadReviewer = () => import("../gobidgroup/reviewer.js");
const loadRewindMenu = () => import("./rewind-menu.js");
const loadSecurityMenu = () => import("./security-menu.js");
const loadSetupMenu = () => import("./setup-menu.js");
const loadSkillsMenu = () => import("./skills-menu.js");
const loadThemeMenu = () => import("./theme-menu.js");
const loadUsageEntryScreen = () => import("./usage-entry-screen.js");
const loadVaultMenu = () => import("./vault-menu.js");
const unreachableRuleLines = async (harness: Harness): Promise<readonly string[]> => {
  const { currentUnreachableRules, unreachableRuleText } = await import("../core/unreachable-rules.js");
  return currentUnreachableRules(harness.env, harness.config.cwd, harness.projectTrusted, harness.session).map(item => unreachableRuleText(item, tr));
};
const loadResponseCommands = () => import("./response-commands.js");
const loadVibeMenu = () => import("./vibe-menu.js");
const loadCommandWorkflowsMenu = () => import("./command-workflows-menu.js");
const loadWorkspaceMenu = () => import("./workspace-menu.js");
const loadMoveCommand = () => import("./move-command.js");
