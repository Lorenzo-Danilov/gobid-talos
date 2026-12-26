import { CliArgumentError } from "../core/cli-args.js";

export interface ListOptions { readonly json: boolean; readonly folder?: string; readonly amount?: number }

export function parseListOptions(argv: readonly string[], amountFlag: string): ListOptions {
  let options: ListOptions = { json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]!;
    if (flag === "--json") { options = { ...options, json: true }; continue; }
    if (flag !== amountFlag && flag !== "-C" && flag !== "--cwd") throw new CliArgumentError("opzione sconosciuta: {name}", "unknown option: {name}", { name: flag });
    const value = argv[++i];
    if (!value || value.startsWith("-")) throw new CliArgumentError("{flag} richiede un valore", "{flag} needs a value", { flag });
    if (flag !== amountFlag) { options = { ...options, folder: value }; continue; }
    const amount = Number(value);
    if (!Number.isSafeInteger(amount) || amount < 1) throw new CliArgumentError("{flag} richiede un numero maggiore di zero", "{flag} needs a number greater than zero", { flag });
    options = { ...options, amount };
  }
  return options;
}
