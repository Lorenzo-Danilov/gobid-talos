import type { Harness } from "../core/bootstrap.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption } from "./selector.js";
import { tr } from "./i18n.js";
import { plainText } from "./terminal-text.js";
import { HOOK_EVENTS, normalizeHook, type HookScope } from "../hooks/definition.js";
import { saveHook, removeHook } from "../hooks/store.js";
import type { HookStatus } from "../hooks/runtime.js";
import type { HookRun } from "../hooks/bind.js";
import type { PanelInputOptions } from "./input-panel.js";

const scopeLabel = (scope: HookScope) => scope === "user" ? tr("Personale", "User") : tr("Progetto", "Project");
const hookStateLabel = (entry: HookStatus) => !entry.hook.enabled ? tr("Disattivato", "Disabled") : entry.requiresTrust ? tr("Da autorizzare", "Needs approval") : entry.active ? tr("Attivo", "Active") : tr("Errore", "Error");
const hookRunLabel = (run?: HookRun) => run ? `${run.timeout ? tr("Scaduto", "Timed out") : run.blocked ? tr("Bloccato", "Blocked") : run.ok ? "OK" : tr("Errore", "Error")} · ${run.durationMs} ms` : tr("Mai eseguito", "Not run yet");
const lastRun = (entry: HookStatus) => hookRunLabel(entry.lastRun);
export function hookDetails(entry: HookStatus): string {
  return [entry.hook.id, entry.hook.description, `${scopeLabel(entry.scope)} · ${hookStateLabel(entry)}`, "",
    `Evento: ${entry.hook.event}`, `Matcher: ${entry.hook.matcher || "*"}`, `Timeout: ${entry.hook.timeout}s`,
    `Modalità: ${entry.hook.type ?? "command"}${entry.hook.async ? " · async" : ""}`, "", entry.hook.command || entry.hook.prompt || entry.hook.url || (entry.hook.server ? `${entry.hook.server}/${entry.hook.tool}` : ""),
    ...(entry.hook.args ? [JSON.stringify(entry.hook.args)] : []), "", `${tr("Ultima esecuzione", "Last run")}: ${lastRun(entry)}`,
    ...(entry.lastRun ? [new Date(entry.lastRun.at).toLocaleString()] : []),
    ...(Object.keys(entry.hook.env ?? {}).length ? [`Env: ${Object.keys(entry.hook.env!).join(", ")} (${tr("valori nascosti", "values hidden")})`] : []),
  ].map(plainText).join("\n");
}
export async function showHooksMenu(opts: { harness: Harness; ctl: InputControl; theme: TuiTheme; terminalColumns(): number; signal: AbortSignal; args?: string }): Promise<void> {
  const { harness, ctl, signal } = opts, runtime = harness.hooks;
  const common = { ctl, theme: opts.theme, terminalColumns: opts.terminalColumns, signal,
    commandList: true, wide: true, fullHeight: true, striped: true, coloredRows: true, accentRows: true, labelRatio: .3 };
  const show = (title: string, detail: string) => selectOption({ ...common, title, messageView: true, initialDetails: true,
    options: [{ label: "", detail: plainText(detail), value: true }] });
  const confirm = async (title: string, detail: string) => !!(await selectOption({ ...common, title, initialDetails: true, options: [
    { label: tr("Conferma", "Confirm"), detail: plainText(detail), value: true }, { label: tr("Annulla", "Cancel"), detail: "", value: false },
  ] }))?.value;
  const descriptions: Record<string, string> = {
    SessionStart: tr("Avvio, ripresa o nuova chat: aggiungi contesto iniziale", "Start, resume or new chat: add initial context"),
    SessionEnd: tr("Chiusura della sessione: operazioni finali", "Session shutdown: final operations"),
    UserPromptSubmit: tr("Prima della richiesta al modello: valida o aggiungi contesto", "Before the model request: validate or add context"),
    PreToolUse: tr("Prima di un tool: controlla o blocca l'operazione", "Before a tool: inspect or block the operation"),
    PostToolUse: tr("Dopo un tool: verifica il risultato e aggiungi feedback", "After a tool: inspect its result and add feedback"),
    Interrupt: tr("Turno interrotto dall'utente o da un hook", "Turn interrupted by the user or a hook"),
    PreSkillShellCommand: tr("Prima di un comando !`…` di una skill: controlla o rifiuta", "Before a skill's !`…` command: inspect or deny"),
  };
  const edit = async (entry?: HookStatus) => {
    const title = entry ? `${tr("Modifica hook", "Edit hook")} · ${entry.hook.id}` : tr("Crea hook", "Create hook");
    const input = (label: string, value = "", secret = false, field: Pick<PanelInputOptions, "placeholder" | "hint"> = {}) => ctl.promptInput(label,
      { panelTitle: title, initialValue: value, placeholder: tr("Scrivi qui…", "Type here…"), secret, signal, maxLength: 16000, ...field });
    const id = entry?.hook.id ?? (await input(tr("Nome hook", "Hook name"), "", false, {
      placeholder: "check-before-write",
      hint: tr("Scegli un nome riconoscibile, usando minuscole, numeri e trattini.", "Choose a recognizable name using lowercase letters, numbers and hyphens."),
    }))?.trim(); if (!id) return;
    const scope = entry ? entry.scope : (await selectOption({ ...common, title, options: [
      { label: tr("Progetto", "Project"), detail: ".talos/hooks.json", value: "project" as const },
      { label: tr("Personale", "User"), detail: tr("Tutti i progetti · configurazione Talos", "All projects · Talos configuration"), value: "user" as const },
    ] }))?.value; if (!scope) return;
    const event = await selectOption({ ...common, title: `${title} · ${tr("Evento", "Event")}`, current: entry?.hook.event,
      options: HOOK_EVENTS.map(event => ({ label: event, detail: descriptions[event] ?? tr("Evento del ciclo di esecuzione", "Runtime lifecycle event"), value: event })) }); if (!event) return;
    const description = await input(tr("Descrizione breve", "Short description"), entry?.hook.description, false, {
      placeholder: tr("es. Verifica i file prima di modificarli", "e.g. Check files before editing them"),
    }); if (description === null) return;
    const matcher = await input(tr("Matcher regex (vuoto: tutti; SessionStart: startup|resume|clear|fork)", "Regex matcher (empty: all; SessionStart: startup|resume|clear|fork)"), entry?.hook.matcher, false,
      { placeholder: event.value === "SessionStart" ? "startup|resume" : "Write|Edit|Bash" }); if (matcher === null) return;
    const mode = await selectOption({ ...common, title: `${title} · ${tr("Comando", "Command")}`, current: entry?.hook.type && entry.hook.type !== "command" ? entry.hook.type : entry?.hook.shell === "powershell" ? "powershell" : entry?.hook.args === undefined ? "shell" : "exec", options: [
      { label: tr("Comando shell", "Shell command"), detail: tr("Script o pipeline; JSON dell'evento su stdin", "Script or pipeline; event JSON on stdin"), value: "shell" },
      { label: "PowerShell", detail: tr("Script eseguito da PowerShell / pwsh", "Script executed by PowerShell / pwsh"), value: "powershell" },
      { label: "MCP tool", detail: tr("Usa uno strumento MCP, con i permessi normali", "Uses an MCP tool, with the normal permissions"), value: "mcp_tool" },
      { label: "HTTP", detail: tr("POST con JSON dell’evento a un endpoint", "POST event JSON to an endpoint"), value: "http" },
      { label: tr("Verifica con modello", "Model check"), detail: tr("Valuta una condizione e restituisce ok / reason", "Evaluate a condition and return ok / reason"), value: "prompt" },
      { label: tr("Verifica con agente", "Agent check"), detail: tr("Verificatore con strumenti di sola lettura e limiti di tempo", "Read-only verifier with tools and time limits"), value: "agent" },
      { label: tr("Eseguibile e argomenti", "Executable and arguments"), detail: tr("Argomenti separati senza interpretazione shell", "Separate arguments without shell interpretation"), value: "exec" },
    ] }); if (!mode) return;
    const spec: Record<string, unknown> = {};
    if (["shell", "exec", "powershell"].includes(mode.value)) {
      const command = await input(mode.value === "exec" ? tr("Percorso o nome dell'eseguibile", "Executable path or name") : tr("Comando completo", "Full command"), entry?.hook.command, false,
        { placeholder: mode.value === "exec" ? "node" : mode.value === "powershell" ? "pwsh -File ./scripts/check.ps1" : "node ./scripts/check-hook.mjs" }); if (!command?.trim()) return;
      spec["type"] = "command"; spec["command"] = command;
      if (mode.value === "powershell") spec["shell"] = "powershell";
      if (mode.value === "exec") { const text = await input(tr("Argomenti come array JSON", "Arguments as a JSON array"), JSON.stringify(entry?.hook.args ?? [])); if (text === null) return; spec["args"] = JSON.parse(text); }
    } else if (mode.value === "mcp_tool") {
      const server = await input("Server MCP", entry?.hook.server); if (!server) return;
      const tool = await input("Tool MCP", entry?.hook.tool); if (!tool) return;
      const args = await input("Input JSON · supporta ${tool_input.path}", JSON.stringify(entry?.hook.input ?? {})); if (args === null) return;
      spec["type"] = "mcp_tool"; spec["server"] = server; spec["tool"] = tool; spec["input"] = JSON.parse(args);
    } else if (mode.value === "http") {
      const url = await input("URL HTTP / HTTPS", entry?.hook.url, false, { placeholder: "https://example.com/hooks" }); if (!url) return;
      const headers = await input(tr("Header JSON: usa ${VAR} per i segreti", "JSON headers: use ${VAR} for secrets"), JSON.stringify(entry?.hook.headers ?? {}), true); if (headers === null) return;
      spec["type"] = "http"; spec["url"] = url; spec["headers"] = JSON.parse(headers);
    } else {
      const prompt = await input(tr("Condizione da verificare · $ARGUMENTS contiene l’evento", "Condition to verify · $ARGUMENTS contains the event"), entry?.hook.prompt); if (!prompt) return;
      const model = await input(tr("Modello (vuoto: quello corrente)", "Model (empty: current)"), entry?.hook.model); if (model === null) return;
      spec["type"] = mode.value; spec["prompt"] = prompt; if (model.trim()) spec["model"] = model.trim();
    }
    if (!["PreToolUse", "UserPromptSubmit", "PermissionRequest", "Stop", "TaskCreated", "TaskCompleted", "Elicitation", "ElicitationResult", "TeammateIdle", "UserPromptExpansion"].includes(event.value)) {
      const execution = await selectOption({ ...common, title, current: entry?.hook.async === true, options: [
        { label: tr("Sincrono", "Synchronous"), detail: tr("Attende l’esito prima di proseguire", "Wait for the result before continuing"), value: false },
        { label: "Background", detail: tr("Prosegue e registra l’esito quando è pronto", "Continue and record the result when ready"), value: true },
      ] }); if (!execution) return; if (execution.value) spec["async"] = true;
    }
    const condition = await input("Condizione opzionale · es. Write(src/**)", entry?.hook.if); if (condition === null) return; if (condition.trim()) spec["if"] = condition.trim();
    const timeout = await input(tr("Timeout in secondi (1–120)", "Timeout in seconds (1–120)"), String(entry?.hook.timeout ?? 30)); if (timeout === null) return;
    const hook = normalizeHook({ id, description, event: event.value, matcher, ...spec, timeout: Number(timeout), enabled: entry?.hook.enabled ?? true, ...(entry?.hook.env ? { env: entry.hook.env } : {}) });
    if (!await confirm(title, `${hook.event} · ${scopeLabel(scope)} · ${hook.matcher || "*"}\n${hook.command || hook.prompt || hook.url || ""}\n${hook.args ? JSON.stringify(hook.args) : ""}\n${hook.headers ? "HTTP header keys: " + Object.keys(hook.headers).join(", ") : ""}\n${tr("Salva e applica alla prossima occorrenza dell'evento", "Save and apply at the next occurrence of the event")}`) || signal.aborted) return;
    saveHook(harness.env, harness.config.cwd, scope, hook, !!entry); runtime.approve(scope, hook.id); await runtime.reload();
  };
  let initial = opts.args?.trim();
  while (!signal.aborted) {
    try {
      if (initial === "create" || initial === "new") { initial = ""; await edit(); continue; }
      const entries = runtime.inventory(), plugins = harness.plugins.hooks();
      const selected = initial ? { value: entries.find(entry => entry.key === initial || entry.hook.id === initial)?.key ?? initial } : await selectOption({ ...common,
        title: "/hook", filterable: true, searchPlaceholder: tr("Cerca per nome, evento o stato", "Search by name, event or status"),
        hint: tr("Comandi che partono da soli quando succede qualcosa: tuoi, del progetto e dei plugin", "Commands that run by themselves when something happens: yours, the project's and the plugins'"), options: [
          { label: tr("[ Crea hook ]", "[ Create hook ]"), detail: tr("Scegli quando deve partire e quale comando esegue", "Choose when it starts and which command it runs"), value: "\0create", alwaysVisible: true },
          { label: tr("[ Ricarica ]", "[ Reload ]"), detail: tr("Rileggi gli hook personali e di progetto", "Reload user and project hooks"), value: "\0reload", alwaysVisible: true },
          ...entries.map(entry => ({ key: entry.key, label: entry.hook.id, detail: `${entry.hook.event} · ${scopeLabel(entry.scope)} · ${hookStateLabel(entry)} · ${entry.hook.matcher || "*"} · ${lastRun(entry)}`, value: entry.key })),
          ...plugins.map(entry => ({ key: entry.key, label: entry.name, detail: `${entry.hook.event} · Plugin · ${entry.active ? tr("Attivo", "Active") : tr("Disattivato", "Disabled")} · ${entry.hook.matcher || "*"} · ${hookRunLabel(entry.lastRun)}`, value: entry.key })),
          ...[...runtime.errors].map(([key, error]) => ({ label: key, detail: error, value: `\0error:${key}` })),
        ] });
      initial = ""; if (!selected) return;
      if (selected.value === "\0create") { await edit(); continue; }
      if (selected.value === "\0reload") { await runtime.reload(); continue; }
      if (selected.value.startsWith("\0error:")) { await show("Hook", runtime.errors.get(selected.value.slice(7)) ?? ""); continue; }
      const plugin = plugins.find(entry => entry.key === selected.value);
      if (plugin) { await show(plugin.name, `${plugin.hook.event} · ${plugin.hook.matcher || "*"}\n${plugin.hook.command || plugin.hook.prompt || plugin.hook.url || ""}\n${plugin.hook.args ? JSON.stringify(plugin.hook.args) : ""}\n\n${hookRunLabel(plugin.lastRun)}\n${tr("Hook fornito dal plugin: modifica il componente da /plugins.", "Plugin-provided hook: edit the component in /plugins.")}`); continue; }
      let current = runtime.inventory().find(entry => entry.key === selected.value);
      if (!current) { await show("Hook", tr("Hook non trovato", "Hook not found")); continue; }
      while (current && !signal.aborted) {
        const entry: HookStatus = current;
        const action = await selectOption({ ...common, title: `Hook · ${entry.hook.id}`, hint: `${entry.hook.event} · ${scopeLabel(entry.scope)} · ${hookStateLabel(entry)}`, options: [
          { label: tr("Dettagli", "Details"), detail: tr("Comando, matcher, timeout e ultima esecuzione", "Command, matcher, timeout and last run"), value: "details" },
          { label: tr("Modifica", "Edit"), detail: entry.hook.description || descriptions[entry.hook.event]!, value: "edit" },
          { label: entry.active ? tr("Disattiva", "Disable") : tr("Attiva", "Enable"), detail: tr("Applica subito senza riavvio", "Apply immediately without restart"), value: "toggle" },
          { label: tr("Prova hook", "Test hook"), detail: tr("Esegui con JSON di prova dopo conferma", "Run with test JSON after confirmation"), value: "test" },
          { label: tr("Rimuovi", "Remove"), detail: tr("Elimina la definizione e scollega l'hook", "Delete the definition and unregister the hook"), value: "remove" },
        ] });
        if (!action) break;
        if (action.value === "details") await show(entry.hook.id, hookDetails(entry));
        if (action.value === "edit") await edit(entry);
        if (action.value === "toggle") {
          if (!await confirm(entry.hook.id, `${entry.active ? tr("Disattivare", "Disable") : tr("Attivare", "Enable")} ${entry.hook.event}?\n${entry.hook.command || entry.hook.prompt || entry.hook.url || ""}`)) continue;
          saveHook(harness.env, harness.config.cwd, entry.scope, { ...entry.hook, enabled: !entry.active }, true); runtime.approve(entry.scope, entry.hook.id); await runtime.reload();
        }
        if (action.value === "remove" && await confirm(tr("Rimuovi hook", "Remove hook"), entry.hook.id)) { removeHook(harness.env, harness.config.cwd, entry.scope, entry.hook.id); await runtime.reload(); }
        if (action.value === "test") {
          const text = await ctl.promptInput(tr("Payload JSON di prova (non un evento reale)", "Test JSON payload (not a real event)"), { panelTitle: entry.hook.id, initialValue: "{}", signal, maxLength: 16000 }); if (text === null) continue;
          const payload: unknown = JSON.parse(text); if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error(tr("I dati di prova devono essere un oggetto JSON", "The test data must be a JSON object"));
          if (!await confirm(tr("Prova hook", "Test hook"), `${entry.hook.command || entry.hook.prompt || entry.hook.url || ""}\n${tr("Il comando verrà eseguito realmente.", "The command will actually execute.")}`)) continue;
          const outcome = await runtime.test(entry.key, payload as Record<string, unknown>, signal);
          const updated = runtime.inventory().find(item => item.key === entry.key)!;
          await show(entry.hook.id, `${lastRun(updated)}\n${outcome?.reason ?? outcome?.systemAppend ?? ""}`);
        }
        current = runtime.inventory().find(item => item.key === entry.key);
      }
    } catch (error) { if (!signal.aborted) await show("Hook", error instanceof SyntaxError ? tr("JSON non valido", "Invalid JSON") : (error as Error).message); }
  }
}
