import type { ConfigurationRegistry, ConfigurationRow } from "../extensions/configuration.js";
import type { PiConfig } from "./config.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { saveGlobalSettings, type PersistableSettings } from "./settings.js";
import { modelEfforts } from "../providers/model-effort.js";
import { listVibeModes, parseVibeMode } from "./vibe-modes.js";
import { saveUpdatePolicy, UPDATE_POLICIES, updatePolicyState, type UpdatePolicy } from "./update-policy.js";
import { globalConfigPath } from "./global-config-file.js";
import { chatWidthChoices, chatWidthLabel, parseChatWidth } from "./chat-width.js";
import { parseSendKey, savedSendKey, SEND_KEYS } from "./send-key.js";
import { preferenceRows } from "./preference-rows.js";
import { CACHE_WARM, KEEP_AWAKE, switchEnabled, switchForced, VIM_KEYS } from "./saved-switch.js";

export function registerCoreConfiguration(registry: ConfigurationRegistry, options: {
  get(): PiConfig; set(config: PiConfig): void; model(value: string): void; approveModel?(value: string): Promise<void> | undefined; providers(): ProviderRegistry; env: NodeJS.ProcessEnv;
}): void {
  const owner = { plugin: "engine", tier: "core" as const };
  const save = (patch: PersistableSettings, signal: AbortSignal) => {
    signal.throwIfAborted();
    if (globalConfigPath(options.env) && !saveGlobalSettings(options.env, patch)) throw new Error("Configurazione non salvata: stato runtime conservato");
  };
  const rows: ConfigurationRow[] = [
    { key: "model", label: "Model", kind: "text", provider: owner, read: () => options.get().model,
      write: async (value, signal) => { const model = String(value); if (!options.providers().resolve(model)) throw new Error("Modello non disponibile"); await options.approveModel?.(model); save({ model }, signal); options.model(model); } },
    { key: "effort", label: "Reasoning effort", kind: "choice", provider: owner, options: () => modelEfforts(options.get().model), read: () => options.get().effort,
      write: (value, signal) => { const effort = String(value) as PiConfig["effort"]; save({ effort }, signal); options.set({ ...options.get(), effort }); } },
    { key: "autoCompact", label: "Auto compact", kind: "boolean", provider: owner, read: () => options.get().compaction.enabled,
      write: (value, signal) => { const enabled = value === true; save({ autoCompact: enabled }, signal); options.set({ ...options.get(), compaction: { ...options.get().compaction, enabled } }); } },
    { key: "window", label: "Context window", kind: "choice", provider: owner,
      options: () => ["auto", ...[...new Set([128000, 200000, 500000, 1000000, ...(options.get().contextWindow > 0 ? [options.get().contextWindow] : [])])].sort((a,b) => a-b).map(String)],
      read: () => options.get().contextWindow > 0 ? String(options.get().contextWindow) : "auto",
      write: (value, signal) => { const contextWindow = value === "auto" ? 0 : Number(value); save({ contextWindow }, signal); options.set({ ...options.get(), contextWindow }); } },
    { key: "vibe", label: "Work profile", kind: "choice", provider: owner, options: () => listVibeModes(options.env).map(mode => mode.id), read: () => options.get().vibeMode,
      write: (value, signal) => { const vibeMode = parseVibeMode(value); if (!vibeMode) throw new Error("Profilo non valido"); save({ vibeMode }, signal); options.set({ ...options.get(), vibeMode }); } },
    { key: "updates", label: "Updates", kind: "choice", provider: owner, options: () => [...UPDATE_POLICIES],
      read: () => updatePolicyState(options.env, [options.get().cwd]).policy,
      isLocked: () => ["environment", "project"].includes(updatePolicyState(options.env, [options.get().cwd]).source),
      write: (value, signal) => { signal.throwIfAborted(); saveUpdatePolicy(options.env, String(value) as UpdatePolicy); } },
    { key: "keepAwake", label: "Keep awake", kind: "boolean", provider: owner, read: () => switchEnabled(options.env, KEEP_AWAKE), isLocked: () => switchForced(options.env, KEEP_AWAKE),
      write: (value, signal) => save({ keepAwake: value === true }, signal) },
    { key: "sendKey", label: "Send key", kind: "choice", provider: owner, options: () => [...SEND_KEYS], read: () => savedSendKey(options.env), isLocked: () => parseSendKey(options.env["TALOS_SEND_KEY"]) !== undefined,
      write: (value, signal) => { const sendKey = parseSendKey(value); if (!sendKey) throw new Error("Tasto di invio non valido"); save({ sendKey }, signal); } },
    { key: "vimKeys", label: "Vim keys", kind: "boolean", provider: owner, read: () => switchEnabled(options.env, VIM_KEYS), isLocked: () => switchForced(options.env, VIM_KEYS),
      write: (value, signal) => save({ vimKeys: value === true }, signal) },
    { key: "cacheWarm", label: "Warm cache", kind: "boolean", provider: owner, read: () => switchEnabled(options.env, CACHE_WARM), isLocked: () => switchForced(options.env, CACHE_WARM),
      write: (value, signal) => save({ cacheWarm: value === true }, signal) },
    { key: "chatWidth", label: "Chat width", kind: "choice", provider: owner, options: () => [...chatWidthChoices(options.get().ui.maxWidth)],
      read: () => chatWidthLabel(options.get().ui.maxWidth), isLocked: () => parseChatWidth(options.env["TALOS_MAX_WIDTH"]) !== undefined,
      write: (value, signal) => { const maxWidth = parseChatWidth(value); if (maxWidth === undefined) throw new Error("Larghezza non valida");
        save({ ui: { maxWidth } }, signal); options.set({ ...options.get(), ui: { ...options.get().ui, maxWidth } }); } },
    ...preferenceRows(options, owner, save),
    { key: "theme", label: "Theme", kind: "text", provider: owner, read: () => options.get().ui.theme ?? "", isLocked: true },
  ];
  for (const row of rows) registry.register(row);
}
