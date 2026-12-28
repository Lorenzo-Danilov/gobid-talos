import { bootstrap, type Harness } from "../core/bootstrap.js";
import { runTurn } from "../core/agent.js";
import { permitsBypass } from "../core/managed-policy.js";
import { observeModEvent } from "../core/mod-native-events.js";
import type { AgentEvent, EventSink } from "../core/types.js";
import type { BackendConfig } from "./config.js";

interface LiveConversation {
  readonly harness: Harness;
  controller: AbortController | null;
}

export class EngineBridge {
  private readonly live = new Map<string, LiveConversation>();

  constructor(private readonly config: BackendConfig) {}

  private async ensure(conversationId: string, model: string): Promise<LiveConversation> {
    const existing = this.live.get(conversationId);
    if (existing) return existing;
    const harness = await bootstrap({
      cwd: this.config.cwd,
      model,
      sessionId: conversationId,
      env: { ...process.env, TALOS_BACKEND_SESSION_DIR: this.config.sessionDir },
    });
    if (harness.config.sessionDir !== this.config.sessionDir) {
      harness.config = { ...harness.config, sessionDir: this.config.sessionDir };
      harness.loadSession(conversationId);
    }
    const live: LiveConversation = { harness, controller: null };
    this.live.set(conversationId, live);
    return live;
  }

  isBusy(conversationId: string): boolean {
    return this.live.get(conversationId)?.controller != null;
  }

  async prompt(
    conversationId: string,
    model: string,
    text: string,
    sink: EventSink,
  ): Promise<void> {
    const live = await this.ensure(conversationId, model);
    if (live.controller) {
      sink({ type: "error", message: "un giro e' gia' in corso per questa conversazione" });
      return;
    }
    const controller = new AbortController();
    live.controller = controller;
    const deps = live.harness.deps(async () => this.config.autoApprove && permitsBypass(live.harness.env));
    try {
      await runTurn(deps, text, sink, controller.signal);
    } catch (err) {
      sink({ type: "error", message: (err as Error).message });
    } finally {
      live.controller = null;
    }
  }

  async attach(conversationId: string, model: string, clientId: string): Promise<void> {
    const live = await this.ensure(conversationId, model);
    const signal = AbortSignal.timeout(5000);
    observeModEvent(live.harness.tools.middleware, "session.attach", { surface: "web", clientId }, signal);
  }

  detach(conversationId: string, clientId: string, reason: "detach" | "end" = "detach"): void {
    const live = this.live.get(conversationId);
    if (live) observeModEvent(live.harness.tools.middleware, "session.detach", { surface: "web", clientId, reason }, AbortSignal.timeout(5000));
  }

  abort(conversationId: string): boolean {
    const live = this.live.get(conversationId);
    if (live?.controller) {
      live.controller.abort();
      return true;
    }
    return false;
  }

  async promptCollect(
    conversationId: string,
    model: string,
    text: string,
  ): Promise<AgentEvent[]> {
    const events: AgentEvent[] = [];
    await this.prompt(conversationId, model, text, (e) => events.push(e));
    return events;
  }

  evict(conversationId: string): void {
    this.abort(conversationId);
    this.live.delete(conversationId);
  }
}
