import { CliArgumentError } from "../core/cli-args.js";
import { applyStoredCredentials, loadCredentials, saveCredential } from "../core/credentials.js";
import { loadCustomProviders } from "../core/custom-providers.js";
import { envText, scopedEnvName } from "../core/env-paths.js";
import { isExpired, readClaudeCreds, readCodexCreds } from "../providers/oauth-store.js";
import { clearOpenRouterCreds, resolveOpenRouterAccess } from "../providers/openrouter-auth.js";
import { defaultRegistry } from "../providers/registry.js";
import { systemAuthIo, type AuthIo } from "./auth-io.js";
import type { CliCommandContext } from "./cli-subcommands.js";
import { providerKeyHint, providerRows, saveProviderKey, type ProviderRow } from "./provider-menu.js";
import { padRight, terminalWidth } from "./terminal-text.js";

type KeySource = { readonly kind: "saved" } | { readonly kind: "variable"; readonly name: string } | { readonly kind: "account"; readonly expired: boolean };

const ALIASES: Readonly<Record<string, string>> = { claude: "claude-code", codex: "chatgpt" };
const LOGOUT: Readonly<Record<string, readonly string[]>> = { "claude-code": ["claude", "auth", "logout"], chatgpt: ["codex", "logout"] };
const MAX_KEY_LENGTH = 8000;

const rowsFor = (env: NodeJS.ProcessEnv): readonly ProviderRow[] => providerRows(env, defaultRegistry(applyStoredCredentials(env)), "");
const signable = (row: ProviderRow): boolean => row.needsKey || row.login !== undefined;

function keyVariables(env: NodeJS.ProcessEnv, row: ProviderRow): readonly string[] {
  return [...new Set([scopedEnvName(row.id, "API_KEY"), row.spec.envKey])].filter(name => name && envText(env, name));
}

function savedKey(env: NodeJS.ProcessEnv, id: string): boolean {
  return Boolean(loadCredentials(env)[id]?.apiKey || loadCustomProviders(env).find(provider => provider.id === id)?.apiKey);
}

function openRouterFile(env: NodeJS.ProcessEnv, id: string): boolean {
  return id === "openrouter" && resolveOpenRouterAccess(env).available.some(method => method === "oauth" || method === "manual");
}

function keySource(env: NodeJS.ProcessEnv, row: ProviderRow): KeySource | null {
  if (row.login) {
    const creds = row.id === "claude-code" ? readClaudeCreds(env) : row.id === "chatgpt" ? readCodexCreds(env) : null;
    return row.configured ? { kind: "account", expired: Boolean(creds && !creds.refreshToken && isExpired(creds, Date.now())) } : null;
  }
  const scoped = scopedEnvName(row.id, "API_KEY"), [variable] = keyVariables(env, row);
  if (variable === scoped) return { kind: "variable", name: scoped };
  if (savedKey(env, row.id)) return { kind: "saved" };
  if (variable) return { kind: "variable", name: variable };
  return openRouterFile(env, row.id) ? { kind: "saved" } : null;
}

function findRow(rows: readonly ProviderRow[], name: string): ProviderRow {
  const wanted = name.trim().toLowerCase(), row = rows.find(item => item.id === (ALIASES[wanted] ?? wanted));
  if (!row) throw new CliArgumentError("fornitore sconosciuto. Puoi usare: {names}", "unknown provider. You can use: {names}", { names: rows.filter(signable).map(item => item.id).sort().join(", ") });
  return row;
}

function parseArguments(argv: readonly string[], flags: readonly string[]): { readonly provider?: string; readonly flags: ReadonlySet<string> } {
  const names = argv.filter(value => !value.startsWith("-")), unknown = argv.find(value => value.startsWith("-") && !flags.includes(value));
  if (names.length > 1 || unknown && /key|token|secret/i.test(unknown.split("=")[0]!)) {
    throw new CliArgumentError("la chiave non si scrive nel comando, perché resterebbe nella cronologia: Talos la chiede da solo, oppure la legge da un altro programma", "the key is not written in the command, because it would stay in the history: Talos asks for it, or reads it from another program");
  }
  if (unknown) throw new CliArgumentError("opzione sconosciuta: {name}", "unknown option: {name}", { name: unknown.split("=")[0]! });
  return { ...(names[0] !== undefined ? { provider: names[0] } : {}), flags: new Set(argv.filter(value => value.startsWith("-"))) };
}

function sourceText(source: KeySource | null, { tr }: CliCommandContext): string {
  if (!source) return tr("non collegato", "not connected");
  if (source.kind === "saved") return tr("chiave salvata in Talos", "key saved in Talos");
  if (source.kind === "variable") return tr("chiave nella variabile {name}", "key in the {name} variable", { name: source.name });
  return source.expired ? tr("sessione scaduta, accedi di nuovo", "session expired, sign in again") : tr("collegato", "connected");
}

