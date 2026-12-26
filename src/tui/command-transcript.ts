import type { ToolCallPart } from "../core/types.js";
import type { TuiTheme } from "./branding.js";
import { fitLine, plainText, terminalWidth, wrapText } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { commandRow } from "./shell-mode.js";
import { errorFace } from "./link-button.js";
import { COMMAND_LABEL, commandPhrase } from "./command-title.js";

export type CommandState = "running" | "ok" | "error" | "background" | "stopped";
const PREVIEW_ROWS = 2;

export function commandSource(call: Pick<ToolCallPart, "name" | "input">): string | undefined {
  if (call.name === "bash" && typeof call.input["command"] === "string") return call.input["command"];
  if (call.name === "run_program" && typeof call.input["code"] === "string") return call.input["code"];
  if (call.name === "execute" && call.input["mode"] === "program" && typeof call.input["code"] === "string") return call.input["code"];
  const name = call.name === "execute" && call.input["mode"] === "call" ? call.input["tool"]
    : call.name === "tool_invoke" ? call.input["name"] : undefined;
  const args = call.input["args"];
  if ((name === "bash" || name === "run_program") && args && typeof args === "object" && !Array.isArray(args)) {
    return commandSource({ name, input: args as Record<string, unknown> });
  }
  return undefined;
}

export function commandDescription(call: Pick<ToolCallPart, "name" | "input"> | undefined): unknown {
  const args = call?.input["args"];
  return args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>)["description"] : call?.input["description"];
}

