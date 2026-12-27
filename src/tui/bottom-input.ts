import { errorText } from "../core/values.js";
import { entryOutput, entryTaskId } from "./entry-facts.js";
import { enterAction, lineFeedKey, type SendKey } from "../core/send-key.js";
import { parseShellInput } from "../core/user-shell.js";
import { VIM_START, vimKey, vimSubmitted, type VimKey, type VimState } from "./vim-keys.js";
import { computerDetails } from "./computer-presentation.js";
import { applyCompletion, type ModCompletion } from "./mod-autocomplete.js";
import { PALETTE_LINE, type ShortcutKey } from "./palette-actions.js";
import { KeyRemapper, withKeys } from "./key-bindings.js";
import { KillRing } from "./kill-ring.js";
import { highlightVisual, isVisual, visualArrow, visualSpan } from "./vim-visual.js";
import { cursorStyle, mouseEnabled, wheelLines } from "./ui-preferences.js";
import { TabProgress } from "./tab-progress.js";
import { AwayRecap, type AwayReport, type FinishedTurn } from "./away-recap.js";
import type { ThemeFollow } from "./theme-follow.js";
import { functionKeyName } from "./key-strokes.js";
import { motionClock, motionStep, reducedMotion } from "./reduced-motion.js";
import { hoverAddress, linkUnder, PointerShape } from "./link-hover.js";
import { horizontalWheel } from "./horizontal-scroll.js";
import { SelectionScreen } from "./selection-screen.js";
import { entryIndex, rangeText } from "./selection-text.js";
import { WIDE_BLOCK_HREF, WideBlockScreen, wideBlockText } from "./wide-block.js";
import { suggestionRows } from "./suggestion-list.js";
import { StringDecoder } from "node:string_decoder";
import { isPartialLegacyMouse, parseLegacyMouse } from "./legacy-mouse.js";
import { runtimeFailureCard } from "./runtime-failure-card.js";
import { backgroundReadStatus, backgroundReadCard, backgroundReadParts, type BackgroundReadTask } from "./background-read-card.js";
import { commandLabel } from "./command-title.js";
import { entryLabel, groupedLabel, toolHeadline } from "./tool-result-summary.js";
import { readableFailure } from "./readable-tool-presentation.js";
import { programLabel, programTitle } from "./program-presentation.js";
import { modelCompleteAnswer, modelCompleteArg, modelCompleteDetails } from "./model-complete-presentation.js";
import { RenderCoalescer } from "./render-coalescer.js";
import { SurfaceRows } from "./surface-rows.js";
import { readPass } from "../core/read-pass.js";
import {ThinkingRotation,isThinking,WaitingPhrase,WAITING_TOKENS} from "./thinking-phrases.js";
import {preparationCard, LIVE_FILE_HREF, type PreparationView} from "./preparation-card.js";
import { LIVE_FILE_LINES } from "./file-content-stream.js";
import {generationTokenLabel,type GenerationProgress} from "./generation-progress.js";
import {TerminalGraphics,imageProtocol,type TerminalImage} from "./terminal-graphics.js";
import { normalizePromptSuggestion } from "../core/prompt-suggestion.js";
import { interruptionNotice } from "./interruption-notice.js";
import { PROMPT_TOGGLE_HREF, PROMPT_ATTACHMENT_ROW } from "./prompt-viewport.js";
import { renderInputPanel, type PanelInputOptions } from "./input-panel.js";
import { wrapStyledLine } from "./sidebar-layout.js";
import { renderLinkButtons, openLinkButton, detailsFace, linkDetailsButtons, DETAILS_LINK, QUEUE_LINK, errorFace, type ButtonPalette, type LinkButton } from "./link-button.js";
import { hideDetailsLabel, isMoreLinesLabel, moreLinesLabel, showDetailsLabel } from "./details-label.js";
import { isReasoningSummary, reasoningPreview } from "./reasoning-transcript.js";
import { pastThoughts, thoughtLine } from "./thought-rows.js";
import { resultHeadline } from "./result-preview.js";
import { COPY_CODE_HREF, copiedCode } from "./code-copy.js";
import { REVIEW_CHANGES_HREF, duration } from "./turn-summary.js";
import { LiveCommandOutput } from "./live-command-output.js";
import { rowEdge } from "./row-edge.js";
import { getLanguage, tr } from "./i18n.js";
import { activityHeadline, activityKind, commandTitle, type ActivityItem, type TranscriptVerbosity } from "./transcript-verbosity.js";
import { MEMORY_ACTIVITY_TOOLS, emptyMemoryActivity, recordMemoryActivity, memoryActivityTitle, type MemoryActivityCounts, isExplorationTool, toolActivityTitle, CODE_ACTIVITY_TOOLS, emptyCodeActivity, recordCodeActivity, codeActivityTitle, type CodeActivityCounts } from "./tool-activity.js";
import { disclosureRow } from "./disclosure.js";
import { toolArg, toolLabel } from "./tool-presentation.js";
import { TextSelection } from "./text-selection.js";
import { copyPrimary, copyText, primaryAvailable, readClipboardText, readPrimaryText } from "./clipboard-text.js";
import { waitingTip, renderWaitingTip } from "./waiting-tip.js";
import { stdin, stdout } from "node:process";
import type { ReviewEntry, ReviewStore } from "./review-store.js";
import type { TerminalScreen, ScreenPointer } from "./terminal-screen.js";
import { fitLine, isBlankText, padLine, plainText, oneLine, terminalWidth, wrapText } from "./terminal-text.js";
import type { CompactionReason, ContentPart } from "../core/types.js";
import { PromptQueue, type QueuedPrompt } from "./prompt-queue.js";
import type { QueuePersistence } from "./prompt-queue-store.js";
import { QueueScreen, queuePreview, type QueueStyle } from "./queue-screen.js";
import { createAttachmentHighlighter } from "./attachment-highlight.js";
import { type ScrollbackLine } from "./native-scrollback.js";
import { QueuedQuestions } from "./queued-questions.js";
import { AgentSessionsScreen } from "./agent-sessions-screen.js";
import type { TranscriptControl } from "./repl.js";
import { ConversationHost, type ConversationState } from "./conversation-state.js";
import { SESSION_CONTROL_METHODS, SessionViews, type ConversationFolds } from "./session-views.js";
import { AgentDirectoryScreen } from "./agent-directory-screen.js";
import { SessionNamingNotice } from "./session-naming-notice.js";
import { backgroundTaskId, backgroundRows } from "./command-transcript.js";
import { renderCompactionStatus, shimmerText } from "./compaction-status.js";
import { composeUnderlay } from "./underlay-composite.js";
import { markSecretPlaceholders } from "./secret-mark.js";
import { VoiceCaptureIndicator } from "./voice-capture.js";
import { reflowStyledLine } from "./reflow-line.js";
import { commandFailure, LiveOutcomes } from "./live-outcome.js";
import { joinsOthers, liveRows, repeatedOperations, type LiveRows } from "./operation-grouping.js";
import { joinTerminals, opensTerminal, terminalName, terminalOf, terminalStep } from "./terminal-steps.js";
import type { ThemeSpec } from "./theme.js";
import { TerminalTitle, terminalTitleEnabled, type TitleContext } from "./terminal-title.js";
import { instantTitleSaved } from "./instant-frame.js";
import { DETAIL_HREF, DetailModalScreen, detailEntry } from "./detail-modal.js";
import { RUNTIME_EVENT_WAKE } from "../core/runtime-events.js";
import { SESSION_TAB_PICK, sessionTabId, sessionTabsRow } from "./session-tabs.js";
import { DEFAULT_PANEL_PALETTE } from "./panel-kit.js";
import { chatOpenHref } from "./chat-sidebar.js";
import { SplitView, splitKeyAction, splitLinkAction, type SplitAction, type SplitSlot } from "./split-view.js";
import { STATUS_FRAME_MS, waveMood, type WaveMood } from "./status-wave.js";
import { ComposerHistory, historyKey, vimHistoryKey, type HistoryKey } from "./composer-history.js";
import { limitedWidth } from "../core/chat-width.js";
import { CHAPTER_INSET, PLAIN_CHAPTER_INK, beatGlyph, chapterAt, chapterEntries, chapterHeader, chapterHeaderId, foldsWhenSettled, litRail, openChapter, pinChapter,
  railedEntries, shiftChapters, type ChapterInk, type Chapters, type TaskChapter } from "./task-chapters.js";


export interface BottomInputHandlers {
  readonly queueCommandDuringRun?: (line: string) => boolean;
  readonly onTurnStart?: (line: string) => void;
  readonly bindSessionInbox?: (session: import("./agent-sessions.js").AgentSession, inbox: import("../core/user-inbox.js").UserInbox) => { ok: boolean; error?: string };
  readonly wakeSession?: (session: import("./agent-sessions.js").AgentSession) => { ok: boolean; error?: string };
  readonly onSessionSubmit?: (session: import("./agent-sessions.js").AgentSession, text: string, parts: readonly ContentPart[], immediate: boolean) => { ok: boolean; error?: string };
  readonly onSessionCommand?: (session: import("./agent-sessions.js").AgentSession, line: string, signal: AbortSignal, folds: ConversationFolds) => Promise<void>;
  readonly onSessionStop?: (session: import("./agent-sessions.js").AgentSession) => { ok: boolean; error?: string };
  readonly onSessionDelete?: (session: import("./agent-sessions.js").AgentSession) => { ok: boolean; error?: string };
  readonly onSessionBackground?: (session: import("./agent-sessions.js").AgentSession) => { ok: boolean; error?: string };
  readonly sessionFooter?: (session: import("./agent-sessions.js").AgentSession, width: number) => readonly string[];
  readonly sessionBelowInput?: (session: import("./agent-sessions.js").AgentSession, width: number) => readonly string[];
  readonly nativeScroll?: boolean;
  readonly review?: ReviewStore;
  readonly createProcessScreen?: (id?: string) => TerminalScreen;
  readonly createMcpScreen?: (backdrop: readonly string[], close: () => void, manage: (server?: string) => void) => TerminalScreen;
  readonly verbosity?: () => TranscriptVerbosity;
  readonly createChatPicker?: (backdrop: readonly string[], close: () => void, run: (href: string) => void) => TerminalScreen;
  readonly createCompactionScreen?: (backdrop: readonly string[], close: () => void, run: (command: string) => void) => TerminalScreen;
  readonly backgroundButtons?: () => readonly { id: string; label: string; status?: string }[];
  readonly onOpenActivityArchive?: (href: string) => void;
  readonly activityButton?: () => string | null;
  readonly taskSidebar?: (width: number, height?: number) => readonly string[] | null;
  readonly onSidebarToggle?: (section: string) => boolean;
  readonly onChatLink?: (href: string) => void;
  readonly onChatKey?: (key: "new" | number) => boolean;
  readonly onSplit?: (action: SplitAction) => void;
  readonly onVoiceKey?: () => boolean;
  readonly onChatCommand?: (argument: string, sidebarVisible: boolean) => void;
  readonly taskSidebarFill?: () => string | undefined;
  readonly taskSidebarBleed?: () => boolean;
  readonly taskSidebarRule?: () => string | undefined;
  readonly createReviewScreen?: (section?: string, store?: ReviewStore) => TerminalScreen;
  readonly headerLines?: () => readonly string[];
  readonly startupLines?: () => readonly string[];
  readonly welcomeLines?: (width: number, height: number, frame: number, otherChat?: boolean) => readonly string[] | null;
  readonly promptText: (buffer?: string) => string;
  readonly placeholder?: () => string;
  readonly composerPadding?: () => boolean;
  readonly composerBadge?: () => string;
  readonly composerStyle?: (s: string) => string;
  readonly composerEdge?: (row: number, frame: number, working: boolean) => string;
  readonly statusGlow?: (light: number, text: string) => string;
  readonly surfaceStyle?: (s: string) => string;
  readonly appearanceKey?: () => string;
  readonly appearanceSpec?: () => ThemeSpec | undefined;
  readonly attachmentStyle?: (s: string, reference?: string) => string;
  readonly commandStyle?: (s: string) => string;
  readonly rowStripe?: (s: string, index: number) => string;
  readonly codeLine?: (line: string, path: string) => string;
  readonly operationRow?: (state: string, label: string, width: number, old?: boolean, trailing?: string) => string;
  readonly toolCardRows?: (callId: string, name: string, input: Readonly<Record<string, unknown>>, columns: number) => readonly string[] | undefined;
  readonly buttonPalette?: () => ButtonPalette | undefined;
  readonly statusMetric?: (kind: "time" | "tokens" | "key", s: string) => string;
  readonly statusSpinner?: (frame: number, columns: number, mood: WaveMood) => string;
  readonly statusTrack?: (frame: number) => string;
  readonly chapterInk?: () => ChapterInk;
  readonly copySelection?: (text: string) => Promise<boolean>;
  readonly abovePrompt?: {graphics?():readonly TerminalImage[];frame(columns:number,rows:number,focused:boolean,working:boolean,view?:{agentId?:string}):readonly string[];readonly visible:boolean;readonly capturesPointer?:boolean;key(text:string,key:KeyInfo):"close"|void;pointer(x:number,y:number,press:boolean):boolean;pointerEvent?(x:number,y:number,event:ScreenPointer):boolean;scroll(delta:number):void;paste(text:string):void;toggle():void};
  readonly footerLines: () => readonly string[];
  readonly titleContext?: () => TitleContext;
  readonly belowInputLines?: () => readonly string[];
  readonly currentModel?: () => string;
  readonly limitWarningStyle?: (s: string) => string;
  readonly warningLines?: () => readonly string[];
  readonly commandSuggestions?: (buffer: string) => readonly { name: string; description: string }[];
  readonly modCompletions?: (buffer: string, cursor: number) => readonly ModCompletion[];
  readonly onShellTab?: (buffer: string, cursor: number, place: (text: string, cursor: number) => boolean) => void;
  readonly fileSuggestions?: (buffer: string, cursor: number) => readonly ModCompletion[];
  readonly completion: (buffer: string) => string | null;
  readonly hint: (buffer: string) => string;
  readonly errorStyle?: (text: string) => string;
  readonly statusStyle?: (s: string) => string;
  readonly boxStyle?: (s: string) => string;
  readonly maxWidth?: () => number | undefined;
  readonly onRendered?: () => void;
  readonly onState?: (state: { status: "busy" | "waiting" | "idle"; waitingFor?: "permission prompt" | "input needed" | "dialog open" }) => void;
  readonly onStop?: (event: { isTurnRunning: boolean; source: "user" | "session" | "system"; via: "terminal" }) => void;
  readonly onPromptChange?: (event: { text: string; cursor: number; origin: { kind: "history" | "clear" | "undo" | "app" } | { kind: "plugin"; name: string } }) => void;
  readonly onPromptEdit?: (event: {text:string;cursor:number;start:number;end:number;inputText:string;origin:{kind:"composer"}})=>Promise<{text:string;cursor:number}>;
  readonly onSubmit: (line: string, signal: AbortSignal, fromQueue?: boolean, queued?: QueuedPrompt) => Promise<void>;
  readonly onCommandDuringRun?: (line: string, signal: AbortSignal) => Promise<void>;
  readonly prepareQueuedInput?: (text: string) => readonly ContentPart[];
  readonly queuePersistence?: () => QueuePersistence;
  readonly restoreQueuedInput?: (entry: QueuedPrompt) => QueuedPrompt;
  readonly queueStyle?: QueueStyle;
  readonly onQuit: () => void;
  readonly beforeQuit?: () => Promise<boolean>;
  readonly onHotkey?: (name: string) => string | null;
  readonly onShowPlan?: (task?: string) => void;
  readonly onFind?: () => void;
  readonly onEditMessage?: () => void;
  readonly themeFollow?: Pick<ThemeFollow, "start" | "stop" | "focused" | "take">;
  readonly onReturn?: (report: AwayReport) => void;
  readonly onSuspend?: () => void;
  readonly onStashDraft?: (list: boolean) => Promise<void>;
  readonly onPromptHistory?: () => void;
  readonly onCycleMode?: () => void;
  readonly onCycleEffort?: (busy: boolean) => void;
  readonly onDictate?: () => void;
  readonly onBackground?: () => void;
  readonly onBackgroundCompletion?: (id:string)=>boolean;
  readonly backgroundReadTask?: (id: string) => BackgroundReadTask | undefined;
  readonly foregroundProcesses?: () => readonly { id: string; command: string }[];
  readonly onDetachProcess?: (id: string) => void;
  readonly onQueued?: (line: string) => void;
  readonly onDequeue?: (line: string) => void;
  readonly runningHint?: () => string | null;
  readonly modSites?: import("./mod-sites.js").ModSitesHooks;
  readonly onReady?: () => void;
  readonly openLink?: (href: string) => Promise<boolean>;
  readonly readClipboard?: () => Promise<string | null>;
  readonly primarySelection?: { readonly copy: (text: string) => Promise<boolean>; readonly read: () => Promise<string | null> };
  readonly onPaste?: (text: string) => string | null;
  readonly onCaptureImage?: () => string | null | Promise<string | null>;
  readonly onBackspaceToken?: (buffer: string, cursor: number) => { start: number; end: number } | null;
  readonly imageBadges?: (buffer: string) => readonly string[];
}

