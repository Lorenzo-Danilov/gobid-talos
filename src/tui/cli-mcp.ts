import { CliArgumentError } from "../core/cli-args.js";
import { permittedMcpServers } from "../core/managed-policy.js";
import { applyNetworkSettings } from "../core/network.js";
import { sanitizeText } from "../core/text-sanitize.js";
import { projectAlreadyTrusted } from "../core/trust.js";
import { mcpAuthStatus } from "../mcp/auth-store.js";
import { configuredMcpServers, mcpOAuthConfig, type McpConnectionConfig } from "../mcp/config.js";
import { McpOAuth, type McpOAuthUi } from "../mcp/oauth.js";
import { approvedProjectServers } from "../mcp/project-servers.js";
import { agrees, terminalQuestions, type CliQuestions } from "./cli-questions.js";
import type { CliCommandContext } from "./cli-subcommands.js";
import { cliTable, wantsHelp } from "./cli-table.js";

type Access = "disabled" | "local" | "key" | "signed-in" | "refreshable" | "none" | "misconfigured";

const servers = ({ env, cwd }: CliCommandContext): Readonly<Record<string, McpConnectionConfig>> => permittedMcpServers(env, {
  ...(projectAlreadyTrusted(cwd, env) ? approvedProjectServers(env, cwd) : {}), ...configuredMcpServers(env) });

const ownKey = (config: McpConnectionConfig): boolean => Object.keys(config.headers ?? {}).some(name => name.toLowerCase() === "authorization");

function accessOf(name: string, config: McpConnectionConfig, env: NodeJS.ProcessEnv): Access {
  if (config.enabled === false) return "disabled";
  if (!config.url) return "local";
  if (ownKey(config) || config.headersHelper) return "key";
  try { return mcpAuthStatus(env, name, mcpOAuthConfig(config, env)); } catch { return "misconfigured"; }
}

function address(config: McpConnectionConfig): string {
  if (!config.url) return sanitizeText(config.command ?? "");
  try { const url = new URL(config.url); return url.origin + url.pathname; } catch { return ""; }
}

function accessText(access: Access, { tr }: CliCommandContext): string {
  switch (access) {
    case "disabled": return tr("disattivato", "disabled");
    case "local": return tr("programma locale", "local program");
    case "key": return tr("usa una chiave sua", "uses its own key");
    case "signed-in": return tr("accesso fatto", "signed in");
    case "refreshable": return tr("accesso da rinnovare, lo fa Talos", "sign-in to renew, Talos does it");
    case "misconfigured": return tr("manca una variabile d'ambiente", "an environment variable is missing");
    case "none": return tr("nessun accesso salvato", "no saved sign-in");
  }
}

function list(argv: readonly string[], context: CliCommandContext): number {
  const unknown = argv.find(word => word !== "--json");
  if (unknown) throw new CliArgumentError("opzione sconosciuta: {name}", "unknown option: {name}", { name: unknown });
  const { env, tr, write } = context;
  const rows = Object.entries(servers(context)).map(([name, config]) => ({ name, address: address(config), access: accessOf(name, config, env) }));
  if (argv.includes("--json")) { write(JSON.stringify(rows, null, 2)); return 0; }
  if (!rows.length) { write(tr("Nessun server MCP configurato.", "No MCP servers configured.")); return 0; }
  write(cliTable(rows.map(row => [row.name, row.address, accessText(row.access, context)]), context.columns).join("\n"));
  return 0;
}

function target(argv: readonly string[], action: string, context: CliCommandContext): { readonly name: string; readonly config: McpConnectionConfig } {
  const flag = argv.find(word => word.startsWith("-"));
  if (flag) throw new CliArgumentError("opzione sconosciuta: {name}", "unknown option: {name}", { name: flag });
  const name = argv[0], known = servers(context);
  if (!name || argv.length > 1) throw new CliArgumentError("indica il server: talos mcp {action} <nome>", "name the server: talos mcp {action} <name>", { action });
  if (!Object.hasOwn(known, name)) throw new CliArgumentError("server MCP sconosciuto: {name}. Scrivi talos mcp list per vederli", "unknown MCP server: {name}. Type talos mcp list to see them", { name });
  const config = known[name]!;
  if (!config.url || ownKey(config)) throw new CliArgumentError("{name} non usa l'accesso dal browser", "{name} does not use browser sign-in", { name });
  return { name, config: mcpOAuthConfig(config, context.env) };
}

