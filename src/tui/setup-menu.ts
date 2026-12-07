import type { Harness } from "../core/bootstrap.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption, type SelectOption } from "./selector.js";
import { completeSetup } from "./setup-state.js";
import { tr } from "./i18n.js";
import { permModeLabel } from "./perm-mode.js";
import { saveGlobalSettings } from "../core/settings.js";
import { scenePanel } from "./scene-panel.js";

export async function showSetupMenu(opts: { harness: Harness; ctl: InputControl; theme(): TuiTheme; terminalColumns(): number;
  signal: AbortSignal; themeName(): string; connect(): Promise<void>; chooseModel(): Promise<void>; chooseTheme(): Promise<boolean>;
}): Promise<boolean> {
  const scene = scenePanel(opts.ctl, { columns: opts.terminalColumns, theme: opts.theme, name: opts.themeName });
  const common = () => ({ ...scene, theme: opts.theme(), signal: opts.signal,
    commandList: true, fullHeight: true, wide: true, striped: true, accentRows: true });
  const message = async (detail: string) => { await selectOption({ ...common(), title: "/setup", messageView: true, initialDetails: true,
    options: [{ label: "", detail, value: "back" }] }); };
  const { harness } = opts;
  let current = "theme", themeChosen = false;
  while (!opts.signal.aborted) {
    const ready = Boolean(harness.providers.resolve(harness.config.model));
    const selected: SelectOption<string> | null = await selectOption<string>({ ...common(), currentKey: current, title: tr("Benvenuto in GobidGroup Talos", "Welcome to GobidGroup Talos"),
      hint: tr("Configura il tuo ambiente · puoi riaprire questa guida con /setup", "Set up your environment · reopen this guide with /setup"),
      options: [
        { label: tr("1 · Scegli il tema", "1 · Choose your theme"), detail: opts.themeName(), value: "theme" },
        { label: tr("2 · Collega provider", "2 · Connect provider"), detail: tr("Account, API key o endpoint aziendale", "Account, API key or company endpoint"), value: "provider" },
        { label: tr("3 · Scegli modello", "3 · Choose model"), detail: ready ? `${harness.config.model} · ${harness.config.effort || "default"}` : tr("Scegli un modello prima di iniziare", "Choose a model before starting"), value: "model" },
        { label: tr("4 · Progetto e permessi", "4 · Project and permissions"), detail: `${harness.config.cwd} · ${permModeLabel(harness.config.permMode)}`, value: "project" },
        { label: tr("Inizia a lavorare", "Start working"), detail: ready ? tr("Salva la configurazione iniziale", "Save initial setup") : tr("Serve un provider configurato e un modello selezionato", "A configured provider and selected model are required"), value: "done" },
        { label: tr("Configura più tardi", "Set up later"), detail: "/setup", value: "later" },
      ] });
    if (!selected || selected.value === "later") return false;
    if (selected.value === "provider") { await opts.connect(); current = "model"; }
    if (selected.value === "model") { await opts.chooseModel(); current = harness.providers.resolve(harness.config.model) ? "project" : "model"; }
    if (selected.value === "theme") { themeChosen = await opts.chooseTheme() || themeChosen; current = themeChosen ? "provider" : "theme"; }
    if (selected.value === "project") { await message(tr(
      "Talos lavora nella cartella mostrata e segue AGENTS.md, CLAUDE.md e le istruzioni di progetto disponibili. Prima di modificare il codice legge i file vicini e ne rispetta stile, nomi e componenti. I comandi e le modifiche seguono i permessi correnti, regolabili da /config.",
      "Talos works in the displayed folder and follows available AGENTS.md, CLAUDE.md and project instructions. Before editing code it reads nearby files and follows their style, names and components. Commands and edits follow current permissions, adjustable in /config.")); current = "done"; }
    if (selected.value === "done") {
      if (!themeChosen) { themeChosen = await opts.chooseTheme(); current = themeChosen ? "done" : "theme"; continue; }
      if (!ready) { await opts.chooseModel(); current = harness.providers.resolve(harness.config.model) ? "done" : "model"; continue; }
      if (!saveGlobalSettings(harness.env, { model: harness.config.model, effort: harness.config.effort }) || !completeSetup(harness.env, harness.config.model)) {
        await message(tr("Non riesco a salvare il completamento del setup. Le scelte già salvate restano valide; puoi riprovare o uscire.", "Could not save setup completion. Previously saved choices remain valid; retry or exit."));
        continue;
      }
      return true;
    }
  }
  return false;
}
