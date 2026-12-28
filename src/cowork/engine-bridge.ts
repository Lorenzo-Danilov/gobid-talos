import { bootstrap, type Harness } from "../core/bootstrap.js";
import { runTurn } from "../core/agent.js";
import type { AgentEvent, EventSink } from "../core/types.js";
import type { CoworkSession, CoworkWorkspace } from "./types.js";
import { CoworkError } from "./types.js";

export type ConfirmFn = (action: string, detail: string) => Promise<boolean>;

export interface EngineRunHandle {
  abort(): void;
  done: Promise<void>;
}

export class CoworkEngine {
  private harness: Harness | null = null;
  private current: AbortController | null = null;

  private constructor(
    readonly workspaceId: string,
    readonly sessionId: string,
    private readonly opts: {
      readonly root: string;
      readonly model: string;
      readonly confirm: ConfirmFn;
      readonly env?: NodeJS.ProcessEnv;
    },
  ) {}

  static for(workspace: CoworkWorkspace, session: CoworkSession, confirm: ConfirmFn, env?: NodeJS.ProcessEnv): CoworkEngine {
    return new CoworkEngine(workspace.id, session.id, {
      root: workspace.root,
      model: session.model || workspace.model,
      confirm,
      env,
    });
  }

  private async harnessReady(): Promise<Harness> {
    if (this.harness) return this.harness;
    this.harness = await bootstrap({
      cwd: this.opts.root,
      model: this.opts.model,
      sessionId: this.sessionId,
      env: this.opts.env,
      trustPrompt: async () => true,
    });
    return this.harness;
  }

  async setModel(model: string): Promise<void> {
    await this.harness?.approveModel?.(model);
    this.harness?.setModel(model);
  }

  async historyLength(): Promise<number> {
    const h = await this.harnessReady();
    return h.session.history().length;
  }

  prompt(userText: string, onEvent: (event: AgentEvent) => void): EngineRunHandle {
    if (this.current) {
      throw new CoworkError("un giro è già in corso su questa sessione", "invalid_state");
    }
    const controller = new AbortController();
    this.current = controller;

    const sink: EventSink = (event) => {
      try {
        onEvent(event);
      } catch {
      }
    };

    const done = (async () => {
      try {
        const h = await this.harnessReady();
        const deps = h.deps(this.opts.confirm);
        await runTurn(deps, userText, sink, controller.signal);
      } catch (err) {
        sink({ type: "error", message: (err as Error).message });
      } finally {
        this.current = null;
      }
    })();

    return {
      abort: () => controller.abort(),
      done,
    };
  }

  get busy(): boolean {
    return this.current !== null;
  }

  abort(): void {
    this.current?.abort();
  }
}
