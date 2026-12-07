import type { Provider } from "../core/types.js";
import { tr } from "./i18n.js";

export function providerLabel(provider: Pick<Provider, "id" | "label">): string {
  if (provider.id === "claude-code") return `Claude Code (${tr("abbonamento", "subscription")})`;
  if (provider.id === "chatgpt") return `ChatGPT (${tr("abbonamento", "subscription")})`;
  return provider.label ?? provider.id;
}
