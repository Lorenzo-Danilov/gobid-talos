import { errorText } from "../core/values.js";
import { filterOptions, isCurrent, type SelectOption, type SelectorOptions } from "./selector.js";
import { plainText } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { removalFolderText } from "./permission-folders.js";
import { showInvisibles } from "./visible-invisibles.js";

export interface LinearDialog {
  readonly say: (text: string) => void;
  readonly ask: (label: string, signal?: AbortSignal) => Promise<string | null>;
}

const PAGE = 25;
const TYPE_AHEAD_MS = 400;
const flat = (text: string | undefined): string => plainText(text ?? "").replace(/\s+/g, " ").trim();

function describe<T>(opts: SelectorOptions<T>, option: SelectOption<T>, number: number): string {
  const values = opts.rowControls?.values(option) ?? [];
  const value = values.length ? opts.rowControls!.label?.(opts.rowControls!.current(option)) ?? opts.rowControls!.current(option) : "";
  const parts = [flat(option.label), flat(option.hint), value, flat(option.detail), !opts.permission && isCurrent(option, opts.current, opts.currentKey) ? tr("scelta attuale", "current choice") : ""];
  return `${number}. ${parts.filter(Boolean).join(", ")}`;
}

function introduction<T>(opts: SelectorOptions<T>): readonly string[] {
  const prompt = opts.permissionPrompt;
  return [
    opts.permission ? tr("Richiesta di permesso: {title}", "Permission request: {title}", { title: flat(opts.title) }) : flat(opts.title),
    removalFolderText(opts.permissionFolders) ?? "",
    ...(opts.hint ? [plainText(showInvisibles(opts.hint))] : []),
    ...(opts.projectTrust ? [opts.projectTrust.cwd, ...opts.projectTrust.resources] : []),
    ...(prompt ? [prompt.tool, prompt.command, prompt.description ?? "", ...prompt.hooks.map(hook => hook.reason)].map(text => plainText(showInvisibles(text))) : []),
  ].filter(line => line.trim());
}

async function changeRow<T>(opts: SelectorOptions<T>, option: SelectOption<T>, dialog: LinearDialog): Promise<void> {
  const controls = opts.rowControls!, values = controls.values(option), name = (value: string): string => controls.label?.(value) ?? value;
  dialog.say([flat(option.label), ...values.map((value, index) => `${index + 1}. ${name(value)}${value === controls.current(option) ? ", " + tr("scelta attuale", "current choice") : ""}`)].join("\n"));
  const answer = (await dialog.ask(tr("Numero del valore, Invio per tornare:", "Number of the value, Enter to go back:"), opts.signal))?.trim();
  const value = answer && /^\d+$/.test(answer) ? values[Number(answer) - 1] : undefined;
  if (value === undefined) return;
  try { await controls.change(option, value, opts.signal); }
  catch (error) { dialog.say(errorText(error)); }
}

export async function linearSelect<T>(opts: SelectorOptions<T> & { readonly filterable?: boolean }, dialog: LinearDialog): Promise<SelectOption<T> | null> {
  dialog.say(introduction(opts).join("\n"));
  if (opts.messageView) { dialog.say(opts.options.map(option => plainText(option.detail)).join("\n")); return null; }
  const filterable = !opts.permission && !opts.question && !opts.projectTrust && opts.filterable !== false;
  let query = opts.initialQuery ?? "", start = 0, list = true;
  for (;;) {
    if (opts.signal?.aborted) return null;
    const buttons = opts.sessionControls?.buttons.flatMap(button => button.option ? [button.option] : []) ?? [];
    const options = [...filterOptions(opts.refreshOptions?.() ?? opts.options, query), ...(query ? [] : buttons)], page = options.slice(start, start + PAGE);
    if (list) dialog.say([
      ...(options.length > PAGE ? [tr("Scelte da {from} a {to} di {total}", "Choices {from} to {to} of {total}", { from: start + 1, to: start + page.length, total: options.length })] : []),
      ...(options.length ? page.map((option, index) => describe(opts, option, start + index + 1)) : [tr("Nessuna scelta corrisponde.", "No choice matches.")]),
    ].join("\n"));
    const asked = Date.now();
    const answer = (await dialog.ask(filterable ? tr("Numero della scelta, parole per cercare, + per continuare l'elenco, Invio per annullare:", "Number of the choice, words to search, + to continue the list, Enter to cancel:")
      : tr("Numero della scelta, Invio per annullare:", "Number of the choice, Enter to cancel:"), opts.signal))?.trim();
    if (opts.signal?.aborted) return null;
    if (opts.permission && answer && Date.now() - asked < TYPE_AHEAD_MS) { list = false; continue; }
    if (!answer) return null;
    list = true;
    if (/^\d+$/.test(answer)) {
      const option = options[Number(answer) - 1];
      if (!option) { dialog.say(tr("Nessuna scelta con il numero {number}.", "No choice with number {number}.", { number: answer })); list = false; continue; }
      opts.onHighlight?.(option);
      if (!opts.rowControls?.values(option).length) return option;
      await changeRow(opts, option, dialog);
      continue;
    }
    if (answer === "+") { start = start + PAGE < options.length ? start + PAGE : 0; continue; }
    if (!filterable) { dialog.say(tr("Scrivi solo il numero.", "Write only the number.")); list = false; continue; }
    query = answer; start = 0;
  }
}
