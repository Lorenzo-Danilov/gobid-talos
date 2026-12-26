import { spawn } from "node:child_process";
import { stdin, stdout } from "node:process";
import type { Harness } from "../core/bootstrap.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption } from "./selector.js";
import { askConfirm, showMessage } from "./menu-dialogs.js";
import { openLinkButton } from "./link-button.js";
import { plainText } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { McpOAuth, type McpOAuthUi } from "../mcp/oauth.js";
import { mcpAuthStatus } from "../mcp/auth-store.js";
import { normalizeMcpConfig, setMcpServer, mcpOAuthConfig, type McpConnectionConfig } from "../mcp/config.js";
import type { McpRuntime } from "../mcp/runtime.js";
import { startsOnFirstUse } from "../mcp/tool-cache.js";
import { approvedProjectServers, globallyConfigured } from "../mcp/project-servers.js";
import { openProjectServer } from "./mcp-project-menu.js";
import type { McpInteraction } from "../mcp/ssh-auth.js";
import { interactiveTerminalEnv } from "../mcp/terminal-prompt.js";
import { homeDirFromEnv } from "../core/env-paths.js";
import { join } from "node:path";
import type { PanelInputOptions } from "./input-panel.js";

interface Options { harness: Harness; ctl: InputControl; theme: TuiTheme; terminalColumns(): number; signal: AbortSignal;
  tools(name: string): Promise<void> }
export async function reconnectFailedServers(runtimes: readonly McpRuntime[], signal: AbortSignal,
  interaction?: McpInteraction): Promise<{ readonly reconnected: string[]; readonly failed: { name: string; error: string }[] }> {
  const reconnected: string[] = [], failed: { name: string; error: string }[] = [];
  for (const runtime of runtimes) {
    for (const [name, config] of Object.entries(runtime.configurations())) {
      if (signal.aborted) return { reconnected, failed };
      if (config.enabled === false || runtime.available(name)) continue;
      try { await runtime.reconnect(name, signal, interaction); } catch (error) { runtime.errors.set(name, (error as Error).message); }
      if (runtime.connected(name)) reconnected.push(name);
      else failed.push({ name, error: runtime.authRequired.has(name) ? tr("accesso richiesto", "sign-in required") : runtime.errors.get(name) ?? tr("non collegato", "not connected") });
    }
  }
  return { reconnected, failed };
}

