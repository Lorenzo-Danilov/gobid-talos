import type { ToolCallPart } from "../core/types.js";
import { commandPhrase } from "./command-title.js";
import { tr } from "./i18n.js";
import { oneLine, plainText } from "./terminal-text.js";
import { computerAction, isComputerTool } from "./computer-presentation.js";
import { toolArg, toolLabel } from "./tool-presentation.js";
import { commandTitle } from "./transcript-verbosity.js";

type Call = Pick<ToolCallPart, "id" | "name" | "input">;

const STATUS_COLUMNS = 60;

function innerCall(call: Call): Call {
  const { mode, tool, args } = call.input;
  return call.name === "execute" && mode === "call" && typeof tool === "string"
    ? { id: call.id, name: tool, input: args && typeof args === "object" ? args as Record<string, unknown> : {} } : call;
}

function verb(name: string): string | undefined {
  switch (name) {
    case "bash": return tr("Esegue", "Running");
    case "read_file": return tr("Legge", "Reading");
    case "list_dir": return tr("Guarda la cartella", "Looking in folder");
    case "edit_file": case "apply_patch": return tr("Modifica il file", "Editing file");
    case "write_file": return tr("Scrive il file", "Writing file");
    case "grep": case "glob": case "recall": return tr("Cerca", "Searching");
    case "web_search": return tr("Cerca sul web", "Searching the web");
    case "web_fetch": return tr("Apre la pagina", "Opening page");
    case "memory_save": return tr("Salva in memoria", "Saving to memory");
    case "agent": return tr("Affida il lavoro", "Delegating work");
    default: return undefined;
  }
}

export function callActivity(source: Call): string {
  const call = innerCall(source);
  if (call.name === "resolve") return tr("Sceglie gli strumenti", "Choosing tools");
  if (call.name === "run_program" || call.name === "execute")
    return commandTitle({ tool: call.name, input: call.input, state: "running" }, STATUS_COLUMNS, true).trim() || tr("Esegue un programma", "Running a program");
  if (isComputerTool(call.name)) return computerAction(call);
  const phrase = call.name === "bash" ? commandPhrase(String(call.input["command"] ?? ""), call.input["description"]) : null;
  if (phrase) return phrase;
  const action = verb(call.name);
  if (!action) return toolLabel(call.name);
  const described = call.name === "bash" || call.name === "agent" ? call.input["description"] : undefined;
  const subject = oneLine(plainText(typeof described === "string" && described.trim() ? described : toolArg(call as ToolCallPart))).trim();
  return subject && subject !== "{}" ? action + " · " + subject : action;
}

export class OpenActivities {
  private readonly open = new Map<string, string>();

  start(call: Call): string {
    const label = callActivity(call);
    this.open.set(call.id, label);
    return label;
  }

  finish(id: string): string {
    this.open.delete(id);
    return [...this.open.values()].at(-1) ?? tr("Valuta il risultato", "Reviewing the result");
  }

  reset(): void { this.open.clear(); }
}
