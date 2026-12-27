import { resolve } from "node:path";
import { CliArgumentError } from "../core/cli-args.js";
import { TalosError } from "../client/client.js";
import { Sources, checkSources, readSources, type TalosSource } from "../client/sources.js";
import { selfCommand } from "../daemon/spawn.js";
import { dashboardKey } from "../dashboard/access.js";
import { loadAssets } from "../dashboard/assets.js";
import { createDashboard } from "../dashboard/server.js";
import { untilStopped } from "./cli-lifetime.js";
import { openLinkButton } from "./link-button.js";
import type { CliCommandContext } from "./cli-subcommands.js";

interface Wanted { readonly port?: number; readonly sources?: string; readonly assets?: string; readonly readOnly?: boolean; readonly noOpen?: boolean; readonly withParent?: boolean }

const PORT = 3220, PORTS = 20;

function wanted(argv: readonly string[]): Wanted {
  const [name, value, ...rest] = argv;
  if (name === undefined) return {};
  if (name === "--read-only") return { ...wanted(argv.slice(1)), readOnly: true };
  if (name === "--no-open") return { ...wanted(argv.slice(1)), noOpen: true };
  if (name === "--with-parent") return { ...wanted(argv.slice(1)), withParent: true };
  if (!["--port", "--sources", "--assets"].includes(name)) throw new CliArgumentError("opzione sconosciuta: {name}", "unknown option: {name}", { name });
  if (value === undefined) throw new CliArgumentError("manca il valore di {name}", "missing value for {name}", { name });
  if (name === "--sources") return { ...wanted(rest), sources: value };
  if (name === "--assets") return { ...wanted(rest), assets: resolve(value) };
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new CliArgumentError("porta non valida: {value}", "invalid port: {value}", { value });
  return { ...wanted(rest), port };
}

function listed(env: NodeJS.ProcessEnv, file: string | undefined): readonly TalosSource[] {
  const given = env["TALOS_DASHBOARD_SOURCES"];
  return given && !file ? checkSources(JSON.parse(given)) : readSources(env, file);
}

export async function runDashboardCommand(argv: readonly string[], { env, tr, write, warn }: CliCommandContext): Promise<number> {
  if (["help", "--help", "-h"].includes(argv[0] ?? "")) {
    write(tr("Uso: talos dashboard [--port numero] [--read-only] [--no-open] [--sources file.json]\nApre nel browser il pannello per vedere e gestire Talos. Funziona solo su questo computer.\n--read-only = mostra tutto ma non permette modifiche.\n--sources = elenco dei Talos da gestire; senza, usa sources.json nella cartella di Talos oppure solo questo computer.",
      "Usage: talos dashboard [--port number] [--read-only] [--no-open] [--sources file.json]\nOpens the panel to see and manage Talos in your browser. It works on this computer only.\n--read-only = shows everything but allows no changes.\n--sources = list of the Talos to manage; without it, uses sources.json in the Talos folder or just this computer."));
    return 0;
  }
  const { port, sources: file, assets: folder, readOnly = false, noOpen = false, withParent = false } = wanted(argv), assets = loadAssets(folder);
  if (!assets) { warn(tr("Errore: questa installazione di Talos non contiene la dashboard. Installa la versione completa con npm install -g gobidgroup-talos.", "Error: this Talos installation does not include the dashboard. Install the full version with npm install -g gobidgroup-talos.")); return 1; }
  let sources: Sources;
  const { command, args } = selfCommand();
  try { sources = new Sources(listed(env, file), { env, command: [command, ...args.slice(0, -1)] }); }
  catch (error) {
    if (!(error instanceof TalosError)) throw error;
    warn(tr("Errore: {reason}", "Error: {reason}", { reason: error.message }));
    return 2;
  }
  const key = dashboardKey(), dashboard = createDashboard({ sources, assets, key, readOnly });
  let used: number;
  try { used = await dashboard.listen(port ?? PORT, port ? 1 : PORTS); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    warn(tr("Errore: la porta {port} è già usata. Scegline un'altra con --port.", "Error: port {port} is already in use. Choose another one with --port.", { port: port ?? PORT }));
    return 1;
  }
  const stopped = untilStopped(withParent), url = `http://localhost:${used}/?key=${key}`;
  write(withParent ? JSON.stringify({ url }) : tr("Dashboard di Talos: {url}\nPer chiuderla premi Ctrl+C.", "Talos dashboard: {url}\nPress Ctrl+C to close it.", { url }));
  if (!noOpen) void openLinkButton(url);
  await stopped;
  await dashboard.close();
  await sources.close();
  return 0;
}
