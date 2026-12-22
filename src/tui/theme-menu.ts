import type { ThemeSpec } from "./theme.js";
import type { InputControl } from "./repl.js";
import type { TalosUiConfig } from "../core/config.js";
import { makeTheme } from "./branding.js";
import { selectOption } from "./selector.js";
import { padLine } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { stdout } from "node:process";
import { scenePanel } from "./scene-panel.js";
import { ThemePickerScreen, type ThemePickerEntry } from "./theme-picker-screen.js";

export function themeLabel(spec: ThemeSpec): string {
  const names: Readonly<Record<string, string>> = { "gobidgroup-dark": "Dark", "gobidgroup-light": "Paper", "gobidgroup-white": "White", "gobidgroup-lime": "Lime",
    "gobidgroup-acqua": "Acqua", "gobidgroup-dark-blue": "Dark Blue", "gobidgroup-amethyst": "Amethyst", "gobidgroup-copper": "Copper", "gobidgroup-rose": "Rose" };
  return names[spec.name] ?? spec.name;
}

export function themeDescription(spec: ThemeSpec): string {
  if (spec.name === "gobidgroup-dark") return tr("Grigio scuro classico · evidenziazioni gialle", "Classic dark gray · yellow highlights");
  if (spec.name === "gobidgroup-light") return tr("Carta chiara · testo scuro e accento oliva", "Warm paper · dark text and olive accent");
  if (spec.name === "gobidgroup-white") return tr("Bianco puro · si fonde con gli IDE chiari", "Pure white · blends with light IDEs");
  if (spec.name === "gobidgroup-lime") return tr("Scuro salvia · selezioni e accenti lime", "Dark sage · lime selections and accents");
  if (spec.name === "gobidgroup-acqua") return tr("Petrolio e acquamarina · fresco e discreto", "Petrol and aquamarine · cool and understated");
  if (spec.name === "gobidgroup-dark-blue") return tr("Blu notte · accenti azzurro polvere", "Midnight blue · powder-blue accents");
  if (spec.name === "gobidgroup-amethyst") return tr("Grafite viola · ametista tenue", "Purple graphite · soft amethyst");
  if (spec.name === "gobidgroup-copper") return tr("Carbone caldo · accenti rame", "Warm charcoal · copper accents");
  if (spec.name === "gobidgroup-rose") return tr("Prugna scuro · rosa desaturato", "Dark plum · muted rose");
  return spec.mode === "light" ? tr("chiaro", "light") : tr("scuro", "dark");
}

const AUTO = "auto";
const RECOMMENDED_THEMES: readonly string[] = ["gobidgroup-white", "gobidgroup-dark"];

export function themeMenuOrder(available: readonly ThemeSpec[]): readonly { spec: ThemeSpec; recommended: boolean }[] {
  const recommended = RECOMMENDED_THEMES.flatMap(name => available.filter(spec => spec.name === name));
  return [...recommended.map(spec => ({ spec, recommended: true })),
    ...available.filter(spec => !RECOMMENDED_THEMES.includes(spec.name)).map(spec => ({ spec, recommended: false }))];
}

export function themePickerEntries(available: readonly ThemeSpec[], auto?: ThemeSpec): readonly ThemePickerEntry[] {
  return [
    ...(auto ? [{ key: AUTO, label: "Auto", detail: tr("Segue il terminale · White o Dark", "Follows the terminal · White or Dark"), spec: auto, auto: true }] : []),
    ...themeMenuOrder(available).map(({ spec }) => ({ key: spec.name, label: themeLabel(spec), detail: themeDescription(spec), spec })),
  ];
}

function pickThemeOnScreen(opts: { available: readonly ThemeSpec[]; current: string; auto?: ThemeSpec; ctl: InputControl; signal: AbortSignal }): Promise<string | null> {
  const { ctl, signal } = opts;
  if (signal.aborted) return Promise.resolve(null);
  return new Promise(resolve => {
    const abort = (): void => { ctl.dismissScreen!(screen); };
    const screen: ThemePickerScreen = new ThemePickerScreen({ entries: themePickerEntries(opts.available, opts.auto), current: opts.current,
      close: () => ctl.dismissScreen!(screen),
      done: key => { signal.removeEventListener("abort", abort); resolve(key); } });
    signal.addEventListener("abort", abort, { once: true });
    ctl.showScreen!(screen);
  });
}

