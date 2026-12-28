import type { AgentDeps } from "../core/agent.js";
import type { TalosEffort } from "../core/config.js";
import { modelVisibility } from "../core/hidden-models.js";
import { modelEfforts } from "../providers/model-effort.js";

export interface RpcModelState {
  readonly model: string;
  readonly effort: string;
  readonly efforts: readonly string[];
  readonly models: readonly string[];
}

export interface RpcModelChange {
  readonly model?: unknown;
  readonly effort?: unknown;
}

export interface RpcModelHost {
  config: { readonly model: string; readonly effort: TalosEffort };
  readonly env?: NodeJS.ProcessEnv;
  readonly providers: {
    list(): readonly { readonly id: string; readonly models: readonly string[] }[];
    resolve(model: string): { readonly provider: { readonly id: string }; readonly modelId: string } | null;
  };
  approveModel?(model: string): Promise<void>;
  setModel(model: string): void;
  refreshModels?(options?: { signal?: AbortSignal }): Promise<void>;
  deps(confirm: AgentDeps["confirm"]): AgentDeps;
}

export interface RpcModelControl {
  describe(refresh?: boolean): Promise<RpcModelState>;
  approve?(change: RpcModelChange): Promise<void>;
  apply(change: RpcModelChange): RpcModelState;
  deps(confirm: AgentDeps["confirm"]): AgentDeps;
}

export class RpcModelError extends Error {}

function fullModelId(host: RpcModelHost, model: string): string | null {
  const resolved = host.providers.resolve(model);
  return resolved ? `${resolved.provider.id}/${resolved.modelId}` : null;
}

export function createModelControl(
  host: RpcModelHost,
  efforts: (fullModel: string) => readonly string[] = modelEfforts,
): RpcModelControl {
  const state = (): RpcModelState => {
    const model = fullModelId(host, host.config.model) ?? host.config.model;
    const levels = efforts(model), visible = modelVisibility(host.env, [model]);
    const models = [...new Set(host.providers.list().flatMap((provider) => provider.models.map((id) => `${provider.id}/${id}`)))].filter((id) => visible(id) && host.providers.resolve(id) !== null).sort();
    return { model, effort: levels.includes(host.config.effort) ? host.config.effort : "", efforts: levels, models };
  };
  return {
    async describe(refresh = false) {
      if (refresh && host.refreshModels) await host.refreshModels({ signal: AbortSignal.timeout(15000) }).catch(() => {});
      return state();
    },
    async approve(change) {
      const requested = typeof change.model === "string" ? fullModelId(host, change.model.trim()) : null;
      if (!requested || requested === (fullModelId(host, host.config.model) ?? host.config.model)) return;
      try { await host.approveModel?.(requested); } catch (error) { throw new RpcModelError((error as Error).message); }
    },
    apply(change) {
      let model = fullModelId(host, host.config.model) ?? host.config.model;
      if (change.model !== undefined) {
        const requested = typeof change.model === "string" ? fullModelId(host, change.model.trim()) : null;
        if (!requested) throw new RpcModelError(`modello non disponibile: ${String(change.model)}`);
        if (requested !== model) host.setModel(requested);
        model = requested;
      }
      const levels = efforts(model);
      if (change.effort !== undefined) {
        if (typeof change.effort !== "string" || !levels.includes(change.effort)) throw new RpcModelError(`effort non supportato da ${model}: ${String(change.effort)}`);
        host.config = { ...host.config, effort: change.effort as TalosEffort };
      } else if (!levels.includes(host.config.effort)) {
        host.config = { ...host.config, effort: "" };
      }
      return state();
    },
    deps: (confirm) => host.deps(confirm),
  };
}
