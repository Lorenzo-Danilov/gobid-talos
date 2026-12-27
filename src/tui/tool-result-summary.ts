import { joinDotted } from "../core/text.js";
import type { ToolCallPart } from "../core/types.js";
import { backgroundTaskId } from "./command-transcript.js";
import { tr } from "./i18n.js";
import { jsonSummary, parsedJson } from "./json-summary.js";
import { processOutcome } from "./process-row.js";
import { commandLabel } from "./command-title.js";
import { programCode, programLabel, programTitle, programToolNames } from "./program-presentation.js";
import { innerCall, readableFailure, readableToolSummary } from "./readable-tool-presentation.js";
import { toolArg, toolLabel } from "./tool-presentation.js";
import { oneLine, plainText, truncateCells } from "./terminal-text.js";

type Call = Pick<ToolCallPart, "name" | "input">;
type Value = Readonly<Record<string, unknown>>;

const lineWord = (count: number): string => count === 1 ? tr("1 riga", "1 line") : tr("{count} righe", "{count} lines", { count });
const countLines = (text: string): number => text.trimEnd() ? text.trimEnd().split("\n").length : 0;

function readSummary(out: string): string {
  const range = /\[righe (\d+)-(\d+) di (\d+)\]/.exec(out);
  if (range) {
    const from = Number(range[1]), to = Number(range[2]), total = Number(range[3]);
    return `${lineWord(to - from + 1)} ` + tr("(righe {from}-{to} di {total})", "(lines {from}-{to} of {total})", { from, to, total });
  }
  const body = out.replace(/\n\[file [^\]]*lungo: [^\]]*\]\s*$/s, ""), lines = countLines(body);
  return (lines ? lineWord(lines) : tr("file vuoto", "empty file")) + (out !== body ? tr(" (parziale)", " (partial)") : "");
}

function folderSummary(out: string): string {
  if (out === "(vuota)") return tr("cartella vuota", "empty folder");
  const items = out.split("\n").filter(Boolean), dirs = items.filter(item => item.endsWith("/")).length;
  return tr("{count} voci ({dirs} cartelle, {files} file)", "{count} entries ({dirs} folders, {files} files)", { count: items.length, dirs, files: items.length - dirs });
}

function processesSummary(value: unknown): string | null {
  const processes = value && typeof value === "object" ? (value as Value)["processes"] : undefined;
  if (!Array.isArray(processes)) return null;
  if (!processes.length) return tr("nessun comando", "no commands");
  const active = processes.filter(item => item && typeof item === "object" && (item as Value)["status"] === "running").length;
  return joinDotted([processes.length === 1 ? tr("1 comando", "1 command") : tr("{count} comandi", "{count} commands", { count: processes.length }),
    active ? tr("{count} in corso", "{count} in progress", { count: active }) : tr("nessuno in corso", "none running")]);
}

function exitSummary(value: unknown): string | null {
  if (!value || typeof value !== "object" || !("exitCode" in value)) return null;
  const result = value as Value, code = result["exitCode"];
  const said = [code ? result["stderr"] : result["stdout"], result["stderr"], result["stdout"]].find(item => typeof item === "string" && item.trim());
  const line = typeof said === "string" ? truncateCells(oneLine(plainText(said.trim().split("\n")[0]!)), 90) : "";
  return joinDotted([code ? tr("uscita {code}", "exit {code}", { code: String(code) }) : "", line || (code ? "" : tr("Fatto", "Done"))]);
}

function vaultSummary(value: unknown): string | null {
  const status = value && typeof value === "object" ? (value as Value)["status"] : undefined;
  if (status === "saved") return tr("Salvato, il valore resta nascosto", "Saved, the value stays hidden");
  if (status === "cancelled") return tr("Annullato", "Cancelled");
  return status === "unavailable" ? tr("Inserimento privato non disponibile", "Private entry not available") : null;
}

function backgroundSummary(output: string): string {
  const outcome = processOutcome(output, false).text, rows = plainText(output).trim().split("\n").slice(1);
  const last = rows.filter(row => row.trim() && !/^(?:Limite background: |Interrotto |Ha superato il tempo massimo |\(nessun output\)$)/.test(row)).at(-1);
  return joinDotted([outcome, last ? truncateCells(oneLine(last).trim(), 70) : ""]);
}

function foundSummary(out: string): string | null {
  if (/(?:^|\n)(?:nessuna corrispondenza|nessun file) per: /.test(out)) return tr("Nessun risultato", "No results");
  const rows = /(?:^|\n)(\d+) righe:\n/.exec(out), count = rows ? Number(rows[1]) : 0;
  return count === 1 ? tr("1 risultato", "1 result") : count ? tr("{count} risultati", "{count} results", { count }) : null;
}

const programText = (out: string): string => out.replace(/^\[kernel nuovo:[^\n]*\]\n?/m, "").replace(/^→\s*/, "").trim();

export function programResult(code: string, out: string): string | null {
  const text = programText(out), used = programToolNames(code);
  const told = used.length === 1 && used[0] !== "bash" ? resultSummary({ name: used[0]!, input: {} }, text) ?? ownSummary({ name: used[0]!, input: {} }, text) : null;
  if (told) return told;
  if (backgroundTaskId(text)) return tr("Avviato in background", "Started in background");
  return jsonSummary(text);
}

