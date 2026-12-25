import type { ToolCallPart } from "../core/types.js";
import { powerShellErrorText } from "../tools/computer-capture.js";
import { tr } from "./i18n.js";
import { oneLine, plainText } from "./terminal-text.js";

type Call = Pick<ToolCallPart, "name" | "input">;

const PREFIX = /^(?:(?:eccezione|errore(?: lettura| scrittura)?|error)\s*:\s*)+/i;
const COMMANDS = new Set(["bash", "run_program", "process_run"]);

function protocolStatus(text: string): string | undefined {
  if (!text.startsWith("{") || text.length > 64_000) return undefined;
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    return typeof value["status"] === "string" && !("exitCode" in value) ? value["status"] : undefined;
  } catch { return undefined; }
}

function protocolFailure(text: string): string | null {
  switch (protocolStatus(text)) {
    case "stale_contract": return tr("Non eseguito: lo strumento è cambiato nel frattempo", "Not run: the tool changed in the meantime");
    case "invalid_input": return tr("Non eseguito: la richiesta del modello era scritta male", "Not run: the model's request was malformed");
    case "unavailable": return tr("Strumento non disponibile in questa sessione", "Tool not available in this session");
    default: return null;
  }
}

function fileFailure(text: string): string | null {
  if (/\bENOENT\b/.test(text)) return tr("Non trovato: il file o la cartella non esiste", "Not found: the file or folder does not exist");
  if (/\b(?:EACCES|EPERM)\b/.test(text)) return tr("Accesso negato dal sistema", "Access denied by the system");
  if (/\bEISDIR\b/.test(text)) return tr("È una cartella, non un file", "It is a folder, not a file");
  if (/\bENOSPC\b/.test(text)) return tr("Disco pieno", "Disk full");
  return null;
}

function ownFailure(call: Call, text: string): string | null {
  if (call.name.startsWith("memory_") && /^errore: (?:type non valido|corpo vuoto|name|description)/.test(text)) return tr("Non salvata: mancano dei dati", "Not saved: some data is missing");
  if (/^(?:task non trovato|Shell not found)/.test(text)) return tr("Comando non più disponibile", "Command no longer available");
  if (/^(?:eccezione: )?ogni task deve essere/.test(text)) return tr("Lista non creata: mancano i titoli delle attività", "List not created: task titles are missing");
  if (/^(?:eccezione: )?la lista \[[^\]]*\] e' completa/.test(text)) return tr("Lista già conclusa: serve una lista nuova", "List already finished: a new list is needed");
  return COMMANDS.has(call.name) ? null : fileFailure(text);
}

export function failureText(output: string): string {
  const text = output.trim();
  if (text.includes("CLIXML")) return powerShellErrorText(text);
  return text.replace(PREFIX, "");
}

export function explainFailure(call: Call | undefined, output: string): string | null {
  const text = plainText(output).trim();
  if (!call || !text) return null;
  if (/^(?:da rifare: )?JSON degli argomenti non valido|^(?:da rifare: )?argomenti troncati:/.test(text))
    return tr("Non eseguito: la richiesta del modello è arrivata incompleta", "Not run: the model's request arrived incomplete");
  if (/The host decision did not admit this tool/.test(text)) return tr("Bloccato: azione non prevista in questo passaggio", "Blocked: action not planned for this step");
  if (/^(?:eccezione: )?(?:(?:programma|comando) interrotto|The operation was aborted\.?|This operation was aborted\.?)$/.test(text)) return tr("Interrotto", "Stopped");
  const known = protocolFailure(text) ?? ownFailure(call, text);
  if (known) return known;
  const readable = failureText(text);
  if (readable === text) return null;
  const first = oneLine(readable.split("\n").find(line => line.trim()) ?? "").trim();
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : null;
}
