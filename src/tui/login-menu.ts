import { tr } from "./i18n.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { LOCAL_PROVIDER_IDS } from "../providers/catalog.js";
import { isExpired, readClaudeCreds, readCodexCreds } from "../providers/oauth-store.js";
import { readGeminiCreds } from "../providers/gemini-oauth.js";

export type LoginMethodId = "claude-code" | "chatgpt" | "gemini-cli" | "openrouter" | "api-keys" | "custom";

export interface LoginRow {
  readonly id: LoginMethodId;
  readonly label: string;
  readonly configured: boolean;
  readonly needsRefresh: boolean;
  readonly detail: string;
  readonly command?: readonly string[];
}

export function loginRows(
  env: NodeJS.ProcessEnv,
  registry: ProviderRegistry,
  now = Date.now(),
): readonly LoginRow[] {
  const claude = readClaudeCreds(env);
  const codex = readCodexCreds(env);
  const claudeExpired = Boolean(claude && isExpired(claude, now));
  const codexExpired = Boolean(codex && isExpired(codex, now));
  const openRouterConfigured = Boolean(registry.get("openrouter"));
  return [
    { id: "custom", label: tr("Servizio API / rete aziendale", "API service / company network"), configured: false, needsRefresh: false,
      detail: tr("un tuo server o quello aziendale, con la sua chiave", "your own or company server, with its key") },
    {
      id: "claude-code",
      label: "Claude Code",
      configured: Boolean(claude),
      needsRefresh: claudeExpired,
      detail: claude
        ? (claudeExpired ? tr("sessione scaduta, accedi di nuovo", "session expired, sign in again") : tr("abbonamento rilevato", "subscription detected"))
        : tr("accedi con Claude Pro o Max", "sign in with Claude Pro or Max"),
      command: ["claude", "auth", "login"],
    },
    {
      id: "chatgpt",
      label: "ChatGPT / Codex",
      configured: Boolean(codex),
      needsRefresh: codexExpired,
      detail: codex
        ? (codexExpired ? tr("sessione scaduta, accedi di nuovo", "session expired, sign in again") : tr("abbonamento rilevato", "subscription detected"))
        : tr("accedi con ChatGPT Plus o Pro", "sign in with ChatGPT Plus or Pro"),
      command: ["codex", "login"],
    },
    {
      id: "gemini-cli",
      label: "Gemini",
      configured: Boolean(registry.get("gemini-cli")),
      needsRefresh: false,
      detail: readGeminiCreds(env)
        ? tr("account Google rilevato", "Google account detected")
        : tr("accedi con l'account Google del Gemini CLI", "sign in with the Gemini CLI Google account"),
      command: ["gemini"],
    },
    {
      id: "openrouter",
      label: "OpenRouter",
      configured: openRouterConfigured,
      needsRefresh: false,
      detail: openRouterConfigured ? tr("account o API key collegati", "account or API key connected") : tr("accedi dal browser o con una chiave", "sign in from the browser or with a key"),
    },
    {
      id: "api-keys",
      label: tr("Altri provider", "Other providers"),
      configured: registry.list().some((provider) =>
        !LOCAL_PROVIDER_IDS.has(provider.id) &&
        provider.id !== "claude-code" &&
        provider.id !== "chatgpt" &&
        provider.id !== "gemini-cli" &&
        provider.id !== "openrouter"),
      needsRefresh: false,
      detail: tr("Anthropic, OpenAI, Gemini, Grok e altri via API key", "Anthropic, OpenAI, Gemini, Grok and others via API key"),
    },
  ];
}

export function loginStatusLabel(row: LoginRow): string {
  if (row.needsRefresh) return tr("da rinnovare", "renew sign-in");
  return row.configured ? tr("collegato", "connected") : tr("non collegato", "not connected");
}
