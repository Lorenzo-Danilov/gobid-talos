import { keyName } from "./computer-presentation.js";
import { redactSecrets } from "../core/secrets.js";
import { joinDotted } from "../core/text.js";
import { commandPhrase } from "./command-title.js";
import { tr } from "./i18n.js";
import { oneLine, plainText, truncateCells } from "./terminal-text.js";

type Input = Readonly<Record<string, unknown>>;

const clip = (value: unknown, max: number): string =>
  typeof value === "string" || typeof value === "number" ? truncateCells(oneLine(redactSecrets(plainText(String(value)))).trim(), max) : "";
const quoted = (value: unknown, max: number): string => { const text = clip(value, max); return text ? `“${text}”` : ""; };
const folderName = (path: unknown): string => typeof path === "string" ? clip(path.replace(/\\/g, "/").split("/").filter(part => part && part !== ".").at(-1), 40) : "";

function sentence(name: string): string {
  const text = name.replace(/[_-]+/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function wordLabel(name: string): string | null {
  switch (name) {
    case "read_file": return tr("Legge", "Reads");
    case "write_file": return tr("Scrive", "Writes");
    case "edit_file": case "apply_patch": return tr("Modifica", "Edits");
    case "list_dir": return tr("Guarda la cartella", "Looks in folder");
    case "grep": return tr("Cerca", "Searches");
    case "glob": return tr("Cerca i file", "Finds files");
    case "web_search": return tr("Cerca sul web", "Searches the web");
    case "web_fetch": return tr("Apre la pagina", "Opens the page");
    case "ask_user": return tr("Domanda", "Question");
    case "wait": return tr("Attende", "Waits");
    case "recall": case "memory_recall": return tr("Cerca nella memoria", "Searches memory");
    case "process_run": return tr("Comando", "Command");
    case "execute": case "run_program": return tr("Operazione", "Operation");
    case "process_monitor": return tr("Comandi avviati", "Started commands");
    case "process_stop": return tr("Ferma il comando", "Stops the command");
    case "terminal_open": return tr("Apre un terminale", "Opens a terminal");
    case "terminal_read": return tr("Guarda il terminale", "Looks at the terminal");
    case "terminal_write": return tr("Scrive nel terminale", "Types in the terminal");
    case "terminal_handover": return tr("Ti passa il terminale", "Hands you the terminal");
    case "terminal_close": return tr("Chiude il terminale", "Closes the terminal");
    case "output_page": return tr("Rilegge un risultato", "Rereads a result");
    case "monitor": return tr("Tiene d'occhio", "Watches");
    case "tool_search": case "tool_list": case "tool_describe": case "tool_check": return tr("Cerca uno strumento", "Looks for a tool");
    case "tool_space_set": return tr("Riordina gli strumenti", "Sorts the tools");
    case "skill_search": return tr("Cerca una skill", "Looks for a skill");
    case "skill_load": return tr("Usa la skill", "Uses the skill");
    case "skill_create": return tr("Crea la skill", "Creates the skill");
    case "image_generate": return tr("Crea un'immagine", "Creates an image");
    case "video_generate": return tr("Crea un video", "Creates a video");
    case "speech_generate": return tr("Crea una voce", "Creates speech");
    case "audio_transcribe": return tr("Trascrive un audio", "Transcribes audio");
    case "mermaid_render": return tr("Disegna un diagramma", "Draws a diagram");
    case "code_search": return tr("Cerca nel codice", "Searches the code");
    case "code_map": case "architecture_map": return tr("Mappa del codice", "Code map");
    case "file_activity": case "file_change": return tr("Controlla chi modifica i file", "Checks who is editing files");
    case "project_instructions": return tr("Propone le istruzioni del progetto", "Proposes the project instructions");
    case "suggest_prompt": return tr("Propone il prossimo passo", "Suggests the next step");
    case "user_profile": return tr("Preferenze personali", "Personal preferences");
    case "vault_env_import": return tr("Importa i segreti", "Imports secrets");
    case "market_compare": return tr("Confronta le offerte", "Compares offers");
    case "session_actions": case "session_append": return tr("Aggiorna la sessione", "Updates the session");
    case "gobidgroup_note": return tr("Annota", "Notes down");
    case "gobidgroup_vision": return tr("Obiettivo e requisiti", "Goal and requirements");
    case "gobidgroup_mark": return tr("Attività", "Task");
    default: return null;
  }
}

export function fallbackLabel(name: string): string {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) return `${mcp[1]} · ${sentence(mcp[2]!).toLowerCase()}`;
  return /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(name) ? sentence(name) : name;
}

const PRIVATE_KEY = /pass|secret|token|auth|credential|api_?key/i;
const TECHNICAL_KEY = /(?:^|_)ids?$|Ids?$|timeout|limit|offset|budget|revision|mode$/i;
const MAX_VALUES = 3;

function readableValues(input: Input, depth = 0): readonly string[] {
  return Object.entries(input).flatMap(([key, value]) => {
    if (PRIVATE_KEY.test(key) || TECHNICAL_KEY.test(key)) return [];
    if (value && typeof value === "object" && !Array.isArray(value)) return depth ? [] : readableValues(value as Input, 1);
    const text = clip(value, 44);
    return text && !/^[[{]/.test(text) ? [text] : [];
  });
}

export function fallbackArg(input: Input): string {
  return joinDotted(readableValues(input).slice(0, MAX_VALUES));
}

function taskState(status: unknown): string {
  switch (status) {
    case "running": return tr("in corso", "in progress");
    case "failed": return tr("non riuscita", "failed");
    case "pending": return tr("rimessa in attesa", "back to waiting");
    case "suspended": return tr("sospesa", "suspended");
    default: return tr("completata", "completed");
  }
}

function processPhrase(argv: unknown): string {
  if (!Array.isArray(argv)) return "";
  const words = argv.map(String), shell = /(?:^|\/)(?:ba|z)?sh$/.test(words[0] ?? "") && /^-\w*c$/.test(words[1] ?? "");
  const command = shell ? words[2] ?? "" : words.map(word => /[^\w@./:+=,-]/.test(word) ? JSON.stringify(word) : word).join(" ");
  return clip(commandPhrase(command) ?? command, 90);
}

export function wordArg(name: string, input: Input): string | null {
  switch (name) {
    case "web_search": case "code_search": case "tool_search": case "skill_search": case "memory_recall": return quoted(input["query"] ?? input["q"], 70);
    case "ask_user": return clip(input["question"], 90);
    case "grep": case "glob": {
      const what = quoted(input["pattern"], 48), where = folderName(input["path"]);
      return what && where ? tr("{what} in {where}", "{what} in {where}", { what, where }) : what;
    }
    case "vault_request": return joinDotted([clip(input["name"], 40), clip(input["reason"], 60)]);
    case "process_run": return processPhrase(input["argv"]);
    case "terminal_open": return clip(input["description"] ?? input["command"], 70);
    case "terminal_read": case "terminal_close": return "";
    case "terminal_write": return joinDotted([quoted(input["text"], 60), Array.isArray(input["keys"]) ? clip(input["keys"].map(key => String(key).split("+").map(keyName).join("+")).join(", "), 40) : ""]);
    case "terminal_handover": return clip(input["reason"], 90);
    case "gobidgroup_mark": return joinDotted([clip(input["task"], 12).toUpperCase() + " " + taskState(input["status"]), clip(input["next"], 12) ? tr("poi {task}", "then {task}", { task: clip(input["next"], 12).toUpperCase() }) : ""]);
    case "image_generate": case "video_generate": return clip(input["prompt"] ?? input["job_id"], 70);
    case "speech_generate": return clip(input["text"], 70);
    case "project_instructions": return clip(input["reason"], 90);
    case "suggest_prompt": return clip(input["text"] ?? input["prompt"], 70);
    case "wait": {
      const until = clip(input["until"], 44);
      return until ? tr("finché {until}", "until {until}", { until }) : `${clip(input["seconds"], 8) || 5} s`;
    }
    default: return null;
  }
}
