import type { ProviderRegistry } from "../providers/registry.js";
import { providerRows } from "./provider-menu.js";
import { tr } from "./i18n.js";

export function modelProviderOptions(env: NodeJS.ProcessEnv, registry: ProviderRegistry, currentModel: string): readonly { id: string; label: string }[] {
  const rows = providerRows(env, registry, currentModel);
  const common = new Set(["openrouter", "lmstudio", "ollama", "claude-code", "chatgpt", "google", "gemini-cli"]);
  const visible = rows.filter(row => row.configured || common.has(row.id) || row.id.startsWith("custom-"));
  const result = visible.map(row => ({ id: `manage:${row.id}`, label: row.label + (row.configured ? "" : ` · ${tr("da configurare", "not configured")}`) }));
  if (!rows.some(row => /antigravity/i.test(row.label))) result.push({ id: "access:antigravity",
    label: tr("Antigravity · gateway API compatibile", "Antigravity · compatible API gateway") });
  result.push({ id: "access:providers", label: tr("Altri provider", "Other providers") },
    { id: "access:custom", label: tr("Provider personalizzato / aziendale", "Custom / company provider") });
  return result;
}