async function status(argv: readonly string[], context: CliCommandContext): Promise<number> {
  const { env, tr, write } = context, { provider } = parseArguments(argv, []), rows = rowsFor(env);
  if (provider !== undefined) {
    const row = findRow(rows, provider), source = keySource(env, row);
    write(`${row.label}: ${signable(row) ? sourceText(source, context) : tr("non serve una chiave", "no key needed")}`);
    return !signable(row) || source && !(source.kind === "account" && source.expired) ? 0 : 1;
  }
  const connected = rows.filter(signable).flatMap(row => { const source = keySource(env, row); return source ? [{ row, source }] : []; });
  if (!connected.length) { write(tr("Nessun fornitore collegato. Scrivi talos auth login per iniziare.", "No provider connected. Type talos auth login to start.")); return 1; }
  const width = Math.max(...connected.map(({ row }) => terminalWidth(row.id)));
  write(connected.map(({ row, source }) => `${padRight(row.id, width)}  ${row.label} · ${sourceText(source, context)}`).join("\n"));
  return 0;
}

async function accountLogin(row: ProviderRow, browser: boolean, { env, tr, warn, write }: CliCommandContext, io: AuthIo): Promise<number> {
  const command = row.id === "chatgpt" && !browser ? [...row.login!, "--device-auth"] : row.login!;
  write(tr("avvio {p0}", "Starting {p0}", { p0: command.join(" ") }));
  const code = await io.run(command, row.id === "gemini-cli" && !browser ? { ...env, NO_BROWSER: "true" } : env);
  if (code !== 0) { warn(tr("login non completato (uscita {p0}). Verifica che `{p1}` sia installato.", "Sign-in incomplete (exit {p0}). Check that `{p1}` is installed.", { p0: code, p1: command[0]! })); return 1; }
  if (keySource(env, rowsFor(env).find(item => item.id === row.id) ?? row)) { write(tr("{name} collegato.", "{name} connected.", { name: row.label })); return 0; }
  warn(tr("{p0}: il comando è terminato, ma non trovo ancora una sessione valida.", "{p0}: the command finished, but no valid session was found.", { p0: row.label }));
  return 1;
}

async function obtainKey(row: ProviderRow, browser: boolean, { env, tr, write }: CliCommandContext, io: AuthIo): Promise<{ readonly key: string; readonly checked: boolean } | null> {
  if (!io.interactive) return { key: (await io.readPiped())?.trim() ?? "", checked: false };
  const viaBrowser = row.id === "openrouter";
  write(providerKeyHint(row.spec));
  const typed = await io.ask(viaBrowser ? tr("Incolla la chiave, oppure premi Invio per accedere dal browser (non si vede mentre scrivi):", "Paste the key, or press Enter to sign in from the browser (it is not shown while you type):")
    : tr("Incolla la chiave di {name} (non si vede mentre scrivi):", "Paste the {name} key (it is not shown while you type):", { name: row.label }), true);
  if (typed === null) return null;
  if (typed.trim() || !viaBrowser) return { key: typed.trim(), checked: false };
  const result = await io.signInOpenRouter({ env, browser, tr, print: write });
  if (result.ok && result.apiKey) return { key: result.apiKey, checked: true };
  if (result.error === "cancelled") return null;
  throw new Error(result.error ?? tr("scambio fallito", "exchange failed"));
}

async function chooseProvider(rows: readonly ProviderRow[], { tr, write }: CliCommandContext, io: AuthIo): Promise<string | null> {
  if (!io.interactive) throw new CliArgumentError("indica il fornitore: talos auth login <fornitore>", "name the provider: talos auth login <provider>");
  write(rows.filter(signable).map(row => `${row.id} · ${row.label}`).join("\n"));
  return io.ask(tr("Quale fornitore vuoi collegare?", "Which provider do you want to connect?"), false);
}

async function login(argv: readonly string[], context: CliCommandContext, io: AuthIo): Promise<number> {
  const { env, tr, write, warn } = context, parsed = parseArguments(argv, ["--no-browser"]), rows = rowsFor(env);
  const browser = io.browser && !parsed.flags.has("--no-browser");
  const cancelled = (): number => { warn(tr("Accesso annullato: non è cambiato nulla.", "Sign-in cancelled: nothing changed.")); return 1; };
  const provider = parsed.provider ?? await chooseProvider(rows, context, io);
  if (!provider) return cancelled();
  const row = findRow(rows, provider);
  if (row.login) return accountLogin(row, browser, context, io);
  if (!row.needsKey) { write(`${row.label}: ${tr("non serve una chiave", "no key needed")}`); return 0; }
  let obtained: Awaited<ReturnType<typeof obtainKey>>;
  try { obtained = await obtainKey(row, browser, context, io); }
  catch (error) {
    warn(error instanceof RangeError ? tr("Chiave non valida: deve essere una sola riga senza spazi.", "Invalid key: it must be a single line without spaces.") : tr("OAuth non riuscito: {p0}", "OAuth failed: {p0}", { p0: (error as Error).message }));
    return 1;
  }
  if (!obtained) return cancelled();
  const { key, checked } = obtained;
  if (!key) { warn(tr("Manca la chiave: scrivila quando Talos la chiede, oppure passala da un file, per esempio talos auth login {name} < chiave.txt", "The key is missing: type it when Talos asks, or pass it from a file, for example talos auth login {name} < key.txt", { name: row.id })); return 2; }
  if (key.length > MAX_KEY_LENGTH || !/^[\x21-\x7e]+$/.test(key)) { warn(tr("Chiave non valida: deve essere una sola riga senza spazi.", "Invalid key: it must be a single line without spaces.")); return 1; }
  if (row.id === "openrouter" && !checked) {
    const verdict = await io.checkOpenRouterKey(key);
    if (!verdict.ok) { warn(tr("chiave non valida: {p0}. Non salvata.", "Invalid key: {p0}. Not saved.", { p0: verdict.error ?? tr("verifica fallita", "verification failed") })); return 1; }
  }
  const saved = saveProviderKey(env, row.id, key);
  if (!saved.ok) { warn(saved.error ?? tr("salvataggio non riuscito", "save failed")); return 1; }
  write(tr("{name} collegato.", "{name} connected.", { name: row.label }));
  const scoped = scopedEnvName(row.id, "API_KEY");
  if (envText(env, scoped)) warn(tr("Attenzione: finché la variabile {name} è impostata, Talos usa quella.", "Note: as long as the {name} variable is set, Talos uses that one.", { name: scoped }));
  return 0;
}

