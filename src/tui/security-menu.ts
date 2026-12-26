import { tr } from "./i18n.js";
import { permittedModes } from "../core/managed-policy.js";
import type { Harness } from "../core/bootstrap.js";
import { sandboxBackend, sandboxPolicy } from "../core/sandbox.js";
import { loadPermissionRules, personalPermissionRules } from "../core/permission-rules.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { selectOption } from "./selector.js";
import { REVIEW_RULE_KINDS, reviewRules, type ReviewRuleKind } from "../core/review-rules.js";
import { currentUnreachableRules, unreachableRuleText } from "../core/unreachable-rules.js";
import { invokeToolCall } from "../core/tool-executor.js";
import { PERMISSION_MODES } from "../core/permission-policy.js";
import { saveGlobalSettings } from "../core/settings.js";
import type { TalosBypassLevel, TalosPermMode } from "../core/config.js";
import { permModeLabel } from "./perm-mode.js";

const MODE_DETAILS: Readonly<Record<TalosPermMode, () => string>> = {
  normal: () => tr("Chiede conferma prima delle azioni", "Asks before actions"),
  acceptEdits: () => tr("Approva le modifiche ai file, chiede per i comandi", "Approves file edits, asks for commands"),
  plan: () => tr("Solo lettura: niente modifiche né comandi", "Read only: no edits or commands"),
  auto: () => tr("Un revisore valuta ogni azione", "A reviewer checks every action"),
  dontAsk: () => tr("Rifiuta tutto ciò che chiederebbe conferma", "Denies anything that would ask"),
  bypassPermissions: () => tr("Esegue senza conferme; scegli il livello sotto", "Runs without confirmations; pick the level below"),
};
const LEVEL_DETAILS: Readonly<Record<TalosBypassLevel, () => string>> = {
  safe: () => tr("Chiede comunque dove hook, plugin, MCP o estensioni richiedono un controllo (es. GobidGroup)", "Still asks where hooks, plugins, MCP or extensions require a check (e.g. GobidGroup)"),
  risk: () => tr("Accetta anche i controlli di hook, plugin, MCP ed estensioni", "Also accepts checks from hooks, plugins, MCP and extensions"),
};
function applyMode(harness: Harness, patch: { permMode?: TalosPermMode; bypassLevel?: TalosBypassLevel }): void {
  harness.config = { ...harness.config, ...patch };
  saveGlobalSettings(harness.env, patch);
}
const REVIEW_DETAILS: Readonly<Record<ReviewRuleKind, () => string>> = {
  block: () => tr("Modalità auto: rifiuta sempre", "Auto mode: always refused"),
  ask: () => tr("Modalità auto: chiede sempre", "Auto mode: always asks"),
  context: () => tr("Modalità auto: informazione per chi valuta", "Auto mode: information for the reviewer"),
};
function reviewRows(env: NodeJS.ProcessEnv): readonly { label: string; detail: string; value: string }[] {
  try { const rules = reviewRules(env); return REVIEW_RULE_KINDS.flatMap(kind => rules[kind].map(label => ({ label, detail: REVIEW_DETAILS[kind](), value: "inspect" }))); }
  catch (error) { return [{ label: tr("Regole della modalità auto non valide: chiede sempre conferma", "Invalid auto mode rules: it always asks"), detail: (error as Error).message, value: "inspect" }]; }
}
const lockedByCompany = (): string => tr("Bloccata dalle regole aziendali", "Locked by company rules");
export function bypassLevelLabel(level: TalosBypassLevel | undefined): string {
  return level === "risk" ? tr("rischio", "risk") : tr("sicuro", "safe");
}

