import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { LOCAL_PROVIDER_IDS } from "../providers/catalog.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { tr } from "./i18n.js";
import { loginRows, type LoginMethodId } from "./login-menu.js";

export type SetupAccessId = LoginMethodId | "local";
export type LocalModels = ReadonlyMap<string, readonly string[]>;

export interface SetupAccess {
  readonly id: SetupAccessId;
  readonly label: string;
  readonly detail: string;
  readonly connected: boolean;
  readonly expired: boolean;
  readonly install?: string;
}

const ORDER: readonly LoginMethodId[] = ["claude-code", "chatgpt", "gemini-cli", "openrouter", "api-keys", "custom"];
const INSTALL: Readonly<Record<string, string>> = {
  claude: "npm install -g @anthropic-ai/claude-code", codex: "npm install -g @openai/codex", gemini: "npm install -g @google/gemini-cli",
};
const PROBE_MS = 1500;

export function commandAvailable(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): boolean {
  const extensions = platform === "win32" ? (env["PATHEXT"] ?? ".COM;.EXE;.BAT;.CMD").split(";") : [""];
  return (env["PATH"] ?? env["Path"] ?? "").split(delimiter).filter(Boolean)
    .some(folder => extensions.some(extension => existsSync(join(folder, name + extension))));
}

export async function findLocalModels(registry: Pick<ProviderRegistry, "get">, signal: AbortSignal): Promise<LocalModels> {
  const found = await Promise.all([...LOCAL_PROVIDER_IDS].map(async (id): Promise<readonly [string, readonly string[]]> => {
    try {
      const rows = await registry.get(id)?.listModels?.(AbortSignal.any([signal, AbortSignal.timeout(PROBE_MS)]), { force: true });
      return [id, (rows ?? []).map(row => row.id)];
    } catch { return [id, []]; }
  }));
  return new Map(found.filter(([, models]) => models.length));
}

export function setupAccess(env: NodeJS.ProcessEnv, registry: ProviderRegistry, local: LocalModels,
  available: (name: string) => boolean = name => commandAvailable(name, env)): readonly SetupAccess[] {
  const rows = loginRows(env, registry);
  const details: Readonly<Record<LoginMethodId, string>> = {
    "claude-code": tr("Usa il tuo abbonamento Claude Pro o Max", "Use your Claude Pro or Max subscription"),
    "chatgpt": tr("Usa il tuo abbonamento ChatGPT Plus o Pro", "Use your ChatGPT Plus or Pro subscription"),
    "gemini-cli": tr("Accedi con il tuo account Google", "Sign in with your Google account"),
    "openrouter": tr("Un solo account per molti modelli", "One account for many models"),
    "api-keys": tr("Anthropic, OpenAI, Gemini, Grok e altri", "Anthropic, OpenAI, Gemini, Grok and others"),
    "custom": tr("Indirizzo e chiave forniti dalla tua azienda", "Address and key provided by your company"),
  };
  const labels: Partial<Record<LoginMethodId, string>> = { "api-keys": tr("Chiave API", "API key"), "custom": tr("Server aziendale", "Company server") };
  const accounts = ORDER.flatMap((id): SetupAccess[] => {
    const row = rows.find(item => item.id === id);
    if (!row) return [];
    const program = row.command?.[0], install = program && !row.configured && !available(program) ? INSTALL[program] : undefined;
    return [{ id, label: labels[id] ?? row.label, detail: details[id], connected: row.configured && !row.needsRefresh, expired: row.needsRefresh, ...(install ? { install } : {}) }];
  });
  const count = [...local.values()].reduce((sum, models) => sum + models.length, 0);
  return [...accounts, { id: "local", label: tr("Modelli sul tuo computer", "Models on your computer"), connected: count > 0, expired: false,
    detail: count ? tr("Modelli trovati: {count}", "Models found: {count}", { count })
      : tr("Gratis e senza internet, con Ollama o LM Studio", "Free and offline, with Ollama or LM Studio") }];
}

export function modelReady(model: string, env: NodeJS.ProcessEnv, registry: ProviderRegistry, local: LocalModels): boolean {
  const resolved = registry.resolve(model);
  if (!resolved) return false;
  const { provider: { id }, modelId } = resolved;
  if (LOCAL_PROVIDER_IDS.has(id)) return Boolean(local.get(id)?.some(name => name === modelId || name === `${modelId}:latest`));
  return !loginRows(env, registry).some(row => row.id === id && row.needsRefresh);
}