async function accountLogout(row: ProviderRow, { env, tr, write, warn }: CliCommandContext, io: AuthIo): Promise<number> {
  const command = LOGOUT[row.id];
  if (!command) { warn(tr("{name} si scollega dal suo programma: apri {command} e scegli di uscire.", "{name} is disconnected from its own program: open {command} and choose to sign out.", { name: row.label, command: row.login![0]! })); return 1; }
  if (io.interactive) {
    const answer = await io.ask(tr("Uscirai anche dal programma {command} su questo computer. Continuare? [s/N]", "You will also be signed out of the {command} program on this computer. Continue? [y/N]", { command: command[0]! }), false);
    if (!/^(?:s|si|sì|sí|y|yes|j|ja)$/i.test(answer?.trim() ?? "")) { warn(tr("Nessuna modifica.", "Nothing changed.")); return 1; }
  }
  if (await io.run(command, env) !== 0) { warn(tr("Uscita non completata: controlla che {command} sia installato.", "Sign-out did not complete: check that {command} is installed.", { command: command[0]! })); return 1; }
  write(tr("{name} scollegato.", "{name} disconnected.", { name: row.label }));
  return 0;
}

function removeKey(env: NodeJS.ProcessEnv, row: ProviderRow): boolean {
  const custom = loadCustomProviders(env).some(provider => provider.id === row.id);
  const saved = !savedKey(env, row.id) || (custom ? saveProviderKey(env, row.id, "").ok : saveCredential(env, row.id, { apiKey: "" }));
  return saved && (!openRouterFile(env, row.id) || clearOpenRouterCreds(env));
}

async function logout(argv: readonly string[], context: CliCommandContext, io: AuthIo): Promise<number> {
  const { env, tr, write, warn } = context, { provider } = parseArguments(argv, []);
  if (provider === undefined) throw new CliArgumentError("indica il fornitore: talos auth logout <fornitore>", "name the provider: talos auth logout <provider>");
  const row = findRow(rowsFor(env), provider), had = savedKey(env, row.id) || openRouterFile(env, row.id);
  if (row.login && keySource(env, row)) return accountLogout(row, context, io);
  if (had && !removeKey(env, row)) { warn(tr("impossibile rimuovere la credenziale", "Unable to remove the credential")); return 1; }
  if (had) write(tr("{name} scollegato.", "{name} disconnected.", { name: row.label }));
  const variables = keyVariables(env, row);
  for (const name of variables) warn(tr("La chiave nella variabile {name} resta attiva: toglila da dove l'hai impostata.", "The key in the {name} variable stays active: remove it where you set it.", { name }));
  if (!had && !variables.length) write(`${row.label}: ${sourceText(null, context)}`);
  return variables.length ? 1 : 0;
}

export async function runAuthCommand(argv: readonly string[], context: CliCommandContext, io: AuthIo = systemAuthIo(context.env)): Promise<number> {
  const [action, ...rest] = argv, { tr, write } = context;
  if (action === undefined || ["help", "--help", "-h"].includes(action) || rest.includes("--help")) {
    write(tr("Uso: talos auth login [fornitore] [--no-browser]\n     talos auth logout <fornitore>\n     talos auth status [fornitore]\nLa chiave viene chiesta senza mostrarla, oppure letta da un file: talos auth login openai < chiave.txt\nCon --no-browser, utile su un server, ricevi un link o un codice da aprire su un altro dispositivo.",
      "Usage: talos auth login [provider] [--no-browser]\n       talos auth logout <provider>\n       talos auth status [provider]\nThe key is asked for without showing it, or read from a file: talos auth login openai < key.txt\nWith --no-browser, useful on a server, you get a link or a code to open on another device."));
    return 0;
  }
  if (action === "login") return login(rest, context, io);
  if (action === "logout") return logout(rest, context, io);
  if (action === "status") return status(rest, context);
  throw new CliArgumentError("comando sconosciuto. Scrivi talos {command} --help", "unknown command. Type talos {command} --help", { command: "auth" });
}
