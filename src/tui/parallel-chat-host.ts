import { randomUUID } from "node:crypto";
import { bootstrap, type Harness } from "../core/bootstrap.js";
import { compactNow, runTurn } from "../core/agent.js";
import { listSessions, type Session, type SessionSummary } from "../core/session.js";
import type { AgentDeps } from "../core/agent.js";
import type { ConfirmOrigin } from "../core/types.js";
import type { AgentSessions } from "./agent-sessions.js";
import type { SidebarChats } from "./chat-sidebar.js";
import type { TranscriptControl } from "./repl.js";
import { commandTurnDeps } from "./chat-commands.js";
import { tr } from "./i18n.js";
import { ParallelChats, chatIdFor, isChatId, type ChatEngine, type ParallelChat } from "./parallel-chats.js";

export interface ParallelChatHostOptions {
  readonly main: () => Harness;
  readonly sessions: () => AgentSessions;
  readonly activeId: () => string;
  readonly mainState: () => { readonly running: boolean; readonly preview: string };
  readonly confirm: (chat: ParallelChat, action: string, detail: string, signal: AbortSignal, origin?: ConfirmOrigin) => Promise<boolean>;
  readonly turnDeps?: (deps: AgentDeps) => AgentDeps;
  readonly refresh: () => void;
  readonly factory?: typeof bootstrap;
  readonly runTurn?: typeof runTurn;
  readonly compactNow?: typeof compactNow;
  readonly listSaved?: (sessionDir: string) => readonly SessionSummary[];
  readonly now?: () => number;
  readonly prepare?: (harness: Harness) => void;
  readonly replay?: (session: Session, control: TranscriptControl, width: number) => void;
}

const SAVED_TTL_MS = 5000;

export class ParallelChatHost {
  readonly chats: ParallelChats;
  private saved?: { at: number; dir: string; list: readonly SessionSummary[] };
  private permissionChain: Promise<unknown> = Promise.resolve();
  private harnesses = new Map<string, Harness>();

