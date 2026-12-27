import { joinDotted } from "../core/text.js";
import { tr } from "./i18n.js";
import { oneLine } from "./terminal-text.js";

export interface PanelTitle { readonly title: string; readonly command: string }

function commandTitle(name: string): string | undefined {
  switch (name) {
    case "permissions": return tr("Permessi", "Permissions");
    case "sandbox": return tr("Protezione del computer", "Computer protection");
    case "plugins": case "extensions": return tr("Plugin ed estensioni", "Plugins and extensions");
    case "enterprise": return tr("Azienda", "Company");
    case "integrations": return tr("Integrazioni", "Integrations");
    case "hook": return tr("Azioni automatiche", "Automatic actions");
    case "active": return tr("Cosa è in corso", "What is running");
    case "goal": return tr("Obiettivo", "Goal");
    case "loop": return tr("Richieste programmate", "Scheduled requests");
    case "monitor": return tr("Cosa tiene d'occhio Talos", "What Talos is watching");
    case "workflow": return tr("Workflow salvati", "Saved workflows");
    case "workflows": return tr("Script salvati", "Saved scripts");
    case "vibe": return tr("Profilo di lavoro", "Work profile");
    case "language": return tr("Lingua", "Language");
    case "instructions": return tr("Istruzioni da indirizzi web", "Instructions from web addresses");
    case "style": return tr("Stile delle risposte", "Reply style");
    case "reply-language": return tr("Lingua delle risposte", "Reply language");
    case "theme": return tr("Tema", "Theme");
    case "fallback": return tr("Modello di riserva", "Fallback model");
    case "advisor": return tr("Secondo modello che consiglia", "Second model for advice");
    case "config": case "settings": return tr("Impostazioni", "Settings");
    case "workspace": return tr("Progetto e cartelle", "Project and folders");
    case "collab": return tr("Collaboratori", "Helpers");
    case "arch": return tr("Struttura del progetto", "Project structure");
    case "mcp-tasks": return tr("Lavori remoti", "Remote jobs");
    case "redo": return tr("Annulla il ritorno indietro", "Undo going back");
    case "rewind": return tr("Torna indietro", "Go back");
    case "todo": return tr("Attività", "Tasks");
    case "doctor": return tr("Controllo di Talos", "Talos check");
    case "changelog": return tr("Novità", "What's new");
    case "feedback": return tr("Segnala o suggerisci", "Report or suggest");
    case "tree": return tr("Punti della chat", "Points in the chat");
    case "shell": return tr("Comandi in background", "Background commands");
    case "btw": return tr("Domanda veloce", "Quick question");
    default: return undefined;
  }
}

export function panelTitle(raw: string): PanelTitle {
  const text = oneLine(raw).trim(), match = /^\/([a-z-]+)(?: · (.*))?$/.exec(text);
  const title = match && commandTitle(match[1]!);
  return title ? { title: joinDotted([title, match[2] ?? ""]), command: "/" + match[1]! } : { title: text, command: "" };
}

export function plainAction(label: string): string {
  return /^\[ (.+) \]$/.exec(label)?.[1] ?? label;
}
