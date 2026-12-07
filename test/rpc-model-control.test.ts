import { describe, expect, test } from "bun:test";
import { createModelControl, RpcModelError, type RpcModelHost } from "../src/rpc/model-control.js";
import type { TalosEffort } from "../src/core/config.js";

function fakeHost(model = "anthropic/claude-opus-5-5", effort: TalosEffort = "high") {
  const switched: string[] = [];
  const providers = [
    { id: "anthropic", models: ["claude-opus-5-5", "claude-sonnet-5"] },
    { id: "openai", models: ["gpt-6"] },
  ];
  const host: RpcModelHost & { refreshed: number } = {
    refreshed: 0,
    config: { model, effort },
    providers: {
      list: () => providers,
      resolve: (name: string) => {
        const [providerId, id] = name.includes("/") ? name.split("/") : [undefined, name];
        const provider = providers.find((p) => (providerId ? p.id === providerId : p.models.includes(id!)) && p.models.includes(id!));
        return provider ? { provider, modelId: id! } : null;
      },
    },
    setModel(next: string) {
      switched.push(next);
      host.config = { ...host.config, model: next };
    },
    async refreshModels() {
      host.refreshed += 1;
    },
    deps: () => ({ marker: host.config.model }) as never,
  };
  return { host, switched };
}

const efforts = (model: string) => (model.includes("opus") ? ["", "low", "medium", "high", "max"] : model.includes("gpt") ? ["", "low", "high"] : [""]);

describe("createModelControl", () => {
  test("descrive modello completo, effort supportati ed elenco ordinato", async () => {
    const { host } = fakeHost("claude-opus-5-5");
    const state = await createModelControl(host, efforts).describe();
    expect(state).toEqual({
      model: "anthropic/claude-opus-5-5",
      effort: "high",
      efforts: ["", "low", "medium", "high", "max"],
      models: ["anthropic/claude-opus-5-5", "anthropic/claude-sonnet-5", "openai/gpt-6"],
    });
    expect(host.refreshed).toBe(0);
    await createModelControl(host, efforts).describe(true);
    expect(host.refreshed).toBe(1);
  });

  test("cambia modello e azzera un effort che il nuovo modello non supporta", () => {
    const { host, switched } = fakeHost("anthropic/claude-opus-5-5", "max");
    const state = createModelControl(host, efforts).apply({ model: "openai/gpt-6" });
    expect(switched).toEqual(["openai/gpt-6"]);
    expect(state.model).toBe("openai/gpt-6");
    expect(state.effort).toBe("");
    expect(host.config.effort).toBe("");
  });

  test("imposta l'effort supportato senza cambiare modello", () => {
    const { host, switched } = fakeHost();
    const state = createModelControl(host, efforts).apply({ effort: "low" });
    expect(switched).toEqual([]);
    expect(state.effort).toBe("low");
    expect(host.config.effort).toBe("low");
  });

  test("rifiuta modelli sconosciuti ed effort non supportati senza toccare la config", () => {
    const { host, switched } = fakeHost();
    const control = createModelControl(host, efforts);
    expect(() => control.apply({ model: "nessuno/modello" })).toThrow(RpcModelError);
    expect(() => control.apply({ effort: "xhigh" })).toThrow(RpcModelError);
    expect(() => control.apply({ model: 42 })).toThrow(RpcModelError);
    expect(switched).toEqual([]);
    expect(host.config).toEqual({ model: "anthropic/claude-opus-5-5", effort: "high" });
  });

  test("le deps del turno vedono il modello appena scelto", () => {
    const { host } = fakeHost();
    const control = createModelControl(host, efforts);
    control.apply({ model: "anthropic/claude-sonnet-5" });
    expect(control.deps(async () => true)).toEqual({ marker: "anthropic/claude-sonnet-5" } as never);
  });
});
