import { parseResponseLanguage, responseLanguage, saveResponseLanguage } from "../core/response-language.js";
import { tr } from "./i18n.js";

export interface ResponseChoice { readonly key: string; readonly label: string; readonly detail: string; readonly value: string }

export interface ResponseCommandHost {
  readonly env: NodeJS.ProcessEnv;
  readonly notify: (message: string, error?: boolean) => void;
  readonly pick?: (options: readonly ResponseChoice[], current: string, hint: string) => Promise<string | null>;
}

const SUGGESTED = ["Italiano", "English", "Español", "Deutsch", "Français", "Português", "中文", "日本語"];

const sameAsUser = (): string => tr("la stessa in cui scrivi", "the one you write in");

export function languageChoices(current: string): readonly ResponseChoice[] {
  const names = current === "auto" || SUGGESTED.includes(current) ? SUGGESTED : [current, ...SUGGESTED];
  return [{ key: "auto", label: tr("Automatica", "Automatic"), detail: tr("Talos risponde nella lingua in cui scrivi", "Talos replies in the language you write in"), value: "auto" },
    ...names.map(name => ({ key: name, label: name, detail: "", value: name }))];
}

export async function runReplyLanguageCommand(args: string, host: ResponseCommandHost): Promise<void> {
  const current = responseLanguage(host.env), written = args.trim();
  if (written === "status" || !written && !host.pick) {
    host.notify(tr("Lingua delle risposte: {language}", "Reply language: {language}", { language: current === "auto" ? sameAsUser() : current }));
    return;
  }
  const chosen = written || await host.pick!(languageChoices(current), current,
    tr("Solo le risposte: per i menu usa /language. Per un'altra lingua scrivi /reply-language e il nome", "Replies only: use /language for the menus. For another language type /reply-language and its name"));
  if (chosen === null) return;
  const language = parseResponseLanguage(chosen);
  if (!language) { host.notify(tr("Scrivi il nome di una lingua, per esempio /reply-language français", "Type the name of a language, for example /reply-language français"), true); return; }
  try { saveResponseLanguage(host.env, language); }
  catch { host.notify(tr("Impossibile salvare la lingua delle risposte", "The reply language could not be saved"), true); return; }
  if (responseLanguage(host.env) !== language) { host.notify(tr("Salvata, ma ora vale {name} impostata nell'ambiente", "Saved, but {name} set in the environment applies now", { name: "TALOS_RESPONSE_LANGUAGE" }), true); return; }
  host.notify(tr("Lingua delle risposte: {language}", "Reply language: {language}", { language: language === "auto" ? sameAsUser() : language }));
}
