import type { ToolCallPart } from "../core/types.js";
import { tr } from "./i18n.js";
import { oneLine, plainText } from "./terminal-text.js";
import { toolLabel } from "./tool-presentation.js";

const TOOL_CALL = /\btools\s*\.\s*(?:\$result\s*\(\s*["'`]([\w.-]+)["'`]|([A-Za-z_]\w*)\s*\()/g;
const SHOWN_TOOLS = 4;

export function programCode(call: Pick<ToolCallPart, "name" | "input">): string | undefined {
  const code = call.input["code"];
  if (typeof code !== "string") return undefined;
  if (call.name === "run_program" || call.name === "execute" && call.input["mode"] === "program") return code;
  return undefined;
}

export function programLabel(): string {
  return tr("Programma", "Program");
}

export function programToolNames(code: string): string[] {
  const names: string[] = [];
  for (const match of code.matchAll(TOOL_CALL)) {
    const name = match[1] ?? match[2];
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

export function programTitle(code: string): string {
  const labels = [...new Set(programToolNames(code).map(toolLabel))];
  if (labels.length) {
    const rest = labels.length - SHOWN_TOOLS;
    return labels.slice(0, SHOWN_TOOLS).join(" · ") + (rest > 0 ? ` +${rest}` : "");
  }
  return oneLine(plainText(code).split("\n").find(line => line.trim()) ?? "").trim();
}

export function editFailureText(reason: string): string | undefined {
  if (/^old_string non trovata\./.test(reason))
    return tr("Testo da sostituire non trovato; nessuna modifica applicata.", "Text to replace not found; no changes applied.");
  const matches = /^old_string presente (\d+) volte/.exec(reason);
  if (matches) return tr("Testo da sostituire ambiguo ({count} corrispondenze); nessuna modifica applicata.",
    "Ambiguous text to replace ({count} matches); no changes applied.", { count: matches[1]! });
  if (/^old_string non applicabile a questo file di segreti/.test(reason))
    return tr("Modifica non applicabile al file protetto; nessuna modifica applicata.", "Edit not applicable to the protected file; no changes applied.");
  if (/^il file contiene byte NUL/.test(reason))
    return tr("Il file contiene byte NUL e non puo' essere modificato come testo.", "The file contains NUL bytes and cannot be edited as text.");
  return undefined;
}

function programError(output: string, structured?: Readonly<Record<string, unknown>>): string {
  if (typeof structured?.["error"] === "string") return structured["error"];
  const text = plainText(output);
  const start = text.indexOf("errore programma:");
  if (start < 0) return text;
  return text.slice(start + "errore programma:".length).replace(/\n\((?:il kernel|kernel terminato)[\s\S]*$/, "");
}

export function programErrorText(output: string, structured?: Readonly<Record<string, unknown>>): string {
  const lines = programError(output, structured).split("\n");
  const stack = lines.findIndex(line => /^\s+at\s/.test(line));
  let message = (stack < 0 ? lines : lines.slice(0, stack)).join("\n").trim();
  const prefix = /^(?:Error|errore)\s*:\s*/i;
  while (prefix.test(message)) message = message.replace(prefix, "");
  const edit = /^(edits\[\d+\]:\s*)?(?:errore:\s*)?/.exec(message)!;
  const known = editFailureText(message.slice(edit[0].length));
  if (known) return (edit[1] ?? "") + known;
  return message || tr("Il programma si e' interrotto con un errore.", "The program stopped with an error.");
}
