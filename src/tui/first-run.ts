import * as readline from "node:readline";
import { stdin, stdout } from "node:process";
import { tr } from "./i18n.js";
import { initializeLanguage, onboardingLanguage } from "./language-preference.js";
import { leggiOnboarding, salvaOnboarding, serveTermini, TESTI, consensoAffermativo,
  TERMINI_VERSIONE, LINK_TERMINI, LINK_PRIVACY } from "./onboarding.js";
import { CliCancelled } from "../core/cli-cancelled.js";

export async function firstRun(env: NodeJS.ProcessEnv): Promise<void> {
  const language = initializeLanguage(env);
  const state = onboardingLanguage(leggiOnboarding(env), env);
  if (env["TALOS_NO_ONBOARDING"] === "1" || !serveTermini(state) || !stdin.isTTY || !stdout.isTTY) return;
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
    if (!consensoAffermativo(answer, language)) throw new CliCancelled(t.terminiRifiutati);
    salvaOnboarding(env, { ...state, lingua: language, terminiVersione: TERMINI_VERSIONE, terminiQuando: new Date().toISOString() });
  } finally {
    rl.close();
  }
}
