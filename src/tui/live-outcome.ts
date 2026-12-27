import type { ToolCallPart } from "../core/types.js";
import { tr } from "./i18n.js";
import { plainText, terminalWidth } from "./terminal-text.js";
import { programCode } from "./program-presentation.js";
import { innerCall } from "./readable-tool-presentation.js";
import { programResult, toolHeadline } from "./tool-result-summary.js";

type Call = Pick<ToolCallPart, "name" | "input">;
interface Totals { readonly passed: number; readonly failed: number }

const RUNTIME_NOTE = /^(?:\(tool usati:|\[(?:output |kernel nuovo|file cambiati))/;
const COMMANDS: ReadonlySet<string> = new Set(["bash", "process_run"]);
const EXIT_ROW = /^\(uscita (-?\d+)\)$/;
const FAILURE_ROW = /No such file or directory|not found|permission denied|syntax error|\bcannot\b|\bcan't\b|\bcould not\b|timed? ?out|\bfatal:|(?:^|\s|\b[A-Za-z]+)(?:error|exception|errore)\b[^:]{0,20}:/i;
const SHELL_PREFIX = /^(?:\/\S*\/)?(?:ba|z|da)?sh: (?:(?:line |riga )?\d+: )?/;
const NEAR_THE_END = 8;
const SHORT_ANSWER = 60;
const REMEMBERED = 300;

function totalsIn(row: string): Totals | undefined {
  const both = /(?:^|\s)(\d+) pass(?:ed)?[ ,]+(\d+) fail(?:ed)?$/.exec(row);
  if (both) return { passed: Number(both[1]), failed: Number(both[2]) };
  const alone = /^(\d+) (pass|fail)$/.exec(row) ?? /^(?:#|ℹ) (?:(pass|fail)) (\d+)$/.exec(row);
  if (alone) {
    const count = Number(/\d/.test(alone[1]!) ? alone[1] : alone[2]);
    return row.includes("pass") ? { passed: count, failed: 0 } : { passed: 0, failed: count };
  }
  if (!/^(?:Tests:|=+ )/.test(row)) return undefined;
  const passed = /(\d+) passed/.exec(row)?.[1], failed = /(\d+) failed/.exec(row)?.[1];
  return passed || failed ? { passed: Number(passed ?? 0), failed: Number(failed ?? 0) } : undefined;
}

const failedTests = (failed: number, total: number): string => tr("test falliti: {failed} su {total}", "failed tests: {failed} of {total}", { failed, total });

function outputRows(output: string): readonly string[] {
  return plainText(output).split("\n").map(row => row.replace(/^→\s*/, "").trim()).filter(row => row && !RUNTIME_NOTE.test(row));
}

export function commandFailure(call: Call, output: string): string {
  if (!COMMANDS.has(innerCall(call).name)) return "";
  const rows = outputRows(output), code = EXIT_ROW.exec(rows.at(-1) ?? "")?.[1], said = code === undefined ? rows : rows.slice(0, -1);
  const totals = said.flatMap(row => totalsIn(row) ?? []), failed = totals.reduce((sum, part) => sum + part.failed, 0);
  if (failed) return failedTests(failed, totals.reduce((sum, part) => sum + part.passed, failed));
  const reason = said.slice(-NEAR_THE_END).findLast(row => FAILURE_ROW.test(row));
  if (reason) return reason.replace(SHELL_PREFIX, "");
  return code === undefined ? "" : tr("uscita {code}", "exit {code}", { code });
}

export function commandOutcome(output: string): string {
  const rows = outputRows(output);
  const totals = rows.flatMap(row => totalsIn(row) ?? []);
  const passed = totals.reduce((sum, part) => sum + part.passed, 0), failed = totals.reduce((sum, part) => sum + part.failed, 0);
  if (failed) return failedTests(failed, passed + failed);
  if (passed) return passed === 1 ? tr("1 test superato", "1 test passed") : tr("{count} test superati", "{count} tests passed", { count: passed });
  const only = rows.length === 1 ? rows[0]! : "";
  return /[\p{L}\p{N}]/u.test(only) && terminalWidth(only) <= SHORT_ANSWER ? only : "";
}

export class LiveOutcomes {
  private readonly told = new Map<string, { readonly output: string; readonly text: string }>();

  of(callId: string, call: Call, output: string): string {
    const known = this.told.get(callId);
    if (known?.output === output) return known.text;
    const code = programCode(call);
    const text = (code === undefined ? toolHeadline(call, output, false) : programResult(code, output)) ?? commandOutcome(output);
    if (this.told.size >= REMEMBERED) this.told.clear();
    this.told.set(callId, { output, text });
    return text;
  }
}
