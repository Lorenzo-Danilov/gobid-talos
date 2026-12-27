import type { ToolCallPart } from "../core/types.js";
import { redactSecrets } from "../core/secrets.js";
import { tr } from "./i18n.js";
import { oneLine, plainText } from "./terminal-text.js";
import { programKnownSteps } from "./program-steps.js";
import { toolLabel } from "./tool-presentation.js";
import { workflowToolArg } from "./workflow-tool-presentation.js";

const TOOL_CALL = /\btools\s*\.\s*(?:\$result\s*\(\s*["'`]([\w.-]+)["'`]|([A-Za-z_]\w*)\s*\()/g;
const DESCRIBED = /\btools\s*\.\s*(?:bash|agent)\s*\(\s*\{[^{}]{0,400}?\bdescription\s*:\s*(?:"([^"\\\n]+)"|'([^'\\\n]+)')/g;
const SHOWN_TOOLS = 3;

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

const WORKFLOW_CALL = /\btools\s*\.\s*workflow\s*\(\s*\{\s*action\s*:\s*["'](\w+)["'](?:\s*,\s*name\s*:\s*["']([\w.-]+)["'])?/g;

export function programSteps(code: string): readonly { readonly text: string; readonly generic: boolean }[] {
  const described = [...code.matchAll(DESCRIBED)].map(match => oneLine(redactSecrets(plainText(match[1] ?? match[2] ?? ""))).trim()).filter(Boolean);
  const workflows = [...code.matchAll(WORKFLOW_CALL)].filter(match => match[2] || match[1] === "list" || match[1] === "runs").map(match => "Workflow: " + workflowToolArg({ action: match[1], name: match[2] }));
  const { files, commands: purposes, ran } = programKnownSteps(code, described.length > 0), commands = purposes.map(text => redactSecrets(plainText(text)));
  const generic: string[] = programToolNames(code).filter(name => !files.has(name) && !(ran && files.size + commands.length && name === "bash") && !(workflows.length && name === "workflow") && !(described.length && (name === "bash" || name === "agent"))).map(name => name === "bash" ? tr("Comandi", "Commands") : toolLabel(name));
  return [...[...described, ...workflows, ...files.values(), ...commands].map(text => ({ text, generic: false })), ...generic.map(text => ({ text, generic: true }))];
}

export function programTitle(code: string): string {
  const labels = [...new Set(programSteps(code).map(step => step.text))];
  if (labels.length) {
    const rest = labels.length - SHOWN_TOOLS;
    return labels.slice(0, SHOWN_TOOLS).join(" · ") + (rest > 0 ? ` +${rest}` : "");
  }
  const count = code.trim().split("\n").length;
  return count === 1 ? tr("JavaScript · 1 riga", "JavaScript · 1 line") : tr("JavaScript · {count} righe", "JavaScript · {count} lines", { count });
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
    return tr("Il file contiene byte NUL e non può essere modificato come testo.", "The file contains NUL bytes and cannot be edited as text.");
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
  return message || tr("Il programma si è interrotto con un errore.", "The program stopped with an error.");
}