export async function showSecurityMenu(kind: "sandbox" | "permissions", harness: Harness, opts: PluginPanelOptions): Promise<void> {
  const common = { ...opts, commandList: true, fullHeight: true, wide: true, striped: true, accentRows: true };
  while (!opts.signal.aborted) {
    const modes = permittedModes(harness.env), policy = sandboxPolicy(harness.env), rules = loadPermissionRules(harness.env, harness.config.cwd, harness.projectTrusted);
    const rows = kind === "sandbox" ? [
      { label: tr("Protezione del computer", "Computer protection"), detail: policy.enabled ? tr("Attiva: i comandi girano in un ambiente isolato", "On: commands run in an isolated environment") : tr("Spenta: i comandi girano direttamente sul computer", "Off: commands run directly on the computer"), value: "enabled" },
      { label: tr("Rete", "Network"), detail: policy.network ? tr("I comandi isolati possono usare internet", "Isolated commands can use the internet") : tr("I comandi isolati non possono usare internet", "Isolated commands cannot use the internet"), value: "network" },
      { label: tr("Domini consentiti", "Allowed domains"), detail: policy.allowedDomains == null ? tr("Nessun filtro domini", "No domain filter") : policy.allowedDomains.join(", ") || tr("Nessun dominio consentito", "No domains allowed"), value: "networkRules" },
      { label: tr("Siti vietati", "Denied sites"), detail: policy.deniedDomains?.join(", ") || tr("Nessuno", "None"), value: "networkRules" },
      { label: tr("Porte consentite", "Allowed ports"), detail: (policy.allowedPorts ?? [80, 443]).join(", "), value: "networkRules" },
      { label: tr("Rete privata", "Private network"), detail: policy.allowPrivateNetwork ? tr("Consentita esplicitamente", "Allowed explicitly") : tr("Bloccata", "Blocked"), value: "networkRules" },
      { label: tr("Nascondi password e chiavi", "Hide passwords and keys"), detail: policy.protectCredentials ? tr("I comandi non vedono le cartelle e le variabili private", "Commands cannot see private folders and variables") : tr("Spento: i comandi possono leggerle", "Off: commands can read them"), value: "protectCredentials" },
      { label: tr("Isolato con", "Isolated with"), detail: sandboxBackend(harness.env) ?? tr("Non disponibile su questo sistema", "Not available on this system"), value: "backend" },
      { label: tr("Cartelle", "Folders"), detail: tr("Dove si può scrivere e cosa non si può leggere", "Where writing is allowed and what cannot be read"), value: "paths" },
    ] : [
      ...PERMISSION_MODES.map(mode => ({ label: (harness.config.permMode === mode ? "● " : "○ ") + permModeLabel(mode), detail: modes.includes(mode) ? MODE_DETAILS[mode]() : lockedByCompany(), value: modes.includes(mode) ? "mode:" + mode : "inspect" })),
      ...(["safe", "risk"] as const).map(level => ({ label: "   " + (harness.config.permMode === "bypassPermissions" && (harness.config.bypassLevel ?? "safe") === level ? "● " : "○ ") + "bypass " + bypassLevelLabel(level),
        detail: modes.includes("bypassPermissions") ? LEVEL_DETAILS[level]() : lockedByCompany(), value: modes.includes("bypassPermissions") ? "level:" + level : "inspect" })),
      { label: tr("Importa da Claude Code", "Import from Claude Code"), detail: tr("Scegli da dove prenderle: vedi le regole prima di applicarle", "Choose where to take them from: you see the rules before applying them"), value: "import" },
      { label: tr("Proponi regole dalle chat passate", "Propose rules from past chats"), detail: tr("Trova i comandi di sola lettura che confermi spesso; decidi tu uno per uno", "Finds read-only commands you often confirm; you decide one by one"), value: "suggest" },
      { label: tr("Modifica regole personali", "Edit personal rules"), detail: tr("Modifica a mano cosa permettere, chiedere o vietare; le regole dell'amministratore restano", "Edit by hand what to allow, ask or deny; administrator rules stay"), value: "edit" },
      ...reviewRows(harness.env),
      ...currentUnreachableRules(harness.env, harness.config.cwd, harness.projectTrusted, harness.session).map(item => ({ label: "! " + item.rule, detail: unreachableRuleText(item, tr), value: "inspect" })),
      ...(["deny", "ask", "allow"] as const).flatMap(type => rules[type].map(rule => ({ label: rule, detail: type, value: "inspect" }))),
    ];
    const selected = await selectOption({ ...common, title: "/" + kind, hint: kind === "sandbox" ? tr("Vale per i comandi avviati da adesso", "Applies to commands started from now on") : tr("Quanto può fare Talos senza chiederti. Se due regole si contraddicono, vince il divieto", "How much Talos can do without asking. If two rules conflict, the ban wins"), options: rows });
    if (!selected) return;
    if (["backend", "inspect"].includes(selected.value)) continue;
    if (selected.value === "suggest") { await (await import("./allow-suggestions-menu.js")).showAllowSuggestions(harness, opts); continue; }
    if (selected.value.startsWith("mode:")) { applyMode(harness, { permMode: selected.value.slice(5) as TalosPermMode }); continue; }
    if (selected.value.startsWith("level:")) {
      const level = selected.value.slice(6) as TalosBypassLevel;
      if (level === "risk" && !(await selectOption({ ...common, title: "Bypass " + bypassLevelLabel("risk"), hint: tr("Le azioni che i plugin segnalano come sensibili (push in produzione, scritture su Dokploy, modifiche alla VPS) partiranno senza domande.", "Actions plugins flag as sensitive (production pushes, Dokploy writes, VPS changes) will run without questions."),
        options: [{ label: tr("Attiva", "Enable"), detail: "", value: true }, { label: tr("Annulla", "Cancel"), detail: "", value: false }] }))?.value) continue;
      applyMode(harness, { permMode: "bypassPermissions", bypassLevel: level }); continue;
    }
    let values: Record<string, unknown>, name: string;
    if (kind === "sandbox") {
      let next = { ...policy };
      if (selected.value === "paths" || selected.value === "networkRules") {
        const text = await opts.ctl.promptInput("Policy JSON completa", { panelTitle: "/sandbox", initialValue: JSON.stringify(policy, null, 2), maxLength: 30000, signal: opts.signal });
        if (text === null) continue; next = JSON.parse(text);
      } else next = { ...policy, [selected.value]: !policy[selected.value as "enabled" | "network" | "protectCredentials"] };
      name = "sandbox_settings"; values = { action: "set", policy: next };
    } else if (selected.value === "import") {
      const scope = await selectOption({ ...common, title: "/permissions · " + tr("Importa", "Import"), options: [
        { label: "Utente", detail: "~/.claude/settings.json → regole personali", value: "user" },
        { label: "Progetto", detail: tr(".claude/settings.json: regole del progetto", ".claude/settings.json: project rules"), value: "project" },
        { label: "Locale", detail: tr(".claude/settings.local.json: regole solo tue in questo progetto", ".claude/settings.local.json: rules only for you in this project"), value: "local" },
      ] });
      if (!scope) continue; name = "permissions_manage"; values = { action: "import", scope: scope.value };
    } else {
      const text = await opts.ctl.promptInput("Regole personali JSON", { panelTitle: "/permissions", initialValue: JSON.stringify(personalPermissionRules(harness.env), null, 2), maxLength: 30000, signal: opts.signal });
      if (text === null) continue; name = "permissions_manage"; values = { action: "set", rules: JSON.parse(text) };
    }
    const result = await invokeToolCall({ type: "tool_call", id: "security-ui-" + Date.now(), name, input: values }, {
      cwd: harness.config.cwd, env: harness.env, tools: harness.tools, signal: opts.signal, liveSession: () => harness.session,
      confirm: async (_action, detail) => !!(await selectOption({ ...common, title: "/" + kind, hint: detail,
        options: [{ label: "Applica", detail: tr("Confermi la modifica?", "Confirm the change?"), value: true }, { label: tr("Annulla", "Cancel"), detail: tr("Lascia le regole di adesso", "Keep the current rules"), value: false }] }))?.value,
    });
    const notice = result.isError || name !== "permissions_manage" ? undefined : (JSON.parse(result.output) as { notice?: string }).notice;
    if (notice) await selectOption({ ...common, title: "/" + kind, messageView: true, initialDetails: true, options: [{ label: tr("Regole valide solo per questa sessione", "Rules valid for this session only"), detail: notice, value: true }] });
    if (result.isError) await selectOption({ ...common, title: "/" + kind, messageView: true, initialDetails: true, options: [{ label: tr("Modifica non applicata", "Change not applied"), detail: result.output, value: true }] });
  }
}
