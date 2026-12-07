import { tr } from "./i18n.js";
import type { Harness } from "../core/bootstrap.js";
import { sandboxBackend, sandboxPolicy } from "../core/sandbox.js";
import { loadPermissionRules, personalPermissionRules } from "../core/permission-rules.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { selectOption } from "./selector.js";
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
export function bypassLevelLabel(level: TalosBypassLevel | undefined): string {
  return level === "risk" ? tr("rischio", "risk") : tr("sicuro", "safe");
}

export async function showSecurityMenu(kind: "sandbox" | "permissions", harness: Harness, opts: PluginPanelOptions): Promise<void> {
  const common = { ...opts, commandList: true, fullHeight: true, wide: true, striped: true, accentRows: true };
  while (!opts.signal.aborted) {
    const policy = sandboxPolicy(harness.env), rules = loadPermissionRules(harness.env, harness.config.cwd, harness.projectTrusted);
    const rows = kind === "sandbox" ? [
      { label: "Isolamento OS", detail: policy.enabled ? "Attivo · nessun ripiego automatico" : "Disattivato", value: "enabled" },
      { label: "Rete", detail: policy.network ? "Consentita" : "Isolata per i processi sandbox", value: "network" },
      { label: tr("Domini consentiti", "Allowed domains"), detail: policy.allowedDomains == null ? tr("Nessun filtro domini", "No domain filter") : policy.allowedDomains.join(", ") || tr("Nessun dominio consentito", "No domains allowed"), value: "networkRules" },
      { label: tr("Porte consentite", "Allowed ports"), detail: (policy.allowedPorts ?? [80, 443]).join(", "), value: "networkRules" },
      { label: tr("Rete privata", "Private network"), detail: policy.allowPrivateNetwork ? tr("Consentita esplicitamente", "Allowed explicitly") : tr("Bloccata", "Blocked"), value: "networkRules" },
      { label: "Proteggi credenziali", detail: policy.protectCredentials ? "Directory e variabili sensibili mascherate" : "Mascheramento disattivato", value: "protectCredentials" },
      { label: "Backend", detail: sandboxBackend(harness.env) ?? "Non disponibile su questo sistema", value: "backend" },
      { label: "Percorsi", detail: "Radici scrivibili e percorsi non leggibili", value: "paths" },
    ] : [
      ...PERMISSION_MODES.map(mode => ({ label: (harness.config.permMode === mode ? "● " : "○ ") + permModeLabel(mode), detail: MODE_DETAILS[mode](), value: "mode:" + mode })),
      ...(["safe", "risk"] as const).map(level => ({ label: "   " + (harness.config.permMode === "bypassPermissions" && (harness.config.bypassLevel ?? "safe") === level ? "● " : "○ ") + "bypass " + bypassLevelLabel(level),
        detail: LEVEL_DETAILS[level](), value: "level:" + level })),
      { label: "Importa da Claude Code", detail: "Scegli scope utente, progetto o locale; mostra le regole prima di applicarle", value: "import" },
      { label: "Modifica regole personali", detail: "JSON con allow, ask e deny; le regole amministrative restano attive", value: "edit" },
      ...(["deny", "ask", "allow"] as const).flatMap(type => rules[type].map(rule => ({ label: rule, detail: type, value: "inspect" }))),
    ];
    const selected = await selectOption({ ...common, title: "/" + kind, hint: kind === "sandbox" ? "Bash e kernel JS · si applica ai nuovi processi" : tr("Modalità · bypass sicuro/rischio · regole (deny → ask → allow → modalità)", "Mode · bypass safe/risk · rules (deny → ask → allow → mode)"), options: rows });
    if (!selected) return;
    if (["backend", "inspect"].includes(selected.value)) continue;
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
      const scope = await selectOption({ ...common, title: "/permissions · Importa", options: [
        { label: "Utente", detail: "~/.claude/settings.json → regole personali", value: "user" },
        { label: "Progetto", detail: ".claude/settings.json → regole del progetto fidato", value: "project" },
        { label: "Locale", detail: ".claude/settings.local.json → regole locali del progetto fidato", value: "local" },
      ] });
      if (!scope) continue; name = "permissions_manage"; values = { action: "import", scope: scope.value };
    } else {
      const text = await opts.ctl.promptInput("Regole personali JSON", { panelTitle: "/permissions", initialValue: JSON.stringify(personalPermissionRules(harness.env), null, 2), maxLength: 30000, signal: opts.signal });
      if (text === null) continue; name = "permissions_manage"; values = { action: "set", rules: JSON.parse(text) };
    }
    const result = await invokeToolCall({ type: "tool_call", id: "security-ui-" + Date.now(), name, input: values }, {
      cwd: harness.config.cwd, env: harness.env, tools: harness.tools, signal: opts.signal,
      confirm: async (_action, detail) => !!(await selectOption({ ...common, title: "/" + kind, hint: detail,
        options: [{ label: "Applica", detail: "Conferma esplicita della policy", value: true }, { label: "Annulla", detail: "Mantieni la policy corrente", value: false }] }))?.value,
    });
    if (result.isError) await selectOption({ ...common, title: "/" + kind, messageView: true, initialDetails: true, options: [{ label: "Modifica non applicata", detail: result.output, value: true }] });
  }
}
