import { CliArgumentError } from "../core/cli-args.js";
import { homeDirFromEnv } from "../core/env-paths.js";
import type { Translator } from "../core/translator.js";
import { listStoredSessions, type ListedSession } from "../core/session-directory.js";
import type { CliCommandContext } from "./cli-subcommands.js";
import { padRight, terminalWidth, truncateCells } from "./terminal-text.js";
import { sanitizeText } from "../core/text-sanitize.js";

const DEFAULT_LIMIT = 20, GAP = 2, DATE_WIDTH = 16, MODEL_WIDTH = 28, FOLDER_WIDTH = 32, TITLE_MIN = 24, TITLE_TIGHT = 14;

interface SessionsRequest { readonly json: boolean; readonly folder?: string; readonly limit: number }

function parseRequest(argv: readonly string[]): SessionsRequest {
  let request: SessionsRequest = { json: false, limit: DEFAULT_LIMIT };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]!;
    if (flag === "--json") { request = { ...request, json: true }; continue; }
    if (flag !== "--limit" && flag !== "-C" && flag !== "--cwd") throw new CliArgumentError("opzione sconosciuta: {name}", "unknown option: {name}", { name: flag });
    const value = argv[++i];
    if (!value || value.startsWith("-")) throw new CliArgumentError("{flag} richiede un valore", "{flag} needs a value", { flag });
    if (flag !== "--limit") { request = { ...request, folder: value }; continue; }
    const limit = Number(value);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new CliArgumentError("{flag} richiede un numero maggiore di zero", "{flag} needs a number greater than zero", { flag });
    request = { ...request, limit };
  }
  return request;
}

function localDate(iso: string): string {
  const date = new Date(iso), two = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

function shortFolder(folder: string | null, home: string): string {
  if (!folder) return "-";
  const text = sanitizeText(folder === home || folder.startsWith(home + "/") ? "~" + folder.slice(home.length) : folder);
  if (terminalWidth(text) <= FOLDER_WIDTH) return text;
  const chars = [...text];
  while (chars.length && terminalWidth(chars.join("")) > FOLDER_WIDTH - 1) chars.shift();
  return "…" + chars.join("");
}

export function sessionsTable(sessions: readonly ListedSession[], width: number, home: string, tr: Translator): readonly string[] {
  const idWidth = Math.max(2, ...sessions.map(session => session.id.length));
  const base = width - idWidth - DATE_WIDTH - GAP * 2;
  const title = (session: ListedSession): string => session.title || tr("Senza titolo", "Untitled");
  if (base < TITLE_TIGHT) return sessions.flatMap(session => [session.id, truncateCells(`  ${localDate(session.updatedAt)}  ${title(session)}`, width)]);
  const showFolder = base - FOLDER_WIDTH - GAP >= TITLE_MIN;
  const showModel = base - FOLDER_WIDTH - MODEL_WIDTH - GAP * 2 >= TITLE_MIN;
  const titleWidth = base - (showFolder ? FOLDER_WIDTH + GAP : 0) - (showModel ? MODEL_WIDTH + GAP : 0);
  const row = (id: string, date: string, name: string, folder: string, model: string): string => [
    padRight(id, idWidth), padRight(date, DATE_WIDTH), padRight(truncateCells(name, titleWidth), titleWidth),
    ...(showFolder ? [padRight(folder, FOLDER_WIDTH)] : []), ...(showModel ? [truncateCells(model, MODEL_WIDTH)] : []),
  ].join(" ".repeat(GAP)).trimEnd();
  return [row("ID", tr("Ultima modifica", "Last change"), tr("Titolo", "Title"), tr("Cartella", "Folder"), tr("Modello", "Model")),
    ...sessions.map(session => row(session.id, localDate(session.updatedAt), title(session), shortFolder(session.cwd, home), session.model ?? "-"))];
}

export async function runSessionsCommand(argv: readonly string[], context: CliCommandContext): Promise<number> {
  const { tr, write, env, cwd } = context;
  if (argv.length === 0 || ["help", "--help", "-h"].includes(argv[0]!) || argv.includes("--help")) {
    write(tr("Uso: talos sessions list [--json] [--limit <N>] [-C <cartella>]\nMostra le ultime chat di tutte le cartelle, di norma {count}. Con -C solo quelle di una cartella, con --json un elenco per gli script.", "Usage: talos sessions list [--json] [--limit <N>] [-C <folder>]\nShows the latest chats of every folder, normally {count}. With -C only those of one folder, with --json a list for scripts.", { count: DEFAULT_LIMIT }));
    return 0;
  }
  if (argv[0] !== "list") throw new CliArgumentError("comando sconosciuto: {name}. Scrivi talos {command} --help", "unknown command: {name}. Type talos {command} --help", { name: argv[0]!, command: "sessions" });
  const request = parseRequest(argv.slice(1));
  const sessions = listStoredSessions({ cwd, env, limit: request.limit, ...(request.folder !== undefined ? { folder: request.folder } : {}) });
  if (request.json) write(JSON.stringify(sessions, null, 2));
  else if (!sessions.length) write(tr("Nessuna chat salvata.", "No saved chats."));
  else write(sessionsTable(sessions, context.columns, homeDirFromEnv(env), tr).join("\n"));
  return 0;
}