  constructor(private readonly o: ParallelChatHostOptions) {
    this.chats = new ParallelChats({
      open: sessionId => this.engine(sessionId),
      confirm: (chat, action, detail, signal, origin) => this.serialConfirm(chat, action, detail, signal, origin),
      onEvent: (chat, event) => {
        this.ensure(chat);
        this.o.sessions().record(event, this.now(), chat.id);
      },
      onChange: () => this.changed(),
      ...(o.now ? { now: o.now } : {}),
    });
  }

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }

  private async engine(sessionId?: string): Promise<ChatEngine> {
    const main = this.o.main();
    const env = { ...main.env, TALOS_DEFAULT_TRUST: main.projectTrusted ? "trust" : "deny" };
    const harness = await (this.o.factory ?? bootstrap)({
      clientMode: "tui", cwd: main.config.cwd, fsRoots: main.fsRoots, model: main.config.model, env,
      ...(sessionId ? { sessionId } : {}),
    });
    this.o.prepare?.(harness);
    const id = chatIdFor(harness.session.id);
    this.harnesses = new Map(this.harnesses).set(id, harness);
    this.showHistory(id, harness.session);
    return {
      sessionId: harness.session.id,
      title: () => harness.session.name,
      run: async (input, sink, signal, confirm, turn) => {
        this.shareSettings(harness);
        const deps: AgentDeps = turn ? commandTurnDeps(harness.deps(confirm), turn) : { ...harness.deps(confirm), inputMessage: { id: randomUUID() } };
        if (turn) sink({ type: "user_message", id: randomUUID(), text: turn.line, at: this.now() });
        await (this.o.runTurn ?? runTurn)(this.o.turnDeps ? this.o.turnDeps(deps) : deps, input, sink, signal);
      },
      dispose: () => { const next = new Map(this.harnesses); next.delete(id); this.harnesses = next; harness.dispose?.(); },
    };
  }

  private shareSettings(harness: Harness): void {
    const { config } = this.o.main();
    if (harness.config.model !== config.model) harness.setModel(config.model);
    const { permMode, bypassLevel, effort, fast, advisorModel, vibeMode, contextWindow, compaction, ui } = config;
    harness.config = { ...harness.config, permMode, bypassLevel, effort, fast, advisorModel, vibeMode, contextWindow, compaction, ui };
  }

  reloadProviders(): void {
    for (const harness of this.harnesses.values()) { harness.reloadProviders(); this.shareSettings(harness); }
  }

  redraw(id: string): void {
    const harness = this.harnesses.get(id);
    if (!harness) return;
    this.o.sessions().conversations.clear(id);
    this.showHistory(id, harness.session);
    this.o.refresh();
  }

  async compact(id: string, instructions?: string): Promise<boolean> {
    const harness = this.harnesses.get(id);
    if (!harness) return false;
    return this.chats.work(id, tr("Riassumo la chat", "Summarizing the chat"), (sink, signal) =>
      (this.o.compactNow ?? compactNow)(harness.deps(async () => false), signal, sink, instructions, [], "manual"));
  }

  private serialConfirm(chat: ParallelChat, action: string, detail: string, signal: AbortSignal, origin?: ConfirmOrigin): Promise<boolean> {
    const answer = this.permissionChain.then(() => signal.aborted ? false : this.o.confirm(chat, action, detail, signal, origin));
    this.permissionChain = answer.catch(() => false);
    return answer;
  }

  private ensure(chat: ParallelChat): void {
    const sessions = this.o.sessions(), current = sessions.get(chat.id);
    if (!current || current.actor !== chat.title && chat.title) sessions.openChat(chat.id, chat.title);
  }

  private changed(): void {
    const sessions = this.o.sessions(), active = this.o.activeId();
    for (const chat of this.chats.list()) {
      this.ensure(chat);
      if (chat.state !== "running" && chat.state !== "waiting" && sessions.get(chat.id)?.running) sessions.settleChat(chat.id, this.now());
      if (chat.state === "done" && chat.id === active) this.chats.markSeen(chat.id);
    }
    this.o.refresh();
  }

  async create(): Promise<ParallelChat> {
    const chat = await this.chats.open();
    this.ensure(chat);
    this.saved = undefined;
    return chat;
  }

  async resume(sessionId: string): Promise<ParallelChat | "main"> {
    if (sessionId === this.o.main().session.id) return "main";
    const chat = await this.chats.open(sessionId);
    this.ensure(chat);
    this.saved = undefined;
    return chat;
  }

  harnessFor(id: string): Harness | undefined {
    const harness = this.harnesses.get(id);
    if (harness && !this.chats.busy(id)) this.shareSettings(harness);
    return harness;
  }

  private showHistory(id: string, session: Session): void {
    const replay = this.o.replay;
    if (!replay || !session.head) return;
    const chain = [...session.nodeChain()];
    const frozen = Object.create(session, { nodeChain: { value: () => chain } }) as Session;
    this.o.sessions().conversations.prelude(id, { history: chain.map(node => node.message), render: (control, width) => replay(frozen, control, width) });
  }

  viewed(id: string): void {
    if (isChatId(id)) this.chats.markSeen(id);
  }

  ids(): readonly string[] {
    return ["main", ...this.chats.list().map(chat => chat.id)];
  }

  close(id: string): boolean {
    const closed = this.chats.close(id);
    if (closed) { this.saved = undefined; this.o.sessions().delete(id); }
    return closed;
  }

  dispose(): void {
    this.chats.closeAll();
  }

  private savedSessions(): readonly SessionSummary[] {
    const dir = this.o.main().config.sessionDir, now = this.now();
    if (!this.saved || this.saved.dir !== dir || now - this.saved.at > SAVED_TTL_MS) {
      let list: readonly SessionSummary[] = [];
      try { list = (this.o.listSaved ?? listSessions)(dir); } catch { }
      this.saved = { at: now, dir, list };
    }
    return this.saved.list;
  }

  sidebar(): Omit<SidebarChats, "view"> {
    const main = this.o.main(), active = this.o.activeId(), state = this.o.mainState();
    const busyElsewhere = new Set((main.workspaceSession?.peers() ?? []).map(peer => peer.sessionId));
    const open = this.chats.list();
    const openIds = new Set([main.session.id, ...open.map(chat => chat.sessionId)]);
    return {
      now: this.now(),
      open: [
        { id: "main", title: main.session.name ?? "", state: state.running ? "running" : "idle", preview: state.preview, active: active === "main", main: true },
        ...open.map(chat => ({ id: chat.id, title: chat.title, state: chat.state, preview: chat.preview, active: active === chat.id })),
      ],
      saved: this.savedSessions().filter(item => !openIds.has(item.id) && !busyElsewhere.has(item.id) && item.messages > 0)
        .map(item => ({ id: item.id, title: item.name ?? item.preview, updatedAt: item.updatedAt })),
    };
  }
}
