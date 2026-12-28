import type { EnterpriseRules, EnterpriseView } from "../core/enterprise-view.js";
import type { IntegrationKind, IntegrationMap, NodeKind } from "../integrations/definition.js";
import { runUsage, type IntegrationRun, type RunState, type StepState } from "../integrations/runs.js";
import { tr } from "./i18n.js";

const KIND_TEXT: Readonly<Record<IntegrationKind, () => string>> = { flow: () => tr("Flusso", "Flow"), app: () => tr("Applicazione", "Application"), service: () => tr("Servizio", "Service") };
const NODE_TEXT: Readonly<Record<NodeKind, () => string>> = { start: () => tr("inizio", "start"), step: () => tr("passo", "step"), talos: () => "Talos", human: () => tr("persona", "person"), end: () => tr("fine", "end") };
const STATE_TEXT: Readonly<Record<RunState | StepState, () => string>> = {
  running: () => tr("in corso", "running"), waiting: () => tr("in attesa di una persona", "waiting for a person"), completed: () => tr("riuscito", "succeeded"),
  failed: () => tr("fallito", "failed"), stopped: () => tr("fermato", "stopped"), interrupted: () => tr("interrotto", "interrupted"),
};

export const integrationKindText = (kind: IntegrationKind): string => KIND_TEXT[kind]();
export const runStateText = (state: RunState | StepState): string => STATE_TEXT[state]();

export function mapText(map: IntegrationMap, run?: IntegrationRun): string {
  const names = new Map(map.nodes.map(node => [node.id, node.name]));
  const lines = map.nodes.flatMap((node, index) => {
    const state = run?.steps.findLast(step => step.node === node.id)?.state;
    const next = map.edges.filter(edge => edge.from === node.id).map(edge => `   ${edge.conditional ? "?" : ""}-> ${names.get(edge.to)}${edge.label ? ` (${edge.label})` : ""}`);
    return [`${index + 1}. ${node.name} · ${NODE_TEXT[node.kind]()}${state ? ` · ${runStateText(state)}` : ""}`, ...next];
  });
  return [...(map.description ? [map.description, ""] : []), ...(lines.length ? lines : [tr("Questa integrazione non ha ancora comunicato i suoi passi.", "This integration has not reported its steps yet.")]),
    ...(map.edges.some(edge => edge.conditional) ? ["", tr("?-> è una strada che dipende dal risultato del passo.", "?-> is a path that depends on the step's result.")] : [])].join("\n");
}

export function runLine(run: IntegrationRun): string {
  const usage = runUsage(run), tokens = usage.inputTokens + usage.outputTokens;
  return [runStateText(run.state), tr("{count} passi", "{count} steps", { count: run.steps.length }), ...(tokens ? [`${tokens} token`] : []), ...(usage.costUsd ? [`${usage.costUsd.toFixed(4)} $`] : [])].join(" · ");
}

export function runText(run: IntegrationRun, map: IntegrationMap): string {
  const names = new Map(map.nodes.map(node => [node.id, node.name]));
  return [runLine(run), "", ...run.steps.flatMap((step, index) => [
    `${index + 1}. ${names.get(step.node) ?? step.node} · ${runStateText(step.state)}${step.endedAt ? ` · ${((step.endedAt - step.startedAt) / 1000).toFixed(1)} s` : ""}`,
    ...(step.error ? [`   ${step.error}`] : []), ...(step.sessionId ? [`   chat ${step.sessionId}`] : [])])].join("\n");
}

