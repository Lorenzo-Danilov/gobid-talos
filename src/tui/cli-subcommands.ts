import { CliArgumentError } from "../core/cli-args.js";
import type { Translator } from "../core/translator.js";
import { cliArgumentText, cliText, useCliLanguage } from "./cli-text.js";

export interface CliCommandContext {
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly tr: Translator;
  readonly columns: number;
  write(text: string): void;
  warn(text: string): void;
}

type CliCommand = (argv: readonly string[], context: CliCommandContext) => Promise<number>;

const PIPED_COLUMNS = 160;

const COMMANDS: Readonly<Record<string, () => Promise<CliCommand>>> = {
  dashboard: async () => (await import("./cli-dashboard.js")).runDashboardCommand,
  enterprise: async () => (await import("./cli-enterprise.js")).runEnterpriseCommand,
  mcp: async () => (await import("./cli-mcp.js")).runMcpCommand,
  models: async () => (await import("./cli-model-list.js")).runModelsCommand,
  plugin: async () => (await import("./cli-plugins.js")).runPluginCommand,
  sessions: async () => (await import("./cli-sessions.js")).runSessionsCommand,
  auth: async () => (await import("./cli-auth.js")).runAuthCommand,
  schema: async () => (await import("./cli-schema.js")).runSchemaCommand,
  stats: async () => (await import("./cli-stats.js")).runStatsCommand,
};

function printLine(text: string): void {
  if (!process.stdout.listeners("error").includes(stopWhenReaderLeaves)) process.stdout.on("error", stopWhenReaderLeaves);
  process.stdout.write(text + "\n");
}

function stopWhenReaderLeaves(error: NodeJS.ErrnoException): void {
  if (error.code !== "EPIPE") throw error;
  process.exit(0);
}

export function terminalContext(): CliCommandContext {
  useCliLanguage();
  return { env: process.env, cwd: process.cwd(), tr: cliText, columns: process.stdout.isTTY ? process.stdout.columns || 80 : PIPED_COLUMNS,
    write: printLine, warn: text => { process.stderr.write(text + "\n"); } };
}

export async function runCliSubcommand(argv: readonly string[], context: CliCommandContext = terminalContext()): Promise<number | null> {
  const load = Object.hasOwn(COMMANDS, argv[0] ?? "") ? COMMANDS[argv[0]!] : undefined;
  if (!load) return null;
  try { return await (await load())(argv.slice(1), context); }
  catch (error) {
    if (!(error instanceof CliArgumentError)) throw error;
    context.warn(context.tr("Errore: {reason}", "Error: {reason}", { reason: cliArgumentText(error) }));
    return error.exitCode;
  }
}
