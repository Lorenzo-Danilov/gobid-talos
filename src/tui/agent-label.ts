import { tr } from "./i18n.js";

export function agentLabel(actor: string): string {
  return ["main", "orchestratore", "orchestrator"].includes(actor) ? tr("principale", "main") : actor;
}
