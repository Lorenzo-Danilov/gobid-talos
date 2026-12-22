import { homedir } from "node:os";
import type { Harness } from "../core/bootstrap.js";
import type { TalosPermMode } from "../core/config.js";
import { saveGlobalSettings } from "../core/settings.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";
import { selectOption } from "./selector.js";
import { commandAvailable, findLocalModels, modelReady, setupAccess, type LocalModels, type SetupAccessId } from "./setup-access.js";
import { SetupScreen, type SetupChoice, type SetupLine, type SetupView } from "./setup-screen.js";
import { completeSetup } from "./setup-state.js";
import { modelStep, permissionStep, projectFacts, readyStep, setupStarters, themeStep, type SetupStepId } from "./setup-steps.js";
import type { ThemePickerEntry } from "./theme-picker-screen.js";
import type { ThemeSpec } from "./theme.js";

export interface SetupMenuOptions {
  readonly harness: Harness;
  readonly ctl: InputControl;
  readonly signal: AbortSignal;
  readonly themes: { entries(): readonly ThemePickerEntry[]; current(): string; spec(): ThemeSpec; apply(name: string): boolean };
  theme(): TuiTheme;
  terminalColumns(): number;
  connect(id: Exclude<SetupAccessId, "local">): Promise<void>;
  chooseModel(): Promise<void>;
  chooseTheme(): Promise<boolean>;
  readonly commandAvailable?: (name: string) => boolean;
}

export interface SetupResult {
  readonly completed: boolean;
  readonly prompt?: string;
}

const settled = (): Promise<void> => new Promise(resolve => setImmediate(resolve));

async function ask(opts: SetupMenuOptions, view: SetupView, focus: string | undefined): Promise<SetupChoice> {
  const { ctl, signal } = opts;
  await settled();
  if (signal.aborted) return { kind: "close" };
  if (ctl.showScreen && ctl.dismissScreen) return new Promise(resolve => {
    const abort = (): void => ctl.dismissScreen!(screen);
    const screen: SetupScreen = new SetupScreen({ view: () => view, ...(focus ? { focus } : {}), close: () => ctl.dismissScreen!(screen),
      done: choice => { signal.removeEventListener("abort", abort); resolve(choice); } });
    signal.addEventListener("abort", abort, { once: true });
    ctl.showScreen!(screen);
  });
  const picked = await selectOption<string>({ ctl, signal, theme: opts.theme(), terminalColumns: opts.terminalColumns, commandList: true, fullHeight: true, wide: true,
    title: view.title, hint: view.notice?.text ?? view.text[0]?.text ?? "", ...(focus ? { currentKey: focus } : {}),
    options: view.options.map(option => ({ key: option.key, label: option.label, detail: [option.badge?.text, option.detail].filter(Boolean).join(" · "), value: option.key })) });
  return picked ? { kind: "choose", key: picked.value } : { kind: view.canGoBack ? "back" : "close" };
}

function displayFolder(cwd: string): string {
  const home = homedir();
  return cwd === home || cwd.startsWith(home + "/") ? "~" + cwd.slice(home.length) : cwd;
}

