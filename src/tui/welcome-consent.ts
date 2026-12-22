import { getLanguage, setLanguage, tr } from "./i18n.js";
import { LANGUAGES, type Language } from "./locales.js";
import { LINK_PRIVACY, LINK_TERMINI, TESTI } from "./onboarding.js";
import { SetupScreen, type SetupChoice, type SetupView } from "./setup-screen.js";
import { runStandaloneScreen } from "./standalone-screen.js";
import { TALOS_WORDMARK } from "./talos-wordmark.js";
import type { TerminalScreen } from "./terminal-screen.js";
import type { ThemeSpec } from "./theme.js";

export interface WelcomeOutcome {
  readonly accepted: boolean;
  readonly language?: Language;
}

const TYPE_AHEAD_MS = 400;

export function welcomeView(spec: ThemeSpec, returning: boolean): SetupView {
  const language = getLanguage(), texts = TESTI[language];
  return {
    spec, hero: TALOS_WORDMARK, aside: "scene", canGoBack: false, escapeLabel: tr("esci", "exit"),
    title: returning ? tr("Abbiamo aggiornato i termini", "We updated the terms") : tr("Benvenuto in Talos", "Welcome to Talos"),
    text: [
      { text: returning ? tr("Rileggili e conferma per continuare: le tue impostazioni restano come sono.", "Review them and confirm to continue: your settings stay as they are.")
        : tr("L'agente che legge, scrive e prova il codice nel tuo progetto. Bastano tre scelte: aspetto, modello e permessi.", "The agent that reads, writes and tests code in your project. Just three choices: look, model and permissions.") },
      { text: "" },
      { text: texts.terminiCorpo, tone: "muted", required: true },
      { text: LINK_TERMINI, tone: "accent", required: true },
      { text: LINK_PRIVACY, tone: "accent", required: true },
    ],
    options: [
      { key: "accept", label: tr("Accetto e continuo", "Accept and continue") },
      { key: "language", label: tr("Lingua", "Language"), value: LANGUAGES.find(item => item.id === language)?.nome ?? language },
      { key: "exit", label: tr("Esci", "Exit") },
    ],
  };
}

export async function showWelcome(input: { readonly spec: ThemeSpec; readonly returning: boolean },
  run: (create: (close: () => void) => TerminalScreen) => Promise<void> = runStandaloneScreen): Promise<WelcomeOutcome> {
  let choice: SetupChoice = { kind: "close" }, language: Language | undefined;
  await run(close => new SetupScreen({
    view: () => welcomeView(input.spec, input.returning), typeAheadMs: TYPE_AHEAD_MS, close, done: value => { choice = value; },
    onValue: (_key, delta) => {
      const at = LANGUAGES.findIndex(item => item.id === getLanguage());
      language = LANGUAGES[(at + delta + LANGUAGES.length) % LANGUAGES.length]!.id;
      setLanguage(language);
    },
  }));
  const selected = choice as SetupChoice;
  return { accepted: selected.kind === "choose" && selected.key === "accept", ...(language ? { language } : {}) };
}
