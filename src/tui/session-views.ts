import type { AgentSession, AgentSessions } from "./agent-sessions.js";
import type { TranscriptControl } from "./repl.js";
import type { TranscriptSink } from "./worker-transcripts.js";
import { ConversationState } from "./conversation-state.js";
import { ReviewStore } from "./review-store.js";
import { SessionTranscriptLayout } from "./session-transcript-layout.js";

export const SESSION_CONTROL_METHODS = ["write", "logLength", "setLogLine", "getLogLine", "fold", "openFold", "closeFold", "updateFold", "updateFoldSummary",
  "registerToolRegion", "setLiveRows", "clearLiveRows", "batchTranscript", "setBackgroundRead", "clearBackgroundRead", "registerCommandBackground",
  "appendCommandOutput", "clearCommandBackground", "replayConversation", "isReplayConversation", "refreshReplayConversation", "setReplayFolds",
  "setReplayToolRegions", "setReplayChapters", "updateTaskChapters", "setTurnActive", "transcriptPosition", "transcriptWidth",
  "quietDiscovery", "conversationWidth", "refresh"] as const;

export interface ConversationFolds {
  readonly expandFold: (id?: number) => boolean;
  readonly expandAllFolds: () => number;
}

export interface SessionViewHost {
  control(state: ConversationState): TranscriptControl;
  quietly(run: () => void): void;
}

interface SessionView {
  readonly state: ConversationState;
  readonly sink: TranscriptSink | undefined;
  readonly epoch: number;
  readonly width: number;
  consumed: number;
  at: number;
  source?: readonly string[];
}

export class SessionViews {
  private readonly views = new Map<string, SessionView>();
  private readonly plain = new SessionTranscriptLayout();

  constructor(private readonly store: AgentSessions, private readonly host: SessionViewHost) {}

  peek(id: string): ConversationState | undefined { return this.views.get(id)?.state; }

  retain(): void {
    for (const [id, view] of this.views) if (!this.store.get(id)?.live) { view.sink?.close?.(); this.views.delete(id); }
    this.plain.retain(new Set(this.views.keys()));
  }

  dispose(): void {
    for (const view of this.views.values()) view.sink?.close?.();
    this.views.clear();
  }

  show(session: AgentSession, width: number): ConversationState {
    let view = this.views.get(session.id);
    this.host.quietly(() => {
      const previous = view;
      if (!view || view.width !== width || view.epoch !== this.store.conversations.epoch) {
        view?.sink?.close?.();
        view = this.open(session.id, width);
        this.views.set(session.id, view);
      }
      this.catchUp(session, view);
      if (previous && previous !== view) keepReading(previous.state, view.state);
    });
    return view!.state;
  }

  private open(id: string, width: number): SessionView {
    const { conversations } = this.store, state = new ConversationState();
    const calls = state.callStore = new ReviewStore();
    const control = this.host.control(state), prelude = conversations.preludeOf(id);
    if (prelude) { calls.reset(prelude.history); prelude.render(control, width); }
    const view: SessionView = { state, epoch: conversations.epoch, width, consumed: 0, at: Date.now(),
      sink: conversations.sink(control, width, () => view.at) };
    return view;
  }

  private catchUp(session: AgentSession, view: SessionView): void {
    const { conversations } = this.store, { state, sink } = view;
    state.generationProgress = session.generation ?? null;
    if (!sink) { this.showPlain(session, view); return; }
    const total = conversations.count(session.id);
    if (view.consumed === total) return;
    for (const { at, event } of conversations.from(session.id, view.consumed)) {
      view.at = at;
      state.callStore!.record(event, at);
      sink(event);
      if (event.type === "done" || event.type === "error") state.callStore!.finish(event.type === "error");
    }
    view.consumed = total;
    const preview = sink.preview?.() ?? "";
    state.streamingRows = preview ? preview.replace(/\n+$/, "").split("\n") : [];
  }

  private showPlain(session: AgentSession, view: SessionView): void {
    if (view.source === session.transcript) return;
    view.source = session.transcript;
    const { state } = view;
    const lines = this.plain.lines(session.id, [session.goal, ...session.transcript], Math.max(2, view.width - 2));
    state.log = [...lines.slice(0, lines.length)];
    state.logIds = state.log.map((_, index) => index + 1);
    state.logSeq = state.log.length;
    state.dirtyFrom = 0;
    state.logRevision++;
  }
}

function keepReading(from: ConversationState, to: ConversationState): void {
  to.expandedTools = new Set(from.expandedTools);
  to.openRuns = new Set(from.openRuns);
  to.chapterToggles = new Map(from.chapterToggles);
  to.folds.forEach((fold, index) => { fold.expanded = from.folds[index]?.expanded ?? false; });
  to.scrollOffset = from.scrollOffset;
  to.newActivityCount = from.newActivityCount;
}