const SYNC_ON = "\x1b[?2026h";
const SYNC_OFF = "\x1b[?2026l";
const ALT_ON = "\x1b[?1049h";
const ALT_OFF = "\x1b[?1049l";
const VIEWPORT_RESET = "\x1b[?6l\x1b[r";
export const NATIVE_SELECTION_MODE = "\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?1007h";
export const INTERACTIVE_MOUSE_MODE = "\x1b[?1000l\x1b[?1003l\x1b[?1007l\x1b[?1002h\x1b[?1006h";
export const NATIVE_SCROLL_MODE = "\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?1007l";
const mouseMode = (): string => mouseEnabled() ? INTERACTIVE_MOUSE_MODE : NATIVE_SCROLL_MODE;
const FOCUS_ON = "\x1b[?1004h";
const FOCUS_OFF = "\x1b[?1004l";
const STREAMING_ENTRY_ID = -200000;
const PASTE_ON = "\x1b[?2004h";
const PASTE_OFF = "\x1b[?2004l";
const MAX_LOG = 5000;
const PASTE_ECHO_MS = 1500;
const SIDEBAR_WRAP_CACHE = 20000;
const SCROLL_FRAME_MS = 16;
const BACKGROUND_FRAME_MS = 250;
const BACKGROUND_LIVE_FRAME_MS = 100;
const LIVE_RUN_ROWS = 6;
const TRACK_MIN_COLUMNS = 72;
const RUNNING_ROW = /^ (?:├─ )?(?:\x1b\[[\d;]*m)*◇(?:\x1b\[[\d;]*m)*  \S?/;
const RESIZE_SETTLE_MS = 80;
const WHEEL_ARROW_LINES = 2;
const LINE_END = "\x1b[0m\x1b]8;;\x1b\\";

interface KeyInfo {
  readonly name?: string;
  readonly ctrl?: boolean;
  readonly meta?: boolean;
  readonly shift?: boolean;
}

interface LiveLayout {
  readonly lines: string[];
  readonly cursorRow: number;
  readonly cursorCol: number;
  readonly backToBottom?: { row: number; start: number; end: number };
  readonly questionStart: number;
  readonly questionRows: number;
  readonly abovePromptStart?:number;
  readonly abovePromptRows?:number;
  readonly inputStart: number;
  readonly inputRows: number;
  readonly textWidth: number;
  readonly prefixCols: number;
  readonly rowStarts: number[];
  readonly rowLengths: number[];
}

export function changedFrameRows(
  previous: readonly string[],
  next: readonly string[],
  force = false,
): readonly number[] {
  const changed: number[] = [];
  for (let i = 0; i < next.length; i += 1) {
    if (force || previous[i] !== next[i]) changed.push(i);
  }
  return changed;
}


export class BottomInput extends ConversationHost {
  readonly handlesInterruptionNotice = true;
  private readonly nativeGraphics=new TerminalGraphics(imageProtocol(process.env,stdout.isTTY??false));
  private frameImages:readonly TerminalImage[]=[];
  private abovePromptFocused=false;
  private abovePromptPrefix=0;
  private buffer = "";
  private promptSuggestion: string | null = null;
  private quitting = false;

  setPromptSuggestion(prompt: string | null): void {
    this.promptSuggestion = normalizePromptSuggestion(prompt);
    this.render();
  }

  readPromptBox(): { text: string; cursor: number } {
    if (!this.active || this.quitting || this.composerSession !== "main" || this.modal || this.overlay || this.screen || this.queueEditor || this.workerVisible) return { text: "", cursor: 0 };
    return { text: this.buffer, cursor: this.cursor };
  }

  fillPromptBox(text: string, mode: "replace" | "append" | "insert", origin: { kind: "plugin"; name: string } = { kind: "plugin", name: "host" }) {
    const before = this.readPromptBox();
    if (!this.active || this.quitting || this.composerSession !== "main" || this.modal || this.overlay || this.screen || this.queueEditor || this.workerVisible) return { isFilled: false, ...before };
    if (typeof text !== "string" || text.length > 256000 || /[\x00-\x08\x0b-\x1f\x7f]/.test(text) || !["replace", "append", "insert"].includes(mode)) throw new Error(tr("Testo non valido", "Invalid text"));
    const next = mode === "replace" ? text : mode === "append" ? this.buffer + text : this.buffer.slice(0, this.cursor) + text + this.buffer.slice(this.cursor);
    if (next.length > 256000) throw new Error(tr("Il messaggio è troppo lungo", "The message is too long"));
    this.cursor = mode === "insert" ? this.cursor + text.length : next.length;
    this.buffer = next; this.histIdx = -1; this.promptSuggestion = null; this.render(); this.promptChanged(origin);
    return { isFilled: true, text: this.buffer, cursor: this.cursor };
  }

  composerText(): string | undefined { return this.active && !this.quitting && this.editsMessage && !this.queueEditor ? this.buffer : undefined; }

  async openDrafts(): Promise<void> { await this.h.onStashDraft?.(true); }

  replaceComposer(text: string): boolean {
    if (this.composerText() === undefined) return false;
    this.histIdx = -1; this.promptSuggestion = null;
    this.edit(() => { this.buffer = text; this.cursor = text.length; });
    return true;
  }

  suggestPromptBox(text: string): { isShown: boolean } {
    const suggestion = normalizePromptSuggestion(text);
    if (!suggestion || !this.active || this.quitting || this.composerSession !== "main" || this.running || this.commandPending || this.buffer || this.modal || this.overlay || this.screen || this.queueEditor || this.workerVisible || this.questions.count || this.composerQueue.length) return { isShown: false };
    this.setPromptSuggestion(suggestion); return { isShown: true };
  }

  private visiblePromptSuggestion(): string | null {
    return this.composerSession === "main" && !this.running && !this.commandPending && !this.buffer && !this.modal && !this.overlay
      && !this.screen && !this.queueEditor && !this.workerVisible && !this.questions.count
      && !this.composerQueue.length ? this.promptSuggestion : null;
  }
  private cursor = 0;
  readonly screenKey: object = {};
  private history: string[] = [];
  private composerSession = "main";
  private readonly sessionDrafts = new Map<string, { buffer: string; cursor: number; history: string[]; histIdx: number; draft: string }>();
  private histIdx = -1;
  private vim: VimState | undefined;
  private sendKey: SendKey = "enter";
  private draft = "";
  private clearedDraft: { buffer: string; cursor: number } | null = null;
  private active = false;
  private paused = false;
  private ctrlCConfirmation: { action: "stop" | "clear" | "quit"; until: number } | null = null;
  private ctrlCTimer?: ReturnType<typeof setTimeout>;

  private running = false;
  private lastInteractionAt = Date.now();
  private readonly away = new AwayRecap();
  private leftAt?: number;
  private lastEditAt = 0;
  private commandPending = false;
  private readonly questions = new QueuedQuestions(() => this.refresh());
  private runAbort?: AbortController;
  private recoverablePrompt?: { text: string; controller: AbortController; responded: boolean; restored?: boolean; echoes?: {first: number; last: number}[] };

  registerPromptEcho(start: number, end: number, signal: AbortSignal): void {
    const pending = this.recoverablePrompt, first = this.logIds[start], last = this.logIds[end - 1];
    if (!pending || pending.controller.signal !== signal || pending.responded || first === undefined || last === undefined) return;
    (pending.echoes ??= []).push({first, last});
  }
  private withdrawPromptEchoes(ranges: readonly {first: number; last: number}[]): void {
    for (const range of [...ranges].reverse()) {
      const start = this.logIds.findIndex(id => id >= range.first && id <= range.last);
      if (start >= 0) {
        let end = start; while (end < this.logIds.length && this.logIds[end]! <= range.last) end++;
        const count = end - start;
        this.log.splice(start, count); this.logIds.splice(start, count);
        const shift = (position: number) => position <= start ? position : position >= end ? position - count : start;
        for (const fold of this.folds) { fold.start = shift(fold.start); fold.end = shift(fold.end); }
      }
      this.nativeOutput.omitRange(range.first, range.last);
    }
    this.touchLog();
  }

  markResponseStarted(): void {
    this.awaitingFirstOutput = false;
    if (this.recoverablePrompt) this.recoverablePrompt.responded = true;
  }
  private queue: PromptQueue;
  private readonly workerQueues = new Map<string, PromptQueue>();
  private get composerQueue(): PromptQueue {
    if (this.composerSession === "main") return this.queue;
    let queue = this.workerQueues.get(this.composerSession);
    if (!queue) { queue = new PromptQueue(this.h.prepareQueuedInput, () => this.queueScrollRender()); this.workerQueues.set(this.composerSession, queue); }
    return queue;
  }

  private ensureWorkerQueue(): PromptQueue | undefined {
    const session = this.agentSessions?.session;
    if (!session || session.id === "main" || session.chat || !this.h.bindSessionInbox) return undefined;
    const queue = this.workerQueues.get(session.id) ?? new PromptQueue(this.h.prepareQueuedInput, () => this.queueScrollRender());
    const result = this.h.bindSessionInbox(session, queue.inbox);
    if (!result.ok) { this.h.review?.sessions.notify(session.id, result.error ?? tr("La coda dei messaggi non è disponibile", "The message queue is not available")); return undefined; }
    this.workerQueues.set(session.id, queue);
    return queue;
  }
  private queueEditor: { id: string; screen: QueueScreen; draft: { buffer: string; cursor: number; histIdx: number } } | null = null;

  private readonly nativeScroll: boolean;
  private alternateScreen = false;
  private transcriptBatch = 0;
  private vassals: { slug: string; lines: readonly string[] }[] | null = null;
  private vassalIdx = 0;
  private vassalOpen = false;
  private kingdomBoard: string[] | null = null;
  private slashQuery = "";
  private slashIndex = 0;
  private slashHidden = false;
  private slashRows = new Map<number, number>();
  private slashChoices() {
    if (this.buffer !== this.slashQuery) { this.slashQuery = this.buffer; this.slashIndex = 0; this.slashHidden = false; }
    if (this.modal || this.queueEditor || this.overlay || this.questions.focused || this.slashHidden) return [];
    if (!/^\/[^\s]*$/.test(this.buffer)) return this.viewingChat || this.composerSession === "main" && !this.workerVisible ? this.inlineChoices() : [];
    return this.h.commandSuggestions?.(this.buffer) ?? [];
  }
  private inlineChoices(): readonly ModCompletion[] {
    const files = this.h.fileSuggestions?.(this.buffer, this.cursor) ?? [];
    return files.length ? files : this.h.modCompletions?.(this.buffer, this.cursor) ?? [];
  }
  get sentLines(): readonly string[] { return this.history; }
  private completeShell(): void {
    const text = this.buffer, cursor = this.cursor;
    this.h.onShellTab?.(text, cursor, (next, at) => {
      if (this.buffer !== text || this.cursor !== cursor || !this.editsMessage || this.queueEditor) return false;
      this.slashHidden = false; this.slashIndex = 0;
      if (next !== text) this.edit(() => { this.buffer = next; this.cursor = at; });
      return true;
    });
  }
  private acceptSlash(submit: boolean): void {
    const choice = this.slashChoices()[this.slashIndex];
    if (!choice) return;
    if ("replace" in choice) {
      if (submit && !choice.pick) { this.slashHidden = true; this.submit(false); return; }
      const next = applyCompletion(this.buffer, choice);
      this.buffer = next.text; this.cursor = next.cursor; this.slashQuery = this.buffer; this.slashIndex = 0; this.slashHidden = !choice.open; this.render();
      return;
    }
    this.buffer = "/" + choice.name;
    this.cursor = this.buffer.length;
    if (submit) this.submit(false);
    else { this.slashQuery = this.buffer; this.slashHidden = true; this.render(); }
  }
  private overlay: { lines: string[]; cursorRow: number; cursorCol: number } | null = null;
  private overlayReserved = false;
  private screen: TerminalScreen | null = null;
  private readonly agentSessions?: AgentSessionsScreen;
  private readonly sessionViews?: SessionViews;
  private sessionsUnsubscribe?: () => void;
  private messagesUnsubscribe?: () => void;
  private sessionsTimer?: ReturnType<typeof setInterval>;

  private modal: { label: string; resolve: (v: string | null) => void;
    options?: PanelInputOptions; error?: string;
    draft: { buffer: string; cursor: number; histIdx: number } } | null = null;

  private statusLabel: string | null = null;

  private waitingOutputCard(columns: number): readonly string[] {
    if (!this.running || !this.awaitingFirstOutput || this.runAbort?.signal.aborted) return [];
    const dots = [".  ", ".. ", "..."][Math.floor(this.frame / 3) % 3]!;
    return ["", fitLine("  " + dots, Math.max(1, columns - 1))];
  }
  private liveFileExpanded = false;
  private liveFileView(room: number): PreparationView {
    return { link: true, expanded: this.liveFileExpanded, expandedLines: Math.min(LIVE_FILE_LINES, room - LIVE_FILE_FRAME_ROWS),
      muted: this.h.queueStyle?.muted, strong: this.h.queueStyle?.text, code: this.h.codeLine };
  }
  private readonly thinkingRotation=new ThinkingRotation();
  private readonly waitingPhrase=new WaitingPhrase();
  private readonly workerThinkingRotation=new ThinkingRotation();
  private workerThinkingOwner="";
  private sessionLimitNotice: { model: string | undefined; text: string } | null = null;
  private compactionStartedAt: number | null = null;
  private compactionReason: CompactionReason | undefined;
  private compactionPreviousStatus: string | null = null;
  private statusTool: string | null = null;
  private roomStatus: { label: string; state: "running" | "done" | "failed"; until?: number } | null = null;
  private readonly voiceCapture = new VoiceCaptureIndicator(() => { if (this.active) this.render(); });
  private roomTimer?: ReturnType<typeof setTimeout>;
  private startedAt = 0;
  private frame = 0;
  private readonly tabProgress = new TabProgress(text => stdout.write(text), process.env, Boolean(stdout.isTTY));
  private readonly title = new TerminalTitle(text => stdout.write(text), terminalTitleEnabled(process.env, Boolean(stdout.isTTY)), instantTitleSaved());
  private readonly textSelection = new TextSelection();
  private selectionEntry?: ScrollbackLine;
  private lastTextClick?: { x: number; y: number; at: number };
  private welcomeFrame = 0;
  private welcomeTimer?: ReturnType<typeof setInterval>;
  private spinnerTimer?: ReturnType<typeof setInterval>;
  private viewTimer?: ReturnType<typeof setInterval>;
  private motionFrame = 0;
  private readonly namingNotice = new SessionNamingNotice(() => { if (this.active) this.render(); });
  private lastLayout?: LiveLayout;
  private copyNotice: string | null = null;
  private copyNoticeTimer?: ReturnType<typeof setTimeout>;
  private backHovered = false;
  private hoverTracking = false;
  private liveStartRow = 1;
  private paintedRows: readonly string[] = [];
  private appearanceKey?: string;
  private paintedColumns = 0;
  private paintedHeight = 0;
  private paintedCursor = "";
  private lastPaintAt = 0;
  private scrollRenderTimer?: ReturnType<typeof setTimeout>;
  private readonly renderCoalescer = new RenderCoalescer();
  private scrollRenderDue = 0;
  private lastScrollRenderAt = 0;

  private quitResolve?: () => void;
  private dataListener?: (chunk: Buffer | string) => void;
  private resizeListener?: () => void;
  private resizeTimer?: ReturnType<typeof setTimeout>;
  private pendingArrows: Array<"up" | "down"> = [];
  private arrowTimer?: ReturnType<typeof setTimeout>;
  private arrowScrollUntil = 0;
  private pasteBuffer: string | null = null;
  private capturingImage = false;
  private deferredImageSubmit: boolean | null = null;
  private inputGeneration = 0;
  private readonly inputDecoder = new StringDecoder("utf8");
  private inputActivatedAt = 0;
  private escapePending = "";
  private escapeTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly h: BottomInputHandlers) {
    super();
    this.nativeScroll = h.nativeScroll === true;
    this.queue = this.createQueue();
    if (h.review?.sessions) this.sessionViews = new SessionViews(h.review.sessions, { control: state => this.sessionControl(state), quietly: run => this.quietly(run) });
    if (h.review?.sessions) this.agentSessions = new AgentSessionsScreen(h.review.sessions, h.queueStyle, h.onSessionDelete, (session, width) => this.h.modSites?.agentRow?.(session, width));
  }

  private toolEntry(callId: string): ReviewEntry | undefined {
    return (this.callStore ?? this.h.review)?.toolEntry(callId);
  }

  private quietly(run: () => void): void {
    this.transcriptBatch++;
    try { run(); } finally { this.transcriptBatch--; }
  }

  private sessionControl(state: ConversationState): TranscriptControl {
    const methods = SESSION_CONTROL_METHODS.map(name => [name, (...args: unknown[]) =>
      this.inConversation(state, () => (this[name] as (...values: unknown[]) => unknown).apply(this, args))]);
    return { ...Object.fromEntries(methods), review: state.callStore, setStatus: () => {}, setTokens: () => {} } as unknown as TranscriptControl;
  }

  private get viewedConversation(): ConversationState {
    return this.workerVisible && this.sessionViews?.peek(this.viewedSession) || this.mainConversation;
  }

  private showConversation(columns: number): ConversationState {
    this.sessionViews?.retain();
    return this.workerVisible && this.sessionViews ? this.sessionViews.show(this.agentSessions!.session, columns) : this.mainConversation;
  }

  private createQueue(): PromptQueue {
    return new PromptQueue(this.h.prepareQueuedInput, () => this.workerVisible ? this.queueScrollRender() : this.render(), this.h.queuePersistence?.(), this.h.restoreQueuedInput);
  }
  restoreQueue(): void {
    this.promptSuggestion = null;
    this.inputGeneration++;
    this.queue = this.createQueue();
    this.workerQueues.clear();
    this.sessionDrafts.clear();
    this.composerHistory.forget();
    this.composerSession = "main";
    this.buffer = ""; this.cursor = 0; this.history = []; this.histIdx = -1;
    this.agentSessions?.returnToMain();
    this.queueEditor = null;
    if (this.screen instanceof QueueScreen || this.screen === this.agentSessions) this.screen = null;
    this.render();
  }

  get review(): ReviewStore | undefined { return this.h.review; }
  get userInbox() { return this.queue.inbox; }
  acceptQueuedMessage(id: string): string | undefined {
    const text = this.queue.acknowledge(id);
    if (text) (this.composerSession === "main" ? this.history : this.sessionDrafts.get("main")?.history)?.push(text);
    return text;
  }
  pauseQueuedMessages(): void { if (this.queue.length) { this.queue.paused = true; this.render(); } }

  showQueue(): void {
    if (this.modal || this.overlay || this.queueEditor) return;
    this.inputGeneration++;
    if (this.arrowTimer) { clearTimeout(this.arrowTimer); this.arrowTimer = undefined; }
    this.pendingArrows = [];
    this.composerQueue.held = true;
    this.screen = new QueueScreen(this.composerQueue, id => this.editQueuedMessage(id), this.h.queueStyle);
    this.render();
  }

  private openQueueLink(id: string): void {
    this.showQueue();
    if (this.composerQueue.get(id)) this.editQueuedMessage(id);
  }

  dismissScreen(owner?: TerminalScreen): void { if (!owner || this.screen === owner) this.closeScreen(); }

  private closeScreen(): void {
    this.screen?.dispose?.();
    if (this.screen instanceof QueueScreen) this.composerQueue.held = false;
    this.screen = this.agentSessions?.activeId !== "main" && this.agentSessions ? this.agentSessions : null;
    if (this.composerSession !== "main" && this.agentSessions?.activeId !== "main" && !this.composerQueue.blocked) this.h.wakeSession?.(this.agentSessions!.session);
    this.startNextQueued();
    this.render();
  }

  private editQueuedMessage(id: string): void {
    const entry = this.composerQueue.get(id);
    if (!entry || !(this.screen instanceof QueueScreen)) return;
    this.inputGeneration++;
    this.queueEditor = { id, screen: this.screen, draft: { buffer: this.buffer, cursor: this.cursor, histIdx: this.histIdx } };
    this.screen = null;
    this.buffer = entry.text;
    this.cursor = this.buffer.length;
    this.histIdx = -1;
    this.composerHistory.open(this.historyName, { text: this.buffer, cursor: this.cursor });
    this.render();
  }

  private finishQueueEdit(save: boolean, immediate = false): void {
    const editor = this.queueEditor;
    if (!editor) return;
    if (save) {
      try {
        if (!this.composerQueue.update(editor.id, this.buffer)) throw new Error(tr("Il messaggio non è più in attesa.", "The message is no longer waiting."));
      } catch (error) {
        this.reportFailure(errorText(error));
        return;
      }
    }
    this.buffer = editor.draft.buffer;
    this.cursor = editor.draft.cursor;
    this.histIdx = editor.draft.histIdx;
    this.composerHistory.forget(this.historyName);
    this.queueEditor = null;
    this.screen = editor.screen;
    if (immediate && this.composerQueue.sendNow(editor.id)) { this.closeScreen(); return; }
    this.render();
  }

  showScreen(screen: TerminalScreen): void {
    if (this.modal || this.overlay || this.queueEditor) { screen.dispose?.(); return; }
    if (this.screen !== screen) this.screen?.dispose?.();
    this.inputGeneration++;
    this.screen = screen;
    this.render();
  }

  showPlan(): void { this.h.onShowPlan?.(); }

  showReview(section?: string): void {
    if (!this.h.createReviewScreen || this.modal || this.overlay || this.queueEditor || this.queue.held) return;
    this.inputGeneration++;
    if (this.arrowTimer) { clearTimeout(this.arrowTimer); this.arrowTimer = undefined; }
    this.pendingArrows = [];
    this.screen = this.h.createReviewScreen(section, this.viewedConversation.callStore);
    this.render();
  }

  private get screenVisible(): boolean { return this.screen !== null && this.screen !== this.agentSessions && !this.modal && !this.overlay; }
  private get workerVisible(): boolean { return !!this.agentSessions && this.screen === this.agentSessions; }

  private syncSessionComposer(): void {
    const id = this.agentSessions?.activeId ?? "main";
    const retired = this.composerSession !== "main" && !this.h.review?.sessions.get(this.composerSession)?.live;
    if (retired) {
      if (this.queueEditor) {
        this.queueEditor = null;
        this.inputGeneration++;
      }
      if (this.screen instanceof QueueScreen) this.screen = null;
    }
    if (id === this.composerSession || this.modal || this.overlay || this.queueEditor) return;
    if (!retired) this.sessionDrafts.set(this.composerSession, { buffer: this.buffer, cursor: this.cursor,
      history: this.history, histIdx: this.histIdx, draft: this.draft });
    const saved = this.sessionDrafts.get(id);
    this.buffer = saved?.buffer ?? ""; this.cursor = saved?.cursor ?? 0;
    this.history = saved?.history ?? []; this.histIdx = saved?.histIdx ?? -1; this.draft = saved?.draft ?? "";
    this.composerSession = id;
    if (id !== "main") this.ensureWorkerQueue();
    this.inputGeneration++;
    this.cancelCtrlC();
  }

  get isWorking(): boolean { return this.running; }

  showAgents(): void {
    this.showAgentDirectory();
  }

  viewAgent(id?: string): boolean {
    if (!this.agentSessions || this.modal || this.overlay || this.queueEditor) return false;
    if (!id || id === "main") { this.agentSessions.returnToMain(); if (this.screen === this.agentSessions) this.screen = null; this.render(); return true; }
    if (!this.agentSessions.open(id)) return false;
    this.screen = this.agentSessions; this.render(); return true;
  }

  private focusAgentStrip(): void {
    if (!this.agentSessions?.available || this.modal || this.overlay || this.queueEditor || this.queue.held) return;
    this.agentSessions.focused = true;
    this.scrollOffset = 0;
    this.render();
  }

  private showAgentDirectory(): void {
    if (!this.agentSessions || !this.h.review || this.modal || this.overlay || this.queueEditor || this.queue.held) return;
    this.showScreen(new AgentDirectoryScreen(this.h.review.sessions, this.agentSessions.activeId, id => {
      if (!this.agentSessions!.open(id)) return;
      this.screen = id === "main" ? null : this.agentSessions!;
      this.render();
    }, this.h.queueStyle));
  }

  private sessionArrow(name: string): boolean {
    return !!this.agentSessions?.available && !this.modal && !this.overlay && !this.queueEditor
      && !this.questions.focused && this.scrollOffset === 0
      && !this.processArrow(name) && (this.agentSessions.focused || (!this.buffer && name === "down"));
  }

  private backgroundShells() { return (this.h.backgroundButtons?.() ?? []).filter(task => task.status === undefined || task.status === "running"); }
  private rowState(entry: { state: "running" | "ok" | "error" | "stopped" | string; output?: string }): typeof entry.state {
    if (entry.state !== "ok" || !entry.output) return entry.state;
    const id = entryTaskId(entry);
    return id && this.backgroundShells().some(task => task.id === id) ? "running" : entry.state;
  }
  private terminalTitle(id: string): string {
    const opening = this.toolRegions.findLast(region => opensTerminal(this.toolEntry(region.callId), id));
    return terminalName(opening && this.toolEntry(opening.callId));
  }
  private activityItems(callIds: readonly string[]): readonly ActivityItem[] {
    return joinTerminals(callIds.flatMap(callId => this.toolEntry(callId) ?? []))
      .map(({ entry, terminal }) => ({ ...this.activityItem(entry), ...(terminal ? { title: this.terminalTitle(terminal) } : {}) }));
  }
  private activityItem(entry: ReviewEntry): ActivityItem {
    const input = entry.input ?? {}, failed = entry.state === "error";
    const call = { name: entry.tool ?? "", input }, reason = failed ? readableFailure(call, entry.output ?? "") ?? commandFailure(call, entry.output ?? "") : null;
    return { tool: entry.tool ?? "", input, state: this.rowState(entry), ...(reason ? { reason } : {}) };
  }
  private processArrow(name: string): boolean {
    return (name === "down" || name === "left" && !!this.agentSessions?.available) && !!this.h.createProcessScreen
      && !!this.backgroundShells().length && !this.buffer && this.histIdx === -1 && this.scrollOffset === 0
      && !this.modal && !this.overlay && !this.queueEditor && !this.screenVisible && !this.workerVisible
      && !this.questions.focused && !this.agentSessions?.focused;
  }

  static supported(): boolean {
    return Boolean(stdout.isTTY && stdin.isTTY && typeof stdin.setRawMode === "function");
  }

  start(): Promise<void> {
    if (!BottomInput.supported()) return Promise.resolve();
    this.active = true;
    this.sessionsUnsubscribe = this.h.review?.sessions.subscribe(() => this.sessionsChanged());
    this.messagesUnsubscribe = this.h.review?.sessions.onMessage((id, messageId) => {
      const text = this.workerQueues.get(id)?.acknowledge(messageId);
      if (!text) return;
      if (this.composerSession === id) this.history.push(text);
      else this.sessionDrafts.get(id)?.history.push(text);
    });
    this.sessionsTimer = setInterval(() => {
      if (this.spinnerTimer) return;
      if (this.agentSessions?.available || this.screen === this.agentSessions || this.screenVisible || this.sidebarActive) this.refresh();
    }, 500);
    this.sessionsTimer.unref();
    this.alternateScreen = !this.nativeScroll;
    this.inputActivatedAt = Date.now();
    this.dataListener = chunk => {
      const typed = typeof chunk === "string" ? chunk : this.inputDecoder.write(chunk), text = this.h.themeFollow?.take(typed) ?? typed;
      if (text) this.feed(text);
    };
    stdin.on("data",this.dataListener);
    stdin.setRawMode(true);
    stdout.write(this.nativeScroll ? "\x1b[2J\x1b[H" + NATIVE_SCROLL_MODE + PASTE_ON + FOCUS_ON
      : ALT_ON + VIEWPORT_RESET + "\x1b[0m\x1b[2J\x1b[H" + mouseMode() + PASTE_ON + FOCUS_ON);
    stdin.resume();
    this.resizeListener = () => this.queueResizeRender();
    stdout.on("resize", this.resizeListener);
    process.on("SIGWINCH", this.resizeListener);
    this.h.themeFollow?.start();
    this.h.onReady?.();
    this.renderCoalescer.enabled = true;
    this.render(true);
    this.updateTitle();
    return new Promise<void>((resolve) => { this.quitResolve = resolve; });
  }

  batchTranscript(update:()=>void):void {
    this.transcriptBatch++;
    try{update();}finally{this.transcriptBatch--;if(!this.transcriptBatch)this.renderOutput();}
  }

  write(text: string): void {
    this.conversationRenderer = undefined;
    if (!this.active) { stdout.write(text.split("\n").map(line => markSecretPlaceholders(line)).join("\n")); return; }
    if (this.scrollOffset > 0 && !this.scrollAnchor) this.scrollAnchor = this.transcriptRows.values().next().value;
    const lines = text.replace(/\n+$/, "").split("\n");
    const from = this.log.length;
    for (const l of lines) { this.log.push(markSecretPlaceholders(l)); this.logIds.push(++this.logSeq); }
    this.touchLog(from);
    if (this.scrollOffset > 0) { this.scrollOffset += lines.length; if (text.trim()) this.newActivityCount++; }
    this.renderOutput();
    this.trimLog();
  }

  refresh(): void { if (this.active) this.render(); }

  backgroundChanged(reason: "state" | "output"): void {
    if (!this.active) return;
    if (reason === "state") { this.render(); return; }
    this.queueScrollRender(this.screenVisible ? BACKGROUND_LIVE_FRAME_MS : BACKGROUND_FRAME_MS);
  }

  replayConversation(renderer: (columns: number) => string): void {
    const columns = this.displayCols();
    const offset = this.log.length;
    this.write(renderer(columns));
    this.applyReplayToolRegions(offset);
    this.conversationRenderer = renderer;
    this.conversationColumns = columns;
  }

  isReplayConversation(renderer: (columns: number) => string): boolean {return this.conversationRenderer === renderer;}
  refreshReplayConversation(renderer: (columns: number) => string): void {
    if (!this.isReplayConversation(renderer)) return;
    this.conversationColumns = -1; this.refresh();
  }

  setReplayFolds(folds: readonly {start:number;end:number;summary:string;key:string}[]): void {this.replayFolds=folds;}

  setReplayToolRegions(regions: readonly { start: number; end: number; callId: string }[]): void { this.replayRegions = regions; }
  setReplayChapters(chapters: Chapters): void { this.replayChapters = chapters; }

  private applyReplayToolRegions(offset = 0): void {
    const compact = new Set(["resolve", "bash", "read_file", "list_dir", "grep", "glob", "recall", "tool_search", "skill_search"]);
    if (this.replayChapters.length) this.chapters = shiftChapters(this.replayChapters, (this.logIds[offset] ?? this.logSeq + 1) - 1);
    this.replayChapters = [];
    let group: { start: number; end: number; count: number; labels: string[]; ids: Set<string>; exploration: boolean; memory: boolean; code: boolean; counts: MemoryActivityCounts; codeCounts: CodeActivityCounts } | undefined;
    const finish = (): void => {
      if (group && group.count >= 2) {
        const summary = " ▸ " + (group.memory ? memoryActivityTitle(group.count, group.counts) : group.code ? codeActivityTitle(group.count, group.codeCounts) : toolActivityTitle(group.exploration, group.count)
          + " · " + group.labels.slice(-2).join(" · "));
        this.folds.push({ id: ++this.foldSeq, start: group.start, end: group.end, summary, expanded: false, open: false });
        this.touchLog();
      }
      group = undefined;
    };
    for (const region of [...this.replayRegions].sort((a, b) => a.start - b.start)) {
      const start = offset + region.start, end = Math.min(this.log.length, offset + region.end);
      this.registerToolRegion(start, end, region.callId);
      const entry = this.toolEntry(region.callId);
      const memory = MEMORY_ACTIVITY_TOOLS.has(entry?.tool ?? "");
      const code = CODE_ACTIVITY_TOOLS.has(entry?.tool ?? "");
      if (!entry || (entry.state !== "ok" && !((memory || code) && entry.state === "error")) || (!memory && !code && !compact.has(entry.tool ?? ""))) { finish(); continue; }
      if (group && (group.memory !== memory || group.code !== code)) finish();
      if (group && (this.chapterOf(group.start) !== this.chapterOf(start) || this.log.slice(group.end, start).some(line => plainText(line).trim()))) finish();
      group ??= { start, end, count: 0, labels: [], ids: new Set(), exploration: true, memory, code, counts: emptyMemoryActivity(), codeCounts: emptyCodeActivity() };
      group.exploration &&= isExplorationTool(entry.tool ?? "", entry.input);
      group.end = end;
      if (!group.ids.has(region.callId)) { if (memory) group.counts = recordMemoryActivity(group.counts, entry.tool!, {output: entry.output ?? "", isError: entry.state === "error"}); if (code) group.codeCounts = recordCodeActivity(group.codeCounts, entry.tool!, entry.input as Record<string, unknown> | undefined, entry.state === "error"); group.count++; group.labels.push(entry.target); group.ids.add(region.callId); }
    }
    finish();
    this.replayRegions = [];
    for(const fold of this.replayFolds)this.folds.push({...fold,id:++this.foldSeq,start:offset+fold.start,end:Math.min(this.log.length,offset+fold.end),expanded:false,open:false});
    this.replayFolds=[];
  }

  private resetConversationLog(): string {
    this.scrollAnchor = undefined;
    this.promptTarget = undefined;
    this.log.length = 0;
    this.logIds.length = 0;
    this.conversationColors.clear();
    this.logSeq = 0;
    this.liveRows.clear();
    this.liveRowsCache = undefined;
    this.chapters = [];
    this.chapterCache = undefined;
    this.toolRegions.length = 0;
    this.folds.length = 0;
    this.renderedEntries = [];
    this.renderedLogCache = [];
    this.resultPreviews.clear();
    this.reasoningTail = undefined;
    this.dirtyFrom = 0;
    this.touchLog();
    this.paintedRows = [];
    this.paintedCursor = "";
    return this.nativeOutput.reset();
  }

  clearConversation(): void {
    this.backgroundReads.clear();
    this.commandBackgrounds.clear();
    this.awaitingFirstOutput = false;
    this.recoverablePrompt = undefined;
    this.promptSuggestion = null;
    this.namingNotice.clear();
    this.questions.clear();
    this.inputGeneration++;
    this.composerHistory.forget();
    this.buffer = "";
    this.cursor = 0;
    this.history.length = 0;
    this.histIdx = -1;
    this.draft = "";
    this.conversationRenderer = undefined;
    this.toolRegions.length = 0; this.expandedTools.clear(); this.transcriptRows.clear();
    this.chapterToggles.clear(); this.chaptersHeld.clear(); this.turnActive = false; this.turnSettling = false;
    this.scrollOffset = 0;
    this.lastLayout = undefined;
    this.screen = null;
    this.overlay = null;
    this.vassals = null;
    this.vassalIdx = 0;
    this.vassalOpen = false;
    this.kingdomBoard = null;
    this.statusLabel = null;this.generationProgress = null;this.thinkingRotation.observe(false);
    this.sessionLimitNotice = null;
    this.statusTool = null;
    this.roomStatus = null;
    if (this.spinnerTimer) { clearInterval(this.spinnerTimer); this.spinnerTimer = undefined; }
    if (this.roomTimer) { clearTimeout(this.roomTimer); this.roomTimer = undefined; }
    if (this.arrowTimer) { clearTimeout(this.arrowTimer); this.arrowTimer = undefined; }
    if (this.scrollRenderTimer) { clearTimeout(this.scrollRenderTimer); this.scrollRenderTimer = undefined; }
    this.renderCoalescer.cancel();
    this.pendingArrows = [];
    this.arrowScrollUntil = 0;
    const reset = this.resetConversationLog();
    if (this.active) {
      if (this.nativeScroll && this.alternateScreen) {
        stdout.write(ALT_OFF + NATIVE_SCROLL_MODE);
        this.alternateScreen = false;
      }
      stdout.write(reset);
      this.render(true);
    }
  }

  replaceTail(lines: readonly string[], count: number): void {
    if (!this.active) { stdout.write(lines.join("\n") + "\n"); return; }
    const n = Math.min(count, this.log.length);
    const ids = this.logIds.splice(this.log.length - n, n);
    if (n > 0) this.log.splice(this.log.length - n, n);
    for (const [i, line] of lines.entries()) { this.log.push(markSecretPlaceholders(line)); this.logIds.push(ids[i] ?? ++this.logSeq); }
    this.touchLog();
    this.render();
    this.trimLog();
  }

  setLogLine(index: number, text: string): void {
    if (index < 0 || index >= this.log.length) return;
    text = this.conversationColors.rewrite(this.logIds[index], markSecretPlaceholders(text));
    if (this.log[index] === text) return;
    this.log[index] = text;
    this.touchLog(index);
    if (this.active) this.renderOutput();
  }


  setGenerationProgress(progress: GenerationProgress | null): void {
    if (!progress || progress.tokens > 0 || progress.phase === "tool" || !progress.active) this.awaitingFirstOutput = false;
    if(this.scrollOffset>0&&!this.scrollAnchor)this.scrollAnchor=this.transcriptRows.values().next().value;
    this.thinkingRotation.observe(progress!==null&&progress.phase!=="waiting"&&isThinking(progress,this.statusLabel));
    this.generationProgress = progress;
    if(this.active)this.queueScrollRender();
  }

  setTokens(newInput: number, cache: number, outTok: number): void {
    if (this.active && this.statusLabel !== null) this.render();
  }

  setStatus(label: string | null): void {
    label = label === null ? null : oneLine(label);
    if (label !== null && label === this.statusLabel && this.spinnerTimer && this.compactionStartedAt === null) return;
    if (label === null) {this.compactionStartedAt = null;this.generationProgress = null;this.streamingRows = [];}
    this.statusLabel = label;
    this.thinkingRotation.observe(label!==null&&isThinking(this.generationProgress,label));
    const limit = label?.match(/^Limite sessione di 5 ore raggiunto · reset alle (.+?) · riprendo automaticamente al reset · Esc per annullare$/);
    this.sessionLimitNotice = limit ? {
      model: this.h.currentModel?.(),
      text: tr("Limite della sessione raggiunto · reset alle {time}\nRipresa automatica alle {clock} · Esc per annullare", "You've hit your session limit · resets {time}\nContinuing automatically at {clock} · esc to cancel", { time: limit[1]!, clock: limit[1]!.replace(/\s*\([^)]*\)$/, "") }),
    } : null;
    if (this.sessionLimitNotice) this.namingNotice.clear();
    if (label !== null) {
      if (!this.spinnerTimer) this.spinnerTimer = setInterval(() => { this.frame += motionStep(); this.render(); }, STATUS_FRAME_MS);
    } else if (this.spinnerTimer) {
      clearInterval(this.spinnerTimer);
      this.spinnerTimer = undefined;
    }
    if (this.active) this.renderOutput();
    this.updateTitle();
  }

  private updateTitle(): void {
    if (!this.active) return;
    let context: TitleContext = {};
    try { context = this.h.titleContext?.() ?? {}; } catch { }
    const busy = this.running || this.statusLabel !== null;
    this.title.update({ ...context, busy, waiting: Boolean(this.modal || this.questions.count) });
    if (!this.paused) this.tabProgress.update({ ...context, busy, waiting: Boolean(this.questions.count || this.overlayReserved || busy && this.modal) });
  }

  setCompacting(active: boolean, reason?: CompactionReason): void {
    if (active) {
      if (reason) this.compactionReason = reason;
      if (this.compactionStartedAt === null) {
        this.compactionStartedAt = Date.now();
        this.compactionPreviousStatus = this.statusLabel;
      }
      this.setStatus(this.statusLabel ?? "Compacting context");
      return;
    }
    const previous = this.compactionPreviousStatus;
    this.compactionStartedAt = null;
    this.compactionReason = undefined;
    this.compactionPreviousStatus = null;
    this.setStatus(previous);
    if (this.active) this.render();
  }

  showSessionNaming(title: string): void {
    this.namingNotice.show(title);
  }
  setSessionNaming(phase: "start" | "end", title: string): void {
    if (this.sessionLimitNotice) { this.namingNotice.clear(); return; }
    if (phase === "start") this.namingNotice.start();
    else this.namingNotice.finish(title);
  }

  getLogLine(index: number): string | undefined { return this.conversationColors.original(this.logIds[index]) ?? this.log[index]; }

  isBusy(): boolean {
    return this.running || this.statusLabel !== null;
  }

  submitExternal(line: string, immediate = false): boolean {
    const text = line.trim();
    if (!this.active || this.quitting || !text || text.startsWith("/")) return false;
    this.dispatch(text, immediate);
    this.render();
    return true;
  }
  get waitingForUser(): boolean {
    return Boolean(this.modal?.options?.secret || this.questions.count || (this.overlay && this.overlayReserved));
  }

  get panelOpen(): boolean {
    return Boolean(this.paused || this.overlay || this.modal || this.queueEditor || (this.screen && this.screen !== this.agentSessions));
  }

  reserveOverlay(reserved: boolean): void {
    this.overlayReserved = reserved;
  }

  externalInput(line: string, tab: string): { ok: true } | { ok: false; error: string } {
    if (!this.active || this.quitting) return { ok: false, error: "inactive" };
    if (this.waitingForUser) return { ok: false, error: "waiting for the user in the terminal" };
    if (this.panelOpen) return { ok: false, error: "a panel is open: drive it with talos action=keys or close it with keys [\"escape\"]" };
    if (tab !== this.viewedSession && !this.viewAgent(tab)) return { ok: false, error: "tab unavailable" };
    const draft = { buffer: this.buffer, cursor: this.cursor }, restoreHistory = this.composerHistory.save();
    this.buffer = line; this.cursor = line.length;
    this.submit();
    const failed = this.buffer === line && line.trim() !== "";
    this.buffer = draft.buffer; this.cursor = draft.cursor;
    restoreHistory();
    this.render();
    return failed ? { ok: false, error: "not sent" } : { ok: true };
  }

  externalKeys(sequence: string): { ok: true } | { ok: false; error: string } {
    if (!this.active || this.quitting) return { ok: false, error: "inactive" };
    if (this.waitingForUser) return { ok: false, error: "waiting for the user in the terminal" };
    if (this.paused) stdin.emit("data", Buffer.from(sequence, "utf8"));
    else this.feed(sequence, true);
    return { ok: true };
  }

  screenFrame(): { readonly lines: readonly string[]; readonly columns: number; readonly rows: number; readonly cursor?: { readonly row: number; readonly col: number } } {
    const [row, col, hidden] = (this.paintedCursor ?? "").split(":");
    const cursor = hidden === "false" && Number(row) > 0 ? { row: Number(row), col: Number(col) } : undefined;
    return { lines: this.paintedRows, columns: this.paintedColumns || this.displayCols(), rows: this.paintedHeight || this.paintedRows.length, ...(cursor ? { cursor } : {}) };
  }

  screenText(): readonly string[] {
    return this.paintedRows.map(row => plainText(row).trimEnd());
  }

  wakeRuntime(): boolean {
    if (!this.active || this.quitting || this.paused || this.running || this.commandPending || this.modal || this.overlay || this.screen
      || this.queueEditor || this.questions.count || this.queue.length || this.buffer.trim() || this.textSelection.dragging) return false;
    this.dispatch(RUNTIME_EVENT_WAKE); this.render(); return true;
  }

  requestStop(): boolean {
    if (!this.running) return false;
    this.cancelCtrlC();
    this.queue.paused = true;
    this.runAbort?.abort();
    this.render();
    return true;
  }

  setStreamingPreview(rows: readonly string[] | null): void {
    const next = rows ?? [];
    if (!next.length && !this.streamingRows.length) return;
    if (this.scrollOffset > 0 && !this.scrollAnchor) this.scrollAnchor = this.transcriptRows.values().next().value;
    this.streamingRows = next;
    if (this.active) this.queueScrollRender();
  }
  private streamingPreviewRows(cols: number): string[] {
    if (!this.streamingRows.length) return [];
    const room = Math.max(2, Math.min(10, this.rows() - 16));
    return this.streamingRows.slice(-room).map(row => fitLine(row, cols - 1));
  }
  private streamingEntries(): readonly ScrollbackLine[] {
    if (!this.streamingRows.length) return [];
    return this.streamingRows.map((text, index) => ({ id: STREAMING_ENTRY_ID - index, text }));
  }

  setStatusTool(name: string | null): void {
    if (this.statusTool === name) return;
    this.statusTool = name;
    if (this.active && this.statusLabel !== null) this.renderOutput();
    this.updateTitle();
  }

  setVoiceCapture(active: boolean, key = "Ctrl+Space", insert = false): void {
    this.voiceCaptureKey = withKeys(key); this.voiceCaptureInserts = insert;
    this.voiceCapture.set(active);
  }
  private voiceCaptureKey = "Ctrl+Space";
  private voiceCaptureInserts = false;

  setRoomStatus(label: string | null, state: "running" | "done" | "failed" = "running", durationMs = 3000): void {
    if (this.roomTimer) { clearTimeout(this.roomTimer); this.roomTimer = undefined; }
    if (!label) {
      this.roomStatus = null;
    } else if (state === "running" || state === "failed") {
      this.roomStatus = { label, state };
    } else {
      this.roomStatus = { label, state, until: Date.now() + durationMs };
      this.roomTimer = setTimeout(() => {
        if (this.roomStatus?.state === "done") {
          this.roomStatus = null;
          if (this.active) this.render();
        }
        this.roomTimer = undefined;
      }, durationMs);
      this.roomTimer.unref?.();
    }
    if (this.active) this.render();
  }

  private reportFailure(message: string): void {
    const detail = plainText(message).trim();
    this.h.review?.record({ type: "error", message: detail });
    this.setRoomStatus(detail, "failed");
  }

  setOverlay(lines: string[] | null): void {
    this.overlay = lines && lines.length
      ? { lines, cursorRow: lines.length - 1, cursorCol: 1 }
      : null;
    if (!this.overlay) this.overlayReserved = false;
    if (!this.overlay) this.startNextQueued();
    else {
      this.textSelection.clear();
      if (this.resizeTimer) { clearTimeout(this.resizeTimer); this.resizeTimer = undefined; }
    }
    if (this.active) this.render(true);
  }

  logLength(): number { return this.log.length; }

  showBackgroundCompletion(id:string):boolean { return this.h.onBackgroundCompletion?.(id) ?? false; }

  setBackgroundRead(callId: string, id: string, owner = callId): void {
    if (!this.backgroundReads.has(callId)) { this.backgroundReads.set(callId, { id, since: Date.now(), owner }); this.touchLog(); }
    if (this.active) this.queueScrollRender();
  }
  clearBackgroundRead(callId: string): void {
    if (this.backgroundReads.delete(callId)) this.touchLog();
    if (this.active) this.queueScrollRender();
  }
  private shownRead(): { readonly id: string; readonly owner: string; readonly since: number; readonly task: BackgroundReadTask } | undefined {
    const pending = [...this.backgroundReads.values()].at(-1), task = pending && this.h.backgroundReadTask?.(pending.id);
    return pending && task ? { ...pending, task } : undefined;
  }
  private backgroundReadingRows(columns: number): readonly string[] {
    const pending = this.shownRead();
    if (!pending) return [];
    const { task } = pending;
    if (!this.h.operationRow) return backgroundReadCard(task, columns, Date.now() - pending.since);
    const state = task.status === "running" ? "running" : task.status === "done" ? "ok" : "error";
    const muted = this.h.queueStyle?.muted ?? ((text: string) => text);
    const parts = backgroundReadParts(task, Date.now() - pending.since);
    const meta = muted("· " + parts.meta);
    const button = "\x1b]8;;" + parts.target + "\x1b\\▸ " + tr("Mostra output completo", "Show full output") + "\x1b]8;;\x1b\\";
    const width = Math.max(1, columns - 6);
    const count = parts.hidden ? " · +" + parts.hidden + " " + tr("righe", "lines") : "";
    const room = Math.max(0, width - terminalWidth(count) - terminalWidth(plainText(button)) - 2);
    const last = parts.last ? muted(fitLine(oneLine(parts.last), room)) + muted(count) + " " : "";
    return ["", " " + this.h.operationRow(state, `${toolLabel("bash")} ${parts.command}  `, Math.max(1, columns - 2), false, meta),
      muted(" └  ") + last + button];
  }

  setLiveRows(key: string, index: number, rows: (columns: number) => readonly string[]): void {
    const anchor = [...this.liveRows].find(([, item]) => item.key === key)?.[0] ?? this.logIds[index];
    if (anchor === undefined) return;
    this.liveRows.set(anchor, { key, rows });
    this.liveRowsVersion++;
    if (this.active) this.queueScrollRender(BACKGROUND_FRAME_MS);
  }
  clearLiveRows(key: string): void {
    for (const [anchor, item] of this.liveRows) if (item.key === key) this.liveRows.delete(anchor);
    this.liveRowsVersion++;
    if (this.active) this.queueScrollRender(BACKGROUND_FRAME_MS);
  }
  private entriesWithLiveRows(columns: number): readonly ScrollbackLine[] {
    const source = this.renderedEntries, version = this.liveRowsVersion, cached = this.liveRowsCache;
    if (!this.liveRows.size) return source;
    if (cached && cached.source === source && cached.version === version && cached.columns === columns) return cached.entries;
    let sequence = 0;
    const entries = source.flatMap((entry, index) => {
      const live = source[index + 1]?.id === entry.id ? undefined : this.liveRows.get(entry.id);
      if (!live || this.nativeScroll && this.nativeOutput.isCommitted(entry.id)) return [entry];
      return [entry, ...live.rows(columns - this.insetOf(entry.id)).map(text => ({ id: -900000 - sequence++, text }))];
    });
    this.liveRowsCache = { source, version, columns, entries };
    return entries;
  }

  registerCommandBackground(callId: string, end: number, command: string): void {
    const anchor = this.logIds[end - 1];
    if (anchor !== undefined) this.commandBackgrounds.set(callId, { anchor, command, expanded: false, output: new LiveCommandOutput() });
  }
  appendCommandOutput(callId: string, chunk: string): void {
    const entry = this.commandBackgrounds.get(callId);
    if (!entry) return;
    entry.output.append(chunk);
    this.queueScrollRender(BACKGROUND_FRAME_MS);
  }
  clearCommandBackground(callId: string): void { this.commandBackgrounds.delete(callId); }
  private toggleCommandDetails(callId: string): void {
    const entry = this.commandBackgrounds.get(callId);
    if (!entry) return;
    entry.expanded = !entry.expanded;
    if (this.active) this.render();
  }
  private wrapEntries(entries: readonly ScrollbackLine[], width: number): readonly ScrollbackLine[] {
    if (width !== this.sidebarWrapRows.width || this.sidebarWrapRows.rows.size > SIDEBAR_WRAP_CACHE) {
      this.sidebarWrapRows = { width, rows: new Map() };
    }
    const cache = this.sidebarWrapRows.rows;
    return entries.flatMap(entry => {
      let rows = cache.get(entry.text);
      if (!rows) { rows = reflowStyledLine(entry.text, width); cache.set(entry.text, rows); }
      return rows.length === 1 && rows[0] === entry.text ? [entry] : rows.map(text => ({ ...entry, text }));
    });
  }
  private wrapForSidebar(entries: readonly ScrollbackLine[], width: number): readonly ScrollbackLine[] {
    if (entries === this.sidebarWrapSource && width === this.sidebarWrapRows.width) return this.sidebarWrapResult;
    const wrapped = this.wrapEntries(entries, width);
    this.sidebarWrapSource = entries;
    this.sidebarWrapResult = wrapped;
    return wrapped;
  }

  private commandActionEntries(columns = this.displayCols()): readonly ScrollbackLine[] {
    const tasks = [...this.h.foregroundProcesses?.() ?? []];
    const entries = this.entriesWithLiveRows(columns);
    if (!tasks.length || !this.commandBackgrounds.size) return entries;
    const actions = new Map<number, readonly string[]>();
    const button = (target: string, label: string) => "\x1b]8;;" + target + "\x1b\\" + label + "\x1b]8;;\x1b\\";
    for (const [callId, entry] of this.commandBackgrounds) {
      const index = tasks.findIndex(task => task.command === entry.command);
      if (index < 0) continue;
      const task = tasks.splice(index, 1)[0]!, width = columns - this.insetOf(entry.anchor);
      const details = button("talos-command-details:" + encodeURIComponent(callId), entry.expanded
        ? hideDetailsLabel() : showDetailsLabel());
      const backgroundHint = withKeys(tr("Ctrl+B sposta in background", "Ctrl+B move to background"));
      const background = button("talos-command-background:" + encodeURIComponent(task.id),
        oneLine(this.h.modSites?.toolProgress?.(callId, backgroundHint, width) ?? backgroundHint));
      const escape = this.scrollOffset > 0 ? tr("Esc torna in fondo", "Esc back to bottom") : tr("Esc interrompe", "Esc to stop");
      const rows = entry.expanded ? wrapText(plainText(entry.command), Math.max(1, width - 6), true)
        .map(row => " │  " + (this.h.commandStyle?.(row) ?? row)) : [];
      const muted = this.h.queueStyle?.muted ?? ((text: string) => text), elapsed = entry.output.elapsed();
      const live = this.alternateScreen ? entry.output.rows().map(row => " " + muted("│  " + fitLine(row, Math.max(1, width - 6)))) : [];
      const time = this.alternateScreen && elapsed >= 1000 ? duration(elapsed) + " · " : "";
      const lead = " " + muted("└  " + time) + details, full = lead + muted(" · ") + background + muted(" · " + escape), room = Math.max(1, width - 1);
      const shorter = this.alternateScreen ? [full, lead + muted(" · ") + background].find(row => terminalWidth(row) <= room) : undefined;
      actions.set(entry.anchor, [...rows, ...live, ...shorter ? [shorter] : wrapStyledLine(full, room)]);
    }
    let sequence = 0;
    return entries.flatMap((entry, index) => {
      const rows = entries[index + 1]?.id === entry.id ? undefined : actions.get(entry.id);
      return rows ? [entry, ...rows.map(text => ({ id: -200000 - sequence++, text }))] : [entry];
    });
  }

  registerToolRegion(start: number, end: number, callId: string): void {
    const first = this.logIds[start], last = this.logIds[end - 1];
    if (first === undefined || last === undefined) return;
    this.toolRegions.push({ start: first, end: last, callId });
    this.touchLog();
    if (this.active) this.queueScrollRender();
  }

  private cardRows(callId: string, entry: ReviewEntry | undefined, columns = this.displayCols()): readonly string[] | undefined {
    if (!entry || entry.state !== "ok" || !this.h.toolCardRows) return undefined;
    return this.h.toolCardRows(callId, entry.tool ?? "", entry.input ?? {}, columns);
  }

  updateTaskChapters(change: (chapters: Chapters) => Chapters): void {
    const previous = this.chapters, next = change(previous);
    if (next === previous) return;
    if (this.scrollOffset > 0) for (const chapter of next)
      if (foldsWhenSettled(chapter) && previous.some(before => before.serial === chapter.serial && !foldsWhenSettled(before))) this.chaptersHeld.add(chapter.serial);
    this.chapters = next;
    this.touchLog();
    const opened = openChapter(next);
    if (this.nativeScroll && opened && opened.serial !== openChapter(previous)?.serial) this.write("\n" + this.chapterRow(opened, this.displayCols(), 0));
    else if (this.active) this.queueScrollRender();
  }
  setTurnActive(active: boolean): void {
    this.turnSettling = !active && this.turnActive && this.scrollOffset > 0;
    if (this.turnActive === active || this.turnSettling) return;
    this.turnActive = active;
    this.touchLog();
    if (this.active) this.queueScrollRender();
  }
  private settleAtBottom(): void {
    if (this.scrollOffset > 0 || !this.turnSettling && !this.chaptersHeld.size) return;
    if (this.turnSettling) this.turnActive = false;
    this.turnSettling = false;
    this.chaptersHeld.clear();
    this.touchLog();
  }
  transcriptPosition(): number { return this.logSeq + 1; }
  transcriptWidth(): number { return this.displayCols() - (!this.nativeScroll && openChapter(this.chapters) ? CHAPTER_INSET : 0); }
  private chapterOf(index: number): number | undefined { return this.chapters.length ? chapterAt(this.chapters, this.logIds[index] ?? 0)?.serial : undefined; }
  private insetOf(id: number): number { return !this.nativeScroll && this.chapters.length && chapterAt(this.chapters, id) ? CHAPTER_INSET : 0; }
  private chapterOpen(chapter: TaskChapter): boolean {
    return this.chapterToggles.get(chapter.serial) ?? (this.chaptersHeld.has(chapter.serial) || !foldsWhenSettled(chapter) || this.h.verbosity?.() === "high");
  }
  private get chapterInk(): ChapterInk { return this.h.chapterInk?.() ?? PLAIN_CHAPTER_INK; }
  private readonly stillHeaders = new WeakMap<TaskChapter, { readonly key: string; readonly ink: ChapterInk; readonly text: string }>();
  private chapterRow(chapter: TaskChapter, columns: number, operations: number): string {
    const open = this.chapterOpen(chapter), ink = this.chapterInk, key = `${getLanguage()}:${columns}:${operations}:${open}`, still = this.stillHeaders.get(chapter);
    if (still?.key === key && still.ink === ink) return still.text;
    const text = chapterHeader(chapter, { columns, frame: this.motionFrame, now: Date.now(), operations, open, ink, button: label => detailsFace(label, this.h.buttonPalette?.()) });
    if (chapter.since === undefined) this.stillHeaders.set(chapter, { key, ink, text });
    return text;
  }
  private toggleChapter(entry: ScrollbackLine): void {
    const chapter = this.chapters.find(item => item.serial === entry.chapter);
    if (!chapter) return;
    const open = !this.chapterOpen(chapter), top = this.transcriptRows.values().next().value;
    this.setChapterOpen(chapter, open);
    if (open || this.scrollOffset > 0) this.anchorTo(this.scrollOffset > 0 && top && top.railed !== chapter.serial ? top : { id: chapterHeaderId(chapter.serial), text: "" });
    this.render();
  }
  private setChapterOpen(chapter: TaskChapter, open: boolean): void {
    this.chapterToggles.set(chapter.serial, open);
    this.chaptersHeld.delete(chapter.serial);
    this.chapterCache = undefined;
  }
  private anchorTo(entry: ScrollbackLine): void {
    this.scrollAnchor = entry;
    this.scrollOffset = Math.max(1, this.scrollOffset);
  }
  viewedChapters(): Chapters { return this.viewedConversation.chapters; }
  showTaskInChat(group: string, id: string): boolean {
    if (this.nativeScroll) return false;
    const shown = this.inConversation(this.viewedConversation, () => {
      const chapter = this.chapters.findLast(item => item.group === group && item.id === id);
      if (!chapter) return false;
      this.setChapterOpen(chapter, true);
      this.anchorTo({ id: chapterHeaderId(chapter.serial), text: "" });
      return true;
    });
    if (shown) this.closeScreen();
    return shown;
  }
  get vimMode(): VimState["mode"] | undefined { return this.vim?.mode; }
  setSendKey(key: SendKey): void { this.sendKey = key; }
  private insertNewline(): void {
    this.edit(() => { this.buffer = this.buffer.slice(0, this.cursor) + "\n" + this.buffer.slice(this.cursor); this.cursor += 1; });
  }
  applyPreferences(): void {
    this.hoverTracking = false; this.backHovered = false;
    if (this.active && !this.paused) stdout.write(this.nativeScroll ? NATIVE_SCROLL_MODE : mouseMode());
    this.render();
  }
  setVimKeys(enabled: boolean): void { this.vim = enabled ? this.vim ?? VIM_START : undefined; this.render(); }
  private readonly composerHistory = new ComposerHistory();
  private insertRun = 0;
  private get historyName(): string { return this.queueEditor ? "queue:" + this.queueEditor.id : this.composerSession; }
  private get editsMessage(): boolean { return !this.modal && !this.overlay && !this.screenVisible && !this.questions.focused; }
  private travelHistory(action: HistoryKey, count = 1, whole = false): void {
    const target = this.composerHistory.move(this.historyName, { text: this.buffer, cursor: this.cursor }, action, count, whole);
    if (!target) return;
    this.buffer = target.text;
    this.cursor = this.vim?.mode === "normal" && !this.queueEditor ? Math.min(target.cursor, Math.max(0, target.text.length - 1)) : target.cursor;
    this.histIdx = -1; this.inputGeneration++; this.promptSuggestion = null;
    this.render(); this.promptChanged({ kind: "undo" });
  }
  private vimInput(key: VimKey): boolean {
    if (!this.vim || this.modal || this.queueEditor || this.overlay || this.screenVisible || this.questions.focused) return false;
    const result = vimKey(this.vim, this.buffer, this.cursor, key);
    if (!result) return false;
    if (this.vim.mode === "insert" && result.state.mode !== "insert") this.insertRun++;
    this.vim = result.state;
    if (result.history) { if (result.history === "up") this.onUp(); else this.onDown(); return true; }
    this.edit(() => { this.buffer = result.text; this.cursor = result.cursor; });
    return !result.passThrough;
  }
  searchableLines(): readonly ScrollbackLine[] {
    return this.inConversation(this.viewedConversation, () => this.log.map((text, index) => ({ id: this.logIds[index]!, text })));
  }
  showLineInChat(id: number): boolean {
    if (this.nativeScroll) return false;
    const shown = this.inConversation(this.viewedConversation, () => {
      const index = this.logIds.indexOf(id);
      if (index < 0) return false;
      this.revealChapter(index);
      this.anchorTo({ id, text: this.log[index]! });
      return true;
    });
    if (shown) this.render();
    return shown;
  }
  private revealChapter(index: number): void {
    const chapter = this.chapters.find(item => item.serial === this.chapterOf(index));
    if (!chapter || this.chapterOpen(chapter)) return;
    this.chapterToggles.set(chapter.serial, true);
    this.chapterCache = undefined;
  }
  private withChapters(source: readonly ScrollbackLine[], columns: number): readonly ScrollbackLine[] {
    if (!this.chapters.length || this.nativeScroll) return source;
    const cached = this.chapterCache;
    if (cached && cached.source === source && cached.columns === columns) return cached.entries;
    const entries = chapterEntries(source, this.chapters, { columns, ink: this.chapterInk, isOpen: chapter => this.chapterOpen(chapter), cache: this.chapterRails });
    this.chapterCache = { source, columns, entries };
    return entries;
  }
  private tailInChapter(entries: readonly ScrollbackLine[], tail: readonly ScrollbackLine[], columns: number): readonly ScrollbackLine[] {
    const open = this.nativeScroll ? undefined : openChapter(this.chapters);
    const last = entries.at(-1), gap = tail.length && last && !isBlankText(last.text) && !isBlankText(tail[0]!.text) ? [{ id: -190000, text: "" }, ...tail] : tail;
    if (!open || !tail.length) return gap;
    return this.chapterOpen(open) ? railedEntries(gap, open.serial, { columns, ink: this.chapterInk, cache: this.chapterRails }) : [];
  }
  private movingRow(entry: ScrollbackLine, row: number, height: number, columns: number): string {
    if (entry.chapter !== undefined) {
      const chapter = this.chapters.find(item => item.serial === entry.chapter);
      return chapter ? this.chapterRow(chapter, columns, this.chapterOperations(chapter)) : entry.text;
    }
    const text = entry.running && this.spinnerTimer ? entry.text.replace("◇", beatGlyph(this.motionFrame)) : entry.text;
    return entry.railed !== undefined && entry.railed === openChapter(this.chapters)?.serial ? litRail(text, row, this.motionFrame, height, this.chapterInk) : text;
  }
  private chapterOperations(chapter: TaskChapter): number {
    if (this.chapterOpen(chapter)) return 0;
    if (this.chapterCounts.regions !== this.toolRegions.length) this.chapterCounts = { regions: this.toolRegions.length, counts: new Map() };
    const key = `${chapter.serial}:${chapter.last}`, known = this.chapterCounts.counts.get(key);
    if (known !== undefined) return known;
    const count = new Set(this.toolRegions.filter(region => region.start >= chapter.first && region.start <= (chapter.last ?? Infinity)).map(region => region.callId)).size;
    this.chapterCounts.counts.set(key, count);
    return count;
  }
  private clickTranscript(entry: ScrollbackLine): void {
    if (entry.chapter !== undefined) { this.toggleChapter(entry); return; }
    const button = this.runButtons.get(entry.id);
    if (button) { this.toggleRun(button); return; }
    const summary = this.runSummaries.get(entry.id);
    if (summary !== undefined) {
      const calls = this.runOfCall.get(summary) ?? [];
      if (this.openRuns.has(summary) || calls.some(id => this.expandedTools.has(id))) { this.openRuns.delete(summary); for (const id of calls) this.expandedTools.delete(id); }
      else this.openRuns.add(summary);
      this.touchLog(); this.render(); return;
    }
    if (entry.through !== undefined) {
      const fold = this.folds.find(f => this.logIds[f.start] === entry.id && !this.mergedFolds.has(f.id));
      if (fold) { this.toggleFold(fold.id); return; }
    }
    const region = [...this.toolRegions].reverse().find(r => entry.id >= r.start && entry.id <= r.end);
    if (!region || !this.toolEntry(region.callId)) return;
    if (this.expandedTools.has(region.callId)) this.expandedTools.delete(region.callId);
    else this.expandedTools.add(region.callId);
    this.touchLog();
    this.render();
  }
  private toggleMergedFold(id: number): boolean {
    const call = this.mergedFolds.get(id);
    if (call === undefined) return false;
    const run = this.runOfCall.get(call);
    if (!run) { this.toggleRun([call]); return true; }
    if (this.openRuns.has(run[0]!)) this.openRuns.delete(run[0]!); else this.openRuns.add(run[0]!);
    this.touchLog();
    if (this.active) this.render();
    return true;
  }
  private toggleRun(calls: readonly string[]): void {
    const open = calls.some(id => this.expandedTools.has(id));
    for (const id of calls) { if (open) this.expandedTools.delete(id); else this.expandedTools.add(id); }
    this.touchLog();
    this.render();
  }

  fold(start: number, end: number, summary: string): number {
    const id = (this.foldSeq += 1);
    this.folds.push({ id, start, end, summary, expanded: false, open: false });
    this.touchLog();
    if (this.active) this.renderOutput();
    return id;
  }

  openFold(start: number, summary: string): number {
    const id = (this.foldSeq += 1);
    this.folds.push({ id, start, end: start, summary, expanded: false, open: true });
    this.touchLog();
    if (this.active) this.renderOutput();
    return id;
  }

  updateFoldSummary(id: number, summary: string): void {
    const f = this.folds.find((x) => x.id === id);
    if (!f) return;
    if (f.summary === summary) return;
    f.summary = summary;
    this.touchLog();
    if (this.active) this.renderOutput();
  }

  updateFold(id: number, end: number, summary: string): void {
    const f = this.folds.find((x) => x.id === id);
    if (!f) return;
    f.end = end;
    f.summary = summary;
    f.open = false;
    this.touchLog(f.start);
    if (this.active) this.renderOutput();
  }

  toggleFold(id?: number): boolean {
    const target = id !== undefined ? this.folds.find((f) => f.id === id) : this.folds[this.folds.length - 1];
    if (!target) return false;
    this.revealChapter(target.start);
    if (this.toggleMergedFold(target.id)) return true;
    if (!target.expanded && this.reprintArchivedFold(target)) return true;
    target.expanded = !target.expanded;
    this.touchLog();
    if (this.active) this.render();
    return true;
  }

  closeFold(id: number, summary?: string): void {
    const f = this.folds.find((x) => x.id === id);
    if (!f) return;
    f.open = false;
    f.end = this.log.length;
    if (summary !== undefined) f.summary = summary;
    this.touchLog();
    if (this.active) this.renderOutput();
  }

  expandFold(id?: number): boolean {
    const target = id !== undefined
      ? this.folds.find((f) => f.id === id && !f.expanded)
      : [...this.folds].reverse().find((f) => !f.expanded);
    if (!target) return false;
    this.revealChapter(target.start);
    if (this.reprintArchivedFold(target)) return true;
    target.expanded = true;
    this.touchLog();
    if (this.active) this.render();
    return true;
  }

  removeFold(id: number): boolean {
    const idx = this.folds.findIndex((f) => f.id === id);
    if (idx < 0) return false;
    const f = this.folds[idx]!;
    const start = f.start;
    const end = f.open ? this.log.length : f.end;
    const removed = Math.max(0, end - start);
    this.folds.splice(idx, 1);
    if (removed > 0) {
      this.log.splice(start, removed);
      this.logIds.splice(start, removed);
      for (const o of this.folds) {
        if (o.start >= end) o.start -= removed;
        if (o.end >= end) o.end -= removed;
        else if (o.end > start) o.end = start;
      }
    }
    this.touchLog();
    if (this.active) this.renderOutput();
    return true;
  }

  expandAllFolds(): number {
    let n = 0;
    for (const chapter of this.chapters) if (!this.chapterOpen(chapter)) { this.chapterToggles.set(chapter.serial, true); n += 1; }
    for (const call of this.mergedFolds.values()) this.openRuns.add(this.runOfCall.get(call)?.[0] ?? call);
    for (const f of [...this.folds]) if (!f.expanded) { if (!this.reprintArchivedFold(f)) f.expanded = true; n += 1; }
    if (n) this.touchLog();
    if (n && this.active) this.render();
    return n;
  }

  private reprintArchivedFold(fold: { start: number; end: number; open: boolean; expanded: boolean; summary: string }): boolean {
    if (!this.nativeScroll || fold.open || !this.nativeOutput.isCommitted(this.logIds[fold.start] ?? Infinity)) return false;
    const details = this.log.slice(fold.start, fold.end);
    fold.expanded = true;
    fold.start = this.log.length;
    fold.end = fold.start + 1 + details.length;
    this.write([fold.summary, ...details].join("\n"));
    return true;
  }

  private trimLog(): void {
    if (!this.nativeScroll) return;
    const count = this.log.length - MAX_LOG;
    if (count <= 0 || (this.nativeScroll && (this.alternateScreen || this.paused))) return;
    this.log.splice(0, count);
    this.logIds.splice(0, count);
    for (let i = this.folds.length - 1; i >= 0; i--) {
      const fold = this.folds[i]!;
      fold.start = Math.max(0, fold.start - count);
      fold.end = Math.max(0, fold.end - count);
      if (!fold.open && fold.end <= fold.start) this.folds.splice(i, 1);
    }
    this.touchLog();
  }

  private readonly liveOutcomes = new LiveOutcomes();
  private resultPreview(callId: string, source: string, width: number, failed: boolean, call?: { readonly name: string; readonly input: Readonly<Record<string, unknown>>; readonly stopped?: boolean }): { readonly count: number; readonly headline: string } {
    const cached = this.resultPreviews.get(callId);
    if (cached && cached.source === source && cached.width === width && cached.failed === failed) return cached;
    const rows = wrapText(plainText(source).trim(), width, true).filter(row => row.trim());
    const told = call ? toolHeadline(call, source, failed || call.stopped === true) : null;
    const preview = { source, width, failed, count: told ? 1 : rows.length, headline: told ?? (rows.length ? resultHeadline(rows, failed) : "") };
    this.resultPreviews.set(callId, preview);
    return preview;
  }

  private oneLineRows(): boolean { return !this.nativeScroll && this.h.verbosity?.() === "low"; }
  quietGroups(): boolean { return this.oneLineRows(); }
  private reasoningEntries(fold: { readonly summary: string }, start: number, end: number): readonly ScrollbackLine[] {
    const room = this.displayCols() - 1, id = this.logIds[start]!, through = this.logIds[Math.min(end, this.log.length) - 1]!;
    if (this.oneLineRows()) {
      const same = (text: string): string => text, paint = { muted: this.h.queueStyle?.muted ?? same, accent: this.h.queueStyle?.heading ?? same, more: detailsFace("▸", this.h.buttonPalette?.()) };
      return [{ text: thoughtLine(fold.summary, this.log.slice(start, end), room, paint), id, through }];
    }
    const preview = reasoningPreview(fold.summary, this.log.slice(start, end));
    return [
      ...[fold.summary, ...preview.rows].map(row => ({ text: fitLine(row, room), id, through })),
      ...(preview.hidden ? [{ text: "   " + detailsFace(moreLinesLabel(preview.hidden), this.h.buttonPalette?.()), id, through }] : []),
      { text: "", id },
    ];
  }

  private refreshReasoningTail(): boolean {
    const tail = this.reasoningTail;
    if (!tail || this.renderedLogRevision < 0 || this.dirtyFrom < tail.start) return false;
    const fold = this.folds.find(item => item.id === tail.fold);
    if (!fold || fold.expanded || fold.start !== tail.start || !fold.open && fold.end !== this.log.length || !isReasoningSummary(fold.summary)) return false;
    this.railInset = this.insetOf(this.logIds[tail.start]!);
    const entries = this.reasoningEntries(fold, tail.start, this.log.length);
    this.railInset = 0;
    this.renderedEntries = [...this.renderedEntries.slice(0, tail.at), ...entries];
    this.renderedLogCache = [...this.renderedLogCache.slice(0, tail.at), ...entries.map(entry => entry.text)];
    this.renderedLogRevision = this.logRevision;
    this.dirtyFrom = Infinity;
    return true;
  }

  private renderedLog(): readonly string[] {
    const verbosity = this.h.verbosity?.() ?? "medium";
    if (this.renderedVerbosity !== verbosity) { this.renderedVerbosity = verbosity; this.renderedLogRevision = -1; }
    if (this.renderedLogRevision === this.logRevision) return this.renderedLogCache;
    if (this.refreshReasoningTail()) return this.renderedLogCache;
    this.reasoningTail = undefined;
    this.mergedFolds.clear();
    let active = this.folds.filter((f) => !f.expanded).sort((a, b) => a.start - b.start);
    if (!active.length && !this.folds.some(f => f.expanded) && !this.expandedTools.size && !this.toolRegions.length) {
      this.renderedEntries = this.log.map((text, index) => ({ text, id: this.logIds[index]! }));
      this.renderedLogRevision = this.logRevision;
      this.dirtyFrom = Infinity;
      this.renderedLogCache = this.log;
      return this.renderedLogCache;
    }
    const out: string[] = [];
    const entries: ScrollbackLine[] = [];
    const accent = this.h.queueStyle?.heading ?? ((text: string) => text);
    const muted = this.h.queueStyle?.muted ?? ((text: string) => text);
    const indices = new Map(this.logIds.map((id, index) => [id, index]));
    const headers = new Map<number, string>();
    const seen = new Set<string>(), regionEnds = new Map<string, number>(), covered = new Set<number>(), read = this.shownRead();
    const launched = (callId: string): boolean => { const entry = this.toolEntry(callId); return entry?.state === "ok" && !!entry.output && entryTaskId(entry) === read?.id; };
    for (const region of this.toolRegions) {
      const end = indices.get(region.end);
      if (end !== undefined) regionEnds.set(region.callId, Math.max(end, regionEnds.get(region.callId) ?? end));
      if (seen.has(region.callId)) continue;
      let index = indices.get(region.start);
      if (index === undefined || end === undefined) continue;
      if (read && (region.callId === read.owner || launched(region.callId))) { for (; index <= end; index++) covered.add(index); continue; }
      while (index <= end && isBlankText(this.log[index] ?? "")) index++;
      if (index <= end) { headers.set(index, region.callId); seen.add(region.callId); }
    }
    const measured = this.measuredRows, compactRows = this.oneLineRows();
    measured.keepWithin(this.log.length);
    const isPrompt = (index: number): boolean => measured.isPrompt(this.logIds[index]!, this.log[index] ?? "");
    const past = compactRows ? pastThoughts(this.folds, (before, after) => {
      if (this.chapterOf(before.start) !== this.chapterOf(after.start)) return true;
      for (let index = before.end; index < after.start; index++) if (isPrompt(index)) return true;
      return false;
    }) : [];
    const pastIds = new Set(past.map(fold => fold.id)), pastRows = new Set(past.flatMap(fold => Array.from({ length: fold.end - fold.start }, (_, offset) => fold.start + offset)));
    const silent = (index: number): boolean => pastRows.has(index) || covered.has(index) || isBlankText(this.log[index] ?? "");
    const placed = !compactRows ? [] : [...headers].sort(([a], [b]) => a - b).flatMap(([start, callId]) => {
      const entry = this.toolEntry(callId);
      return entry ? [{ entry, start, end: regionEnds.get(callId) ?? start }] : [];
    });
    const repeated = repeatedOperations(placed, (from, to) => { for (let index = from; index < to; index++) if (!silent(index)) return false; return true; });
    const compactCard = (entry: ReviewEntry | undefined): boolean => Boolean(entry && (joinsOthers(entry, verbosity) || repeated.has(entry)));
    if (verbosity === "low" && !this.nativeScroll) {
      const rows = [...headers.keys()].sort((a, b) => a - b);
      let from = 0;
      for (const fold of [...this.folds].sort((a, b) => a.start - b.start)) {
        while (from < rows.length && rows[from]! < fold.start) from++;
        let to = from;
        const end = fold.open ? this.log.length : fold.end;
        while (to < rows.length && rows[to]! < end) to++;
        const calls = rows.slice(from, to).map(index => headers.get(index)!);
        if (calls.length && calls.every(id => compactCard(this.toolEntry(id)))) this.mergedFolds.set(fold.id, calls[0]!);
      }
      active = active.filter(fold => !this.mergedFolds.has(fold.id));
    }
    const expandedFolds = this.folds.filter(fold => fold.expanded && !this.mergedFolds.has(fold.id));
    const headerRows = [...headers], headerIndexes = headerRows.map(([index]) => index);
    for (const region of this.toolRegions) {
      if (!compactCard(this.toolEntry(region.callId))) continue;
      const start = indices.get(region.start), end = indices.get(region.end);
      if (start === undefined || end === undefined) continue;
      for (let index = start; index <= end; index++) covered.add(index);
    }
    const append = (text: string, id: number, through?: number, running = false): void => {
      if (isBlankText(text) && out.length && isBlankText(out[out.length - 1]!)) return;
      const at = id < 0 ? this.logIds[Math.min(i, this.logIds.length - 1)] : undefined;
      out.push(text); entries.push({ text, id, ...(through === undefined ? {} : { through }), ...(at === undefined ? {} : { at }), ...(running ? { running } : {}) });
    };
    const separate = (id: number): void => { if (out.length) append("", -400000 - id); };
    this.runButtons.clear(); this.runOfCall.clear(); this.runSummaries.clear();
    const runOf = new Map<number, number[]>(), runGap = new Set<number>(), followedBy = new Map<readonly number[], readonly number[]>();
    {
      const groupOf = (index: number) => expandedFolds.find(fold => index >= fold.start && index < fold.end)?.id;
      const order = headerIndexes.filter(index => { const entry = this.toolEntry(headers.get(index)!); return compactCard(entry) && !this.cardRows(headers.get(index)!, entry); }).sort((a, b) => a - b);
      const shownThoughts = new Map(compactRows ? active.filter(fold => isReasoningSummary(fold.summary) && !pastIds.has(fold.id)).map(fold => [fold.start, fold.open ? this.log.length : fold.end]) : []);
      let run: number[] = [];
      const close = () => { if ((run.length > 1 || run.length === 1 && verbosity === "low") && verbosity !== "high") for (const index of run) runOf.set(index, run); run = []; };
      for (const index of order) {
        const last = run.at(-1);
        const gap: number[] = [];
        let thoughtBetween = false;
        let joined = last !== undefined && groupOf(last) === groupOf(index) && this.chapterOf(last) === this.chapterOf(index);
        if (joined) for (let k = last! + 1; k < index; k++) {
          if (covered.has(k) || pastRows.has(k)) continue;
          if (isBlankText(this.log[k] ?? "")) { gap.push(k); continue; }
          joined = false;
          if (!shownThoughts.has(k)) break;
          thoughtBetween = true; k = shownThoughts.get(k)! - 1;
        }
        const before = run;
        if (!joined) close(); else for (const k of gap) runGap.add(k);
        if (!joined && thoughtBetween) followedBy.set(before, run);
        run.push(index);
      }
      close();
      const plans = headerIndexes.filter(index => this.toolEntry(headers.get(index)!)?.tool === "gobidgroup_plan").sort((a, b) => a - b);
      for (const [position, index] of plans.entries()) {
        const between = position ? this.log.slice(plans[position - 1]! + 1, index) : [];
        if (between.every(isBlankText)) between.forEach((_, offset) => runGap.add(index - between.length + offset));
      }
      for (const [, members] of runOf) {
        const ids = members.map(index => headers.get(index)!);
        for (const id of ids) this.runOfCall.set(id, ids);
      }
    }
    const activityLabel = (start: number, end: number, columns = Math.max(1, this.displayCols() - 5)): string => {
      return activityHeadline(this.activityItems(headerRows.filter(([index]) => index >= start && index < end).map(([, callId]) => callId)), columns);
    };
    let latestPrompt = -1;
    for (let index = this.log.length - 1; index >= 0; index--) if (isPrompt(index)) { latestPrompt = index; break; }
    const liveHeaders = new Set([...this.backgroundReads.values()].flatMap(read => {
      const row = backgroundRows.get(read.id);
      return row && this.h.backgroundReadTask?.(read.id) ? [row.index] : [];
    }));
    const followed = (index: number): boolean => {
      if (!this.turnActive || this.nativeScroll || index <= latestPrompt) return false;
      const chapter = this.chapters.length ? chapterAt(this.chapters, this.logIds[index]!) : undefined;
      return !chapter || chapter.state === "running" || this.chaptersHeld.has(chapter.serial);
    };
    const liveRuns = new Map<readonly number[], LiveRows>();
    let rowAt = -1;
    const tighten = (): void => { if (rowAt >= 0 && rowAt === out.length - 2 && isBlankText(out[out.length - 1]!)) { out.pop(); entries.pop(); } };
    let i = 0, fi = 0;
    while (i < this.log.length) {
      this.railInset = this.insetOf(this.logIds[i]!);
      let f = active[fi];
      while (f && f.start < i) { fi++; f = active[fi]; }
      const openedByLevel = !!f && verbosity === "high" && headerIndexes.some(index => index >= f!.start && index < (f!.open ? this.log.length : f!.end));
      if (f && i === f.start && !openedByLevel) {
        const end = f.open ? this.log.length : f.end;
        if (end > f.start) {
          const id = this.logIds[i]!;
          const through = this.logIds[Math.min(end, this.log.length) - 1]!;
          const calls = headerRows.filter(([index]) => index >= i && index < end);
          if (pastIds.has(f.id)) { i = end; fi++; continue; }
          if (isReasoningSummary(f.summary)) {
            if (compactRows) tighten();
            if (end >= this.log.length) this.reasoningTail = { fold: f.id, start: i, at: out.length };
            for (const entry of this.reasoningEntries(f, i, end)) append(entry.text, entry.id, entry.through);
            if (compactRows) rowAt = out.length - 1;
            i = end; fi++; continue;
          }
          if (isMoreLinesLabel(plainText(f.summary))) {
            append("   " + detailsFace(plainText(f.summary), this.h.buttonPalette?.()), id, through);
            append("", id);
            i = end; fi++; continue;
          }
          if (!calls.length && PROMPT_ATTACHMENT_ROW.test(plainText(f.summary))) {
            append(fitLine(f.summary + " " + detailsFace(showDetailsLabel(), this.h.buttonPalette?.()), this.displayCols() - 1), id, through);
            i = end; fi++; continue;
          }
          const teamChecks = calls.length > 1 && calls.every(([, callId]) => { const item = this.toolEntry(callId); return !!item && activityKind({ tool: item.tool ?? "", input: item.input ?? {}, state: "" }) === "team"; });
          if ((verbosity === "low" || teamChecks) && calls.length > 1) {
            separate(id);
            append(" " + detailsFace(fitLine(showDetailsLabel(activityLabel(i, end)), Math.max(1, this.displayCols() - 3)), this.h.buttonPalette?.()), id, through);
            append("", id);
            i = end; fi++; continue;
          }
          const single = calls.length === 1 && !!this.h.operationRow;
          separate(id);
          if (!single) append(disclosureRow(f.summary, this.displayCols() - 1, false), id, through);
          let stripe = 0;
          const button = detailsFace(showDetailsLabel(calls.length === 4 ? tr("un'altra", "1 more") : calls.length > 3 ? tr("altre {count}", "{count} more", { count: calls.length - 3 }) : ""), this.h.buttonPalette?.());
          const shown = calls.slice(0, 3).filter(([, callId]) => this.toolEntry(callId));
          shown.forEach(([index, callId], position) => {
            const entry = this.toolEntry(callId)!;
            const call = { type: "tool_call" as const, id: callId, name: entry.tool ?? "", input: entry.input ?? {} };
            const label = groupedLabel(call, entry.output, entry.state === "error");
            if (this.h.operationRow) {
              append(" " + this.h.operationRow(this.rowState(entry), label, this.displayCols() - 2, index < latestPrompt, position === shown.length - 1 ? button : ""), id, through);
              return;
            }
            const text = muted("   └ ") + (this.h.commandStyle?.(fitLine(label, this.displayCols() - 7)) ?? fitLine(label, this.displayCols() - 7));
            append(this.striped(text, stripe++), id, through);
          });
          if (!this.h.operationRow || !shown.length) append("     " + button, id, through);
          append("", id);
          i = end; fi++; continue;
        }
      }
      const group = expandedFolds.length ? expandedFolds.find(fold => i >= fold.start && i < fold.end) : undefined;
      const lowGroup = group?.start === i && verbosity === "low" && headerIndexes.filter(index => index >= group.start && index < group.end).length > 1;
      const thought = !!group && isReasoningSummary(group.summary), flat = thought || !!group && isMoreLinesLabel(plainText(group.summary));
      if (lowGroup && !flat) separate(this.logIds[i]!);
      if (thought && group!.start === i) append(fitLine(group!.summary, this.displayCols() - 1), this.logIds[i]!, this.logIds[Math.min(group!.end, this.log.length) - 1]!);
      else if (flat) {}
      else if (lowGroup) append(" " + detailsFace(fitLine("▾ " + activityLabel(group!.start, group!.end), Math.max(1, this.displayCols() - 3)), this.h.buttonPalette?.()),
        this.logIds[i]!, this.logIds[Math.min(group!.end, this.log.length) - 1]!);
      else if (group?.start === i) append(PROMPT_ATTACHMENT_ROW.test(plainText(group.summary))
        ? fitLine(group.summary + " " + detailsFace(hideDetailsLabel(), this.h.buttonPalette?.()), this.displayCols() - 1)
        : disclosureRow(group.summary, this.displayCols() - 1, true, accent),
        this.logIds[i]!, this.logIds[Math.min(group.end, this.log.length) - 1]!);
      const raw = this.log[i] ?? "";
      const callId = headers.get(i);
      const entry = callId ? this.toolEntry(callId) : undefined;
      const gutter = group && !flat ? "   │ " : "";
      if (callId && entry && compactCard(entry)) {
        const id = this.logIds[i]!;
        const expanded = this.expandedTools.has(callId);
        const call = { type: "tool_call" as const, id: callId, name: entry.tool ?? "", input: entry.input ?? {} };
        const args = call.input["args"];
        const inner = call.name === "execute" && call.input["mode"] === "call" && typeof call.input["tool"] === "string"
          ? { type: "tool_call" as const, id: callId, name: String(call.input["tool"]), input: args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : {} } : call;
        const modelCall = inner.name === "model_complete";
        const computer = computerDetails(inner, entry.output, entry.state === "error");
        const publicOutput = computer !== null ? computer : modelCall
          ? (expanded ? modelCompleteDetails(inner.input, entry.output, entry.state === "error") : modelCompleteAnswer(entry.output, entry.state === "error"))
          : entryOutput(call, entry);
        const program = call.name === "execute" && call.input["mode"] === "program";
        const header = plainText(raw).replace(/^\s*[▸▾•◇◆×●✓]\s*/, "").trim();
        const label = program ? `${programLabel()}  ${programTitle(String(call.input["code"] ?? ""))}`
          : (call.name === "bash" || call.name === "run_program") && header && !/^\w+ \{/.test(header) ? header + (/ {2}/.test(header) ? "" : "  ")
          : inner.name === "bash" && typeof inner.input["command"] === "string" ? commandLabel(inner.input["command"], inner.input["description"])
          : modelCall ? `${toolLabel(inner.name)} ${modelCompleteArg(inner.input, entry.output)}`
          : entryLabel(inner, entry.output, entry.state === "error");
        const row = (): string => muted(gutter) + disclosureRow(label, this.displayCols() - 1 - gutter.length, expanded,
          accent, group ? 0 : 1, this.h.commandStyle);
        const position = group ? headerIndexes.filter(index => index >= group.start && index < i).length : -1;
        const op = Boolean(this.h.operationRow);
        const firstOfRun = runOf.get(i)?.[0] ?? i;
        if (!group && compactRows) tighten();
        if (!group && firstOfRun === i && out.length && rowAt !== out.length - 1 && plainText(out.at(-1) ?? "").trim()) append("", -400000 - id);
        const ownRun = verbosity === "low" && !group ? runOf.get(i) : undefined;
        if (ownRun && followed(i) && !this.openRuns.has(headers.get(ownRun[0]!)!) && !ownRun.some(index => this.expandedTools.has(headers.get(index)!))) {
          const live = liveRuns.get(ownRun) ?? liveRows(ownRun, index => this.toolEntry(headers.get(index)!), Math.max(1, LIVE_RUN_ROWS - (followedBy.get(ownRun)?.length ?? 0)));
          liveRuns.set(ownRun, live);
          const hidden = live.hidden, times = live.times.get(i), state = this.rowState(entry), room = this.displayCols() - 3;
          if (hidden && i === ownRun[0]) {
            const summaryId = -300000 - id;
            this.runSummaries.set(summaryId, headers.get(ownRun[0]!)!);
            append(" " + detailsFace(showDetailsLabel(hidden === 1 ? tr("un'altra prima", "1 more before") : tr("altre {count} prima", "{count} more before", { count: hidden })), this.h.buttonPalette?.()), summaryId);
          }
          if (times) {
            const failed = state === "error", item = this.activityItem(entry), steps = live.terminals.get(i)?.flatMap(index => this.toolEntry(headers.get(index)!) ?? []);
            const name = steps ? this.terminalTitle(terminalOf(entry)) + "  " : commandTitle(item, room - 8) || label;
            const told = failed ? item.reason || tr("non riuscito", "failed") : steps ? terminalStep(steps)
              : state === "ok" && entry.output && call.name !== "resolve" && !modelCall && computer === null
                ? this.liveOutcomes.of(callId, inner, backgroundTaskId(entry.output) ? entry.output : publicOutput) : "";
            const free = Math.max(failed ? Math.floor(room / 2) : 0, room - terminalWidth(plainText(name)) - 8);
            const outcome = told && free >= 10 && !name.includes(told) ? fitLine(oneLine(plainText(told)), Math.min(free, Math.floor(room / 2))) : "";
            const trailing = (times > 1 ? muted(`×${times} `) : "") + (!outcome ? "" : muted("· ") + (failed ? errorFace(outcome, terminalWidth(outcome), this.h.buttonPalette?.()) : muted(outcome)));
            append(this.h.operationRow ? " " + this.h.operationRow(state, name, room, state === "ok", trailing) : fitLine(disclosureRow(name, room, false) + (trailing ? "  " + trailing : ""), room), id, undefined, state === "running");
            rowAt = out.length - 1;
          }
          i++;
          continue;
        }
        const lowRun = ownRun?.length === 1 && entry.state === "running" ? undefined : ownRun;
        const runKey = lowRun ? headers.get(lowRun[0]!)! : "";
        const runOpen = !lowRun || this.openRuns.has(runKey) || lowRun.some(index => this.expandedTools.has(headers.get(index)!));
        if (lowRun && i === lowRun[0]) {
          const summaryId = -300000 - id;
          this.runSummaries.set(summaryId, runKey);
          const items = this.activityItems(lowRun.map(index => headers.get(index)!));
          const text = (runOpen ? "▾ " : "▸ ") + activityHeadline(items, Math.max(1, this.displayCols() - 5 - gutter.length));
          append(muted(gutter + " ") + detailsFace(fitLine(text, Math.max(1, this.displayCols() - 3 - gutter.length)), this.h.buttonPalette?.()), summaryId);
          if (!runOpen && !group) { rowAt = out.length - 1; append("", summaryId); }
        }
        tool: {
        if (!runOpen) break tool;
        const card = this.cardRows(callId, entry, this.displayCols() - gutter.length);
        if (!card || expanded || !op) append(this.h.operationRow ? muted(gutter + " ") + this.h.operationRow(this.rowState(entry), label, Math.max(1, this.displayCols() - 3 - gutter.length), i < latestPrompt, computer && runOf.get(i)?.every(index => !this.expandedTools.has(headers.get(index)!)) ? muted("· " + fitLine(computer.split("\n")[0]!, Math.floor(this.displayCols() / 3))) : "")
          : position >= 0 ? this.striped(row(), position) : row(), id, undefined, op && this.rowState(entry) === "running");
        const run = runOf.get(i);
        if (card && !expanded) {
          for (const row of card) append(muted(gutter) + row, id);
        } else if (run && run.length > 1 && !run.some(index => this.expandedTools.has(headers.get(index)!))) {
          if (i === run.at(-1)) {
            const buttonId = -200000 - id;
            this.runButtons.set(buttonId, run.map(index => headers.get(index)!));
            append(muted(gutter + (op ? " └  " : "   ")) + detailsFace(showDetailsLabel(run.every(index => activityKind({ tool: this.toolEntry(headers.get(index)!)?.tool ?? "", input: this.toolEntry(headers.get(index)!)?.input ?? {}, state: "" }) === "computer")
              ? tr("{count} azioni", "{count} actions", { count: run.length }) : tr("{count} comandi", "{count} commands", { count: run.length })), this.h.buttonPalette?.()), buttonId);
            if (!group) append("", buttonId);
          }
        } else {
        const prefix = gutter + (op ? expanded ? " │  " : " └  " : "   │ ");
        const width = Math.max(1, this.displayCols() - prefix.length - 1);
        if (expanded && call.name === "resolve" && entry.state !== "error") {
          append(muted(prefix + (entry.state === "running"
            ? tr("in corso", "running") : tr("Strumenti pronti", "Tools ready"))), id);
        } else if (expanded) {
          const source = modelCall || computer !== null ? "" : typeof inner.input["command"] === "string" ? inner.input["command"]
            : typeof inner.input["code"] === "string" ? inner.input["code"] : toolArg(inner);
          if (source) for (const row of wrapText(plainText(source), width, true))
            append(muted(prefix) + (this.h.commandStyle?.(row) ?? row), id);
          const lines = plainText(publicOutput).replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
          const digits = String(lines.length).length;
          lines.forEach((line, number) => {
            const gutterNo = computer !== null ? "" : String(number + 1).padStart(digits) + " ";
            const rows = wrapText(line || " ", Math.max(1, width - gutterNo.length), true);
            rows.forEach((row, part) => {
              const lead = part ? " ".repeat(gutterNo.length) : gutterNo;
              if (entry.state === "error") { append(muted(prefix) + errorFace(lead + row, width, this.h.buttonPalette?.()), id); return; }
              const body = muted(lead) + (computer !== null ? row : this.h.commandStyle?.(row) ?? row);
              append(muted(prefix) + (this.h.rowStripe ? this.h.rowStripe(padLine(body, width), number) : body), id);
            });
          });
        }
        if (expanded) {
          append(muted(gutter + (op ? " └  " : "   ")) + detailsFace(hideDetailsLabel(), this.h.buttonPalette?.()), id);
          if (!group) append("", id);
        } else {
          const result = (entry.output || inner.name === "bash" && entry.state === "ok") && call.name !== "resolve"
            ? this.resultPreview(callId, publicOutput, width, entry.state === "error", computer === null && !modelCall ? { name: inner.name, input: inner.input, stopped: entry.state === "stopped" } : undefined) : { count: 0, headline: "" };
          const button = detailsFace(result.count > 2 ? moreLinesLabel(result.count - 1) : showDetailsLabel(), this.h.buttonPalette?.());
          const room = Math.max(0, width - terminalWidth(plainText(button)) - 3);
          const repeated = !!result.headline && entry.state === "ok" && label.includes(result.headline);
          const first = result.count && !repeated ? fitLine(result.headline, room) : "";
          const text = first ? (entry.state === "error" ? errorFace(first, terminalWidth(first), this.h.buttonPalette?.()) : muted(first)) + "  " : "";
          append(muted(prefix) + text + button, id);
        }
        }
        }
      } else if (liveHeaders.has(i)) {
      } else if (!covered.has(i) && !runGap.has(i) && (!group || !isBlankText(raw))) {
        const line = measured.shown(this.logIds[i]!, raw, i < latestPrompt, this.narrowed ? undefined : Math.max(1, this.displayCols() - gutter.length - 1));
        append(muted(gutter) + line, this.logIds[i]!, undefined, this.turnActive && RUNNING_ROW.test(raw));
      }
      if (group && i === group.end - 1 && !(verbosity === "low" && headerIndexes.filter(index => index >= group.start && index < group.end).length > 1)) append((flat ? "   " : "     ") + detailsFace(hideDetailsLabel(), this.h.buttonPalette?.()), this.logIds[group.start]!, this.logIds[group.end - 1]!);
      i++;
    }
    this.railInset = 0;
    this.renderedLogRevision = this.logRevision;
    this.dirtyFrom = Infinity;
    this.renderedLogCache = out;
    this.renderedEntries = entries;
    return this.renderedLogCache;
  }

  private touchLog(from = 0): void {
    this.dirtyFrom = Math.min(this.dirtyFrom, from);
    this.logRevision += 1;
  }

  cyclePermissionMode(): void { this.h.onCycleMode?.(); }
  draftActivity(): { pending: boolean; idleMs: number } {
    return { pending: this.active && !this.paused && !this.modal && !this.overlay && this.buffer.trim().length > 0, idleMs: Date.now() - this.lastEditAt };
  }

  pressShortcut(key: ShortcutKey, attempts = 50): void {
    setTimeout(() => {
      if (!this.overlay && !this.modal) this.dispatchKey(key.text, key, true);
      else if (this.active && attempts > 0) this.pressShortcut(key, attempts - 1);
    }, attempts === 50 ? 0 : 10);
  }

  private openPalette(): void {
    const session = this.workerVisible ? this.agentSessions!.session : undefined, { onSessionCommand } = this.h;
    if (session && !(session.chat && onSessionCommand)) return;
    if (session) {
      const state = this.viewedConversation;
      const folds: ConversationFolds = { expandFold: id => this.inConversation(state, () => this.expandFold(id)), expandAllFolds: () => this.inConversation(state, () => this.expandAllFolds()) };
      this.runLiveCommand(PALETTE_LINE, (command, signal) => onSessionCommand!(session, command, signal, folds));
    } else if (this.running || this.commandPending) this.runLiveCommand(PALETTE_LINE);
    else this.runLine(PALETTE_LINE);
  }

  pause(): void {
    stdout.write(this.nativeGraphics.clear().commands);
    if (this.paused) return;
    this.paused = true;
    this.tabProgress.clear();
    this.h.themeFollow?.stop();
    stdout.write(FOCUS_OFF);
    this.pointerShape.set(false);
    this.trackHover(false);
    this.textSelection.clear();
    this.inputGeneration++;
    this.clearPendingEscape();
    if (this.nativeScroll) {
      if (this.alternateScreen) { stdout.write(ALT_OFF); this.alternateScreen = false; }
      stdout.write(this.nativeOutput.release());
    }
    this.cancelCtrlC();
    if (this.welcomeTimer) { clearInterval(this.welcomeTimer); this.welcomeTimer = undefined; }
    if (this.dataListener) stdin.off("data", this.dataListener);
    if (this.spinnerTimer) { clearInterval(this.spinnerTimer); this.spinnerTimer = undefined; }
    if (this.scrollRenderTimer) { clearTimeout(this.scrollRenderTimer); this.scrollRenderTimer = undefined; }
    this.renderCoalescer.cancel();
    this.paintedRows = [];
    this.paintedCursor = "";
  }

  resume(): void {
    if (!this.active) return;
    this.paused = false;
    if (this.dataListener) { stdin.off("data",this.dataListener);stdin.on("data",this.dataListener); }
    if (typeof stdin.setRawMode === "function") stdin.setRawMode(true);
    this.inputActivatedAt = Date.now();
    stdout.write((this.nativeScroll ? NATIVE_SCROLL_MODE : mouseMode()) + FOCUS_ON);
    stdin.resume();
    this.h.themeFollow?.start();
    if (this.statusLabel !== null && !this.spinnerTimer) {
      this.spinnerTimer = setInterval(() => { this.frame += motionStep(); this.render(); }, STATUS_FRAME_MS);
    }
    this.render(true);
  }

  setKingdomVassals(data: ReadonlyArray<{ slug: string; lines: readonly string[] }> | null): void {
    if (!data || !data.length) {
      this.vassals = null;
      this.vassalOpen = false;
    } else {
      this.vassals = data.map((d) => ({ slug: d.slug, lines: d.lines }));
      if (this.vassalIdx >= this.vassals.length) this.vassalIdx = 0;
    }
    if (this.active && (this.vassalOpen || !data)) this.render();
  }

  setKingdomBoard(lines: readonly string[] | null): void {
    this.kingdomBoard = lines && lines.length ? lines.slice() : null;
    if (this.active && !this.vassalOpen) this.render();
  }

  hasKingdomBoard(): boolean {
    return this.kingdomBoard !== null;
  }

  requestQuit(): void { this.quit(); }

  private striped(text: string, index: number): string {
    return this.h.rowStripe ? this.h.rowStripe(padLine(text, this.displayCols() - 1), index) : text;
  }

  private contentColumns?: number;
  private sidebarScroll = 0;
  private sidebarMax = 0;
  private sidebarActive = false;
  readonly split = new SplitView();
  private cols(): number { return stdout.columns || 80; }
  private paneColumns?: number;
  private narrowed = false;
  private paneCols(): number { return (this.paneColumns ?? this.cols()) - this.railInset; }
  private displayCols(): number { return (this.contentColumns ?? limitedWidth(this.cols(), this.h.maxWidth?.())) - this.railInset; }
  conversationWidth(): number { return this.displayCols(); }
  quietDiscovery(): boolean { return this.h.verbosity?.() !== "high"; }
  private rows(): number { return stdout.rows || 24; }

  private queueResizeRender(): void {
    this.nativeOutput.invalidate();
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = undefined;
      this.render(true);
    }, RESIZE_SETTLE_MS);
  }


  private liveContent(): LiveLayout {
    if (this.overlay) {
      return {
        lines: this.overlay.lines, cursorRow: this.overlay.cursorRow, cursorCol: this.overlay.cursorCol,
        questionStart: 0, questionRows: 0, inputStart: 0, inputRows: 0, textWidth: 0, prefixCols: 0, rowStarts: [], rowLengths: [],
      };
    }
    if (this.vassalOpen && this.vassals && this.vassals.length) {
      const v = this.vassals[this.vassalIdx] ?? this.vassals[0]!;
      const style = this.h.statusStyle ?? ((s) => s);
      const maxLines = Math.max(3, this.rows() - 3);
      const tail = v.lines.slice(-maxLines);
      const header = `  ◆ collaboratore ${this.vassalIdx + 1}/${this.vassals.length} · ${v.slug} · Ctrl+G prossimo · Esc esci`;
      const lines = [style(header), ...(tail.length ? tail : [style(`  ${tr("In attesa di iniziare…", "Waiting to start…")}`)])];
      return { lines, cursorRow: 0, cursorCol: 1, questionStart: 0, questionRows: 0, inputStart: 0, inputRows: 0, textWidth: 0, prefixCols: 0, rowStarts: [], rowLengths: [] };
    }
    return this.layout();
  }

  private renderOutput(): void {
    if (!this.active || this.transcriptBatch || this.resizeTimer || (this.paused && !this.overlay)) return;
    if (this.renderCoalescer.defer(false, () => this.render())) return;
    this.render();
  }

  private readonly surfaceRows = new SurfaceRows();
  private reportedState = "idle:";
  private reportState(): void {
    if (!this.h.onState) return;
    const waiting = this.modal ? "permission prompt" : this.questions.count ? "input needed" : this.overlay || this.screen ? "dialog open" : undefined;
    const status = waiting ? "waiting" : this.running ? "busy" : "idle";
    const key = status + ":" + (waiting ?? "");
    if (key === this.reportedState) return;
    this.reportedState = key;
    this.h.onState({ status, ...(waiting ? { waitingFor: waiting } : {}) });
  }

  private render(force = false): void {
    this.reportState();
    if (!this.active || this.transcriptBatch || this.resizeTimer || (this.paused && !this.overlay)) return;
    this.inConversation(this.mainConversation, () => this.renderCoalescer.measure(() => readPass(() => this.renderFrame(force))));
    this.updateTitle();
    this.h.onRendered?.();
  }

  private recolorConversation(): void {
    const previous = this.conversationColors.current;
    const recolor = this.conversationColors.change(this.h.appearanceSpec?.());
    if (!recolor || !previous) return;
    this.conversationColors.repaint(this.log, this.logIds, previous, recolor);
    for (const fold of this.folds) fold.summary = recolor(fold.summary);
    this.touchLog();
  }

  private renderFrame(force: boolean): void {
    const appearance = this.h.appearanceKey?.();
    if (appearance !== this.appearanceKey) {
      this.appearanceKey = appearance;
      this.recolorConversation();
      this.conversationColumns = -1;
      this.nativeOutput.invalidate();
      force = true;
    }
    this.agentSessions?.sync();
    if (this.agentSessions && this.screen === this.agentSessions && this.agentSessions.activeId === "main") this.screen = null;
    if (this.scrollRenderTimer) {
      clearTimeout(this.scrollRenderTimer);
      this.scrollRenderTimer = undefined;
    }
    const removed=this.nativeGraphics.clear();if(removed.commands)stdout.write(removed.commands);
    if(removed.repaint){force=true;this.nativeOutput.invalidate();}this.frameImages=[];
    this.syncSessionComposer();
    for (const [id, queue] of this.workerQueues) if (!this.h.review?.sessions.get(id)?.live) {
      queue.dispose();
      this.workerQueues.delete(id);
    }
    for (const id of this.sessionDrafts.keys()) if (id !== "main" && !this.h.review?.sessions.get(id)?.live) this.sessionDrafts.delete(id);
    const H = this.rows();
    const W = this.cols();
    const split = this.nativeScroll || this.screenVisible || this.overlay || this.modal ? this.split.hide()
      : this.split.slot(this.viewedSession, W, H, id => !!this.h.review?.sessions.get(id)?.live);
    const sidebarWidth = !split && W >= 140 && H >= 20 && !this.nativeScroll && !this.screenVisible && !this.overlay && !this.modal
      ? Math.min(48, Math.floor(W * .28)) : 0;
    const sidebar = sidebarWidth ? this.h.taskSidebar?.(sidebarWidth - 3, Math.max(1, H - 1)) : null;
    const paneW = split ? split.columns : sidebar?.length ? W - sidebarWidth - 2 : W, chatW = limitedWidth(paneW, this.h.maxWidth?.());
    const narrow = !!split || !!sidebar?.length || !this.nativeScroll && chatW < paneW;
    this.paneColumns = paneW;
    this.contentColumns = chatW;
    if (narrow !== this.narrowed) { this.narrowed = narrow; this.touchLog(); }
    this.sidebarActive = !!split || !!sidebar?.length;
    this.conversation = this.showConversation(chatW);
    if (this.layoutColumns !== chatW) { this.layoutColumns = chatW; this.touchLog(); }
    this.trackHover((this.scrollOffset > 0 || this.linkButtons.length > 0) && !this.overlay && !this.modal && !this.queueEditor && !this.screenVisible && !this.questions.focused);
    if (W !== this.paintedColumns && this.expandedTools.size) this.touchLog();
    const alternate = !this.nativeScroll || this.screenVisible || this.workerVisible || this.overlay !== null || !!this.modal?.options?.panelTitle || this.vassalOpen || this.scrollOffset > 0;
    if (alternate !== this.alternateScreen) {
      stdout.write(alternate ? ALT_ON + VIEWPORT_RESET + "\x1b[0m\x1b[2J\x1b[H" + mouseMode() : ALT_OFF + NATIVE_SCROLL_MODE);
      this.alternateScreen = alternate;
      this.paintedRows = [];
      this.paintedCursor = "";
      force = true;
    }
    if (this.screenVisible) {
      this.trackHover(!!this.screen?.pointer);
      const warnings = (this.h.warningLines?.() ?? []).slice(0, Math.max(0, H - 3));
      const bodyHeight = H - warnings.length;
      const content = this.screen!.render(W, bodyHeight);
      this.frameImages=this.screen!.graphics?.()??[];
      const rows = Array.from({ length: H }, (_, i) => fitLine(
        (i < bodyHeight ? content[i] : warnings[i - bodyHeight]) ?? "", Math.max(1, W - 1)));
      this.paint(rows, W, H, 1, 1, force, true);
      return;
    }
    if (this.conversationRenderer && this.conversationColumns !== chatW && (!this.nativeScroll || !alternate)) {
      const foldKey = (fold: {start:number;end:number;key?:string}): string => fold.key ?? [...new Set(this.toolRegions.filter(region =>
        region.start >= (this.logIds[fold.start] ?? Infinity) && region.end <= (this.logIds[fold.end - 1] ?? -1)).map(region => region.callId))].join("\0");
      const expanded = new Set(this.folds.filter(fold => fold.expanded).map(foldKey).filter(Boolean));
      const text = this.conversationRenderer(chatW);
      const reset = this.resetConversationLog();
      for (const line of text.replace(/\n+$/, "").split("\n")) {
        this.log.push(markSecretPlaceholders(line));
        this.logIds.push(++this.logSeq);
      }
      this.applyReplayToolRegions();
      for (const fold of this.folds) if (expanded.has(foldKey(fold))) fold.expanded = true;
      this.conversationColumns = chatW;
      if (this.nativeScroll) stdout.write(reset);
      force = true;
    }
    const lay = this.liveContent();
    this.lastLayout = lay;
    if (this.modal?.options?.panelTitle) {
      const inputRows = lay.lines.slice(lay.inputStart, lay.inputStart + lay.inputRows).map(line => {
        if (!this.modal!.options?.secret || !this.buffer) return line;
        const text = plainText(line).trimEnd();
        const prefix = text.slice(0, lay.prefixCols);
        const masked = prefix + "•".repeat(Math.max(0, terminalWidth(text.slice(lay.prefixCols))));
        return this.h.composerStyle?.(masked) ?? masked;
      });
      const panel = renderInputPanel({ title: this.modal.options.panelTitle, label: this.modal.label,
        error: this.modal.error, length: this.buffer.trim().length, maxLength: this.modal.options.maxLength,
        hint: this.modal.options.hint, padded: this.modal.options.placeholder !== undefined, inputStyle: this.h.composerStyle,
        columns: W, rows: H, input: inputRows,
        cursorRow: lay.cursorRow - lay.inputStart, cursorCol: lay.cursorCol, style: this.h.queueStyle });
      this.trackHover(false);
      this.linkButtons = [];
      this.transcriptRows.clear();
      this.paint(panel.lines, W, H, panel.cursorRow, panel.cursorCol, force);
      return;
    }
    if (this.overlay && lay.lines.length >= H - 1) {
      const frame = Array.from({ length: H }, (_, i) => fitLine(lay.lines[i] ?? "", W - 1));
      this.paint(frame, W, H, Math.min(H, lay.cursorRow + 1), lay.cursorCol, force, true);
      return;
    }
    if (this.nativeScroll && !alternate) {
      this.renderedLog();
      const output = this.nativeOutput.render(this.commandActionEntries(), lay, W, H, false,
        this.h.startupLines?.() ?? this.h.headerLines?.() ?? [], chunk => { stdout.write(chunk); }, this.h.surfaceStyle);
      if (output) stdout.write(output);
      this.lastPaintAt = Date.now();
      this.trimLog();
      return;
    }
    const inputGap = !this.overlay && !this.modal && H >= 8 ? 1 : 0;
    const liveH = Math.min(lay.lines.length, H - 1 - inputGap);
    const banner = this.sidebarActive ? [] : this.h.headerLines?.() ?? [];
    const requestedHeader = [...this.sessionTabRows(W), ...banner, ...this.headerGap(banner.length)];
    const headerH = Math.min(requestedHeader.length, Math.max(0, H - liveH - inputGap - 1));
    const header = requestedHeader.slice(0, headerH);
    const chatRows = Math.max(1, H - liveH - headerH - inputGap);

    this.settleAtBottom();
    this.renderedLog();
    const reading=this.backgroundReadingRows(chatW), styled=!this.h.operationRow;
    const preparing=[...reading,...this.waitingOutputCard(chatW),...preparationCard(this.generationProgress,chatW,this.liveFileView(chatRows))].map((text,index)=>({id:-100000-index,text:(index<reading.length&&!styled)||(index>=reading.length&&!this.awaitingFirstOutput)?text:(this.h.statusStyle??((text:string)=>text))(text),...(index<reading.length&&RUNNING_ROW.test(text)?{running:true}:{})}));
    if (!this.textSelection.active) this.motionFrame = this.frame;
    this.animateView();
    const commandEntries = this.withChapters(this.commandActionEntries(chatW), chatW);
    const streaming = this.tailInChapter(commandEntries, this.streamingEntries(), chatW);
    const base = narrow ? this.wrapForSidebar(commandEntries, chatW - 1) : commandEntries;
    const streamed = narrow ? this.wrapEntries(streaming, chatW - 1) : streaming.map(entry => ({ ...entry, text: fitLine(entry.text, chatW - 1) }));
    const pending = this.tailInChapter(streaming.length ? streaming : commandEntries, preparing, chatW);
    const prepared = narrow ? this.wrapEntries(pending, chatW - 1) : pending;
    const displayEntries = streamed.length || prepared.length ? [...base, ...streamed, ...prepared] : base;
    this.selectable = displayEntries;
    const view = this.promptViewport.view(displayEntries, chatRows, this.scrollOffset, this.scrollAnchor, this.expandedPrompt !== undefined && this.expandedPrompt === this.promptTarget?.id);
    this.scrollAnchor = undefined;
    const maxOffset = view.maxOffset;
    this.maxScrollOffset = maxOffset;
    this.scrollOffset = view.offset;
    this.promptTarget = view.promptId === undefined ? undefined : { id: view.promptId, offset: view.promptOffset };
    if (this.scrollOffset === 0) this.newActivityCount = 0;
    const followed = this.scrollOffset === 0 ? openChapter(this.chapters) : undefined;
    const shown = followed ? pinChapter(view.entries, followed, view.pinnedRows) : view.entries;
    const visible = shown.map((entry, row) => entry ? this.movingRow(entry, row, chatRows, chatW) : "");
    const welcome = !this.log.length && !(this.workerVisible ? this.agentSessions!.session.running : this.running) && !this.overlay && !this.modal && !this.queueEditor && (!this.workerVisible || this.viewingChat) && !this.vassalOpen && this.scrollOffset === 0
      ? this.h.welcomeLines?.(chatW, chatRows, this.welcomeFrame, this.viewingChat) : null;
    if (welcome && !this.welcomeTimer) {
      this.welcomeTimer = setInterval(() => {
        if (this.paused || this.screenVisible || this.workerVisible && !this.viewingChat) {
          clearInterval(this.welcomeTimer); this.welcomeTimer = undefined; return;
        }
        this.welcomeFrame += motionStep();
        this.render(!reducedMotion() && this.welcomeFrame % 10 === 0);
      }, 100);
      this.welcomeTimer.unref();
    } else if (!welcome && this.welcomeTimer) {
      clearInterval(this.welcomeTimer);
      this.welcomeTimer = undefined;
    }

    this.transcriptRows.clear();
    const frameRows = Array.from({ length: H }, () => "");
    for (let i = 0; i < headerH; i += 1) frameRows[i] = clipVisible(header[i] ?? "", W);
    for (let i = 0; i < chatRows; i += 1) {
      let line = (welcome ?? visible)[i] ?? "";
      const entry = shown[i];
      if (!welcome && entry) this.transcriptRows.set(headerH + i + 1, entry);
      if (!welcome && i === 0 && this.scrollOffset > 0 && this.scrollOffset < maxOffset) line = scrollHint(line, "↑ altro sopra", chatW);
      if (!welcome && view.promptId !== undefined && i < view.pinnedRows)
        line = `\x1b]8;;talos-prompt:${view.promptId}\x1b\\${line}\x1b]8;;\x1b\\`;
      else if (!welcome && entry) line = linkDetailsButtons(line, this.h.buttonPalette?.());
      frameRows[headerH + i] = clipVisible(line, chatW);
    }
    this.liveStartRow = headerH + chatRows + inputGap + 1;
    for (let i = 0; i < liveH; i += 1) {
      frameRows[headerH + chatRows + inputGap + i] = clipVisible(lay.lines[i] ?? "", paneW);
    }

    const cursorRow = Math.max(1, Math.min(H, this.liveStartRow + Math.min(lay.cursorRow, Math.max(0, liveH - 1))));
    const cursorCol = Math.max(1, Math.min(W, lay.cursorCol));
    if (sidebar?.length) this.composeSidebar(frameRows, sidebar, paneW, W, H, headerH);
    const paneRows = split ? this.split.compose(frameRows, this.companionRows(split, H - headerH), { width: W, top: headerH, columns: paneW, rule: this.h.taskSidebarRule?.() || "\x1b[90m" }) : frameRows;
    const buttons = renderLinkButtons(paneRows, this.linkPointer, this.h.buttonPalette?.());
    this.linkButtons = this.overlay || this.modal ? [] : buttons.links;
    this.trackHover((this.scrollOffset > 0 || this.linkButtons.length > 0) && !this.overlay && !this.modal && !this.queueEditor && !this.questions.focused);
    this.paint(buttons.rows, W, H, cursorRow, cursorCol, force, this.overlay !== null);
  }

  private animateView(): void {
    const moving = (): boolean => this.active && !this.paused && !this.spinnerTimer && this.workerVisible && !!this.agentSessions?.session.running;
    if (this.viewTimer || !moving()) return;
    this.viewTimer = setInterval(() => {
      if (!moving()) { clearInterval(this.viewTimer); this.viewTimer = undefined; return; }
      this.frame += motionStep();
      this.render();
    }, STATUS_FRAME_MS);
    this.viewTimer.unref();
  }

  private companionRows({ id, columns }: SplitSlot, height: number): readonly string[] {
    const session = this.h.review!.sessions.get(id)!;
    const state = id === "main" ? this.mainConversation : this.sessionViews!.show(session, columns);
    return this.inConversation(state, () => {
      if (this.layoutColumns !== columns) { this.layoutColumns = columns; this.touchLog(); }
      this.settleAtBottom();
      this.renderedLog();
      const entries = this.withChapters(this.entriesWithLiveRows(columns), columns);
      const tail = this.wrapEntries(this.tailInChapter(entries, this.streamingEntries(), columns), columns - 1);
      const rows = this.split.window(this.wrapForSidebar(entries, columns - 1), tail, height - 2);
      return [this.split.header(session, columns, this.h.queueStyle?.palette?.() ?? DEFAULT_PANEL_PALETTE), "", ...rows.map((entry, row) => this.movingRow(entry, row, height - 2, columns))];
    });
  }

  private composeSidebar(frameRows: string[], sidebar: readonly string[], chatW: number, W: number, H: number, headerH: number): void {
    const bodyHeight = Math.max(0, H - headerH - 1);
    this.sidebarMax = Math.max(0, sidebar.length - bodyHeight);
    this.sidebarScroll = Math.min(this.sidebarScroll, this.sidebarMax);
    for (let i = headerH; i < H; i++) {
      const left = fitLine(frameRows[i] ?? "", chatW - 1);
      const right = i === headerH ? sidebar[0] ?? "" : sidebar[this.sidebarScroll + i - headerH] ?? "";
      const fillBg = this.h.taskSidebarFill?.(), rule = this.h.taskSidebarRule?.() || "\x1b[90m";
      const cell = this.h.taskSidebarBleed?.() ? right || sidebar[sidebar.length - 1]! : fillBg ? fillBg + " " + right.replace(/\x1b\[0m/g, "\x1b[0m" + fillBg) + " ".repeat(Math.max(0, W - chatW - 3 - terminalWidth(right))) + "\x1b[0m" : " " + right;
      frameRows[i] = left + " ".repeat(Math.max(0, chatW - terminalWidth(left))) + "\x1b[0m\x1b]8;;\x1b\\\x1b[" + (chatW + 1) + "G" + rule + "│\x1b[0m" + cell;
    }
  }

  private get tabsShown(): boolean {
    return !!this.agentSessions && (this.agentSessions.available || !!this.h.onChatKey) && (!this.nativeScroll || this.alternateScreen) && this.rows() >= 10;
  }

  private sessionTabRows(width: number): string[] {
    if (!this.tabsShown || this.overlay || this.modal || this.screenVisible) return [];
    const row = sessionTabsRow(this.agentSessions!.sessions(), this.viewedSession, Math.max(1, width - 1),
      { palette: this.h.queueStyle?.palette?.() ?? DEFAULT_PANEL_PALETTE, newTab: !!this.h.onChatKey });
    return row ? [row, ""] : [];
  }

  private openSessionTab(id: string): void {
    const session = this.agentSessions?.sessions().find(item => item.id === id);
    if (!session) return;
    if (this.h.onChatLink && (id === "main" || session.chat)) { this.h.onChatLink(chatOpenHref(id)); return; }
    this.viewAgent(id);
  }

  private get viewingChat(): boolean {
    return this.workerVisible && !!this.agentSessions?.session.chat;
  }

  get viewedSession(): string {
    return this.workerVisible ? this.agentSessions?.activeId ?? "main" : "main";
  }

  private paint(frameRows: readonly string[], W: number, H: number, cursorRow: number, cursorCol: number, force: boolean, hideCursor = false): void {
    const lay=this.lastLayout;
    if(!this.screenVisible&&!this.overlay&&!this.modal&&lay?.abovePromptRows)this.frameImages=(this.h.abovePrompt?.graphics?.()??[]).map(frame=>({...frame,y:frame.y+this.liveStartRow-1+(lay.abovePromptStart??0),clipTop:(frame.clipTop??0)+this.liveStartRow-1+(lay.abovePromptStart??0),clipBottom:(frame.clipBottom??lay.abovePromptRows!)+this.liveStartRow-1+(lay.abovePromptStart??0)}));
    const underlay = !this.screenVisible && !this.overlay && !this.modal ? this.h.modSites?.underlay?.(Math.max(1, W - 1), H, this.running) : undefined;
    if (underlay) frameRows = frameRows.map((line, row) => composeUnderlay(line, underlay[row]));
    if (this.h.surfaceStyle) frameRows = this.surfaceRows.paint(frameRows, Math.max(1, W - 1), this.h.surfaceStyle);
    if (this.textSelection.active) {
      if (W !== this.paintedColumns || H !== this.paintedHeight
        || !this.textSelection.dragging && !this.textSelection.matches(frameRows)) this.textSelection.clear();
      else frameRows = [...this.textSelection.render(this.textSelection.dragging ? undefined : frameRows)];
    }
    const pointed = this.overlay || this.modal || this.screenVisible ? undefined : linkUnder(this.linkButtons, this.linkPointer);
    this.pointerShape.set(pointed !== undefined);
    const notice = this.copyNotice ?? hoverAddress(pointed?.href), noticeRow = !this.copyNotice && pointed?.row === 1 ? 1 : 0;
    if (notice && !this.overlay && !this.screenVisible && frameRows.length > noticeRow) {
      const label = fitLine(" " + notice + " ", Math.max(1, W - 2));
      const width = terminalWidth(label);
      const left = Math.max(0, W - width - 2);
      const existing = fitLine(frameRows[noticeRow] ?? "", left);
      const badge = this.h.queueStyle?.selected(label) ?? "\x1b[48;2;255;255;255m\x1b[38;2;13;20;28m" + label + "\x1b[0m";
      frameRows = [...frameRows];
      (frameRows as string[])[noticeRow] = existing + " ".repeat(Math.max(0, left - terminalWidth(existing))) + badge + (this.h.surfaceStyle?.(" ") ?? "");
    }
    const dimensionsChanged = W !== this.paintedColumns || H !== this.paintedHeight;
    const full = force || dimensionsChanged || this.paintedRows.length !== frameRows.length;
    const changed = changedFrameRows(this.paintedRows, frameRows, full);
    const cursor = `${cursorRow}:${cursorCol}:${hideCursor}`;
    if (!changed.length && cursor === this.paintedCursor) {stdout.write(this.nativeGraphics.draw(this.frameImages,W,H));return;}

    let out = (full ? SYNC_OFF : "") + SYNC_ON + "\x1b[?25l" + VIEWPORT_RESET + "\x1b[?7l" + LINE_END;
    if (full) out += "\x1b[2J\x1b[H";
    for (const index of changed) {
      const row = frameRows[index] ?? "";
      out += `\x1b[${index + 1};1H\x1b[2K` + row + LINE_END + (this.h.surfaceStyle ? rowEdge(row, W) : "");
    }
    out += `\x1b[${cursorRow};${cursorCol}H` + (hideCursor ? "\x1b[?25l" : cursorStyle(this.vimMode) + "\x1b[?25h");
    out += "\x1b[?7h" + SYNC_OFF;
    stdout.write(out+this.nativeGraphics.draw(this.frameImages,W,H));
    this.paintedRows = frameRows;
    this.paintedColumns = W;
    this.paintedHeight = H;
    this.paintedCursor = cursor;
    this.lastPaintAt = Date.now();
  }

  private jumpToBottom(): void {
    this.scrollAnchor = undefined;
    this.scrollOffset = 0;
    this.newActivityCount = 0;
    this.pendingArrows = [];
    this.arrowScrollUntil = 0;
    this.selectionEntry = undefined;
    if (this.arrowTimer) { clearTimeout(this.arrowTimer); this.arrowTimer = undefined; }
    this.textSelection.clear();
    this.render();
  }

  private jumpToRequest(direction: -1 | 1): void {
    const target = this.promptViewport.neighbour(direction, this.scrollOffset, this.maxScrollOffset);
    if (!target ? direction > 0 : target.offset === 0) return this.jumpToBottom();
    if (!target) return;
    this.scrollOffset = target.offset;
    this.scrollAnchor = target.entry;
    this.textSelection.clear();
    this.selectionEntry = undefined;
    this.render();
  }

  private scrollBy(delta: number): void {
    this.inConversation(this.viewedConversation, () => this.scrollConversation(delta));
  }

  private scrollConversation(delta: number): void {
    const next = Math.max(0, this.scrollOffset + delta);
    if (next === this.scrollOffset) return;
    this.scrollOffset = next;
    if (next === 0) this.newActivityCount = 0;
    this.queueScrollRender();
  }

  private sessionsChanged(): void {
    const watching = this.workerVisible || this.split.shown || this.screen === this.agentSessions || this.screenVisible;
    this.queueScrollRender(watching ? SCROLL_FRAME_MS : BACKGROUND_FRAME_MS);
  }

  private queueScrollRender(frameMs = SCROLL_FRAME_MS): void {
    if (!this.active || this.transcriptBatch) return;
    const now = Date.now();
    const delay = Math.max(0, frameMs - (now - Math.max(this.lastPaintAt, this.lastScrollRenderAt)));
    if (this.scrollRenderTimer) {
      if (now + delay >= this.scrollRenderDue) return;
      clearTimeout(this.scrollRenderTimer);
    }
    this.scrollRenderDue = now + delay;
    this.scrollRenderTimer = setTimeout(() => {
      this.scrollRenderTimer = undefined;
      this.lastScrollRenderAt = Date.now();
      this.render();
    }, delay);
  }

  private layout(): LiveLayout {
    const cols = this.displayCols();
    const lines: string[] = [];
    const worker = this.workerVisible ? this.agentSessions!.session : undefined;
    const statusHidden = !worker && this.compactionStartedAt === null && this.scrollOffset > 0;
    const hasRunningStatus = worker ? worker.running : this.compactionStartedAt !== null || this.statusLabel !== null && !statusHidden;
    let statusGapRow = -1;
    if (worker) {
      const style = this.h.statusStyle ?? ((s: string) => s);
      if(this.workerThinkingOwner!==worker.id){this.workerThinkingRotation.observe(false);this.workerThinkingOwner=worker.id;}
      this.workerThinkingRotation.observe(!worker.compacting&&isThinking(worker.generation,worker.activity));
      if (worker.chat && worker.running && !worker.compacting) lines.push("", this.statusLine(worker));
      else {
        const activity=this.workerThinkingRotation.label(worker.activity);
        if (!worker.chat || worker.compacting) lines.push(fitLine(style(`  ${worker.actor} · ${worker.compacting ? tr("Compattazione in corso", "Compacting") : activity}`), cols - 1));
        const generated = generationTokenLabel(worker.generation, cols < 100);
        if(generated)lines.push(fitLine(style("  " + generated), cols - 1));
      }
      if (worker.notice) lines.push(fitLine(style("  " + worker.notice), cols - 1));
      if (worker.compacting) lines.push(...renderCompactionStatus({ frame: this.frame,
        elapsedSeconds: (Date.now() - (worker.compactingAt ?? Date.now())) / 1000, columns: cols, style: this.h.statusStyle, reason: worker.compactingReason, glow: this.h.statusGlow }));
    }
    if (!worker) {
    if (this.compactionStartedAt !== null) {
      lines.push("");
      lines.push(...renderCompactionStatus({
        frame: this.frame,
        elapsedSeconds: (Date.now() - this.compactionStartedAt) / 1000,
        columns: cols,
        style: this.h.statusStyle,
        reason: this.compactionReason,
        glow: this.h.statusGlow,
      }));
    } else if (this.statusLabel !== null && !this.sessionLimitNotice && !statusHidden) {
      if(this.nativeScroll&&!this.alternateScreen)lines.push(...this.backgroundReadingRows(cols),...this.waitingOutputCard(cols),...preparationCard(this.generationProgress,cols),...this.streamingPreviewRows(cols));
      lines.push(this.statusLine());
      const tip = this.startedAt > 0 && this.rows() >= 20 ? waitingTip(Date.now() - this.startedAt, (slot, candidates) => this.h.modSites?.tip?.(slot, candidates)) : null;
      if (tip) {
        const style = this.h.statusStyle ?? ((s: string) => s);
        lines.push(...renderWaitingTip(tip, cols, style, this.h.queueStyle?.heading));
      }
    }
    statusGapRow = hasRunningStatus ? lines.length : -1;
    if (hasRunningStatus) lines.push("");
    if (this.statusLabel === null && this.roomStatus?.state === "failed") {
      lines.push(...runtimeFailureCard(this.roomStatus.label, cols, {
        compact: this.rows() < 16, allowResume: !this.running && !this.commandPending && !this.buffer.trim(),
        heading: this.h.errorStyle ?? this.h.queueStyle?.heading, muted: this.h.queueStyle?.muted,
      }));
    }
    }
    if (!worker && this.kingdomBoard && this.statusLabel === null) lines.push(fitLine(this.kingdomBoard[0] ?? "", cols - 1));
    if (!this.modal && !this.queueEditor && !this.questions.focused && (this.agentSessions?.focused || !this.tabsShown)) {
      lines.push(...(this.agentSessions?.preview(cols, Math.min(5, Math.max(2, this.rows() - 12)), this.backgroundShells().length
        ? withKeys(tr("← sessioni · Alt+A seleziona", "← sessions · Alt+A select")) : undefined) ?? []));
    }
    const footerLines = worker ? this.h.sessionFooter?.(worker, cols) ?? [] : this.h.footerLines();
    for (const f of footerLines) lines.push(f);
    if (hasRunningStatus && footerLines.length) lines.push("");
    if (!this.modal && !this.queueEditor) lines.push(...queuePreview(this.composerQueue, cols, this.h.queueStyle, worker ? !worker.running : !this.running, Math.max(3, this.rows() - lines.length - 8)));

    let statusGapPending = statusGapRow >= 0 && lines.length === statusGapRow + 1;
    if (statusGapPending) lines.pop();
    const restoreStatusGap = (): void => { if (statusGapPending) { lines.push(""); statusGapPending = false; } };
    const above=!this.modal&&!this.overlay&&!this.queueEditor&&!this.questions.focused?this.h.abovePrompt?.frame(cols,Math.max(0,Math.min(Math.floor(this.rows()/2)-6,this.rows()-lines.length-8)),this.abovePromptFocused,worker?!!worker.running:this.running,worker?{agentId:worker.id}:{})??[]:[];
    if(above.length)restoreStatusGap();
    const abovePromptStart=lines.length;
    lines.push(...above);const abovePromptRows=above.length;
    if(above.length)lines.push("");else this.abovePromptFocused=false;
    const questions = !this.modal && !this.queueEditor
      ? this.questions.render(cols, Math.max(5, this.rows() - lines.length - 6), this.h.queueStyle)
      : { lines: [], cursorRow: 0, cursorCol: 1 };
    if (questions.lines.length) restoreStatusGap();
    const questionStart = lines.length;
    lines.push(...questions.lines);

    this.slashRows.clear();
    const suggestions = this.slashChoices();
    if (suggestions.length) {
      restoreStatusGap();
      const cap = Math.max(1, Math.min(7, Math.floor(this.rows() / 3)));
      this.slashIndex = Math.min(this.slashIndex, suggestions.length - 1);
      const named = suggestions.map(choice => "replace" in choice ? choice : { ...choice, name: "/" + choice.name });
      for (const row of suggestionRows(named, this.slashIndex, cols, cap)) {
        this.slashRows.set(lines.length, row.index);
        const style = row.active ? this.h.queueStyle?.selected : this.h.queueStyle?.muted;
        lines.push(" " + (style?.(row.text + " ".repeat(Math.max(0, cols - 3 - terminalWidth(row.text)))) ?? row.text));
      }
    }
    const box = this.h.boxStyle ?? ((s) => s);
    if (this.modal || this.queueEditor) restoreStatusGap();
    if (this.modal) {
      const style = this.h.statusStyle ?? ((s) => s);
      lines.push(...wrapText(this.modal.label, Math.max(2, cols - 3), true).map(line => style(`  ${line}`)));
    } else if (this.queueEditor) {
      const label = tr("  Modifica in coda · Invio salva · Ctrl+Enter invia subito · Esc annulla", "  Edit queued message · Enter save · Ctrl+Enter send now · Esc cancel");
      lines.push(fitLine(this.h.queueStyle?.heading(label) ?? label, cols - 1));
    }
    const prompt = this.h.promptText(this.modal || this.queueEditor ? "" : this.buffer);
    const pcols = terminalWidth(prompt);
    const cell = Math.max(8, cols - 3);
    const badge = !this.modal ? (this.h.composerBadge?.() ?? "") : "";
    const badgeSuffix = badge ? box(" │ ") + badge : "";
    const badgeCols = terminalWidth(badgeSuffix);
    const tw = Math.max(4, cell - pcols - badgeCols);
    if (!this.modal) {
      const badges = this.h.imageBadges?.(this.buffer) ?? [];
      if (badges.length) lines.push(fitLine(badges.join(" ").replace(/\n/g, " "), cols - 1));
    }
    let backToBottom: LiveLayout["backToBottom"];
    if (this.scrollOffset > 0 && !this.modal && !this.queueEditor && !this.questions.focused) {
      const unread = this.newActivityCount;
      const text = unread ? (cols < 48 ? withKeys(`${unread} · Ctrl+End ↓`) : withKeys(tr("{count} nuovi messaggi · Ctrl+End ↓", "{count} new messages · Ctrl+End ↓", { count: unread })))
        : tr("↓ Torna in fondo · Esc", "↓ Back to bottom · Esc");
      const label = fitLine(text, Math.max(1, cols - 6));
      const width = terminalWidth(label) + 2;
      const left = Math.max(1, Math.floor((cols - 1 - width) / 2));
      const content = " " + label + " ";
      backToBottom = { row: lines.length, start: left + 1, end: left + width };
      const button = this.backHovered
        ? (this.h.queueStyle?.selected(content) ?? "\x1b[48;2;255;255;255m\x1b[38;2;13;20;28m" + content + "\x1b[0m")
        : (this.h.composerStyle?.(content) ?? "\x1b[48;2;40;42;54m\x1b[38;2;232;235;239m" + content + "\x1b[0m");
      lines.push(" ".repeat(left) + button);
    }
    const { rows, crow, ccol, starts } = wrapInput(this.buffer, this.cursor, tw);
    const inputCap = Math.max(1, Math.min(3, Math.floor(this.rows() / 4)));
    const rowOffset = Math.max(0, Math.min(crow - Math.floor(inputCap / 2), rows.length - inputCap));
    const visibleRows = rows.slice(rowOffset, rowOffset + inputCap);
    const padding = (!worker || worker.chat) && !this.modal && !this.queueEditor && this.rows() >= 16 && this.h.composerPadding?.();
    const blank = this.h.composerStyle?.(" ".repeat(cell)) ?? " ".repeat(cell);
    const working = worker ? !!worker.running : this.running;
    const edge = (row: number): string => this.modal ? " " : this.h.composerEdge?.(row, this.frame, working) ?? " ";
    const firstInputEdge = padding ? 1 : 0;
    if (padding) lines.push(edge(0) + blank);
    const inputStart = lines.length;
    const selected = isVisual(this.vimMode) && this.editsMessage && !this.queueEditor && this.buffer ? visualSpan(this.vim!, this.buffer, this.cursor) : undefined;
    const highlight = selected ? (row: string, start: number) => highlightVisual(row, start, selected) : createAttachmentHighlighter(this.buffer, this.modal ? undefined : this.h.attachmentStyle);
    visibleRows.forEach((row, k) => {
      const pre = k === 0 && rowOffset === 0 ? prompt : " ".repeat(pcols);
      const suggestion = this.modal ? null : this.visiblePromptSuggestion();
      const placeholder = suggestion ? `\x1b[2m${suggestion}  [Tab]\x1b[22m`
        : !this.buffer && this.modal?.options?.placeholder ? `\x1b[2m${this.modal.options.placeholder}\x1b[22m`
        : !this.buffer && !this.modal && !this.queueEditor ? (this.voiceCapture.active ? this.voiceCapture.placeholder(this.voiceCaptureKey, this.voiceCaptureInserts) : this.h.placeholder?.()) : undefined;
      const highlighted = placeholder ? fitLine(placeholder, tw) : this.modal?.options?.secret
        ? "•".repeat(terminalWidth(row)) : highlight(row, starts[rowOffset + k]!);
      const content = pre + padEnd(highlighted, tw) + (k === 0 ? badgeSuffix : " ".repeat(badgeCols));
      lines.push((this.voiceCapture.active && !this.modal ? this.voiceCapture.edge() : edge(firstInputEdge + k)) + (this.h.composerStyle?.(content) ?? content));
    });
    if (padding) lines.push(edge(firstInputEdge + visibleRows.length) + blank);

    if (this.roomStatus?.state === "done") {
      const notice = `  ${this.roomStatus.label}`;
      lines.push(fitLine(this.h.statusStyle?.(notice) ?? notice, cols - 1));
    }

    if (this.sessionLimitNotice && this.sessionLimitNotice.model !== this.h.currentModel?.()) this.sessionLimitNotice = null;

    if (!this.modal) {
      for (const naming of this.namingNotice.lines()) {
        lines.push(fitLine("  " + (this.h.statusStyle?.(naming) ?? naming), cols - 1));
      }
      for (const row of (worker ? this.h.sessionBelowInput?.(worker, cols) ?? [] : this.h.belowInputLines?.() ?? [])) lines.push(fitLine(row, cols - 1));
    }
    if (!this.modal && !this.queueEditor && !worker) {
      const activity = !this.sidebarActive || this.split.shown ? this.h.activityButton?.() : null;
      if (activity && !lines.some(row => row.includes("talos-tasks:open")))
        lines.push("  \x1b]8;;talos-tasks:open\x1b\\[ " + activity + " ]\x1b]8;;\x1b\\" + withKeys(" · Ctrl+G"));
      const button = (target: string, label: string) => "\x1b]8;;" + target + "\x1b\\[ " + label + " ]\x1b]8;;\x1b\\";
      const tasks = this.backgroundShells();
      if (tasks.length) {
        const label = tasks.length === 1 ? tr("1 shell", "1 shell") : tr("{count} shell", "{count} shells", { count: tasks.length });
        const muted = this.h.queueStyle?.muted ?? ((text: string) => text);
        const agents = this.agentSessions?.available ? muted(" · ") + button("talos-agents:open", tr("← agenti", "← agents")) : "";
        lines.push(fitLine("  " + button("talos-process:", label) + agents + muted(" · " + withKeys(this.buffer ? tr("Alt+B gestisci", "Alt+B manage") : tr("↓ gestisci · Alt+B", "↓ manage · Alt+B"))), cols - 1));
      }
    }
    if (backToBottom) {
      const muted = this.h.queueStyle?.muted ?? ((text: string) => text);
      const strong = this.h.queueStyle?.text ?? ((text: string) => "\x1b[1m" + text + "\x1b[22m");
      const prefix = cols >= 100 ? tr("  Messaggi precedenti disponibili.  ", "  Earlier messages available.  ") : "  ";
      const keys = this.buffer.trim() ? tr("esc", "esc") : tr("invio/esc", "enter/esc");
      lines.push(fitLine(muted(prefix) + strong(keys) + muted(tr(" ultimi messaggi", " latest messages") + tr(" · Alt+↑↓ tue richieste", " · Alt+↑↓ your requests")), cols - 1));
    } else if ((this.running || worker?.running) && !this.modal && !this.queueEditor && !this.slashChoices().length) {
      const muted = this.h.queueStyle?.muted ?? ((text: string) => text), strong = this.h.queueStyle?.text ?? muted;
      const label = tr("  Tab mette in coda · Ctrl+Enter invia subito", "  Tab to queue message · Ctrl+Enter to send now")
        + (cols < 100 ? " · " + tr("Esc interrompe", "Esc to stop") : "");
      lines.push(fitLine(label.split(/(Tab|Ctrl\+Enter|Esc)/).map((part, index) => index % 2 ? strong(part) : muted(part)).join(""), cols - 1));
    }
    for (const row of this.h.warningLines?.() ?? []) lines.push(fitLine(row, cols - 1));

    const action = this.ctrlCConfirmation?.action;
    const warning = action === "stop" ? tr("fermare il lavoro e mettere in pausa la coda", "stop work and pause the queue") : action === "clear" ? tr("svuotare la bozza", "clear the draft") : tr("uscire", "exit");
    const hint = action
      ? tr("  Ctrl+C ancora entro 2s per {warning}. Altro tasto annulla.", "  Ctrl+C again within 2s to {warning}. Any other key cancels.", { warning })
      : this.capturingImage ? tr("  Lettura immagine dagli appunti...", "  Reading clipboard image...") : this.slashChoices().length ? "" : this.vimMode && this.vimMode !== "insert" ? `  ${this.vimMode === "normal" ? tr("NORMALE", "NORMAL") : this.vimMode === "visual" ? tr("VISUALE", "VISUAL") : tr("VISUALE A RIGHE", "VISUAL LINE")} ${this.vim!.pending}` : this.h.hint(this.buffer);
    if (hint) {
      const hints = action ? wrapText(hint, Math.max(8, cols - 1)) : [hint];
      for (const row of hints) lines.push(fitLine(this.h.statusStyle ? this.h.statusStyle(row) : row, cols - 1));
    }

    const prefixCols = 1 + pcols;
    return {
      lines,
      cursorRow: this.questions.focused && questions.lines.length ? questionStart + questions.cursorRow : inputStart + crow - rowOffset,
      cursorCol: this.questions.focused && questions.lines.length ? questions.cursorCol : prefixCols + ccol + 1,
      abovePromptStart,abovePromptRows,backToBottom, questionStart, questionRows: questions.lines.length,
      inputStart, inputRows: this.questions.focused ? 0 : visibleRows.length, textWidth: tw, prefixCols,
      rowStarts: starts.slice(rowOffset, rowOffset + inputCap),
      rowLengths: visibleRows.map((r) => r.length),
    };
  }

  private statusLine(session?: import("./agent-sessions.js").AgentSession): string {
    const startedAt = session ? session.startedAt ?? 0 : this.startedAt;
    const generation = session ? session.generation : this.generationProgress;
    const elapsed = startedAt ? Math.max(0, Math.round((Date.now() - startedAt) / 1000)) : 0;
    const style = this.h.statusStyle ?? ((s) => s);
    const pendingRead = session ? undefined : [...this.backgroundReads.values()].at(-1);
    const readTask = pendingRead && this.h.backgroundReadTask?.(pendingRead.id);
    const actual = readTask ? backgroundReadStatus(readTask.status)
      : generation?.active && generation.activity || (session ? session.activity : this.statusLabel) || tr("Al lavoro", "Working");
    const columns = this.displayCols(), compact = columns < 100;
    let label = (session ? this.workerThinkingRotation : this.thinkingRotation).label(actual);
    let bullet = "•";
    const waiting = WAITING_TOKENS.exec(oneLine(plainText(label)).trim());
    if (waiting) {
      const phrase = this.waitingPhrase.at(motionClock(), this.frame);
      label = phrase.text + (waiting[1] ? " · " + waiting[1] : "");
      bullet = (this.h.queueStyle?.heading ?? ((text: string) => text))(phrase.glyph);
    }
    const spinner = this.h.statusSpinner?.(this.frame, columns, waveMood(generation, isThinking(generation, actual)));
    if (spinner) bullet = spinner;
    if (compact) label = label.replace(/( · )([^·\s]+)$/, (_all, separator: string, path: string) => separator + path.replace(/\\/g, "/").split("/").at(-1));
    const shortcut = compact ? "" : this.scrollOffset > 0 ? tr("esc per tornare in fondo", "esc to return to bottom") : tr("esc per interrompere", "esc to interrupt");
    let tokenLabel = generationTokenLabel(generation, compact);
    if (columns < 52) tokenLabel = tokenLabel.replace(/ token$/, "");
    const track = session || columns < TRACK_MIN_COLUMNS ? "" : this.h.statusTrack?.(this.frame) ?? "";
    const metrics = ([["time", columns >= 52 || !tokenLabel && columns >= 40 ? fmtElapsed(elapsed).trim() : ""], ["tokens", tokenLabel], ["key", columns >= 26 ? shortcut : ""]] as const)
      .filter(([, text]) => text);
    const parts = metrics.map(([, text]) => text);
    const suffix = (track ? "  " + plainText(track) : "") + (!parts.length ? "" : (track ? " · " : "  ") + parts.join(" · "));
    const cell = Math.max(8, columns - 3);
    const budget = Math.max(0, cell - terminalWidth(suffix) - 2 - terminalWidth(bullet));
    const visible = plainText(fitLine(label, budget));
    const padding = " ".repeat(Math.max(0, budget - terminalWidth(visible)));
    const metric = this.h.statusMetric;
    const colored = !metric ? style(suffix) : (track ? "  " + track : "") + (!parts.length ? ""
      : style(track ? " · " : "  ") + metrics.map(([kind, text]) => metric(kind, text)).join(style(" · ")));
    const custom = this.h.modSites?.turnDuration?.(plainText(label), startedAt ? Date.now() - startedAt : 0, columns);
    const row = custom !== undefined ? fitLine(` ${bullet} ${custom}`, cell) : fitLine(` ${bullet} ${shimmerText(visible, this.frame, this.h.statusGlow)}${padding}${colored}`, cell);
    return " " + (this.h.rowStripe ? this.h.rowStripe(padLine(row, cell), 1) : row);
  }


  private clearPendingEscape(): void {
    if (this.escapeTimer) clearTimeout(this.escapeTimer);
    this.escapeTimer = undefined;
    this.escapePending = "";
  }

  redraw(): void {
    this.textSelection.clear();
    this.selectionEntry = undefined;
    this.nativeOutput.invalidate();
    this.render(true);
  }

  private terminalFocus(focused: boolean): void {
    if (!focused) { this.leftAt = Date.now(); return; }
    if (this.active && !this.paused) stdout.write(this.nativeScroll ? NATIVE_SCROLL_MODE : mouseMode());
    this.h.themeFollow?.focused();
    this.redraw();
    this.queueResizeRender();
  }

  private feed(s: string, flushEscape = false): void {
    this.inConversation(this.viewedConversation, () => this.feedConversation(s, flushEscape));
  }

  turnFinished(turn: FinishedTurn): void { this.away.finished(turn); }

  private welcomeBack(): void {
    const leftAt = this.leftAt;
    this.leftAt = undefined;
    const report = this.running ? undefined : this.away.returned(this.lastInteractionAt, leftAt, this.questions.count);
    if (report) this.h.onReturn?.(report);
  }

  private feedConversation(s: string, flushEscape: boolean): void {
    if (!this.active) return;
    if (s !== "\x1b[O") this.welcomeBack();
    this.lastInteractionAt = Date.now();
    s = this.escapePending + s;
    if (!s.startsWith("\x1b[<")) { this.textSelection.clear(); this.lastTextClick = undefined; this.linkPointer = undefined; }
    this.clearPendingEscape();
    if (s !== "\x03") this.cancelCtrlC();
    if (this.pasteBuffer !== null) {
      const combined = this.pasteBuffer + s;
      const endIdx = combined.indexOf("\x1b[201~");
      if (endIdx >= 0) {
        this.pasteBuffer = null;
        this.nativePaste(combined.slice(0, endIdx));
        s = combined.slice(endIdx + 6);
      } else {
        this.pasteBuffer = combined;
        return;
      }
    }
    let i = 0;
    while (i < s.length) {
      const ch = s[i]!;
      if (ch === "\x1b") {
        const rest = s.slice(i);
        if (rest === "\x1b" || /^\x1b(?:\[[0-?]*[ -/]*|O[0-9;]*)$/.test(rest) || isPartialLegacyMouse(rest)) {
          if (!flushEscape && rest.length < 64) {
            this.escapePending = rest;
            const startup = this.inputActivatedAt > 0 && Date.now()-this.inputActivatedAt < 750;
            const pending = this.escapePending;
            this.escapeTimer = setTimeout(() => {
              setImmediate(() => {if(this.escapePending === pending)this.feed("",true);});
            }, rest === "\x1b" ? startup ? 120 : 30 : 1000);
            return;
          }
          if (rest !== "\x1b") return;
        }
        if (rest.startsWith("\x1b[200~")) {
          const body = rest.slice(6);
          const endIdx = body.indexOf("\x1b[201~");
          if (endIdx >= 0) {
            this.nativePaste(body.slice(0, endIdx));
            i += 6 + endIdx + 6;
          } else {
            this.pasteBuffer = body;
            i = s.length;
          }
          continue;
        }
        if (rest.startsWith("\x1b[I") || rest.startsWith("\x1b[O")) {
          this.terminalFocus(rest[2] === "I");
          i += 3;
          continue;
        }
        const mouse = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(rest);
        if (mouse) { this.handleMouse(+mouse[1]!, +mouse[2]!, +mouse[3]!, mouse[4] === "M"); i += mouse[0].length; continue; }
        const legacy = parseLegacyMouse(rest);
        if (legacy) { this.handleMouse(legacy.button, legacy.x, legacy.y, legacy.press); i += legacy.length; continue; }
        const csi = /^\x1b\[([0-?]*)([ -/]*)([@-~])/.exec(rest);
        if (csi) {
          if (/^[0-9;]*$/.test(csi[1]!) && !csi[2]) this.handleEscape(csi[1]!,csi[3]!);
          i += csi[0].length;continue;
        }
        const ss3 = /^\x1bO([0-9;]*)([A-Za-z])/.exec(rest);
        if (ss3) {this.handleEscape(ss3[1]!,ss3[2]!);i+=ss3[0].length;continue;}
        const alt = s[i + 1];
        if (alt === "\r" || alt === "\n") { this.dispatchKey("", { meta: true, name: "return" }); i += 2; continue; }
        if (alt && alt >= " " && alt !== "\x7f") { this.dispatchKey(alt, { meta: true, name: alt.toLowerCase() }); i += 2; continue; }
        if (this.screenVisible) {
          if (this.screen!.key("", { name: "escape" }) === "close") this.closeScreen();
          this.render();
        }
        else if (this.slashChoices().length) { this.slashHidden = true; this.render(); }
        else if (this.questions.focused && !this.modal) this.questions.hide();
        else if (this.modal) this.resolveModal(null);
        else if (this.queueEditor) this.finishQueueEdit(false);
        else if (this.vimInput({ name: "escape" })) {}
        else if (this.vassalOpen) { this.vassalOpen = false; this.render(); }
        else if (this.scrollOffset > 0) this.jumpToBottom();
        else if (this.workerVisible) { this.stopRun(); }
        else if (this.running) { this.stopRun(true); }
        i += 1;
        continue;
      }
      const code = ch.charCodeAt(0);
      if (code === 10) { this.dispatchKey("", { name: "return", ...(this.editsMessage && !this.queueEditor ? lineFeedKey(this.sendKey) : {}) }); i += 1; continue; }
      if (code === 13) { this.dispatchKey("", { name: "return" }); i += 1; continue; }
      if (code === 9) { this.dispatchKey("\t", { name: "tab" }); i += 1; continue; }
      if (code === 127) { this.dispatchKey("", { name: "backspace" }); i += 1; continue; }
      if (code === 8) { this.dispatchKey("\x08", { name: "backspace", ctrl: true }); i += 1; continue; }
      if (code < 32) { this.dispatchKey(ch, { ctrl: true, name: String.fromCharCode(code + 96) }); i += 1; continue; }
      this.dispatchKey(ch, {}); i += 1;
    }
  }

  private handleEscape(params: string, final: string): void {
    const parts = params.split(";");
    const mod = parts.length > 1 ? Math.max(0, Number(parts[1]) - 1) : 0;
    const shift = Boolean(mod & 1), meta = Boolean(mod & 2), ctrl = Boolean(mod & 4);
    if (final === "Z") { this.dispatchKey("", { name: "tab", shift: true }); return; }
    if ((final === "u" && parts[0] === "13") || (final === "~" && parts[0] === "27" && parts[2] === "13")) {
      this.dispatchKey("", { name: "return", shift, meta, ctrl }); return;
    }
    const codepoint = final === "u" ? parts[0] : final === "~" && parts[0] === "27" ? parts[2] : undefined;
    const undoKey = ctrl && !meta ? ({ "122": "z", "90": "z", "121": "y", "89": "y" } as Record<string, string>)[codepoint ?? ""] : undefined;
    if (undoKey) { this.dispatchKey("", { name: undoKey, shift: shift || codepoint === "90", ctrl }); return; }
    if (codepoint === "32" && ctrl) { this.dispatchKey("", { name: "space", shift, meta, ctrl }); return; }
    if ((codepoint === "118" || codepoint === "86") && (ctrl || meta)) {
      this.dispatchKey("", { name: "v", shift, meta, ctrl }); return;
    }
    const arrows: Record<string, string> = { A: "up", B: "down", C: "right", D: "left", H: "home", F: "end" };
    let name: string | undefined = arrows[final];
    if (final === "~") {
      const tilde: Record<string, string> = { "1": "home", "7": "home", "4": "end", "8": "end", "5": "pageup", "6": "pagedown", "3": "delete" };
      name = tilde[parts[0] ?? ""];
    }
    name ??= functionKeyName(params, final);
    if(this.abovePromptFocused&&name){this.dispatchKey("",{name,ctrl,meta,shift});return;}
    if (name === "up" && !ctrl && !meta && !shift && !this.buffer && this.composerQueue.length && this.scrollOffset === 0
      && !this.modal && !this.overlay && !this.questions.focused) { this.dispatchKey("", { name }); return; }
    if ((name === "up" || name === "down") && !ctrl && !meta && !shift && this.slashChoices().length) {
      this.dispatchKey("", { name }); return;
    }
    if ((name === "up" || name === "down") && this.buffer && !ctrl && !meta && !shift
      && !this.screenVisible && !this.questions.focused) { this.dispatchKey("", {name}); return; }
    if ((name === "up" || name === "down") && !ctrl && !meta && !shift && !this.screenVisible
      && !this.questions.focused && !this.sessionArrow(name) && !this.processArrow(name) && (!this.nativeScroll || this.scrollOffset > 0)) { this.onArrow(name); return; }
    if (name) this.dispatchKey("", { name, ctrl, meta, shift });
  }

  private onArrow(dir: "up" | "down"): void {
    const now = Date.now();
    if (now <= this.arrowScrollUntil || this.scrollOffset > 0) {
      const step = now <= this.arrowScrollUntil ? WHEEL_ARROW_LINES : 1;
      this.scrollBy(dir === "up" ? step : -step);
      this.arrowScrollUntil = now + 140;
      return;
    }
    this.pendingArrows.push(dir);
    if (this.pendingArrows.length >= 2) {
      this.flushArrows();
      return;
    }
    this.arrowTimer = setTimeout(() => this.flushArrows(), 80);
  }

  private flushArrows(): void {
    if (this.arrowTimer) { clearTimeout(this.arrowTimer); this.arrowTimer = undefined; }
    const arr = this.pendingArrows;
    this.pendingArrows = [];
    if (!arr.length) return;
    if (arr.length >= 2) {
      this.arrowScrollUntil = Date.now() + 140;
      const up = arr.filter((d) => d === "up").length;
      this.scrollBy((up - (arr.length - up)) * WHEEL_ARROW_LINES);
    } else if (this.scrollOffset > 0) {
      this.scrollBy(arr[0] === "up" ? 1 : -1);
    } else if (arr[0] === "up") {
      this.onUp();
    } else {
      this.onDown();
    }
  }

  private readonly keyRemapper = new KeyRemapper();
  private dispatchKey(s: string, k: KeyInfo, direct = false): void {
    if (!this.active) return;
    const remapped = direct || !this.editsMessage || this.queueEditor || this.abovePromptFocused ? undefined : this.keyRemapper.press(s, k);
    if (remapped) { for (const key of remapped) this.dispatchKey(key.text, key, true); return; }
    if (k.name === "suspend") { this.h.onSuspend?.(); return; }
    const seq = s;
    if (!(k.ctrl && k.name === "c")) this.cancelCtrlC();
    if(!this.screenVisible&&!this.modal&&!this.overlay&&!this.queueEditor){
      if(k.ctrl&&k.name==="x"){this.abovePromptPrefix=Date.now();return;}
      if(this.abovePromptPrefix){
        const pending=Date.now()-this.abovePromptPrefix<1500;this.abovePromptPrefix=0;
        if(pending&&k.ctrl&&k.name==="e"&&this.h.onEditMessage){this.h.onEditMessage();return;}
        if(pending&&this.h.abovePrompt?.visible){
          if(k.name==="tab"){this.abovePromptFocused=!this.abovePromptFocused;this.render();return;}
          if(k.ctrl&&k.name==="a"){this.abovePromptFocused=false;this.h.abovePrompt.toggle();this.render();return;}
        }
      }
      if(this.abovePromptFocused&&this.h.abovePrompt){if(this.h.abovePrompt.key(s,k)==="close")this.abovePromptFocused=false;this.render();return;}
    }
    if (k.ctrl && !k.meta && (k.name === "`" || k.name === "space") && !this.modal && !this.overlay && !this.queueEditor && this.h.onVoiceKey?.()) return;
    const undoing = this.editsMessage ? historyKey(k) : undefined;
    if (undoing) { this.travelHistory(undoing); return; }
    const vimUndo = this.editsMessage && !this.queueEditor ? vimHistoryKey(this.vim, { ...k, text: s }) : undefined;
    if (vimUndo) { this.vim = { ...this.vim!, pending: "" }; this.travelHistory(vimUndo.action, vimUndo.count, true); return; }
    if (!this.quitting && k.ctrl && k.name === "r" && !this.modal && !this.overlay && !this.queueEditor) {
      if (this.screen instanceof AgentDirectoryScreen) this.closeScreen();
      else this.showAgentDirectory();
      return;
    }

    if (this.screenVisible) {
      if (this.screen!.key(s, k) === "close") this.closeScreen();
      this.render();
      return;
    }
    if (!this.modal && !this.overlay && !this.queueEditor) {
      if (k.shift && k.name === "left" && this.composerQueue.length && !this.questions.focused) {
        const last = this.composerQueue.items().at(-1);
        if (last) { this.showQueue(); this.editQueuedMessage(last.id); }
        return;
      }
      if (k.meta && k.name === "up" && this.questions.count && !this.questions.focused) {
        this.questions.open();
        return;
      }
      if (this.questions.focused && !(k.ctrl && k.name === "c")) {
        this.questions.key(s, k);
        return;
      }
    }
    if (k.meta && !k.ctrl && (k.name === "n" || /^[1-9]$/.test(k.name ?? "")) && !this.modal && !this.overlay && !this.queueEditor
      && this.h.onChatKey?.(k.name === "n" ? "new" : Number(k.name) - 1)) return;
    const splitAction = this.h.onSplit && !this.modal && !this.overlay && !this.queueEditor && !this.screenVisible ? splitKeyAction(k) : undefined;
    if (splitAction) { this.h.onSplit?.(splitAction); return; }
    if (k.meta && k.name === "q" && !this.modal) { this.showQueue(); return; }
    if (k.meta && k.name === "a") { this.focusAgentStrip(); return; }
    if (!this.modal && !this.overlay && !this.queueEditor && !this.workerVisible && !this.questions.focused && this.h.createProcessScreen
      && (k.meta && k.name === "b" || !k.ctrl && !k.meta && !k.shift && this.processArrow(k.name ?? ""))) {
      if (k.name === "left") this.showAgents();
      else this.showScreen(this.h.createProcessScreen());
      return;
    }
    if (!k.ctrl && !k.meta && !k.shift && this.sessionArrow(k.name ?? "") && (k.name === "up" || k.name === "down")) {
      this.agentSessions!.key(s, k);
      this.render();
      return;
    }
    if (this.agentSessions?.focused && !this.modal && !this.overlay && !this.queueEditor) {
      if (k.name === "delete" && !k.ctrl && !k.meta && !k.shift) {
        this.agentSessions.key(s, k);
        this.render();
        return;
      }
      if (k.name === "return" || k.name === "enter") {
        this.agentSessions.key(s, k);
        this.screen = this.agentSessions.activeId !== "main" ? this.agentSessions : null;
        this.agentSessions.focused = this.agentSessions.activeId !== "main";
        this.render();
        return;
      }
      this.agentSessions.focused = false;
    }
    if (!this.workerVisible && k.meta && k.name === "t" && !this.modal && !this.overlay && !this.queueEditor) {
      if (this.queue.sendToTeam()) this.startNextQueued();
      else this.showQueue();
      this.render();
      return;
    }
    if (k.ctrl && k.name === "c" && this.queueEditor && !this.modal) { this.finishQueueEdit(false); return; }
    if (k.ctrl && k.name === "l") {
      this.redraw();
      return;
    }

    if (k.ctrl && k.name === "c") return this.onCtrlC();
    if (k.ctrl && k.name === "g") {
      if (this.h.onShowPlan) this.h.onShowPlan();
      else if (this.agentSessions?.available) this.showAgents();
      return;
    }
    if (k.ctrl && k.name === "b") {
      if (this.workerVisible) {
        const session = this.agentSessions!.session;
        const result = this.h.onSessionBackground?.(session);
        this.h.review?.sessions.notify(session.id, result?.ok ? tr("Comando in background", "Command backgrounded")
          : result?.error ?? tr("Nessun comando in primo piano", "No foreground command"));
        this.render();
      } else this.h.onBackground?.();
      return;
    }
    if (k.ctrl && !k.meta && k.name === "p" && !this.modal && !this.overlay && !this.queueEditor) { this.openPalette(); return; }
    if (k.meta && !k.ctrl && k.name === "m" && !this.modal && !this.overlay && !this.queueEditor) { this.openSelection(); return; }
    if (k.meta && !k.ctrl && k.name === "d" && !this.modal && !this.overlay && !this.queueEditor && this.h.onDictate) { this.h.onDictate(); return; }
    if (k.meta && !k.ctrl && k.name === "e" && !this.modal && !this.overlay && !this.queueEditor) { this.h.onCycleEffort?.(this.running); return; }
    if ((k.ctrl || k.meta) && k.name === "v") { void this.pasteClipboard(true); return; }
    if (k.ctrl && k.name === "f" && !this.modal && this.h.onFind) { this.h.onFind(); return; }
    if (k.meta && !k.ctrl && k.name === "r" && this.composerText() !== undefined && this.h.onPromptHistory) { this.h.onPromptHistory(); return; }
    if (k.ctrl && !k.meta && k.name === "s" && this.composerText() !== undefined && this.h.onStashDraft) { void this.h.onStashDraft(false).catch(() => {}); return; }
    if (k.ctrl && k.name === "o" && !this.modal) { this.showReview("modifiche"); return; }
    if (this.workerVisible && k.ctrl && (k.name === "home" || k.name === "end")) {
      if (k.name === "end") this.jumpToBottom(); else { this.scrollOffset = Number.MAX_SAFE_INTEGER; this.render(); }
      return;
    }
    if (k.ctrl && k.name === "end" && !this.modal && !this.queueEditor && !this.questions.focused && this.scrollOffset > 0) {
      this.jumpToBottom(); return;
    }
    if (k.name === "pageup") return this.scrollBy(this.pageStep());
    if (k.name === "pagedown") return this.scrollBy(-this.pageStep());
    if (k.meta && !k.ctrl && !k.shift && (k.name === "up" || k.name === "down") && !this.modal && !this.overlay && !this.queueEditor) {
      return this.jumpToRequest(k.name === "up" ? -1 : 1);
    }
    if (k.shift && k.name === "up") return this.scrollBy(1);
    if (k.shift && k.name === "down") return this.scrollBy(-1);
    if (!k.ctrl && !k.meta && (k.name === "backspace" || s && !isControlChar(s)) && this.vimInput({ name: k.name, text: s })) return;
    const visualMove = k.ctrl || k.meta || k.shift ? undefined : visualArrow(this.vimMode, k.name);
    if (visualMove && this.vimInput({ text: visualMove })) return;
    const slash = this.slashChoices();
    if (slash.length && !k.ctrl && !k.meta && !k.shift) {
      if (k.name === "up" || k.name === "down") {
        this.slashIndex = Math.max(0, Math.min(slash.length - 1, this.slashIndex + (k.name === "up" ? -1 : 1)));
        this.render(); return;
      }
      if (k.name === "tab" || k.name === "return" || k.name === "enter") { this.acceptSlash(k.name !== "tab"); return; }
    }
    if ((k.name === "return" || k.name === "enter") && !k.meta && !k.ctrl && !k.shift && !this.buffer.trim()
      && this.scrollOffset > 0 && !this.modal && !this.queueEditor && !this.questions.focused && !this.workerVisible) {
      this.jumpToBottom(); return;
    }
    if (k.meta && k.name === "s") return this.submit(true);
    if (k.name === "return" || k.name === "enter") {
      const action = this.modal || this.queueEditor ? k.meta || k.ctrl ? "send-now" : "send" : enterAction(this.sendKey, k, this.buffer);
      return action === "newline" ? this.insertNewline() : this.submit(action === "send-now");
    }
    if (k.shift && k.name === "tab") { this.h.onCycleMode?.(); this.render(); return; }
    if (k.name === "tab" && !k.ctrl && !k.meta && !this.modal && !this.queueEditor) {
      if (parseShellInput(this.buffer)) { this.completeShell(); return; }
      if (this.buffer.trim() && !this.buffer.trimStart().startsWith("/")) return this.submit(false, "after-turn");
      if (!this.buffer.trim() && this.composerQueue.length) { this.showQueue(); return; }
      const suggestion = this.visiblePromptSuggestion();
      if (suggestion) {
        this.buffer = suggestion; this.cursor = suggestion.length; this.promptSuggestion = null;
        this.render(); return;
      }
    }
    if (k.name === "tab") return this.complete();
    if ((k.ctrl || k.meta) && k.name === "backspace") return this.edit(() => this.deleteWord());
    if ((k.ctrl || k.meta) && k.name === "delete") return this.edit(() => this.deleteWordForward());
    if (seq === "\x08") return this.edit(() => this.deleteWord());
    if (k.name === "backspace") return this.edit(() => {
      if (this.cursor <= 0) return;
      const span = this.h.onBackspaceToken?.(this.buffer, this.cursor);
      if (span) {
        this.buffer = this.buffer.slice(0, span.start) + this.buffer.slice(span.end);
        this.cursor = span.start;
        return;
      }
      this.buffer = this.buffer.slice(0, this.cursor - 1) + this.buffer.slice(this.cursor);
      this.cursor -= 1;
    });
    if (k.name === "delete") return this.edit(() => {
      this.buffer = this.buffer.slice(0, this.cursor) + this.buffer.slice(this.cursor + 1);
    });
    if ((k.ctrl || k.meta) && k.name === "left") return this.edit(() => { this.cursor = wordLeft(this.buffer, this.cursor); });
    if ((k.ctrl || k.meta) && k.name === "right") return this.edit(() => { this.cursor = wordRight(this.buffer, this.cursor); });
    if (k.name === "left") return this.edit(() => { this.cursor = Math.max(0, this.cursor - 1); });
    if (k.name === "right") return this.edit(() => { this.cursor = Math.min(this.buffer.length, this.cursor + 1); });
    if (k.name === "home" || (k.ctrl && k.name === "a")) return this.edit(() => { this.cursor = 0; });
    if (k.name === "end" || (k.ctrl && k.name === "e")) return this.edit(() => { this.cursor = this.buffer.length; });
    if (k.ctrl && k.name === "u") return this.cut(() => { this.buffer = this.buffer.slice(this.cursor); this.cursor = 0; });
    if (k.ctrl && k.name === "k") return this.cut(() => { this.buffer = this.buffer.slice(0, this.cursor); });
    if (k.ctrl && k.name === "w") return this.cut(() => this.deleteWord());
    if (k.meta && !k.ctrl && k.name === "y") { if (this.editsMessage && this.killRing.value) this.insertText(this.killRing.value); return; }
    if (k.name === "up") return this.onUp();
    if (k.name === "down") return this.onDown();
    if (s && !k.ctrl && !k.meta && !isControlChar(s)) {
      return this.edit(() => {
        const clean = s.replace(/[\r\n]+/g, " ");
        this.buffer = this.buffer.slice(0, this.cursor) + clean + this.buffer.slice(this.cursor);
        this.cursor += clean.length;
      });
    }
  }

  private handlePaste(text: string): void {
    if(this.abovePromptFocused&&!this.modal&&!this.overlay&&!this.screenVisible){this.h.abovePrompt?.paste(text);this.render();return;}
    if (this.screenVisible) { this.screen!.paste?.(text); this.render(); return; }
    if (this.questions.focused && !this.modal && !this.overlay) { this.questions.paste(text); return; }
    if ((!text || !text.trim()) && !this.modal && this.active) { void this.captureImage(); return; }
    if (!text) return;
    if (this.modal) {
      const clean = text.replace(/[\r\n]+/g, " ");
      this.edit(() => {
        this.buffer = this.buffer.slice(0, this.cursor) + clean + this.buffer.slice(this.cursor);
        this.cursor += clean.length;
      });
      return;
    }
    const transformed = this.h.onPaste?.(text);
    const insert = (transformed ?? text).replace(/[\r\n]+/g, " ");
    this.edit(() => {
      this.buffer = this.buffer.slice(0, this.cursor) + insert + this.buffer.slice(this.cursor);
      this.cursor += insert.length;
    });
  }

  private async captureImage(): Promise<void> {
    if (!this.active || this.modal || this.screenVisible || this.capturingImage || !this.h.onCaptureImage) return;
    this.capturingImage = true;
    const generation = this.inputGeneration;
    const editor = this.queueEditor;
    let inserted = false;
    this.render();
    try {
      const ref = await this.h.onCaptureImage();
      if (!ref || !this.active || this.modal || this.screenVisible
        || this.inputGeneration !== generation || this.queueEditor !== editor) return;
      const insert = ref.replace(/[\r\n]+/g, " ");
      this.edit(() => {
        this.buffer = this.buffer.slice(0, this.cursor) + insert + this.buffer.slice(this.cursor);
        this.cursor += insert.length;
      });
      inserted = true;
    }
    catch (error) {
      if (this.active && !this.modal && !this.screenVisible && this.inputGeneration === generation && this.queueEditor === editor) {
        this.reportFailure(`${tr("Errore clipboard", "Clipboard error")}: ${errorText(error)}`);
      }
    }
    finally {
      this.capturingImage = false;
      const submit = this.deferredImageSubmit;
      this.deferredImageSubmit = null;
      this.render();
      if (inserted && submit !== null) this.submit(submit);
    }
  }

  private headerGap(banner: number): readonly string[] {
    return banner && this.log.length && this.rows() >= HEADER_GAP_MIN_ROWS ? [""] : [];
  }

  private pageStep(): number {
    const banner = this.h.headerLines?.().length ?? 0, header = banner + this.headerGap(banner).length;
    return Math.max(1, this.rows() - this.liveContent().lines.length - header - 1);
  }

  private copyCodeBlock(href: string): void {
    const code = copiedCode(href);
    if (code === undefined) {
      this.reportFailure(tr("Questo blocco di codice non è più disponibile: usa /copy code", "This code block is no longer available: use /copy code"));
      return;
    }
    void (this.h.copySelection ?? copyText)(code).then(ok => this.showCopyNotice(code, ok));
  }

  private openWideBlock(href: string): void {
    const text = wideBlockText(href);
    if (text === undefined) { this.reportFailure(tr("Questo blocco non è più disponibile.", "This block is no longer available.")); return; }
    this.textSelection.clear(); this.selectionEntry = undefined;
    this.showScreen(new WideBlockScreen(text, { copy: copied => this.copySelected(copied), muted: this.h.queueStyle?.muted }));
  }

  private openSelection(): void {
    const rows = this.selectable.map(entry => entry.text), first = this.transcriptRows.values().next().value, last = [...this.transcriptRows.values()].at(-1);
    if (!rows.length) { this.setRoomStatus(tr("Non c'è ancora testo da selezionare.", "There is no text to select yet."), "done"); return; }
    this.textSelection.clear(); this.selectionEntry = undefined;
    const bottom = this.selectableIndex(last), end = rows.findLastIndex((row, index) => (bottom < 0 || index <= bottom) && plainText(row).trim() !== "");
    this.showScreen(new SelectionScreen(rows, Math.max(0, this.selectableIndex(first)), { start: end, copy: text => this.copySelected(text), muted: this.h.queueStyle?.muted }));
  }

  private selectableIndex(entry: ScrollbackLine | undefined): number { return entryIndex(this.selectable, entry); }

  private extendSelection(x: number, y: number): boolean {
    const mark = this.selectionMark, target = this.transcriptRows.get(y), from = this.selectableIndex(mark?.entry), to = this.selectableIndex(target);
    if (!mark || from < 0 || to < 0) return false;
    const text = rangeText(this.selectable.map(entry => entry.text), { row: from, cell: mark.x - 1 }, { row: to, cell: x - 1 });
    const rows = [...this.transcriptRows], visible = rows.find(([, entry]) => entry === mark.entry || entry.id === mark.entry.id && entry.text === mark.entry.text)?.[0];
    this.textSelection.begin(visible ? mark.x : from < to ? 1 : this.displayCols(), visible ?? (from < to ? rows[0]![0] : rows.at(-1)![0]), this.paintedRows, this.sidebarActive ? this.paneCols() : Infinity);
    this.textSelection.move(x, y); this.textSelection.finish();
    if (text.trim()) this.copySelected(text);
    this.render();
    return true;
  }

  private copySelected(text: string): void {
    void this.primary()?.copy(text).catch(() => false);
    void (this.h.copySelection ?? copyText)(text).then(ok => { this.showCopyNotice(text, ok); });
  }

  private showCopyNotice(text: string, ok: boolean): void {
    if (!this.active) return;
    if (this.copyNoticeTimer) clearTimeout(this.copyNoticeTimer);
    this.copyNotice = ok ? tr("Copiati {count} caratteri", "Copied {count} characters", { count: Array.from(text).length })
      : tr("Copia non disponibile", "Clipboard unavailable");
    this.copyNoticeTimer = setTimeout(() => { this.copyNotice = null; this.copyNoticeTimer = undefined; this.render(); }, 3000);
    this.copyNoticeTimer.unref();
    this.render();
  }

  private trackHover(enabled: boolean): void {
    if (!mouseEnabled()) return;
    if (enabled === this.hoverTracking) return;
    this.hoverTracking = enabled;
    if (!enabled) this.backHovered = false;
    stdout.write(enabled ? "\x1b[?1002l\x1b[?1003h" : "\x1b[?1003l\x1b[?1002h");
  }

  private linkButtons: readonly LinkButton[] = [];
  private selectable: readonly ScrollbackLine[] = [];
  private selectionMark?: { readonly entry: ScrollbackLine; readonly x: number };
  private linkPointer?: { x: number; y: number };
  private readonly pointerShape = new PointerShape(text => stdout.write(text), !["linux", "dumb"].includes(process.env["TERM"] ?? ""));
  private readonly primary = (): BottomInputHandlers["primarySelection"] => this.h.primarySelection
    ?? (!this.h.copySelection && !this.h.readClipboard && primaryAvailable() ? { copy: copyPrimary, read: readPrimaryText } : undefined);
  private pastingClipboard = false;
  private lastNativePaste?: { readonly text: string; readonly at: number };
  private lastClipboardPaste?: { readonly text: string; readonly at: number };
  private nativePaste(text: string): void {
    const now = Date.now();
    this.lastNativePaste = { text, at: now };
    const own = this.lastClipboardPaste;
    if (own && own.text === text && now - own.at < PASTE_ECHO_MS) { this.lastClipboardPaste = undefined; return; }
    this.handlePaste(text);
  }
  private async pasteClipboard(fromKey = false, primary?: () => Promise<string | null>): Promise<void> {
    if (!this.active || this.overlay || this.screenVisible || this.pastingClipboard) return;
    const clickedAt = Date.now();
    if (this.lastNativePaste && clickedAt - this.lastNativePaste.at < PASTE_ECHO_MS) return;
    this.pastingClipboard = true;
    const generation = this.inputGeneration;
    const editor = this.queueEditor;
    try {
      const text = await (primary ?? this.h.readClipboard ?? readClipboardText)();
      if (primary && !text) return;
      if (!this.active || this.overlay || this.screenVisible || generation !== this.inputGeneration || editor !== this.queueEditor) return;
      if (this.lastNativePaste && this.lastNativePaste.at >= clickedAt) return;
      if (text?.length) { this.lastClipboardPaste = { text, at: Date.now() }; this.handlePaste(text); }
      else if (text === "" || fromKey) await this.captureImage();
      else this.reportFailure(tr("Lettura degli appunti non disponibile · usa Ctrl+Shift+V", "Clipboard unavailable · use Ctrl+Shift+V"));
    } catch { this.reportFailure(tr("Impossibile leggere gli appunti", "Unable to read clipboard")); }
    finally { this.pastingClipboard = false; }
  }

  private handleMouse(button: number, x: number, y: number, press: boolean): void {
    const band=this.lastLayout,relative=y-this.liveStartRow;
    const pointerEvent={type:(button&32?'move':press?'down':'up') as 'move'|'down'|'up',...((button&3)!==3?{button:(['left','middle','right'] as const)[button&3]}:{}),...(button&4?{shift:true as const}:{}),...(button&8?{alt:true as const}:{}),...(button&16?{ctrl:true as const}:{})};
    if(this.screenVisible&&this.screen?.capturesPointer&&(button&64))return;
    if(!this.screenVisible&&!this.overlay&&!this.modal&&this.h.abovePrompt?.capturesPointer){
      if(!(button&64))this.h.abovePrompt.pointerEvent?.(x,relative-(band?.abovePromptStart??0)+1,pointerEvent);
      this.render();return;
    }
    if(this.screenVisible&&this.screen?.pointerEvent&&!(button&64)){
      if(this.screen.pointerEvent(x,y,pointerEvent))this.render();return;
    }

    if(!this.screenVisible&&!this.overlay&&!this.modal&&band?.abovePromptRows&&relative>=(band.abovePromptStart??0)&&relative<(band.abovePromptStart??0)+band.abovePromptRows){
      if(button&64&&press)this.h.abovePrompt?.scroll(button&1?3:-3);
      else {if(pointerEvent.type==='down')this.abovePromptFocused=true;const target=this.h.abovePrompt,localY=relative-(band.abovePromptStart??0)+1;if(target?.pointerEvent)target.pointerEvent(x,localY,pointerEvent);else if(pointerEvent.type!=='up')target?.pointer(x,localY,pointerEvent.type==='down');}
      this.render();return;
    }
    if(press&&button===0)this.abovePromptFocused=false;
    if (this.screenVisible && this.screen?.pointer && !(button & 64)) {
      if ((button & 32) && (button & 3) === 3 || press && button === 0) {
        if (this.screen.pointer(x, y, press && button === 0)) this.render();
        return;
      }
    }
    if (this.sidebarActive && x > this.paneCols() && (button & 64) && press) {
      if (this.split.scroll(button & 1 ? -wheelLines() : wheelLines())) { this.queueScrollRender(); return; }
      this.sidebarScroll = Math.max(0, Math.min(this.sidebarMax, this.sidebarScroll + (button & 1 ? 3 : -3)));
      this.render(); return;
    }
    if ((button & 3) === 2 && !(button & (32 | 64))) {
      if (press) void this.pasteClipboard();
      return;
    }
    const primary = button === 1 ? this.primary() : undefined;
    if (primary) { if (press) void this.pasteClipboard(false, primary.read); return; }
    if ((button & 32) && (button & 3) === 3) {
      const before = this.linkButtons.find(link => link.row === this.linkPointer?.y && this.linkPointer.x >= link.start && this.linkPointer.x <= link.end);
      const after = this.linkButtons.find(link => link.row === y && x >= link.start && x <= link.end);
      this.linkPointer = { x, y };
      if (before !== after) this.render();
      const target = this.lastLayout?.backToBottom;
      const hovered = !!target && !this.overlay && !this.modal && !this.screenVisible
        && y - this.liveStartRow === target.row && x >= target.start && x <= target.end;
      if (hovered !== this.backHovered) { this.backHovered = hovered; this.render(); }
      return;
    }
    if (press && button === 0 && !this.overlay && !this.modal && !this.screenVisible) {
      const link = this.linkButtons.find(link => link.row === y && x >= link.start && x <= link.end);
      if (link) {
        if (link.href.startsWith("talos-next:")) {
          try {const prompt = normalizePromptSuggestion(decodeURIComponent(link.href.slice("talos-next:".length)));
            if (prompt && !this.buffer.trim()) {this.buffer = prompt; this.cursor = prompt.length; this.jumpToBottom(); this.render();}
          } catch { }
          return;
        }
        if (link.href.startsWith(PROMPT_TOGGLE_HREF)) {
          const id = Number(link.href.slice(PROMPT_TOGGLE_HREF.length));
          this.expandedPrompt = this.expandedPrompt === id ? undefined : id;
          this.textSelection.clear(); this.selectionEntry = undefined;
          this.render(); return;
        }
        if (link.href.startsWith("talos-prompt:")) {
          const id = Number(link.href.slice("talos-prompt:".length));
          if (this.promptTarget?.id === id) {
            this.scrollOffset = this.promptTarget.offset;
            this.scrollAnchor = this.renderedEntries.find(entry => entry.id === id);
            this.textSelection.clear();
            this.selectionEntry = undefined;
            this.render();
          }
          return;
        }
        if (link.href.startsWith("talos-activities:")) { this.h.onOpenActivityArchive?.(link.href); return; }
        if (link.href === "talos-tasks:open") { this.h.onShowPlan?.(); return; }
        if (link.href === "talos-mcp:open" && this.h.createMcpScreen) {
          this.textSelection.clear(); this.selectionEntry = undefined;
          let screen: TerminalScreen | undefined;
          const close = () => { if (screen) this.dismissScreen(screen); };
          screen = this.h.createMcpScreen(this.paintedRows, close, server => { close(); this.dispatch(server ? `/mcp ${server}` : "/mcp"); });
          this.showScreen(screen);
          return;
        }
        if (link.href === "talos-context:compaction" && this.h.createCompactionScreen) {
          this.textSelection.clear(); this.selectionEntry = undefined;
          let screen: TerminalScreen | undefined;
          const close = () => { if (screen) this.dismissScreen(screen); };
          screen = this.h.createCompactionScreen(this.paintedRows, close, command => { close(); this.dispatch(command); });
          this.showScreen(screen);
          return;
        }
        if (link.href === SESSION_TAB_PICK) {
          if (!this.h.createChatPicker) { this.h.onChatLink?.("talos-chat:new"); return; }
          let screen: TerminalScreen | undefined;
          const close = () => { if (screen) this.dismissScreen(screen); };
          screen = this.h.createChatPicker(this.paintedRows, close, href => { close(); this.h.onChatLink?.(href); });
          this.showScreen(screen);
          return;
        }
        const splitAction = splitLinkAction(link.href);
        if (splitAction) { this.h.onSplit?.(splitAction); return; }
        if (link.href.startsWith("talos-chat:")) { this.h.onChatLink?.(link.href); return; }
        const tab = sessionTabId(link.href);
        if (tab !== undefined) { this.openSessionTab(tab); return; }
        if (link.href.startsWith("talos-sidebar:toggle:")) { if (this.h.onSidebarToggle?.(link.href.slice("talos-sidebar:toggle:".length))) this.render(); return; }
        if (link.href.startsWith("talos-tasks:open:")) { this.h.onShowPlan?.(decodeURIComponent(link.href.slice("talos-tasks:open:".length))); return; }
        if (link.href === REVIEW_CHANGES_HREF) { this.showReview("modifiche"); return; }
        if (link.href === LIVE_FILE_HREF) { this.liveFileExpanded = !this.liveFileExpanded; this.render(); return; }
        if (link.href.startsWith(QUEUE_LINK)) { this.openQueueLink(link.href.slice(QUEUE_LINK.length)); return; }
        if (link.href.startsWith(COPY_CODE_HREF)) { this.copyCodeBlock(link.href); return; }
        if (link.href.startsWith(WIDE_BLOCK_HREF)) { this.openWideBlock(link.href); return; }
        if (link.href === "talos-error:details") { this.showReview("errors"); return; }
        if (link.href === "talos-error:resume") {
          if (!this.running && !this.commandPending && !this.buffer.trim() && this.composerSession === "main")
            this.dispatch(tr("continua", "continue"));
          return;
        }
        if (link.href.startsWith("talos-command-details:")) {
          try { this.toggleCommandDetails(decodeURIComponent(link.href.slice("talos-command-details:".length))); } catch { }
          return;
        }
        if (link.href.startsWith("talos-command-background:")) {
          try { this.h.onDetachProcess?.(decodeURIComponent(link.href.slice("talos-command-background:".length))); } catch { }
          return;
        }
        if (link.href === DETAILS_LINK) {
          const entry = this.transcriptRows.get(y);
          if (entry) { this.textSelection.clear(); this.selectionEntry = undefined; this.clickTranscript(entry); }
          return;
        }
        if (link.href.startsWith(DETAIL_HREF)) {
          const entry = detailEntry(link.href);
          if (entry) {
            this.textSelection.clear(); this.selectionEntry = undefined;
            let screen: TerminalScreen | undefined;
            screen = entry.screen ? entry.screen(this.paintedRows, () => { if (screen) this.dismissScreen(screen); }) : new DetailModalScreen(entry, this.paintedRows, this.h.queueStyle?.palette?.());
            this.showScreen(screen);
          }
          return;
        }
        if (link.href === "talos-process:detach") { this.h.onBackground?.(); return; }
        if (link.href === "talos-agents:open") { this.showAgents(); return; }
        if (link.href.startsWith("talos-process:") && this.h.createProcessScreen) {
          this.showScreen(this.h.createProcessScreen(link.href.slice("talos-process:".length) || undefined)); return;
        }
        void (this.h.openLink ?? openLinkButton)(link.href).then(ok => {
          if (!ok) this.reportFailure(tr("Impossibile aprire il collegamento", "Unable to open link"));
        });
        return;
      }
    }
    if (this.textSelection.active && !this.textSelection.dragging && press && button !== 36) this.textSelection.clear();
    if (this.textSelection.dragging) {
      if (!(button & 64) && (button & 3) === 0) {
        if (press || !this.textSelection.wordSelected) this.textSelection.move(x, y);
        if (!press) {
          const text = this.textSelection.text();
          if (text.trim()) this.textSelection.finish();
          else {
            this.textSelection.clear();
            if (this.selectionEntry) this.clickTranscript(this.selectionEntry);
          }
          this.selectionEntry = undefined;
          if (text.trim()) this.copySelected(text);
        }
        this.render();
        return;
      }
      if (button & 64) this.textSelection.clear();
    }
    if (press && button === 4 && !this.screenVisible && !this.overlay && !this.modal && y < this.liveStartRow && x <= this.paneCols() && this.extendSelection(x, y)) return;
    if (press && button === 0 && !this.screenVisible && !this.overlay && y > 0 && y < this.liveStartRow && x > 0 && x <= this.paneCols()) {
      this.selectionEntry = this.transcriptRows.get(y);
      const entry = this.selectionEntry;
      this.selectionMark = entry ? { entry, x } : undefined;
      const isControl = entry?.through !== undefined || entry && this.toolRegions.some(region => entry.id >= region.start && entry.id <= region.end);
      const previous = this.lastTextClick;
      const doubleClick = !isControl && previous && Date.now() - previous.at <= 400 && previous.y === y && Math.abs(previous.x - x) <= 1;
      this.lastTextClick = isControl || doubleClick ? undefined : { x, y, at: Date.now() };
      const columns = this.sidebarActive ? this.paneCols() : Infinity;
      if (doubleClick && this.textSelection.selectWord(x, y, this.paintedRows, columns)) this.render();
      else this.textSelection.begin(x, y, this.paintedRows, columns);
      return;
    }
    if (this.screenVisible) {
      const sideways = press ? horizontalWheel(button) : 0;
      if (sideways && (this.screen!.scrollHorizontal || button & 2)) { this.screen!.scrollHorizontal?.(sideways); this.queueScrollRender(); return; }
      if (press && (button & 0b1000000)) { this.screen!.scroll(button & 1 ? wheelLines() : -wheelLines()); this.queueScrollRender(); }
      return;
    }
    if ((button & 0b1000010) === 0b1000010) return;
    if (button & 0b1000000) { if (press) this.scrollBy(button & 1 ? -wheelLines() : wheelLines()); return; }
    if (!press) return;
    if (button & 0b0100000) return;
    if ((button & 0b11) !== 0) return;
    const lay = this.lastLayout;
    if (!lay || this.overlay) return;
    const slashHit = this.slashRows.get(y - this.liveStartRow);
    if (slashHit !== undefined && this.slashChoices().length) {
      this.slashIndex = slashHit; this.acceptSlash(!("replace" in (this.slashChoices()[slashHit] ?? {}))); return;
    }
    if (lay.backToBottom && y - this.liveStartRow === lay.backToBottom.row
      && x >= lay.backToBottom.start && x <= lay.backToBottom.end) { this.jumpToBottom(); return; }
    const questionRow = y - this.liveStartRow - lay.questionStart;
    if (questionRow >= 0 && questionRow < lay.questionRows) {
      this.questions.click(questionRow);
      return;
    }
    if (lay.inputRows === 0) return;
    const within = (y - this.liveStartRow) - lay.inputStart;
    if (within < 0 || within >= lay.inputRows) return;
    const rowStart = lay.rowStarts[within] ?? this.buffer.length;
    const rowLen = lay.rowLengths[within] ?? 0;
    const col = Math.max(0, Math.min((x - 1) - lay.prefixCols, rowLen));
    this.cursor = Math.max(0, Math.min(this.buffer.length, rowStart + col));
    this.render();
  }

  private moveComposerRow(direction: -1 | 1): boolean {
    const wrapped = wrapInput(this.buffer, this.cursor, this.lastLayout?.textWidth ?? this.buffer.length + 1);
    const row = wrapped.crow + direction;
    if (row < 0 || row >= wrapped.rows.length) return false;
    this.cursor = wrapped.starts[row]! + Math.min(wrapped.ccol, wrapped.rows[row]!.length);
    this.render(); return true;
  }

  private onUp(): void {
    if (this.moveComposerRow(-1)) return;
    if (!this.buffer && this.histIdx === -1) {
      const queued = this.composerQueue.recallLast();
      if (queued) {
        this.inputGeneration += 1;
        this.buffer = queued.text;
        this.cursor = queued.text.length;
        this.draft = "";
        this.render();
        return;
      }
    }
    this.historyPrev();
  }

  private onDown(): void {
    if (this.moveComposerRow(1)) return;
    this.historyNext();
  }

  private readonly killRing = new KillRing();
  private cut(mutate: () => void): void {
    const before = { text: this.buffer, cursor: this.cursor }, keeps = this.editsMessage;
    this.edit(() => { mutate(); if (keeps) this.killRing.cut(before, { text: this.buffer, cursor: this.cursor }); });
  }
  private insertText(text: string): void {
    this.edit(() => { this.buffer = this.buffer.slice(0, this.cursor) + text + this.buffer.slice(this.cursor); this.cursor += text.length; });
  }

  private edit(mutate: () => void): void {
    this.lastEditAt = Date.now();
    const text=this.buffer,cursor=this.cursor,generation=this.inputGeneration,session=this.agentSessions?.activeId;
    const recording=this.editsMessage;
    mutate();
    if(recording)this.composerHistory.record(this.historyName,{text,cursor},{text:this.buffer,cursor:this.cursor},this.vim?.mode==="insert"&&!this.queueEditor?this.insertRun:undefined);
    this.render();
    if(!this.h.onPromptEdit || this.queueEditor || this.overlay || this.screenVisible || session&&session!=="main" || text===this.buffer)return;
    const after=this.buffer,afterCursor=this.cursor;
    let start=0;while(start<text.length&&start<after.length&&text[start]===after[start])start++;
    let suffix=0;while(suffix<text.length-start&&suffix<after.length-start&&text[text.length-1-suffix]===after[after.length-1-suffix])suffix++;
    void this.h.onPromptEdit({text,cursor,start,end:text.length-suffix,inputText:after.slice(start,after.length-suffix),origin:{kind:"composer"}}).then(result=>{
      if(this.inputGeneration!==generation||this.buffer!==after||this.cursor!==afterCursor||this.agentSessions?.activeId!==session)return;
      if(typeof result.text!=="string"||result.text.length>256000||!Number.isInteger(result.cursor)||result.cursor<0||result.cursor>result.text.length)return;
      if(this.buffer===result.text&&this.cursor===result.cursor)return;
      this.buffer=result.text;this.cursor=result.cursor;this.render();
    }).catch(()=>{});
  }

  private promptChanged(origin: { kind: "history" | "clear" | "undo" | "app" } | { kind: "plugin"; name: string }): void {
    if (this.composerSession !== "main" || this.workerVisible) return;
    this.h.onPromptChange?.({ text: this.buffer, cursor: this.cursor, origin });
  }

  private deleteWord(): void {
    const left = this.buffer.slice(0, this.cursor).replace(/\s*\S+\s*$/, "");
    this.buffer = left + this.buffer.slice(this.cursor);
    this.cursor = left.length;
  }

  private deleteWordForward(): void {
    const right = this.buffer.slice(this.cursor).replace(/^\s*\S+\s*/, "");
    this.buffer = this.buffer.slice(0, this.cursor) + right;
  }

  private complete(): void {
    const next = this.h.completion(this.buffer);
    if (next === null || next === this.buffer) return;
    this.buffer = next;
    this.cursor = next.length;
    this.render(); this.promptChanged({ kind: "app" });
  }

  restoreClearedDraft(): boolean {
    const saved = this.clearedDraft;
    if (!saved || this.buffer || this.histIdx !== -1) return false;
    this.clearedDraft = null;
    this.buffer = saved.buffer;
    this.cursor = Math.min(saved.cursor, saved.buffer.length);
    this.render(); this.promptChanged({ kind: "undo" });
    return true;
  }

  private historyPrev(): void {
    if (this.restoreClearedDraft()) return;
    if (!this.history.length) return;
    if (this.histIdx === -1) this.draft = this.buffer;
    this.histIdx = this.histIdx === -1 ? this.history.length - 1 : Math.max(0, this.histIdx - 1);
    this.buffer = this.history[this.histIdx] ?? "";
    this.cursor = this.buffer.length;
    this.render(); this.promptChanged({ kind: "history" });
  }

  private historyNext(): void {
    if (this.histIdx === -1) return;
    this.histIdx += 1;
    if (this.histIdx >= this.history.length) { this.histIdx = -1; this.buffer = this.draft; }
    else this.buffer = this.history[this.histIdx] ?? "";
    this.cursor = this.buffer.length;
    this.render(); this.promptChanged({ kind: "history" });
  }

  private onCtrlC(): void {
    if (this.modal) { this.resolveModal(null); return; }
    const action = this.workerVisible ? (this.agentSessions!.session.running ? "stop" : this.buffer ? "clear" : "quit")
      : this.running ? "stop" : this.buffer ? "clear" : "quit";
    if (this.ctrlCConfirmation?.action === action && Date.now() < this.ctrlCConfirmation.until) {
      this.cancelCtrlC();
      if (action === "stop") { this.stopRun(); this.render(); return; }
      if (action === "clear") { this.clearedDraft = { buffer: this.buffer, cursor: this.cursor }; this.inputGeneration++; this.buffer = ""; this.cursor = 0; this.histIdx = -1; this.render(); this.promptChanged({ kind: "clear" }); return; }
      if (this.workerVisible) { this.agentSessions!.returnToMain(); this.screen = null; this.render(); }
      else this.quit();
      return;
    }
    this.cancelCtrlC();
    this.ctrlCConfirmation = { action, until: Date.now() + 2000 };
    this.ctrlCTimer = setTimeout(() => { this.cancelCtrlC(); if (this.active) this.render(); }, 2000);
    this.render();
  }

  private cancelCtrlC(): void {
    if (this.ctrlCTimer) clearTimeout(this.ctrlCTimer);
    this.ctrlCTimer = undefined;
    this.ctrlCConfirmation = null;
  }

  stopTurn(source: "user" | "session" | "system"): boolean {
    if (!this.running || this.workerVisible) return false;
    this.stopRun(false, source); this.render();
    return true;
  }

  private stopRun(restorePrompt = false, source: "user" | "session" | "system" = "user"): void {
    this.cancelCtrlC();
    if (!this.workerVisible) this.h.onStop?.({ isTurnRunning: this.running, source, via: "terminal" });
    if (this.workerVisible) {
      const session = this.agentSessions!.session;
      this.composerQueue.paused = true;
      const result = this.h.onSessionStop?.(session);
      this.h.review?.sessions.notify(session.id, result?.ok ? tr("Interruzione richiesta", "Stop requested") : result?.error ?? tr("Interruzione non disponibile", "Stop unavailable"));
      return;
    }
    const pending = this.recoverablePrompt;
    if (restorePrompt && pending && pending.controller === this.runAbort && !pending.responded
      && !pending.controller.signal.aborted && this.composerSession === "main" && !this.buffer) {
      pending.restored = true;
      this.inputGeneration++;
      this.buffer = pending.text;
      this.cursor = this.buffer.length;
      this.histIdx = -1;
      this.draft = "";
    }
    const queued = this.queue.length;
    this.queue.paused = true;
    this.runAbort?.abort();
    if (queued) this.setRoomStatus(withKeys(tr("Lavoro interrotto. {queued} messaggi conservati in pausa · Alt+Q o /queue per gestirli.", "Work interrupted. {queued} messages paused · Alt+Q or /queue to manage.", { queued })), "done");
  }

  queueQuestion(title: string, options?: readonly string[], signal?: AbortSignal, multiple = false): Promise<string | null> {
    if (!this.active) return Promise.resolve(null);
    return this.questions.enqueue(title, options, signal, multiple);
  }

  promptInput(label: string, options?: PanelInputOptions): Promise<string | null> {
    if (!this.active || options?.signal?.aborted) return Promise.resolve(null);
    this.inputGeneration++;
    this.cancelCtrlC();
    const labelRows = wrapText(label, Math.max(2, this.displayCols() - 3), true);
    if (labelRows.length > Math.max(2, Math.floor(this.rows() / 3))) {
      const style = this.h.statusStyle ?? ((s: string) => s);
      this.write("\n" + labelRows.map(line => style("  " + line)).join("\n") + "\n");
      label = tr("Rispondi qui · Invio conferma · Esc annulla", "Reply here · Enter confirm · Esc cancel");
    }
    const draft = { buffer: this.buffer, cursor: this.cursor, histIdx: this.histIdx };
    this.buffer = options?.initialValue ?? "";
    this.cursor = this.buffer.length;
    this.histIdx = -1;
    return new Promise<string | null>((resolve) => {
      const abort = () => { if (this.modal?.resolve === finish) this.resolveModal(null); };
      const finish = (value: string | null) => { options?.signal?.removeEventListener("abort", abort); resolve(value); };
      this.modal = { label, resolve: finish, draft, options };
      options?.signal?.addEventListener("abort", abort, { once: true });
      this.render();
    });
  }

  private resolveModal(value: string | null): void {
    const m = this.modal;
    if (!m) return;
    if (value !== null && m.options?.maxLength && value.trim().length > m.options.maxLength) {
      m.error = tr("Massimo {count} caratteri · Esc annulla", "Maximum {count} characters · Esc cancel", { count: m.options.maxLength });
      this.render(); return;
    }
    this.modal = null;
    this.buffer = m.draft.buffer;
    this.cursor = m.draft.cursor;
    this.histIdx = m.draft.histIdx;
    this.render();
    m.resolve(value);
    this.startNextQueued();
  }

  private submit(immediate = false, delivery?: "after-turn" | "during-turn"): void {
    if (this.modal) { this.resolveModal(this.buffer); return; }
    if (this.capturingImage) {
      this.deferredImageSubmit = Boolean(this.deferredImageSubmit || immediate);
      return;
    }
    if (this.queueEditor) { this.finishQueueEdit(true, immediate); return; }
    if (this.vim) this.vim = vimSubmitted(this.vim);
    const line = this.buffer;
    this.composerHistory.forget(this.historyName);
    this.buffer = "";
    this.cursor = 0;
    this.histIdx = -1;
    if (!line.trim()) {
      if (this.workerVisible) {
        const queue = this.composerQueue;
        const next = queue.items()[0];
        if (immediate && next) queue.sendNow(next.id); else queue.paused = false;
        this.h.wakeSession?.(this.agentSessions!.session); this.render(); return;
      }
      if (immediate) {
        const next = this.queue.items().find(entry => !entry.text.trimStart().startsWith("/"));
        if (next) this.queue.sendNow(next.id);
      } else if (!this.running && this.queue.paused) this.queue.paused = false;
      this.startNextQueued();
      this.render();
      return;
    }
    if (/^\/(?:queue|coda)\s*$/i.test(line.trim())) { this.showQueue(); return; }
    if (/^\/(?:agents|agenti)\s*$/i.test(line.trim())) { this.showAgents(); return; }
    const chatCommand = /^\/chat(?:\s+(\S+(?:\s+[1-9])?))?\s*$/i.exec(line.trim());
    if (chatCommand && this.h.onChatCommand) { this.h.onChatCommand(chatCommand[1] ?? "", this.sidebarActive); this.render(); return; }
    const review = /^\/(?:review|revisione)(?:\s+(\S+))?\s*$/i.exec(line.trim());
    if (review && this.h.createReviewScreen) { this.showReview(review[1]); return; }
    if (this.workerVisible) {
      const session = this.agentSessions!.session, { onSessionCommand } = this.h;
      if (session.chat && onSessionCommand && line.trimStart().startsWith("/")) {
        const state = this.viewedConversation;
        const folds: ConversationFolds = { expandFold: id => this.inConversation(state, () => this.expandFold(id)), expandAllFolds: () => this.inConversation(state, () => this.expandAllFolds()) };
        this.runLiveCommand(line.trim(), (command, signal) => onSessionCommand(session, command, signal, folds));
        this.render(); return;
      }
      const queue = !line.trimStart().startsWith("/") ? this.ensureWorkerQueue() : undefined;
      if (queue) {
        try {
          queue.add(line, immediate ? "immediate" : delivery ?? "during-turn");
          if (session.running) this.h.onSessionBackground?.(session);
          if (!session.running) queue.paused = false;
          const result = queue.paused ? undefined : this.h.wakeSession?.(session);
          if (result && !result.ok) this.h.review?.sessions.notify(session.id, result.error ?? tr("Ora non si può inviare", "Cannot send right now"));
        } catch (error) { this.buffer = line; this.cursor = line.length; this.h.review?.sessions.notify(session.id, String(error)); }
        this.render(); return;
      }
      const result = this.h.onSessionSubmit?.(session, line,
        this.h.prepareQueuedInput?.(line) ?? [{ type: "text", text: line }], immediate);
      if (result?.ok) {
        this.history.push(line);
        if (session.running && !line.trimStart().startsWith("/")) this.h.onSessionBackground?.(session);
      }
      else { this.buffer = line; this.cursor = line.length; }
      if (!result?.ok || !session.chat) this.h.review?.sessions.notify(session.id, result?.ok ? tr("Messaggio in attesa di consegna", "Message awaiting delivery")
        : result?.error ?? tr("Invio non disponibile", "Send unavailable"));
      this.render();
      return;
    }
    this.dispatch(line, immediate, delivery);
  }

  private backgroundForSubmittedPrompt(): void {
    const foreground = this.h.foregroundProcesses?.() ?? [];
    if (this.h.onDetachProcess) {
      for (const task of foreground) this.h.onDetachProcess(task.id);
    } else if (this.h.runningHint?.()) this.h.onBackground?.();
  }

  private dispatch(line: string, immediate = false, delivery?: "after-turn" | "during-turn"): void {
    if (line.trimStart().startsWith("/") && (this.running || this.commandPending)) {
      if (!this.h.queueCommandDuringRun?.(line)) { this.runLiveCommand(line.trim()); return; }
      delivery = "after-turn";
    }
    if (!this.running && line.trimStart().startsWith("/")) { this.runLine(line); return; }
    if (delivery === "after-turn" || this.running || this.commandPending || this.queue.length) {
      try {
        this.queue.add(line, immediate ? "immediate" : delivery ?? (this.running ? "during-turn" : "after-turn"));
        if (!this.running && !immediate) this.queue.paused = false;
        this.h.onQueued?.(line);
        if (this.running && line !== RUNTIME_EVENT_WAKE && !line.trimStart().startsWith("/")) this.backgroundForSubmittedPrompt();
      }
      catch (error) {
        this.buffer = line;
        this.cursor = line.length;
        this.reportFailure(`${tr("Messaggio non accodato", "Message not queued")}: ${errorText(error)}`);
      }
      this.startNextQueued();
      this.render();
      return;
    }
    this.queue.paused = false;
    this.runLine(line);
  }

  private startNextQueued(): void {
    if (!this.active || this.quitting || this.running || this.commandPending || this.modal || this.overlay || this.queueEditor) return;
    const next = this.queue.takeNext();
    if (next) { this.h.onDequeue?.(next.text); this.runLine(next.text, true, next); }
  }

  private runLiveCommand(line: string, run = this.h.onCommandDuringRun): void {
    if (this.commandPending) {
      this.buffer = line;
      this.cursor = line.length;
      this.setRoomStatus(tr("Chiudi prima il comando aperto.", "Close the open command first."), "done");
      return;
    }
    if (!run) {
      this.setRoomStatus(tr("Comando non disponibile durante il lavoro. Riprova a fine turno.", "Command unavailable while working. Retry after the turn."), "done");
      return;
    }
    if (line !== PALETTE_LINE) this.history.push(line);
    this.commandPending = true;
    const signal = new AbortController().signal;
    Promise.resolve().then(() => run(line, signal))
      .catch(error => this.reportFailure(`${tr("Errore", "Error")}: ${errorText(error)}`))
      .finally(() => {
        this.commandPending = false;
        if (!this.active) return;
        this.startNextQueued();
        this.render();
      });
  }

  canIdleCompact(): boolean {
    return this.active && !this.quitting && !this.paused && !this.running && !this.commandPending && !this.modal && !this.overlay
      && !this.screen && !this.queueEditor && !this.questions.count && !this.queue.length && !this.textSelection.dragging
      && Date.now() - this.lastInteractionAt >= 30_000;
  }

  async runMaintenance(task: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (!this.canIdleCompact()) return;
    await this.runUiTask(task);
  }

  async runQueuedCommand(task: (signal: AbortSignal) => Promise<void>): Promise<boolean> {
    if (!this.active || this.quitting || this.paused || this.running || this.commandPending || this.modal || this.overlay || this.screen
      || this.queueEditor || this.questions.count || this.queue.length || this.textSelection.dragging || this.composerSession !== "main") return false;
    await this.runUiTask(task); return true;
  }

  async runStartup(task: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (!this.active || this.quitting || this.running || this.paused || this.modal || this.overlay || this.screen) return;
    await this.runUiTask(task);
  }

  private async runUiTask(task: (signal: AbortSignal) => Promise<void>): Promise<void> {
    const controller = new AbortController();
    this.running = true; this.runAbort = controller;
    try { await task(controller.signal); }
    finally {
      this.running = false; this.runAbort = undefined;
      this.setCompacting(false); this.setStatus(null);
      if (this.active) { this.startNextQueued(); this.render(); }
    }
  }

  private runLine(line: string, fromQueue = false, queued?: QueuedPrompt): void {
    this.inConversation(this.mainConversation, () => this.beginRun(line, fromQueue, queued));
  }

  private beginRun(line: string, fromQueue: boolean, queued?: QueuedPrompt): void {
    this.promptSuggestion = null;
    this.setRoomStatus(null);
    if(line!==RUNTIME_EVENT_WAKE&&line!==PALETTE_LINE)(this.composerSession === "main" ? this.history : this.sessionDrafts.get("main")?.history)?.push(line);
    this.running = true;
    this.awaitingFirstOutput = line !== RUNTIME_EVENT_WAKE && !line.trimStart().startsWith("/");
    if (this.active && !this.spinnerTimer) this.spinnerTimer = setInterval(() => { this.frame += motionStep(); this.render(); }, STATUS_FRAME_MS);
    this.startedAt = Date.now();
    this.generationProgress = null;
    const ac = new AbortController();
    this.runAbort = ac;
    this.recoverablePrompt = line !== RUNTIME_EVENT_WAKE && !line.trimStart().startsWith("/")
      ? { text: line, controller: ac, responded: false } : undefined;
    if(line!==RUNTIME_EVENT_WAKE)this.h.onTurnStart?.(line);
    this.render();
    Promise.resolve().then(() => this.h.onSubmit(line, ac.signal, fromQueue, queued))
      .catch(error => {
        this.promptSuggestion = null;
        this.queue.paused = true;
        if (ac.signal.aborted) return;
        this.reportFailure(`${tr("Errore", "Error")}: ${errorText(error)}. ${tr("Coda in pausa.", "Queue paused.")}`);
      })
      .finally(() => {
        this.cancelCtrlC();
        this.runAbort = undefined;
        const recovered = this.recoverablePrompt;
        const withdrawn = recovered?.controller === ac && recovered.restored && !recovered.responded;
        if (withdrawn) this.withdrawPromptEchoes(recovered.echoes ?? []);
        this.recoverablePrompt = undefined;
        this.running = false;
        this.awaitingFirstOutput = false;
        if (ac.signal.aborted) this.promptSuggestion = null;
        this.setStatus(null);
        if (!this.active) return;
        if (ac.signal.aborted && !withdrawn && !line.trimStart().startsWith("/"))
          this.write(interruptionNotice(this.displayCols(), this.h.statusStyle));
        this.startNextQueued();
        this.render();
      });
  }

  private quit(): void {
    if (!this.active || this.quitting) return;
    if (!this.h.beforeQuit) { this.finishQuit(); return; }
    this.quitting = true;
    void Promise.resolve().then(() => this.h.beforeQuit!()).then(proceed => {
      this.quitting = false;
      if (proceed) this.finishQuit();
      else { this.startNextQueued(); this.render(); }
    }).catch(error => {
      this.quitting = false;
      this.reportFailure(String(error));
    });
  }

  private finishQuit(): void {
    if (!this.active) return;
    this.screen?.dispose?.();
    this.title.restore();
    this.tabProgress.clear();
    this.h.themeFollow?.stop();
    this.pointerShape.set(false);
    this.active = false;
    this.runAbort?.abort();
    this.namingNotice.clear();
    this.sessionsUnsubscribe?.();
    this.messagesUnsubscribe?.();
    if (this.sessionsTimer) clearInterval(this.sessionsTimer);
    this.sessionViews?.dispose();
    this.questions.clear();
    if (this.welcomeTimer) { clearInterval(this.welcomeTimer); this.welcomeTimer = undefined; }
    this.clearPendingEscape();
    this.cancelCtrlC();
    if (this.spinnerTimer) { clearInterval(this.spinnerTimer); this.spinnerTimer = undefined; }
    if (this.arrowTimer) { clearTimeout(this.arrowTimer); this.arrowTimer = undefined; }
    if (this.roomTimer) { clearTimeout(this.roomTimer); this.roomTimer = undefined; }
    if (this.scrollRenderTimer) { clearTimeout(this.scrollRenderTimer); this.scrollRenderTimer = undefined; }
    if (this.dataListener) stdin.off("data", this.dataListener);
    if (this.resizeListener) { stdout.off("resize", this.resizeListener); process.off("SIGWINCH", this.resizeListener); }
    if (this.resizeTimer) { clearTimeout(this.resizeTimer); this.resizeTimer = undefined; }
    if (this.alternateScreen) { stdout.write(ALT_OFF); this.alternateScreen = false; }
    if (this.nativeScroll) stdout.write(this.nativeOutput.release());
    stdout.write(this.nativeGraphics.clear().commands);
    stdout.write(FOCUS_OFF + PASTE_OFF + VIEWPORT_RESET + NATIVE_SCROLL_MODE + "\x1b[0 q\x1b[?25h");
    this.nativeOutput.dispose();
    if (typeof stdin.setRawMode === "function") stdin.setRawMode(false);
    this.h.onQuit();
    this.quitResolve?.();
  }
}

export function wrapInput(buffer: string, cursor: number, tw: number): { rows: string[]; crow: number; ccol: number; starts: number[] } {
  const width = Math.max(1, tw);
  const segs = wrapSegments(buffer, width);
  const rows = segs.map((s) => s.text);
  const starts = segs.map((s) => s.start);

  let crow = 0;
  for (let r = 0; r < segs.length; r += 1) {
    if (segs[r]!.start <= cursor) crow = r; else break;
  }
  const seg = segs[crow]!;
  let ccol = cursor - seg.start;
  if (ccol > seg.text.length) ccol = seg.text.length;

  const last = segs[segs.length - 1]!;
  if (cursor === buffer.length && cursor > 0 && last.start + last.text.length === cursor && last.text.length >= width) {
    rows.push(""); starts.push(cursor); crow = rows.length - 1; ccol = 0;
  }
  return { rows, crow, ccol, starts };
}

function wrapSegments(buffer: string, width: number): { text: string; start: number }[] {
  if (buffer.length === 0) return [{ text: "", start: 0 }];
  const segs: { text: string; start: number }[] = [];
  let start = 0;
  const n = buffer.length;
  while (start < n) {
    let end = Math.min(start + width, n);
    const newline = buffer.indexOf("\n", start);
    if (newline >= start && newline <= end) {
      segs.push({text: buffer.slice(start, newline).replace(/\r$/, ""), start});
      start = newline + 1;
      if (start === n) segs.push({text: "", start});
      continue;
    }
    if (end < n) {
      let brk = -1;
      for (let i = end; i > start; i -= 1) {
        if (buffer[i] === " ") { brk = i; break; }
      }
      if (brk > start) {
        end = brk + 1;
      }
    }
    segs.push({ text: buffer.slice(start, end), start });
    start = end;
  }
  if (segs.length === 0) segs.push({ text: "", start: 0 });
  return segs;
}

function wordLeft(buffer: string, cursor: number): number {
  let i = cursor;
  while (i > 0 && /\s/.test(buffer[i - 1] ?? "")) i -= 1;
  while (i > 0 && !/\s/.test(buffer[i - 1] ?? "")) i -= 1;
  return i;
}

function wordRight(buffer: string, cursor: number): number {
  let i = cursor;
  const n = buffer.length;
  while (i < n && /\s/.test(buffer[i] ?? "")) i += 1;
  while (i < n && !/\s/.test(buffer[i] ?? "")) i += 1;
  return i;
}

function fmtElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function isControlChar(s: string): boolean {
  return s.length === 1 && s.charCodeAt(0) < 0x20;
}

function padEnd(value: string, width: number): string {
  return value + " ".repeat(Math.max(0, width - terminalWidth(value)));
}

export function clipVisible(s: string, max: number): string {
  if (max <= 0) return "";
  let out = "";
  let vis = 0;
  let i = 0;
  while (i < s.length) {
    if (s[i] === "\x1b") {
      const rest = s.slice(i);
      const sgr = /^\x1b\[[0-9;]*m/.exec(rest);
      const osc = /^\x1b\][\s\S]*?(?:\x07|\x1b\\)/.exec(rest);
      const csi = /^\x1b\[[0-9;?]*[A-Za-z]/.exec(rest);
      const seq = sgr?.[0] ?? osc?.[0] ?? csi?.[0];
      if (seq) { out += seq; i += seq.length; continue; }
      i += 1;
      continue;
    }
    if (vis >= max) { out += "\x1b[0m\x1b]8;;\x1b\\"; return out; }
    out += s[i];
    vis += 1;
    i += 1;
  }
  return out;
}

const HEADER_GAP_MIN_ROWS = 28;
const LIVE_FILE_FRAME_ROWS = 7;
function scrollHint(line: string, hint: string, width: number): string {
  const room = width - terminalWidth(line) - hint.length - 2;
  if (room < 1) return line;
  return line + " ".repeat(room) + hint;
}
