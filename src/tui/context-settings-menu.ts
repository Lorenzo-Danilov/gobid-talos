import { selectOption, type SelectOption } from "./selector.js";
import type { TuiTheme } from "./branding.js";
import type { PanelInputOptions } from "./input-panel.js";
import { tr, getLanguage } from "./i18n.js";
import { shortTokens, type ContextSettingsSummary, parseWindowArg, parseAutoCompactArg } from "./context-commands.js";

export interface ContextMenuState {
  readonly settings: ContextSettingsSummary;
  readonly active: number;
  readonly archived: number;
  readonly profile: string;
  readonly pins: readonly string[];
}

export function contextMenuOptions(state: ContextMenuState): readonly SelectOption<string>[] {
  const s = state.settings;
  return [
    { label: tr("Finestra di contesto", "Context window"), detail: s.window.toLocaleString(getLanguage()) + " token" + (s.windowOverride ? "" : tr(" · automatica dal modello", " · automatic from model")), value: "window" },
    { label: tr("Compattazione automatica", "Automatic compaction"), detail: s.enabled ? tr("Attiva · soglia {tokens}", "On · threshold {tokens}", { tokens: shortTokens(s.autoCompactAt ?? 0) }) : tr("Disattivata", "Off"), value: "autocompact" },
    { label: tr("Profilo operativo", "Work profile"), detail: state.profile, value: "vibe" },
    { label: tr("Informazioni da conservare", "Pinned information"), detail: tr("{count} elementi", "{count} items", { count: state.pins.length }), value: "pins" },
    { label: tr("Compatta adesso", "Compact now"), detail: tr("Riassumi il contesto e conserva il lavoro recente", "Summarize context and preserve recent work"), value: "compact" },
    { label: tr("Dettagli tecnici", "Technical details"), detail: tr("Tutti i numeri, per chi vuole approfondire", "All the numbers, for a closer look"), value: "details" },
  ];
}

export async function showContextSettings(opts: {
  state(): ContextMenuState; action(command: string): Promise<void>;
  show(title: string, lines: readonly string[]): Promise<void>;
  editable: boolean; signal: AbortSignal; theme: TuiTheme; terminalColumns(): number;
  ctl: { pause(): void; resume(): void; write(text: string): void; setOverlay(lines: string[] | null): void; promptInput(label: string, options?: PanelInputOptions): Promise<string | null> };
}): Promise<void> {
  const common = { ctl: opts.ctl, signal: opts.signal, theme: opts.theme, terminalColumns: opts.terminalColumns, mouse: true, wide: true, commandList: true, striped: true, coloredRows: true, accentRows: true, labelRatio: .3, fullHeight: true, filterable: true, searchPlaceholder: tr("Cerca un’impostazione", "Search settings") };
  while (!opts.signal.aborted) {
    const state = opts.state();
    const selected = await selectOption({ ...common, title: tr("Impostazioni del contesto", "Context settings"), fullHeight: true,
      hint: tr("Attivo {active} / {window} · archiviato {archived}", "Active {active} / {window} · archived {archived}", {
        active: shortTokens(state.active), window: shortTokens(state.settings.window), archived: shortTokens(state.archived) }),
      options: contextMenuOptions(state) });
    if (!selected) return;
    if (selected.value === "details") { await opts.action("/context details"); continue; }
    if (!opts.editable) {
      await opts.show(tr("Contesto", "Context"), [tr("Impostazioni modificabili al termine del lavoro in corso.", "Settings can be changed after the current work finishes.")]);
      continue;
    }
    if (selected.value === "window" || selected.value === "autocompact") {
      const window = selected.value === "window";
      const values = window ? ["auto", "128k", "200k", "500k", "1m"] : ["auto", "on", "off", "100k", "300k", "500k"];
      const choice = await selectOption({ ...common, title: selected.label,
        options: [...values.map(value => ({ label: value, detail: value === "auto" ? tr("Gestione automatica", "Automatic management") : "", value })),
          { label: tr("Valore personalizzato…", "Custom value…"), detail: tr("Per esempio 300k o 800000", "For example 300k or 800000"), value: "custom" }] });
      if (!choice) continue;
      const value = choice.value === "custom" ? await opts.ctl.promptInput(tr("Numero di token", "Token count"), { panelTitle: selected.label }) : choice.value;
      if (!value?.trim()) continue;
      const parsed = window ? parseWindowArg(value) : parseAutoCompactArg(value);
      if (parsed.kind === "invalid") { await opts.show(selected.label, [tr("Valore non valido: {value}", "Invalid value: {value}", { value })]); continue; }
      await opts.action(`/${selected.value} ${value.trim()}`);
    } else if (selected.value === "pins") {
      const pin = await selectOption({ ...common, title: selected.label,
        options: [{ label: tr("Aggiungi informazione", "Add pinned information"), detail: tr("Un termine o path da conservare", "A term or path to preserve"), value: "add" },
          ...opts.state().pins.map(term => ({ label: term, detail: tr("Rimuovi", "Remove"), value: "remove:" + term }))] });
      if (!pin) continue;
      if (pin.value === "add") {
        const value = await opts.ctl.promptInput(tr("Termine o path da conservare", "Term or path to preserve"), { panelTitle: selected.label });
        if (value?.trim()) await opts.action(`/context pin ${value.trim()}`);
      } else await opts.action(`/context unpin ${pin.value.slice(7)}`);
    } else await opts.action(`/${selected.value}`);
  }
}
