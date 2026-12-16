import { tr } from "./i18n.js";
import type { MemoryPalette } from "./memory-palette.js";
import { shortTokens, type ContextSettingsSummary } from "./context-commands.js";
import { ChoiceModalScreen, type ChoiceModalContent, type ModalChoice } from "./choice-modal.js";

const PRESETS = [1_000_000, 500_000, 400_000, 300_000, 200_000, 150_000, 100_000];

export type CompactionChoice = ModalChoice;

export function compactionChoices(summary: ContextSettingsSummary): readonly CompactionChoice[] {
  const automatic = summary.enabled && summary.requested === 0;
  const presets = PRESETS.filter(tokens => tokens < summary.usable);
  return [
    { label: tr("Automatico", "Automatic"), detail: summary.enabled && summary.autoCompactAt !== null && automatic ? shortTokens(summary.autoCompactAt) : tr("scelto da Talos", "chosen by Talos"),
      command: "/autocompact auto", current: automatic },
    ...presets.map(tokens => ({ label: shortTokens(tokens), detail: tr("{percent}% della finestra", "{percent}% of the window", { percent: Math.round(tokens / Math.max(1, summary.window) * 100) }),
      command: `/autocompact ${tokens}`, current: summary.enabled && summary.requested === tokens })),
    ...(summary.enabled && summary.requested > 0 && !presets.includes(summary.requested)
      ? [{ label: shortTokens(summary.requested), detail: tr("valore personalizzato", "custom value"), command: `/autocompact ${summary.requested}`, current: true }] : []),
    { label: tr("Disattivata", "Off"), detail: tr("solo /compact manuale", "manual /compact only"), command: "/autocompact off", current: !summary.enabled },
  ];
}

export function compactionModalContent(summary: ContextSettingsSummary): ChoiceModalContent {
  return {
    title: tr("Compattazione automatica", "Automatic compaction"),
    status: summary.autoCompactAt === null ? tr("Disattivata", "Off")
      : tr("Ora a {at} su {usable} utili · finestra {window}", "Now at {at} of {usable} usable · window {window}", { at: shortTokens(summary.autoCompactAt), usable: shortTokens(summary.usable), window: shortTokens(summary.window) }),
    intro: tr("Un valore più basso consuma meno token per chiamata. Talos riassume prima i messaggi meno recenti e, con le stanze attive, crea checkpoint prima della soglia.",
      "A lower value uses fewer tokens per call. Talos summarizes the oldest messages first and, with rooms enabled, creates checkpoints before the threshold."),
    sections: [{ choices: compactionChoices(summary) }],
    ...(summary.clamped ? { warning: tr("Il valore richiesto supera la finestra utile: Talos usa il massimo.", "The requested value exceeds the usable window: Talos uses the maximum.") } : {}),
    footer: { label: tr("Impostazioni avanzate", "Advanced settings"), command: "/context", key: "a" },
    hint: tr("↑↓ scegli · Invio applica · a avanzate · Esc chiudi", "↑↓ choose · Enter apply · a advanced · Esc close"),
    closeLabel: tr("Esc Chiudi", "Esc Close"),
  };
}

export interface CompactionModalOptions {
  readonly summary: () => ContextSettingsSummary;
  readonly run: (command: string) => void;
  readonly close?: () => void;
  readonly backdrop?: readonly string[];
  readonly palette?: () => MemoryPalette;
}

export class CompactionModalScreen extends ChoiceModalScreen {
  constructor(options: CompactionModalOptions) {
    super({ ...options, content: () => compactionModalContent(options.summary()) });
  }
}