export async function showThemeMenu(opts: { available: readonly ThemeSpec[]; current: string; auto?: ThemeSpec; ui: TalosUiConfig;
  ctl: InputControl; terminalColumns(): number; signal: AbortSignal }): Promise<string | null> {
  if (opts.ctl.showScreen && opts.ctl.dismissScreen) return pickThemeOnScreen(opts);
  const active = opts.current === AUTO ? opts.auto : opts.available.find(spec => spec.name === opts.current);
  const theme = makeTheme(opts.ui, active);
  const common = { ctl: opts.ctl, terminalColumns: opts.terminalColumns, signal: opts.signal,
    commandList: true, fullHeight: true, wide: true, striped: true };
  let current = opts.current;
  let highlighted = active;
  const autoDetail = tr("Segue il terminale · White o Dark", "Follows the terminal · White or Dark");
  const recommendedGroup = tr("Consigliati", "Recommended"), otherGroup = tr("Altri temi", "Other themes");
  const entries = [
    ...(opts.auto ? [{ key: AUTO, label: tr("Auto · consigliato", "Auto · recommended"), detail: autoDetail, group: recommendedGroup, spec: opts.auto }] : []),
    ...themeMenuOrder(opts.available).map(({ spec, recommended }) => ({ key: spec.name, label: themeLabel(spec), detail: themeDescription(spec),
      group: recommended ? recommendedGroup : otherGroup, spec })),
  ];
  const listScene = scenePanel(opts.ctl, { columns: opts.terminalColumns,
    theme: () => makeTheme(opts.ui, highlighted), name: () => highlighted?.name ?? opts.current });
  while (!opts.signal.aborted) {
    const selected = await selectOption({ ...common, ...listScene, theme, title: "/theme", currentKey: current,
      onHighlight: option => { highlighted = option?.value.spec ?? active; },
      filterable: true, searchPlaceholder: tr("Cerca un tema", "Search themes"),
      options: entries.map(entry => ({ key: entry.key, label: entry.label, detail: entry.detail, group: entry.group, hint: entry.key, value: entry })) });
    if (!selected) return null;
    const entry = selected.value, spec = entry.spec, preview = makeTheme(opts.ui, spec);
    current = entry.key;
    const previewScene = scenePanel(opts.ctl, { columns: opts.terminalColumns, theme: () => preview, name: () => spec.name });
    const ctl = new Proxy(previewScene.ctl, { get(target, key) {
      if (key === "setOverlay") return (lines: string[] | null) => {
        if (!lines) { target.setOverlay(null); return; }
        const width = Math.max(1, previewScene.terminalColumns() - 3), frame = [...lines];
        const start = Math.max(9, 8 + previewScene.banner(previewScene.terminalColumns(), stdout.rows || 24).length);
        if (frame.length >= start + 8) {
          frame[start] = " " + preview.silver(tr("Anteprima del testo", "Text preview"));
          frame[start + 1] = " " + preview.muted(entry.detail);
          frame[start + 3] = " " + (preview.composerText?.(padLine("› " + tr("Scrivi qui…", "Type here…"), width)) ?? "");
          frame[start + 5] = " " + preview.green("OK") + "   " + preview.yellow(tr("Avviso", "Warning")) + "   " + preview.red(tr("Errore", "Error"));
        }
        target.setOverlay(frame.map(line => preview.surface?.(padLine(line, width + 2)) ?? line));
      };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    } });
    const choice = await selectOption({ ...common, ...previewScene, ctl, theme: preview, title: `/theme · ${entry.label}`, hint: entry.detail, options: [
      { label: tr("Applica tema", "Apply theme"), detail: entry.key, value: "apply" },
      { label: tr("Indietro", "Back"), detail: "/theme", value: "back" },
    ] });
    if (choice?.value === "apply") return entry.key;
  }
  return null;
}
