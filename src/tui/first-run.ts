import * as readline from "node:readline";
import { cwd, stdin, stdout } from "node:process";
import { tr } from "./i18n.js";
import type { Language } from "./locales.js";
import { initializeLanguage, onboardingLanguage } from "./language-preference.js";
import { leggiOnboarding, salvaOnboarding, serveTermini, TESTI, consensoAffermativo,
  TERMINI_VERSIONE, LINK_TERMINI, LINK_PRIVACY } from "./onboarding.js";
import { standaloneScreenSupported } from "./standalone-screen.js";
import { startupThemeSpec } from "./startup-theme.js";
import { queryBackgroundMode } from "./term-bg.js";
import { showWelcome } from "./welcome-consent.js";
import { CliCancelled } from "../core/cli-cancelled.js";

async function askInLine(language: Language): Promise<boolean> {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  const write = (text: string): void => { stdout.write(`  ${text}\n`); };
  try {
    const t = TESTI[language];
    write(t.terminiTitolo);
    write(t.terminiCorpo);
    write(`${t.terminiEtichetta}: ${LINK_TERMINI}`);
    write(`${t.privacyEtichetta}: ${LINK_PRIVACY}`);
    const answer = await new Promise<string | null>(resolve => {
      rl.once("SIGINT", () => resolve(null));
      rl.once("close", () => resolve(null));
      rl.question(`  ${t.terminiDomanda} `, resolve);
    });
    if (answer === null) throw new CliCancelled(tr("Avvio annullato.", "Startup cancelled."));
    return consensoAffermativo(answer, language);
  } finally {
    rl.close();
  }
}

export async function firstRun(env: NodeJS.ProcessEnv): Promise<void> {
  const detected = initializeLanguage(env);
  const state = onboardingLanguage(leggiOnboarding(env), env);
  if (env["TALOS_NO_ONBOARDING"] === "1" || !serveTermini(state) || !stdin.isTTY || !stdout.isTTY) return;
  const outcome = standaloneScreenSupported(env)
    ? await showWelcome({ spec: startupThemeSpec(env, cwd(), await queryBackgroundMode()), returning: Boolean(state.terminiVersione) })
    : { accepted: await askInLine(detected), language: undefined };
  const language = outcome.language ?? detected;
  if (!outcome.accepted) throw new CliCancelled(TESTI[language].terminiRifiutati);
  salvaOnboarding(env, { ...state, lingua: language, ...(outcome.language ? { languagePreference: outcome.language } : {}),
    terminiVersione: TERMINI_VERSIONE, terminiQuando: new Date().toISOString() });
}
