import type { GenerationProgress } from "./generation-progress.js";
import type { LiveCommandOutput } from "./live-command-output.js";
import type { ReviewStore } from "./review-store.js";
import type { TranscriptVerbosity } from "./transcript-verbosity.js";
import { ConversationColors } from "./conversation-colors.js";
import { MeasuredRows } from "./measured-rows.js";
import { NativeScrollback, type ScrollbackLine } from "./native-scrollback.js";
import { PromptViewport } from "./prompt-viewport.js";
import type { Chapters } from "./task-chapters.js";

export interface ConversationFold { id: number; start: number; end: number; summary: string; expanded: boolean; open: boolean; key?: string }

export class ConversationState {
  callStore: ReviewStore | undefined = undefined;
  log: string[] = [];
  logIds: number[] = [];
  logSeq = 0;
  logRevision = 0;
  dirtyFrom = 0;
  layoutColumns = 0;
  conversationColors = new ConversationColors();
  nativeOutput = new NativeScrollback();
  conversationRenderer: ((columns: number) => string) | undefined = undefined;
  conversationColumns = 0;
  replayFolds: readonly { start: number; end: number; summary: string; key: string }[] = [];
  replayRegions: readonly { start: number; end: number; callId: string }[] = [];
  folds: ConversationFold[] = [];
  foldSeq = 0;
  toolRegions: { start: number; end: number; callId: string }[] = [];
  expandedTools = new Set<string>();
  openRuns = new Set<string>();
  runButtons = new Map<number, readonly string[]>();
  runSummaries = new Map<number, string>();
  runOfCall = new Map<string, readonly string[]>();
  mergedFolds = new Map<number, string>();
  renderedEntries: readonly ScrollbackLine[] = [];
  renderedLogRevision = -1;
  renderedLogCache: readonly string[] = [];
  renderedVerbosity: TranscriptVerbosity | undefined = undefined;
  reasoningTail: { readonly fold: number; readonly start: number; readonly at: number } | undefined = undefined;
  transcriptRows = new Map<number, ScrollbackLine>();
  resultPreviews = new Map<string, { readonly source: string; readonly width: number; readonly failed: boolean; readonly count: number; readonly headline: string }>();
  promptViewport = new PromptViewport();
  promptTarget: { id: number; offset: number } | undefined = undefined;
  expandedPrompt: number | undefined = undefined;
  scrollOffset = 0;
  maxScrollOffset = 0;
  scrollAnchor: ScrollbackLine | undefined = undefined;
  newActivityCount = 0;
  generationProgress: GenerationProgress | null = null;
  awaitingFirstOutput = false;
  streamingRows: readonly string[] = [];
  backgroundReads = new Map<string, { id: string; since: number; owner: string }>();
  commandBackgrounds = new Map<string, { anchor: number; command: string; expanded: boolean; output: LiveCommandOutput }>();
  liveRows = new Map<number, { readonly key: string; readonly rows: (columns: number) => readonly string[] }>();
  liveRowsVersion = 0;
  chapters: Chapters = [];
  replayChapters: Chapters = [];
  chapterToggles = new Map<number, boolean>();
  chaptersHeld = new Set<number>();
  chapterRails = new WeakMap<ScrollbackLine, readonly ScrollbackLine[]>();
  chapterCache: { readonly source: readonly ScrollbackLine[]; readonly columns: number; readonly entries: readonly ScrollbackLine[] } | undefined = undefined;
  chapterCounts: { readonly regions: number; readonly counts: Map<string, number> } = { regions: -1, counts: new Map() };
  turnActive = false;
  turnSettling = false;
  railInset = 0;
  liveRowsCache: { readonly source: readonly ScrollbackLine[]; readonly version: number; readonly columns: number; readonly entries: readonly ScrollbackLine[] } | undefined = undefined;
  measuredRows = new MeasuredRows();
  sidebarWrapRows = { width: -1, rows: new Map<string, readonly string[]>() };
  sidebarWrapSource: readonly ScrollbackLine[] | null = null;
  sidebarWrapResult: readonly ScrollbackLine[] = [];
}

export interface ConversationHost extends ConversationState {}

export abstract class ConversationHost {
  protected readonly mainConversation = new ConversationState();
  protected conversation = this.mainConversation;

  protected inConversation<T>(state: ConversationState, run: () => T): T {
    const previous = this.conversation;
    this.conversation = state;
    try { return run(); } finally { this.conversation = previous; }
  }
}

for (const key of Object.keys(new ConversationState()) as (keyof ConversationState)[]) {
  Object.defineProperty(ConversationHost.prototype, key, {
    configurable: true,
    get(this: { conversation: ConversationState }) { return this.conversation[key]; },
    set(this: { conversation: ConversationState }, value: never) { this.conversation[key] = value; },
  });
}