function programSummary(code: string, out: string): string | null {
  const told = programResult(code, out);
  if (told) return told;
  const row = programText(out).split("\n").map(line => line.replace(/^→\s*/, "").trim()).find(line => /[\p{L}\p{N}]/u.test(line));
  return row ? row.replace(/^#+\s+/, "") : null;
}

export function resultSummary(call: Call | undefined, output: string): string | null {
  if (!call) return null;
  const out = output ?? "";
  switch (call.name) {
    case "resolve": return tr("Strumenti pronti", "Tools ready");
    case "read_file": return out.startsWith("errore") ? null : readSummary(out);
    case "list_dir": return out.startsWith("errore") ? null : folderSummary(out);
    default: return readableToolSummary(call, out);
  }
}

function terminalSummary(out: string): string | null {
  const [head = "", size = "", ...screen] = out.split("\n"), closed = /^\S+ \[chiuso(?:, uscita (-?\d+))?\]/.exec(head);
  if (closed) return joinDotted([tr("Concluso", "Finished"), closed[1] === undefined ? "" : tr("uscita {code}", "exit {code}", { code: closed[1] })]);
  if (!/^\S+ \[in corso\]/.test(head)) return null;
  const last = screen.findLast(line => line.trim());
  return /schermo intero/.test(size) || !last ? tr("In corso", "Running") : oneLine(last);
}

function ownSummary(call: Call, out: string): string | null {
  switch (call.name) {
    case "edit_file": {
      const count = /^modificato: .*\((\d+) modifiche\)/m.exec(out)?.[1];
      return count ? tr("{count} modifiche", "{count} edits", { count }) : /^modificato: /m.test(out) ? tr("Modificato", "Edited") : null;
    }
    case "write_file": {
      const names = / · Vault: (.+?) \(valori nascosti\)/.exec(out)?.[1];
      if (names) return tr("Salvato con i segreti {names}, valori nascosti", "Saved with the secrets {names}, values hidden", { names });
      if (/^eliminato: /m.test(out)) return tr("Eliminato", "Deleted");
      return /^(?:scritto|accodato): /m.test(out) ? tr("Salvato", "Saved") : null;
    }
    case "grep": case "glob": return foundSummary(out);
    case "web_fetch": case "output_page": return lineWord(countLines(out));
    case "memory_read": return /^description: (.+)$/m.exec(out)?.[1]?.trim() ?? null;
    case "gobidgroup_plan": { const count = /pianificato \((\d+) attivita/.exec(out)?.[1]; return count ? tr("Lista pronta", "List ready") : null; }
    case "gobidgroup_addtasks": return /^aggiunt\w+ \d+ attivita/.test(out) ? tr("Aggiunte alla lista", "Added to the list") : null;
    case "gobidgroup_mark": return /^\[[^\]]+\] T\d+ \S+ -> \w+ \((.+)\)$/m.exec(out)?.[1]?.trim() ?? null;
    case "process_monitor": return processesSummary(parsedJson(out));
    case "process_run": return exitSummary(parsedJson(out));
    case "vault_request": return vaultSummary(parsedJson(out));
    case "ask_user": { const answer = /^risposta utente: ([\s\S]+)$/.exec(out)?.[1]; return answer ? tr("Risposta: {answer}", "Answer: {answer}", { answer: oneLine(answer) }) : null; }
    case "terminal_open": case "terminal_read": case "terminal_write": return terminalSummary(out);
    case "bash_output": return backgroundSummary(out);
    default: return null;
  }
}

export function toolHeadline(wrapped: Call, output: string, failed: boolean): string | null {
  if (failed) return readableFailure(wrapped, output);
  const call = innerCall(wrapped), out = plainText(output).trim();
  if (call.name === "model_complete") return null;
  if (call.name === "bash") return backgroundTaskId(out) ? tr("Avviato in background", "Started in background") : out ? null : tr("Fatto, nessun testo", "Done, no text");
  const code = programCode(call);
  if (code !== undefined) return programSummary(code, out);
  return resultSummary(call, out) ?? ownSummary(call, out) ?? jsonSummary(out);
}

export function entryLabel(call: ToolCallPart, output: string | undefined, failed: boolean): string {
  const label = failed && call.name.startsWith("memory_") ? tr("Memoria", "Memory") : toolLabel(call.name), arg = toolArg(call);
  const known = arg || (call.name === "bash_output" && output ? processOutcome(output, failed).command ?? "" : "");
  return `${label} ${known}`.trimEnd();
}

export function groupedLabel(call: ToolCallPart, output: string | undefined, failed: boolean): string {
  const inner = innerCall(call), command = inner.input["command"], code = programCode(inner);
  if (inner.name === "bash" && typeof command === "string") return commandLabel(command, inner.input["description"]) + "  ";
  return code !== undefined ? `${programLabel()}  ${programTitle(code)}` : entryLabel({ ...call, ...inner }, output, failed);
}
