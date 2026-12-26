import type { ToolCallPart } from "../core/types.js";
import { joinDotted } from "../core/text.js";
import { redactSecrets } from "../core/secrets.js";
import type { TuiTheme } from "./branding.js";
import { commandPhrase } from "./command-title.js";
import { tr } from "./i18n.js";
import { processCallTitle, type ProcessTitleScope } from "./process-title.js";
import { fitLine, oneLine, plainText, terminalWidth } from "./terminal-text.js";
import { toolLabel } from "./tool-presentation.js";

export interface ProcessOutcome {
  readonly text: string;
  readonly failed: boolean;
  readonly command?: string;
}

const HEAD = /^(?:shell|bg)\d+ \[(running|done|failed|killed)(?: · uscita (-?\d+))?\] ?(.*)/;
const GONE = /^task non trovato(?::| in questa sessione)/;
const RUNTIME_LINE = /^(?:Limite background: |Interrotto |Ha superato il tempo massimo |\(nessun output\)$)/;
const MIN_TITLE = 12;

export function processOutcome(output: string, isError: boolean): ProcessOutcome {
  const rows = plainText(output).trim().split("\n");
  const first = rows[0] ?? "";
  if (GONE.test(first)) return { text: tr("risultato non più disponibile", "result no longer available"), failed: false };
  const head = HEAD.exec(first);
  if (!head) return { text: oneLine(redactSecrets(first)) || tr("nessun output", "no output"), failed: isError };
  const labels: Readonly<Record<string, string>> = {
    running: tr("In esecuzione", "Running"), done: tr("Concluso", "Finished"),
    failed: tr("Errore", "Error"), killed: tr("Interrotto", "Stopped"),
  };
  const lines = rows.slice(1).filter(row => row.trim() && !RUNTIME_LINE.test(row)).length;
  const text = joinDotted([labels[head[1]!]!,
    head[2] && head[2] !== "0" ? tr("uscita {code}", "exit {code}", { code: head[2] }) : "",
    lines > 1 ? tr("{count} righe", "{count} lines", { count: lines }) : ""]);
  const source = oneLine(redactSecrets(head[3] ?? "")).trim(), command = source && (commandPhrase(source) ?? source);
  return { text, failed: head[1] === "failed" || isError && head[1] !== "killed", ...(command ? { command } : {}) };
}

export function processRow(call: ToolCallPart, result: { readonly output: string; readonly isError?: boolean }, theme: TuiTheme, columns: number, scope: ProcessTitleScope = "live"): string {
  const outcome = processOutcome(result.output, result.isError === true);
  const foreign = /^task non trovato in questa sessione/.test(plainText(result.output).trimStart());
  const title = processCallTitle(call, foreign ? "replay" : scope) ?? outcome.command ?? toolLabel("bash_output");
  const width = Math.max(1, columns - 1);
  const separator = "  ·  ";
  const room = Math.max(MIN_TITLE, width - 3 - terminalWidth(separator) - terminalWidth(outcome.text));
  return fitLine(" " + (outcome.failed ? theme.red("× ") : theme.muted("◇ ")) + theme.silver(fitLine(title, room))
    + theme.dark(separator) + (outcome.failed ? theme.red(outcome.text) : theme.dim(outcome.text)), width);
}