export function mcpManagement(opts: Options) {
  const { harness, ctl, signal } = opts;
  const common = { ctl, signal, theme: opts.theme, terminalColumns: opts.terminalColumns,
    commandList: true, wide: true, fullHeight: true, striped: true, coloredRows: true, accentRows: true };
  const runtimes = () => [harness.mcp, harness.plugins?.mcp].filter((runtime): runtime is McpRuntime => !!runtime);
  const owner = (name: string) => runtimes().find(runtime => Object.hasOwn(runtime.configurations(), name));
  const show = (title: string, message: string) => showMessage(common, title, plainText(message));
  const confirm = (title: string, detail: string) => askConfirm(common, title, plainText(detail), tr("Continua", "Continue"));
  const interaction: McpInteraction = { prompt: (label, secret, bound) => ctl.promptInput(plainText(label), {
    panelTitle: tr("Autenticazione SSH", "SSH authentication"), secret, maxLength: 8000, signal: bound }), notice: message => ctl.setStatus(plainText(message)) };
  const input = (title: string, label: string, initialValue = "", secret = false, field: Pick<PanelInputOptions, "placeholder" | "hint"> = {}) => ctl.promptInput(label, { panelTitle: title, initialValue, secret, maxLength: 32000, signal, ...field });
  const oauthUi = (name: string): McpOAuthUi => ({
    confirm: (issuer, scopes) => confirm(`OAuth · ${name}`, `${issuer}\n\n${tr("Permessi richiesti", "Requested permissions")}: ${scopes || tr("definiti dal servizio", "defined by the service")}\n\n${tr("Passkey e chiavi di sicurezza vengono richieste dal servizio nel browser.", "The service prompts for passkeys and security keys in your browser.")}`),
    authorize: async (url, redirect, automatic, bound) => {
      const done = new AbortController(), local = AbortSignal.any([bound, done.signal]);
      const manual = async () => {
        while (!local.aborted) {
          const choice = await selectOption({ ...common, signal: local, title: `OAuth · ${name}`, initialDetails: true,
            hint: tr("Attendo il browser · da SSH puoi incollare il callback completo", "Waiting for browser · over SSH paste the full callback"),
            options: [
              { label: tr("Apri browser", "Open browser"), detail: `${url}\n\nRedirect: ${redirect}`, value: "open" },
              { label: tr("Incolla URL di callback", "Paste callback URL"), detail: url, value: "paste" },
              { label: tr("Annulla accesso", "Cancel sign-in"), detail: "", value: "cancel" },
            ] });
          if (local.aborted) throw new Error("Accesso terminato");
          if (!choice || choice.value === "cancel") throw new Error("Accesso OAuth annullato");
          if (choice.value === "open") await openLinkButton(url);
          if (choice.value === "paste") {
            const pasted = await ctl.promptInput(tr("URL completo del redirect, incluso state", "Full redirect URL, including state"), { panelTitle: `OAuth · ${name}`, signal: local, secret: true, maxLength: 16000 });
            if (pasted) return pasted.trim();
          }
        }
        throw new Error("Accesso OAuth annullato");
      };
      try { return await Promise.race([automatic, manual()]); } finally { done.abort(); }
    },
  });
  const reconnect = async (name: string, runtime: McpRuntime) => {
    ctl.setStatus(tr("Collego il server MCP…", "Connecting MCP server…"));
    try { await runtime.reconnect(name, signal, interaction); } finally { ctl.setStatus(null); }
    if (runtime.errors.has(name)) await show(name, runtime.errors.get(name)!);
  };
  const add = async () => {
    try {
      const title = tr("Aggiungi server MCP", "Add MCP server");
      const name = (await input(title, tr("Nome del server", "Server name"), "", false, {
        placeholder: tr("es. github, database, strumenti-azienda", "e.g. github, database, company-tools"),
        hint: tr("Scegli un nome riconoscibile: lo vedrai nella lista dei server MCP.", "Choose a recognizable name: it will appear in your MCP server list."),
      }))?.trim(); if (!name) return;
      if (owner(name)) throw new Error(tr("C'è già un server con questo nome", "A server with this name already exists"));
      const kind = await selectOption({ ...common, title: tr("Aggiungi server MCP", "Add MCP server"), options: [
        { label: "HTTP / OAuth", detail: tr("URL remoto, accesso browser o API key", "Remote URL, browser sign-in or API key"), value: "http" },
        { label: "stdio / SSH", detail: tr("Comando locale o server avviato tramite OpenSSH", "Local command or server started through OpenSSH"), value: "stdio" },
      ] }); if (!kind) return;
      let config: McpConnectionConfig;
      if (kind.value === "http") {
        const url = (await input(`MCP · ${name}`, "URL MCP", "", false, {
          placeholder: "https://mcp.example.com/mcp",
          hint: tr("Incolla l'endpoint MCP fornito dal servizio. Se serve OAuth, l'accesso viene richiesto al collegamento.", "Paste the MCP endpoint provided by the service. OAuth sign-in is requested when connecting, if needed."),
        }))?.trim(); if (!url) return;
        config = normalizeMcpConfig({ type: "http", url });
      } else {
        const text = await input("MCP · stdio / SSH", tr("Configurazione JSON: command, args, env, cwd facoltativi", "JSON configuration: command, args, optional env and cwd"),
          "", true, { placeholder: '{"command":"npx","args":["-y","package-name"]}',
            hint: tr("Incolla la configurazione del servizio: command e args; env e cwd sono facoltativi.", "Paste the service configuration: command and args; env and cwd are optional.") });
        if (!text) return; config = normalizeMcpConfig(JSON.parse(text));
      }
      if (!await confirm(tr("Salva e collega", "Save and connect"), `${name} · ${config.command ?? config.url}\n${tr("I comandi locali configurati vengono avviati per collegare il server.", "Configured local commands are started to connect the server.")}`)) return;
      setMcpServer(harness.env, name, config); if (harness.mcp) await reconnect(name, harness.mcp);
    } catch (error) { if (!signal.aborted) await show("MCP", error instanceof SyntaxError ? tr("Il testo non è un JSON valido", "The text is not valid JSON") : (error as Error).message); }
  };
  const servers = () => runtimes().flatMap(runtime => Object.entries(runtime.configurations()).map(([name, config]) => ({ name,
    detail: config.enabled === false ? tr("Disattivato", "Disabled") : runtime.authRequired.has(name) ? tr("Accesso richiesto", "Sign-in required")
      : runtime.errors.has(name) ? runtime.errors.get(name)! : runtime.connected(name) ? tr("Collegato", "Connected") : runtime.onDemand(name) ? tr("Pronto, parte al primo uso", "Ready, starts on first use") : tr("Da collegare", "Not connected"),
    state: config.enabled === false ? "disabled" as const : runtime.connected(name) ? "connected" as const : runtime.onDemand(name) ? "resting" as const : "disconnected" as const,
  })));
  const open = async (name: string) => {
    while (!signal.aborted) {
      const runtime = owner(name); if (!runtime) return;
      const config = runtime.configurations()[name]!;
      const fromProject = runtime === harness.mcp && !globallyConfigured(harness.env, name) && Object.hasOwn(approvedProjectServers(harness.env, harness.config.cwd), name);
      const global = runtime === harness.mcp && !fromProject;
      const authConfig = mcpOAuthConfig(config, harness.env);
      const auth = config.url ? new McpOAuth(name, authConfig, harness.env) : undefined;
      const status = config.url ? mcpAuthStatus(harness.env, name, authConfig) : "none";
      const explicitAuth = Object.keys(config.headers ?? {}).some(key => key.toLowerCase() === "authorization");
      const action = await selectOption({ ...common, title: `MCP · ${name}`, hint: config.command ? "stdio · SSH / ssh-agent / credenziali locali" : "HTTP · OAuth / PKCE / API key",
        options: [
          { label: tr("Strumenti", "Tools"), detail: tr("Sfoglia strumenti e parametri", "Browse tools and parameters"), value: "tools" },
          { label: tr("Ricollega / autentica", "Reconnect / authenticate"), detail: config.command ? tr("Richieste SSH in un pannello riservato", "SSH prompts in a private panel") : tr("Ricarica connessione e credenziali", "Reload connection and credentials"), value: "connect" },
          ...(auth ? [
            ...(!explicitAuth ? [{ label: tr("Accedi con OAuth", "Sign in with OAuth"), detail: status === "none" ? tr("Browser, passkey o SSO del servizio", "Browser, service passkey or SSO") : tr("Credenziali presenti · riautentica", "Credentials saved · sign in again"), value: "oauth" }] : []),
            { label: tr("Cancella autenticazione", "Clear authentication"), detail: tr("Rimuove i token locali e tenta la revoca remota", "Remove local tokens and attempt remote revocation"), value: "logout" },
            ...(config.oauth?.clientId ? [{ label: tr("Client secret OAuth", "OAuth client secret"), detail: tr("Salva separatamente dalla configurazione", "Store separately from configuration"), value: "secret" }] : []),
          ] : []),
          ...(config.authCommand ? [{ label: tr("Esegui comando di accesso", "Run sign-in command"), detail: config.authCommand.command, value: "command" }] : []),
          ...(config.command && /(?:^|[\\/])ssh(?:\.exe)?$/i.test(config.command) ? [{ label: tr("Carica chiave in ssh-agent", "Load key into ssh-agent"), detail: tr("Chiave SSH: la password si scrive nel terminale", "SSH key: you type the passphrase in the terminal"), value: "ssh-add" }] : []),
          ...(global ? [
            { label: tr("Metodo di autenticazione", "Authentication method"), detail: tr("Accesso dal browser, chiave o comando", "Sign in with browser, key or command"), value: "auth-method" },
            { label: tr("Configurazione e autenticazione", "Configuration and authentication"), detail: "JSON · OAuth · headers · headersHelper · authCommand", value: "edit" },
            ...(startsOnFirstUse({ ...config, startup: "lazy" }, harness.env) ? [startsOnFirstUse(config, harness.env)
              ? { label: tr("Avvia subito", "Start right away"), detail: tr("Il server parte insieme a Talos", "The server starts together with Talos"), value: "eager" }
              : { label: tr("Avvia al primo uso", "Start on first use"), detail: tr("Talos si apre prima: l'elenco degli strumenti è salvato e il server parte solo quando serve", "Talos opens faster: the tool list is saved and the server starts only when needed"), value: "lazy" }] : []),
            config.alwaysLoad
              ? { label: tr("Carica gli strumenti su richiesta", "Load tools on request"), detail: tr("Il modello li cerca quando servono e le richieste restano più leggere", "The model looks them up when needed and requests stay smaller"), value: "on-request" }
              : { label: tr("Tieni gli strumenti sempre visibili", "Keep tools in view"), detail: tr("Il modello li vede subito, ma ogni richiesta usa più token", "The model sees them right away, but every request uses more tokens"), value: "always" },
            { label: config.enabled === false ? tr("Attiva", "Enable") : tr("Disattiva", "Disable"), detail: tr("Mantiene la configurazione", "Keep configuration"), value: "toggle" },
            { label: tr("Rimuovi server", "Remove server"), detail: tr("Elimina configurazione e credenziali Talos", "Remove Talos configuration and credentials"), value: "remove" },
          ] : fromProject ? [{ label: tr("Approvazione del progetto", "Project approval"), detail: tr("Il server viene da .mcp.json: rivedi o ritira l'approvazione", "The server comes from .mcp.json: review or withdraw the approval"), value: "project" }]
            : [{ label: tr("Configurazione dal plugin", "Configured by plugin"), detail: tr("Modifica il pacchetto da /plugins", "Edit the package in /plugins"), value: "plugin" }]),
        ] });
      if (!action) return;
      try {
        if (action.value === "tools") { await opts.tools(name); continue; }
        if (action.value === "connect") { await reconnect(name, runtime); continue; }
        if (action.value === "oauth" && auth) { await auth.login(oauthUi(name), signal, runtime.authRequired.get(name)); await reconnect(name, runtime); }
        if (action.value === "logout" && auth && await confirm(name, tr("Disconnettere l'account e cancellare le credenziali?", "Sign out and clear credentials?"))) {
          runtime.disconnect(name); await auth.logout(signal); runtime.errors.set(name, tr("Accesso rimosso: accedi di nuovo per ricollegare", "Access removed: sign in again to reconnect"));
        }
        if (action.value === "secret" && auth) { const secret = await input(`OAuth · ${name}`, "Client secret", "", true); if (secret) auth.setClientSecret(secret); }
        if (action.value === "auth-method") {
          const next = await configureMcpAuthentication(config, { ...opts, title: name });
          if (next && await confirm(name, tr("Salvare il metodo di autenticazione?", "Save authentication method?"))) {
            runtime.disconnect(name); setMcpServer(harness.env, name, next);
            if (auth) await auth.logout(signal);
            await reconnect(name, runtime);
          }
        }
        if (action.value === "edit") {
          const text = await input(name, tr("JSON del server: credenziali riservate; OAuth client secret dal menu dedicato", "Server JSON: private credentials; use the dedicated menu for OAuth client secret"), JSON.stringify(config, null, 2), true);
          if (!text) continue; const next = normalizeMcpConfig(JSON.parse(text));
          if (await confirm(name, tr("Salvare la configurazione e ricollegare? Eventuali comandi configurati verranno eseguiti.", "Save configuration and reconnect? Configured commands will be executed."))) {
            setMcpServer(harness.env, name, next); await reconnect(name, runtime);
          }
        }
        if (action.value === "eager" || action.value === "lazy") { setMcpServer(harness.env, name, { ...config, startup: action.value }); if (config.enabled !== false) await reconnect(name, runtime); }
        if (action.value === "always" || action.value === "on-request") { setMcpServer(harness.env, name, { ...config, alwaysLoad: action.value === "always" }); if (config.enabled !== false) await reconnect(name, runtime); }
        if (action.value === "toggle") { setMcpServer(harness.env, name, { ...config, enabled: config.enabled === false }); runtime.disconnect(name); runtime.errors.delete(name); runtime.authRequired.delete(name); if (config.enabled === false) await reconnect(name, runtime); }
        if (action.value === "remove" && await confirm(name, tr("Rimuovere questo server da Talos?", "Remove this server from Talos?"))) {
          runtime.disconnect(name); setMcpServer(harness.env, name, null); runtime.errors.delete(name); runtime.authRequired.delete(name); await auth?.logout(signal); return;
        }
        if (action.value === "command" && config.authCommand && await confirm(name, [config.authCommand.command, ...(config.authCommand.args ?? [])].join(" ")))
          { await runMcpAuthCommand(config, harness.env, harness.config.cwd, ctl, signal); await reconnect(name, runtime); }
        if (action.value === "ssh-add") {
          const key = await input(name, tr("Percorso della chiave privata (vuoto: chiavi predefinite)", "Private key path (empty: default keys)"));
          if (key !== null && await confirm(name, `ssh-add ${key}`)) {
            const path = key.startsWith("~/") ? join(homeDirFromEnv(harness.env), key.slice(2)) : key;
            await runMcpAuthCommand({ ...config, authCommand: { command: "ssh-add", args: path ? [path] : [] } }, harness.env, harness.config.cwd, ctl, signal); await reconnect(name, runtime);
          }
        }
        if (action.value === "project") { await openProjectServer(name, { ...common, env: harness.env, cwd: harness.config.cwd, runtime }); continue; }
        if (action.value === "plugin") await show(name, tr("Apri /plugins per modificare il pacchetto che fornisce questo server.", "Open /plugins to edit the package providing this server."));
      } catch (error) { if (!signal.aborted) await show(name, error instanceof SyntaxError ? tr("Il testo non è un JSON valido", "The text is not valid JSON") : (error as Error).message); }
    }
  };
  const authenticate = async (name: string) => {
    const runtime = owner(name), config = runtime?.configurations()[name];
    if (!runtime || !config) throw new Error(tr("Questo server MCP non è configurato", "This MCP server is not configured"));
    if (config.enabled === false) throw new Error(tr("Prima attiva il server, poi accedi", "Turn the server on first, then sign in"));
    if (config.authCommand) {
      if (!await confirm(name, [config.authCommand.command, ...(config.authCommand.args ?? [])].join(" "))) throw new Error("Accesso annullato");
      await runMcpAuthCommand(config, harness.env, harness.config.cwd, ctl, signal);
    }
    if (config.url && !Object.keys(config.headers ?? {}).some(key => key.toLowerCase() === "authorization") && (!config.headersHelper || runtime.authRequired.has(name))) {
      await new McpOAuth(name, mcpOAuthConfig(config, harness.env), harness.env).login(oauthUi(name), signal, runtime.authRequired.get(name));
    }
    await runtime.reconnect(name, signal, interaction);
    if (runtime.errors.has(name)) throw new Error(runtime.errors.get(name)!);
  };
  const reconnectAll = async () => {
    ctl.setStatus(tr("Ricollego i server MCP…", "Reconnecting MCP servers…"));
    try { return await reconnectFailedServers(runtimes(), signal, interaction); } finally { ctl.setStatus(null); }
  };
  return { add, servers, open, authenticate, reconnectAll };
}

