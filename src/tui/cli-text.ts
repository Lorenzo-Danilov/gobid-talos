import type { CliArgumentError } from "../core/cli-args.js";
import { cliLanguage } from "./cli-language.js";
import { setLanguage, tr as translate } from "./i18n.js";

let ready = false;

export function useCliLanguage(): void {
  if (ready) return;
  setLanguage(cliLanguage(process.env));
  ready = true;
}

export const cliText: typeof translate = (italian, english, values) => {
  useCliLanguage();
  return translate(italian, english, values);
};

export const cliArgumentText = (error: CliArgumentError): string => cliText(error.italian, error.english, error.values);
