import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption } from "./selector.js";
import { listVibeModes } from "../core/vibe-modes.js";
import { loadVibeProfiles, saveVibeProfile, deleteVibeProfile, type VibeProfile } from "../core/vibe-profiles.js";
import { tr } from "./i18n.js";

export async function showVibeMenu(opts: {
  env: NodeJS.ProcessEnv; ctl: InputControl; theme: TuiTheme; terminalColumns(): number; signal: AbortSignal;
  current(): string; select(id: string): boolean;
}): Promise<void> {
  const { ctl, theme, terminalColumns, signal, env } = opts;
  const common = { ctl, theme, terminalColumns, signal, commandList: true, fullHeight: true, wide: true, striped: true, coloredRows: true, accentRows: true, labelRatio: .3 };
  const show = (title: string, detail: string) => selectOption({ ...common, title, messageView: true, initialDetails: true, options: [{ label: "", detail, value: true }] });
  const edit = async (previous?: VibeProfile) => {
    const panelTitle = previous ? tr("Modifica profilo", "Edit profile") : tr("Crea profilo", "Create profile");
    const label = await ctl.promptInput(tr("Nome del profilo", "Profile name"), { panelTitle, initialValue: previous?.label, maxLength: 80 });
    if (!label?.trim() || signal.aborted) return false;
    const id = previous?.id ?? `custom-${label.trim().toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 51)}` as VibeProfile["id"];
    const summary = await ctl.promptInput(tr("Descrizione breve", "Short description"), { panelTitle, initialValue: previous?.summary, maxLength: 240 });
    if (summary === null || signal.aborted) return false;
    const instructions = await ctl.promptInput(tr("Istruzioni personali: come deve lavorare Talos", "Personal instructions: how Talos should work"), { panelTitle, initialValue: previous?.instructions, maxLength: 6000 });
    if (!instructions?.trim() || signal.aborted) return false;
    const checks = await ctl.promptInput(tr("Criteri di verifica (facoltativi)", "Verification criteria (optional)"), { panelTitle, initialValue: previous?.checks, maxLength: 2000 });
    if (checks === null || signal.aborted) return false;
    const confirm = await selectOption({ ...common, title: panelTitle, hint: `${label} · ${summary}`, options: [
      { label: tr("Salva profilo", "Save profile"), detail: instructions, value: true },
      { label: tr("Annulla", "Cancel"), detail: "", value: false },
    ] });
    if (!confirm?.value || signal.aborted) return false;
    try { saveVibeProfile(env, { id, label, summary, instructions, checks }, !previous); }
    catch (error) { await show(panelTitle, (error as Error).message); return false; }
    if (!previous) opts.select(id);
    return true;
  };
  while (!signal.aborted) {
    const modes = listVibeModes(env);
    const choice = await selectOption({ ...common, title: "/vibe", filterable: true, searchPlaceholder: tr("Cerca un profilo", "Search profiles"),
      currentKey: opts.current(), hint: tr("Classic e i tuoi profili personali", "Classic and your personal profiles"), options: [
        ...modes.map(mode => ({ key: mode.id, label: mode.label, detail: mode.summary, value: mode.id as string })),
        { key: "create", label: tr("Crea profilo personale", "Create personal profile"), detail: tr("Nome, istruzioni e criteri di verifica", "Name, instructions and verification criteria"), value: "create", alwaysVisible: true },
      ] });
    if (!choice || signal.aborted) return;
    if (choice.value === "create") { if (await edit()) return; continue; }
    if (choice.value === "classic") { opts.select("classic"); return; }
    const profile = loadVibeProfiles(env).find(profile => profile.id === choice.value);
    if (!profile) continue;
    const action = await selectOption({ ...common, title: profile.label, hint: profile.summary, options: [
      { label: tr("Usa profilo", "Use profile"), detail: profile.instructions, value: "use" },
      { label: tr("Anteprima", "Preview"), detail: tr("Leggi istruzioni e criteri completi", "Read full instructions and criteria"), value: "preview" },
      { label: tr("Modifica", "Edit"), detail: tr("Personalizza istruzioni e verifiche", "Customize instructions and checks"), value: "edit" },
      { label: tr("Elimina", "Delete"), detail: tr("Rimuovi questo profilo personale", "Remove this personal profile"), value: "delete" },
    ] });
    if (!action || signal.aborted) continue;
    if (action.value === "use") { opts.select(profile.id); return; }
    if (action.value === "preview") await show(profile.label, `${profile.summary}\n\n${profile.instructions}\n\n${profile.checks}`);
    if (action.value === "edit") await edit(profile);
    if (action.value === "delete") {
      const confirm = await selectOption({ ...common, title: tr("Elimina profilo", "Delete profile"), options: [
        { label: tr("Annulla", "Cancel"), detail: profile.label, value: false },
        { label: tr("Elimina", "Delete"), detail: profile.label, value: true },
      ] });
      if (!confirm?.value || signal.aborted) continue;
      try { deleteVibeProfile(env, profile.id); if (opts.current() === profile.id) opts.select("classic"); }
      catch (error) { await show(profile.label, (error as Error).message); }
    }
  }
}
