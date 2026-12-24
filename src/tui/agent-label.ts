import { tr } from "./i18n.js";
import { oneLine } from "./terminal-text.js";

export function agentLabel(actor: string): string {
  return ["main", "orchestratore", "orchestrator"].includes(actor) ? tr("principale", "main") : actor;
}

export function agentName(slug: string): string {
  const own = oneLine(slug).split("/").at(-1)!.replace(/[-_]+/g, " ").trim();
  if (["orchestratore", "orchestrator", "main"].includes(own)) return "Talos";
  if (["tutti", "all"].includes(own)) return tr("tutto il team", "the whole team");
  return own.charAt(0).toUpperCase() + own.slice(1);
}