function signInUi(name: string, { tr, write }: CliCommandContext, questions: CliQuestions): McpOAuthUi {
  const cancelled = (): Error => new Error(tr("accesso annullato", "sign-in cancelled"));
  return {
    confirm: async (issuer, scopes) => {
      write(`${sanitizeText(name)}: ${sanitizeText(issuer)}\n${tr("Permessi richiesti", "Requested permissions")}: ${sanitizeText(scopes) || tr("definiti dal servizio", "defined by the service")}`);
      return agrees(questions, tr("Accedere con questo servizio? [s/N]", "Sign in with this service? [y/N]"));
    },
    authorize: async (url, _redirect, automatic, signal) => {
      write(`${tr("Se il browser non si apre, copia questo link:", "If the browser does not open, copy this link:")}\n${sanitizeText(url)}`);
      if (questions.browser) void questions.open(url).catch(() => {});
      const done = new AbortController(), bound = AbortSignal.any([signal, done.signal]);
      const pasted = async (): Promise<string> => {
        for (;;) {
          const answer = await questions.ask(tr("Attendo il browser. Se è su un altro computer, incolla qui l'indirizzo finale (non si vede mentre scrivi):", "Waiting for the browser. If it is on another computer, paste the final address here (it is not shown while you type):"), true, bound);
          if (answer === null) throw cancelled();
          if (answer.trim()) return answer.trim();
        }
      };
      try { return await Promise.race([automatic, pasted()]); } finally { done.abort(); }
    },
  };
}

async function login(argv: readonly string[], context: CliCommandContext, questions: CliQuestions): Promise<number> {
  const { env, tr, write, warn } = context, { name, config } = target(argv, "login", context);
  if (!questions.interactive) { warn(tr("L'accesso va confermato da te: apri un terminale e ripeti il comando.", "You have to confirm the sign-in: open a terminal and repeat the command.")); return 1; }
  applyNetworkSettings(env);
  try { await new McpOAuth(name, config, env).login(signInUi(name, context, questions), new AbortController().signal); }
  catch (error) { warn(tr("Accesso a {name} non riuscito: {reason}", "Sign-in to {name} failed: {reason}", { name, reason: sanitizeText((error as Error).message) })); return 1; }
  write(tr("Accesso a {name} salvato. Vale dal prossimo avvio di Talos o da /mcp.", "Sign-in to {name} saved. It applies the next time Talos starts, or from /mcp.", { name }));
  return 0;
}

async function logout(argv: readonly string[], context: CliCommandContext): Promise<number> {
  const { env, tr, write, warn } = context, { name, config } = target(argv, "logout", context);
  if (mcpAuthStatus(env, name, config) === "none") { write(tr("{name}: nessun accesso salvato.", "{name}: no saved sign-in.", { name })); return 0; }
  applyNetworkSettings(env);
  try { await new McpOAuth(name, config, env).logout(); }
  catch { warn(tr("Accesso a {name} tolto da questo computer, ma il servizio non ha confermato la revoca.", "Sign-in to {name} removed from this computer, but the service did not confirm the revocation.", { name })); return 1; }
  write(tr("Accesso a {name} rimosso.", "Sign-in to {name} removed.", { name }));
  return 0;
}

export async function runMcpCommand(argv: readonly string[], context: CliCommandContext, questions: CliQuestions = terminalQuestions(context.env)): Promise<number> {
  const [action, ...rest] = argv;
  if (wantsHelp(argv)) {
    context.write(context.tr("Uso: talos mcp list [--json]\n     talos mcp login <nome>\n     talos mcp logout <nome>\nElenca i server MCP e gestisce gli accessi dal browser. L'elenco non li avvia.", "Usage: talos mcp list [--json]\n       talos mcp login <name>\n       talos mcp logout <name>\nLists the MCP servers and manages the browser sign-ins. The list does not start them."));
    return 0;
  }
  if (action === "list") return list(rest, context);
  if (action === "login") return login(rest, context, questions);
  if (action === "logout") return logout(rest, context);
  throw new CliArgumentError("comando sconosciuto. Scrivi talos {command} --help", "unknown command. Type talos {command} --help", { command: "mcp list" });
}
