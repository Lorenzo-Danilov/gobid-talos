import type { McpRuntime } from "../mcp/runtime.js";
import { decideProjectServer, projectMcpServers, referencedVariables, type ProjectMcpServer } from "../mcp/project-servers.js";
import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";
import { selectOption } from "./selector.js";
import { flatPlain } from "./terminal-text.js";

export interface ProjectServersView {
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
}
type SelectorControl = Parameters<typeof selectOption>[0]["ctl"];
interface ProjectServerActions extends ProjectServersView {
  readonly ctl: SelectorControl;
  readonly theme: TuiTheme;
  readonly signal: AbortSignal;
  readonly terminalColumns: () => number;
  readonly runtime?: McpRuntime;
}

const PREFIX = "\0project:";

export function projectServerStateLabel(server: ProjectMcpServer): string {
  if (server.shadowed) return tr("Non usato: un tuo server ha lo stesso nome", "Not used: one of your servers has the same name");
  if (server.state === "approved") return tr("Approvato in questo progetto", "Approved in this project");
  if (server.state === "rejected") return tr("Rifiutato: aprilo per cambiare idea", "Rejected: open it to change your mind");
  if (server.state === "changed") return tr("Configurazione cambiata: va approvata di nuovo", "Configuration changed: it needs approval again");
  return tr("In attesa: aprilo per approvarlo o rifiutarlo", "Waiting: open it to approve or reject it");
}

function endpoint(url: string): string {
  try { const parsed = new URL(url); return parsed.origin + (parsed.pathname === "/" ? "" : parsed.pathname); } catch { return ""; }
}

export function projectServerDetails(server: ProjectMcpServer): readonly string[] {
  const { config } = server;
  const names = (title: string, values: readonly string[]) => values.length ? [title + ": " + values.map(flatPlain).join(", ")] : [];
  return [
    projectServerStateLabel(server), "",
    ...(config.command ? [tr("Comando", "Command") + ": " + flatPlain([config.command, ...(config.args ?? [])].map(part => JSON.stringify(part)).join(" "))] : []),
    ...(config.cwd ? [tr("Cartella", "Folder") + ": " + flatPlain(config.cwd)] : []),
    ...(config.url ? [tr("Indirizzo", "Address") + ": " + flatPlain(endpoint(config.url))] : []),
    ...(config.headersHelper ? [tr("Comando per gli header", "Header command") + ": " + flatPlain(config.headersHelper)] : []),
    ...(config.authCommand ? [tr("Comando di accesso", "Sign-in command") + ": " + flatPlain([config.authCommand.command, ...(config.authCommand.args ?? [])].join(" "))] : []),
    ...names(tr("Header impostati", "Headers set"), Object.keys(config.headers ?? {})),
    ...names(tr("Variabili impostate", "Variables set"), Object.keys(config.env ?? {})),
    ...names(tr("Legge dal tuo ambiente", "Reads from your environment"), referencedVariables(config)),
    "", tr("La scelta vale solo per questo progetto e per questa configurazione. Se il file cambia, Talos chiede di nuovo.",
      "The choice applies only to this project and this configuration. If the file changes, Talos asks again."),
  ];
}

const unresolved = (server: ProjectMcpServer): boolean => !server.shadowed && server.state !== "approved";

export function projectServerLines(view: ProjectServersView): readonly string[] {
  const found = projectMcpServers(view.env, view.cwd);
  if (found.unreadable) return ["", tr("Il file .mcp.json del progetto non è leggibile: correggilo per usare i suoi server.", "The project's .mcp.json file cannot be read: fix it to use its servers.")];
  const waiting = found.servers.filter(unresolved);
  if (!waiting.length && !found.skipped.length) return [];
  return ["", tr("Server proposti dal progetto (.mcp.json), non avviati:", "Servers proposed by the project (.mcp.json), not started:"),
    ...waiting.map(server => `  ${flatPlain(server.name)} · ${projectServerStateLabel(server)}`),
    ...found.skipped.map(reason => "  " + flatPlain(reason)),
    ...(waiting.length ? [tr("Apri /mcp in un terminale interattivo per approvarli o rifiutarli.", "Open /mcp in an interactive terminal to approve or reject them.")] : [])];
}

export function projectServerOptions(view: ProjectServersView, connected: readonly string[] = []) {
  const found = projectMcpServers(view.env, view.cwd);
  if (found.unreadable) return [{ key: "project-file", label: "! .mcp.json", value: PREFIX, tone: "error" as const,
    detail: tr("Il file .mcp.json del progetto non è leggibile: correggilo per usare i suoi server.", "The project's .mcp.json file cannot be read: fix it to use its servers.") }];
  return found.servers.filter(server => !connected.includes(server.name) || server.state !== "approved").map(server => ({
    key: "project:" + server.name, label: (server.state === "rejected" || server.shadowed ? "○ " : "? ") + flatPlain(server.name),
    detail: tr("Progetto", "Project") + " · " + projectServerStateLabel(server), value: PREFIX + server.name,
    ...(unresolved(server) && server.state !== "rejected" ? { tone: "action" as const } : {}) }));
}

export function projectServerName(value: string): string | undefined { return value.startsWith(PREFIX) ? value.slice(PREFIX.length) : undefined; }

export async function openProjectServer(name: string, actions: ProjectServerActions): Promise<void> {
  const { env, cwd, runtime, signal } = actions;
  const common = { ctl: actions.ctl, theme: actions.theme, signal, terminalColumns: actions.terminalColumns, commandList: true, wide: true, fullHeight: true };
  const title = "MCP · " + flatPlain(name);
  const show = (text: string) => selectOption({ ...common, title, messageView: true, initialDetails: true, options: [{ label: "", detail: text, value: "close" }] });
  const server = projectMcpServers(env, cwd).servers.find(item => item.name === name);
  if (!server || server.shadowed) { if (server) await show(projectServerDetails(server).join("\n")); return; }
  const detail = projectServerDetails(server).join("\n");
  const choice = await selectOption({ ...common, title, initialDetails: true, options: [
    { label: tr("Non ora", "Not now"), detail, value: "later" as const },
    ...(server.state !== "approved" ? [{ label: tr("Approva e collega", "Approve and connect"), detail, value: "approved" as const }] : []),
    ...(server.state !== "rejected" ? [{ label: tr("Rifiuta", "Reject"), detail, value: "rejected" as const }] : []),
  ] });
  if (!choice || choice.value === "later" || signal.aborted) return;
  if (!decideProjectServer(env, cwd, server, choice.value)) {
    await show(tr("La configurazione è cambiata mentre la leggevi: riapri il server e controllala di nuovo.", "The configuration changed while you were reading it: open the server again and check it."));
    return;
  }
  if (!runtime) return;
  if (choice.value === "rejected") {
    if (!Object.hasOwn(runtime.configurations(), name)) { runtime.disconnect(name); runtime.errors.delete(name); runtime.authRequired.delete(name); }
    return;
  }
  if (!Object.hasOwn(runtime.configurations(), name)) {
    await show(tr("Server approvato, ma non avviato: non hai dato fiducia a questo progetto.", "Server approved, but not started: you have not trusted this project."));
    return;
  }
  await runtime.reconnect(name, signal);
  if (runtime.errors.has(name)) await show(runtime.errors.get(name)!);
}