export async function showSetupMenu(opts: SetupMenuOptions): Promise<SetupResult> {
  const { harness, signal, themes } = opts;
  const available = opts.commandAvailable ?? ((name: string) => commandAvailable(name, harness.env));
  const probe = (): Promise<LocalModels> => findLocalModels(harness.providers, signal);
  let localPending = probe(), step: SetupStepId = "theme", focus: string | undefined = themes.current();
  let expanded = false, saved = false, notice: SetupLine | undefined;

  const go = (next: SetupStepId, key?: string): void => { step = next; focus = key; notice = undefined; expanded = false; };
  const ready = (local: LocalModels): boolean => modelReady(harness.config.model, harness.env, harness.providers, local);
  const access = (local: LocalModels) => setupAccess(harness.env, harness.providers, local, available);

  const openAccess = async (id: SetupAccessId): Promise<void> => {
    const local = await localPending, item = access(local).find(entry => entry.id === id);
    if (!item) return;
    focus = "access:" + id;
    if (item.install) {
      notice = { tone: "warning", text: tr("Per accedere serve il programma ufficiale. In un altro terminale esegui:\n{command}\nPoi premi di nuovo Invio.",
        "Signing in needs the official program. In another terminal run:\n{command}\nThen press Enter again.", { command: item.install }) };
      return;
    }
    if (id === "local") {
      localPending = probe();
      if ((await localPending).size) await opts.chooseModel();
      else notice = { tone: "warning", text: tr("Non trovo Ollama né LM Studio con un modello installato. Avviane uno, poi premi di nuovo Invio.",
        "I can't find Ollama or LM Studio with an installed model. Start one of them, then press Enter again.") };
    } else if (item.connected) await opts.chooseModel();
    else {
      await opts.connect(id);
      if (signal.aborted) return;
      if (!access(local).find(entry => entry.id === id)?.connected && !ready(local)) notice = { tone: "warning",
        text: tr("{name}: collegamento non completato. Riprova o scegli un altro accesso.", "{name}: connection not completed. Try again or pick another option.", { name: item.label }) };
    }
    if (ready(await localPending)) { focus = "continue"; expanded = false; }
  };

  while (!signal.aborted) {
    if (step === "theme") {
      const choice = await ask(opts, themeStep({ spec: themes.spec(), entries: themes.entries(), current: themes.current() }), focus);
      if (choice.kind !== "choose") return { completed: saved };
      if (choice.key === "more" ? await opts.chooseTheme() : themes.apply(choice.key)) go("model");
      else focus = choice.key;
    } else if (step === "model") {
      const local = await localPending, isReady = ready(local);
      const choice = await ask(opts, modelStep({ spec: themes.spec(), model: harness.config.model, ready: isReady, expanded, access: access(local), ...(notice ? { notice } : {}) }), focus);
      notice = undefined;
      if (choice.kind === "close") return { completed: saved };
      if (choice.kind === "back") go("theme", themes.current());
      else if (choice.key === "continue" || choice.key === "skip") go("permissions", harness.config.permMode);
      else if (choice.key === "more") { expanded = true; focus = "access:claude-code"; }
      else if (choice.key === "change") { await opts.chooseModel(); focus = "continue"; }
      else await openAccess(choice.key.slice("access:".length) as SetupAccessId);
    } else if (step === "permissions") {
      const choice = await ask(opts, permissionStep({ spec: themes.spec(), cwd: displayFolder(harness.config.cwd), mode: harness.config.permMode }), focus);
      if (choice.kind === "close") return { completed: saved };
      if (choice.kind === "back") { go("model"); continue; }
      const permMode = choice.key as TalosPermMode;
      if (permMode !== harness.config.permMode) {
        harness.config = { ...harness.config, permMode };
        saveGlobalSettings(harness.env, { permMode });
      }
      go("ready");
    } else {
      const isReady = ready(await localPending), project = projectFacts(harness.config.cwd);
      if (isReady) {
        saved = saveGlobalSettings(harness.env, { model: harness.config.model, effort: harness.config.effort }) && completeSetup(harness.env, harness.config.model);
        if (!saved) notice = { tone: "warning", text: tr("Non riesco a salvare queste scelte: valgono per adesso, ma la guida tornerà al prossimo avvio.",
          "I can't save these choices: they apply now, but this guide will return at the next start.") };
      }
      const themeEntry = themes.entries().find(entry => entry.key === themes.current());
      const modeOption = permissionStep({ spec: themes.spec(), cwd: "", mode: harness.config.permMode }).options.find(option => option.key === harness.config.permMode);
      const choice = await ask(opts, readyStep({ spec: themes.spec(), theme: themeEntry?.label ?? themes.current(), model: harness.config.model, ready: isReady,
        mode: modeOption?.label ?? "", project, ...(notice ? { notice } : {}) }), focus);
      if (choice.kind === "close") return { completed: saved };
      if (choice.kind === "back") { go("permissions", harness.config.permMode); continue; }
      if (choice.key === "model") { go("model"); continue; }
      const starter = setupStarters(project).find(item => "start:" + item.key === choice.key);
      return { completed: saved, ...(starter ? { prompt: starter.prompt } : {}) };
    }
  }
  return { completed: saved };
}