export function rulesText(rules: EnterpriseRules): string {
  const { permissions, limits, sandbox } = rules, row = (label: string, value: string | number | undefined): readonly string[] => value === undefined || value === "" ? [] : [`${label}: ${value}`];
  const lines = [
    ...row(tr("Modalità permesse", "Allowed modes"), rules.permissionModes?.join(", ") || (rules.permissionModes ? tr("solo quelle con conferma", "only those that ask") : undefined)),
    ...row(tr("Modalità iniziale", "Starting mode"), rules.defaultPermissionMode),
    ...(rules.allowedProviders ?? []).flatMap(list => row(tr("Servizi permessi", "Allowed services"), list.join(", ") || tr("nessuno", "none"))),
    ...(rules.allowedModels ?? []).flatMap(list => row(tr("Modelli permessi", "Allowed models"), list.join(", ") || tr("nessuno", "none"))),
    ...row(tr("Modelli vietati", "Denied models"), rules.deniedModels?.join(", ")),
    ...row(tr("Ragionamento massimo", "Maximum reasoning"), rules.maxEffort),
    ...row(tr("Versione minima", "Minimum version"), rules.minimumVersion),
    ...row(tr("Versione massima", "Maximum version"), rules.maximumVersion),
    ...row(tr("Server MCP permessi", "Allowed MCP servers"), rules.allowedMcpServers),
    ...row(tr("Server MCP vietati", "Denied MCP servers"), rules.deniedMcpServers), ...row(tr("Server MCP dell'azienda", "Company MCP servers"), rules.companyMcpServers?.join(", ")),
    ...row(tr("Cataloghi vietati", "Denied catalogs"), rules.deniedMarketplaces?.join(", ")), ...(rules.sessionPluginsDisabled ? [tr("Plugin solo per una sessione vietati", "Plugins for one session only are not allowed")] : []),
    ...row(tr("Modello iniziale", "Starting model"), rules.defaultModel), ...row(tr("Plugin dell'azienda", "Company plugins"), rules.pluginFolders?.join(", ")),
    ...row(tr("Solo quelli dell'azienda", "Only the company ones"), rules.companyOnly?.join(", ")),
    ...(rules.allowedHookDomains ?? []).flatMap(list => row(tr("Siti permessi agli hook", "Sites hooks may reach"), list.join(", ") || tr("nessuno", "none"))),
    ...(rules.backgroundAgentsDisabled ? [tr("Agenti in background spenti", "Background agents are off")] : []),
    ...(rules.instructions ?? []).flatMap(text => row(tr("Istruzioni aziendali", "Company instructions"), text)),
    ...row(tr("Turni al massimo", "Maximum turns"), limits?.turns), ...row(tr("Token al massimo", "Maximum tokens"), limits?.tokens), ...row(tr("Spesa massima in dollari", "Maximum spend in dollars"), limits?.costUsd),
    ...(sandbox?.enabled ? [tr("Sandbox obbligatoria", "Sandbox required")] : []), ...(sandbox?.network === false ? [tr("Rete spenta nella sandbox", "Network off in the sandbox")] : []),
    ...row(tr("Controlli automatici", "Automatic checks"), rules.hookEvents.join(", ")),
    ...(rules.companyRulesOnly ? [tr("Valgono solo i permessi aziendali", "Only company permissions apply")] : []),
    ...(rules.companyHooksOnly ? [tr("Partono solo i controlli aziendali", "Only company checks run")] : []),
    ...row(tr("Vietato", "Denied"), permissions.deny.join(", ")), ...row(tr("Chiede sempre", "Always asks"), permissions.ask.join(", ")), ...row(tr("Permesso", "Allowed"), permissions.allow.join(", ")),
  ];
  return lines.length ? lines.join("\n") : tr("Nessun limite in più.", "No extra limits.");
}

export function companyText(view: EnterpriseView): string {
  if (!view.present) return (view.warning ? view.warning + "\n\n" : "") + tr("Su questo computer non ci sono regole aziendali.\nLe scrive l'amministratore in managed.json: qui si possono solo leggere.", "There are no company rules on this computer.\nThe administrator writes them in managed.json: here you can only read them.");
  return [...(view.warning ? [view.warning, ""] : []), ...(view.problem ? [view.problem, ""] : []), rulesText(view.rules), "", ...originLines(view)].join("\n");
}

function originLines(view: EnterpriseView): readonly string[] {
  const fields = Object.entries(view.origins);
  return fields.length ? [tr("Da dove arriva ogni regola", "Where each rule comes from"), ...fields.map(([field, sources]) => `${field}: ${sources.join(", ")}`)] : view.sources;
}