export function highlightCommand(source: string, t: TuiTheme): string {
  const text = plainText(source);
  const heading = text.match(/^(\s*)(Bash|Ran command|Running command|Command failed|Command started|Command stopped|Comando eseguito|Esegue comando|Errore comando|Comando avviato|Comando fermato)(\s+)(.*)$/);
  if (heading) return heading[1] + t.bold(t.silver(heading[2]!)) + heading[3] + highlightCommand(heading[4]!, t);
  const command = t.command ?? t.danTag;
  return text.split(/('(?:[^']|'')*'|"(?:\\.|[^"\\])*"|`[^`]*`|#[^\n]*|\$[\w:]+|--?[\w-]+|\b\d+(?:\.\d+)?\b|[|;&=<>]+|\b[\w]+(?:-[\w]+)+\b|\b(?:await|return|const|let|import|from|async|function|git|rg|bun|node|python[23]?|npm|npx|cd|cat|echo|pwd|ls|find|head|tail|sed|grep|printf|Read|Search|List)\b)/g)
    .map(token => {
      if (/^["'`]/.test(token)) return t.danValue(token);
      if (token.startsWith("#")) return t.dim(token);
      if (/^\$/.test(token)) return t.danId(token);
      if (/^--?|^[|;&=<>]+$/.test(token)) return t.danArrow(token);
      if (/^\d/.test(token)) return t.danNum(token);
      if (/^[\w]+(?:-[\w]+)+$/.test(token) || /^(?:await|return|const|let|import|from|async|function|git|rg|bun|node|python[23]?|npm|npx|cd|cat|echo|pwd|ls|find|head|tail|sed|grep|printf|Read|Search|List)$/.test(token)) return command(token);
      return command(token);
    }).join("");
}

export function commandHeader(firstRow: string, state: CommandState, t: TuiTheme, columns: number, note?: string, name?: string): string {
  const row = state === "ok" ? "success" : state === "error" || state === "stopped" ? "failure" : "running";
  const detail = note ? plainText(note) : state === "stopped" ? tr("fermato", "stopped") : "";
  const width = Math.max(1, columns - 2), text = plainText(firstRow), plain = `${COMMAND_LABEL}  `;
  if (name !== undefined || text.startsWith(plain)) {
    const lead = name === undefined ? plain : name + "  ", rest = name === undefined ? text.slice(plain.length) : text;
    return commandRow(lead + (detail ? detail + "  ·  " : "") + rest, row, width, t);
  }
  const tail = detail ? "  ·  " + detail : "";
  return commandRow(fitLine(text, Math.max(12, width - 4 - terminalWidth(tail))) + (tail || "  "), row, width, t);
}

function moreRows(count: number, t: TuiTheme, width: number): string {
  const full = tr("+ {count} righe", "+ {count} lines", { count });
  const text = terminalWidth(full) <= width ? full : `+ ${count}`;
  return t.dim(terminalWidth(text) <= width ? text : "…");
}

export function commandPreview(source: string, t: TuiTheme, columns: number, state: CommandState = "running", description?: unknown) {
  const width = Math.max(2, columns - 1);
  const phrase = commandPhrase(source, description);
  if (phrase !== null) return { firstRow: phrase, lines: [fitLine(commandHeader(phrase, state, t, columns), width)] };
  const prefix = " │ ";
  const bodyWidth = Math.max(2, width - terminalWidth(prefix));
  const sourceRows = plainText(source).trimEnd() || tr("(comando vuoto)", "(empty command)");
  const rows = sourceRows.includes("\n") ? wrapText(sourceRows, bodyWidth) : [sourceRows];
  const firstRow = `${COMMAND_LABEL}  ${rows[0] ?? ""}`;
  const lines = [commandHeader(firstRow, state, t, columns),
    ...rows.slice(1, PREVIEW_ROWS).map(row => t.dim(prefix) + highlightCommand(row, t))];
  if (rows.length > PREVIEW_ROWS) lines.push(t.dim(prefix) + moreRows(rows.length - PREVIEW_ROWS, t, bodyWidth));
  return { firstRow, lines: lines.map(row => fitLine(row, width)) };
}

export function commandDisplayOutput(output:string,isError:boolean):string{
  if(isError){
    const legacyTimeout=/^errore: comando interrotto dopo (\d+(?:\.\d+)?)s \(timeout\)\. Per un comando lungo, lascialo girare e premi Ctrl\+B per metterlo in background\.$/.exec(plainText(output).trim());
    return legacyTimeout?tr('Comando interrotto dopo {seconds} s (timeout).','Command stopped after {seconds} s (timeout).',{seconds:legacyTimeout[1]!}):output;
  }
  const receipt=/^comando in background \[([\w.-]+)\]: [\s\S]*\nContinua a girare\. Limite background: (\d+(?:\.\d+)?s|nessuno)\. (?:Leggi|Quando termina, leggi) l'output con bash_output id="\1"; interrompilo con process_stop id="\1"\.(?:\nHa superato il tempo massimo di [\s\S]*)?$/.exec(plainText(output).trim());
  if(!receipt)return output;
  const seconds=Number(receipt[2]!.slice(0,-1));
  const duration=seconds>=3600&&seconds%3600===0?`${seconds/3600} h`:seconds>=60&&seconds%60===0?`${seconds/60} min`:`${Math.round(seconds)} s`;
  const limit=receipt[2]==='nessuno'?tr('senza limite di tempo','no time limit'):tr('limite {duration}','limit {duration}',{duration});
  return `${tr('In esecuzione','Running')} · ${limit}`;
}

export function commandOutput(output: string, t: TuiTheme, columns: number, isError = false): string[] {
  const width = Math.max(2, columns - 1);
  const prefix = " │ ";
  const bodyWidth = Math.max(2, width - terminalWidth(prefix));
  const rows = wrapText(plainText(commandDisplayOutput(output,isError)).trim() || tr("(nessun output)", "(no output)"), bodyWidth);
  const shown = rows.slice(0, PREVIEW_ROWS);
  const more = rows.length - shown.length;
  return [...shown.map((row, index) => {
    const gutter = !more && index === shown.length - 1 ? " └ " : prefix;
    return t.dim(gutter) + (isError ? (t.bold("x") !== "x" ? errorFace(row, bodyWidth) : t.red(row)) : t.dim(row));
  }), ...(more ? [t.dim(prefix) + moreRows(more, t, bodyWidth)] : [])].map(row => fitLine(row, width));
}

export const backgroundRows = new Map<string, { index: number; firstRow: string; columns: number; header: string }>();
export function backgroundTaskId(output: string): string | undefined {
  return /^comando in background \[([\w.-]+)\]/i.exec(plainText(output).trimStart())?.[1];
}

export function backgroundNote(output: string, isError?: boolean): string | undefined {
  if (isError || commandResultState(output, isError) !== "background") return undefined;
  const note = plainText(commandDisplayOutput(output, false)).trim();
  return note && !note.includes("\n") ? note : undefined;
}

export function commandResultState(output: string, isError?: boolean): CommandState {
  if (isError) return "error";
  return /^comando in background \[/i.test(plainText(output).trimStart()) ? "background" : "ok";
}