async function configureMcpAuthentication(config: McpConnectionConfig, opts: Options & { title: string }): Promise<McpConnectionConfig | null> {
  const common = { ...opts, commandList: true, wide: true, fullHeight: true, striped: true, coloredRows: true, accentRows: true };
  const input = (label: string, initialValue = "", secret = false) => opts.ctl.promptInput(label, { panelTitle: `MCP · ${opts.title}`, initialValue, secret, signal: opts.signal, maxLength: 16000 });
  const choice = await selectOption({ ...common, title: tr("Metodo di autenticazione", "Authentication method"), options: [
    ...(config.url ? [
      { label: "OAuth / PKCE", detail: tr("Registrazione automatica o client aziendale", "Automatic registration or corporate client"), value: "oauth" },
      { label: "API key / Bearer", detail: tr("Header statico; valore mascherato", "Static header; masked value"), value: "key" },
      { label: "headersHelper", detail: tr("SSO / Kerberos / token generato da un comando", "SSO / Kerberos / token generated by a command"), value: "helper" },
    ] : []),
    { label: tr("Comando di accesso", "Sign-in command"), detail: "ssh-add · gcloud · aws sso · login CLI", value: "command" },
  ] });
  if (!choice) return null;
  if (choice.value === "oauth") {
    const clientId = await input(tr("Client ID (vuoto: registrazione dinamica)", "Client ID (empty: dynamic registration)"), config.oauth?.clientId); if (clientId === null) return null;
    const port = await input(tr("Porta callback (vuoto: automatica)", "Callback port (empty: automatic)"), config.oauth?.callbackPort?.toString()); if (port === null) return null;
    const scopes = await input(tr("Scope separati da spazi (vuoto: discovery)", "Space-separated scopes (empty: discovery)"), config.oauth?.scopes); if (scopes === null) return null;
    const metadata = await input(tr("URL metadata OAuth alternativo (facoltativo)", "Alternative OAuth metadata URL (optional)"), config.oauth?.authServerMetadataUrl); if (metadata === null) return null;
    const headers = Object.fromEntries(Object.entries(config.headers ?? {}).filter(([key]) => key.toLowerCase() !== "authorization"));
    return normalizeMcpConfig({ ...config, headers, headersHelper: undefined, oauth: { ...(clientId.trim() ? { clientId: clientId.trim() } : {}), ...(port.trim() ? { callbackPort: Number(port) } : {}), ...(scopes.trim() ? { scopes: scopes.trim() } : {}), ...(metadata.trim() ? { authServerMetadataUrl: metadata.trim() } : {}),
      ...(config.oauth?.clientMetadataUrl ? { clientMetadataUrl: config.oauth.clientMetadataUrl } : {}) } });
  }
  if (choice.value === "key") {
    const header = await input(tr("Nome header", "Header name"), "Authorization"); if (!header?.trim()) return null;
    const value = await input(tr("Valore completo (es. Bearer token), oppure ${ENV_VAR}", "Full value (e.g. Bearer token), or ${ENV_VAR}"), "", true); if (!value) return null;
    const headers = Object.fromEntries(Object.entries(config.headers ?? {}).filter(([key]) => key.toLowerCase() !== header.trim().toLowerCase()));
    return normalizeMcpConfig({ ...config, oauth: undefined, headersHelper: undefined, headers: { ...headers, [header.trim()]: value } });
  }
  if (choice.value === "helper") {
    const command = await input(tr("Comando shell: restituisce header JSON su stdout", "Shell command: return JSON headers on stdout"), config.headersHelper); if (!command?.trim()) return null;
    return normalizeMcpConfig({ ...config, headersHelper: command.trim() });
  }
  const command = await input(tr("Eseguibile del comando di accesso", "Sign-in command executable"), config.authCommand?.command); if (!command?.trim()) return null;
  const args = await input(tr("Argomenti come array JSON", "Arguments as JSON array"), JSON.stringify(config.authCommand?.args ?? [])); if (args === null) return null;
  return normalizeMcpConfig({ ...config, authCommand: { command: command.trim(), args: JSON.parse(args) } });
}

export async function runMcpAuthCommand(config: McpConnectionConfig, env: NodeJS.ProcessEnv, cwd: string, ctl: InputControl, signal: AbortSignal): Promise<void> {
  if (!config.authCommand || !stdin.isTTY || !stdout.isTTY) throw new Error(tr("Per questo accesso serve un terminale interattivo", "This sign-in needs an interactive terminal"));
  signal.throwIfAborted();
  ctl.setOverlay(null); ctl.pause(); const wasRaw = stdin.isRaw;
  if (typeof stdin.setRawMode === "function") stdin.setRawMode(false);
  stdout.write("\x1b[0m\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[2J\x1b[H"); stdin.resume();
  try {
    const expand = (text: string) => text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, key: string) => { if (env[key] === undefined) throw new Error(`Variabile richiesta: ${key}`); return env[key]!; });
    const command = expand(config.authCommand.command), args = config.authCommand.args?.map(expand) ?? [];
    const code = await new Promise<number>((resolve, reject) => {
      const child = spawn(command, args, { cwd: config.cwd ?? cwd, env: { ...interactiveTerminalEnv(env), ...Object.fromEntries(Object.entries(config.env ?? {}).map(([key, value]) => [key, expand(value)])) }, stdio: "inherit", shell: false });
      const abort = () => child.kill("SIGTERM"); signal.addEventListener("abort", abort, { once: true });
      child.once("error", () => { signal.removeEventListener("abort", abort); reject(new Error(tr("Il comando di accesso non è partito", "The sign-in command did not start"))); });
      child.once("close", code => { signal.removeEventListener("abort", abort); resolve(code ?? -1); });
    });
    if (code !== 0) throw new Error(tr("Accesso non riuscito (codice {p0})", "Sign-in failed (code {p0})", { p0: code }));
  } finally { if (typeof stdin.setRawMode === "function") stdin.setRawMode(Boolean(wasRaw)); ctl.resume(); ctl.refresh?.(); }
}
