import { commandDisplayOutput } from "./command-transcript.js";
import {effectiveToolName} from "../core/effort.js";
import type {ToolCallPart, ToolResultPart} from "../core/types.js";
import { exceedsTerminalWidth, fitLine, oneLine, plainText, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";

export function livePreview(value: string, cells: number): string {
  return fitLine(oneLine(value), Math.max(0, cells));
}

export function backgroundResultSummary(output: string, columns: number): string {
  const head = /^(?:shell|bg)\d+ \[(running|done|failed|killed)(?: · uscita (-?\d+))?\](.*)/.exec(plainText(output));
  if (!head) return liveResultSummary(output, null, columns);
  const labels: Record<string, string> = {
    running: tr("In esecuzione", "Running"), done: tr("Concluso", "Finished"),
    failed: tr("Errore", "Error"), killed: tr("Interrotto", "Stopped"),
  };
  const exit = head[2] !== undefined ? " · " + tr("uscita {code}", "exit {code}", { code: head[2] }) : "";
  return liveResultSummary(output, `${labels[head[1]!]}${exit}${head[3]}`, columns);
}

export function liveResultSummary(output: string, summary: string | null, columns: number): string {
  const rows = plainText(output).trim().split("\n");
  const first = summary ?? rows.find(row => row.trim()) ?? tr("nessun output", "no output");
  const width = Math.max(1, columns - 7);
  const hidden = rows.length > 1 || exceedsTerminalWidth(oneLine(first), width);
  const hint = "";
  if (!hidden) return livePreview(first, width);
  const suffix = (rows.length > 1 ? " · " + tr("{count} righe", "{count} lines", { count: rows.length }) : "") + hint;
  return livePreview(first, Math.max(1, width - terminalWidth(suffix))) + fitLine(suffix, Math.max(0, width - 1));
}

export function isRunningBackgroundOutput(output:string):boolean{return /^(?:shell|bg)\d+ \[running\]/.test(plainText(output).trimStart());}
export function backgroundOutputId(call:ToolCallPart):string|undefined{
 let name=call.name,input=call.input;
 if((name==='execute'&&input.mode==='call')||name==='tool_invoke'){
  name=String(name==='execute'?input.tool:input.name);const args=input.args;if(!args||typeof args!=='object'||Array.isArray(args))return;input=args as Record<string,unknown>;
 }
 if(name!=='bash_output')return;return typeof input.id==='string'?input.id:call.id;
}

export function userQuestionOutput(call: ToolCallPart | undefined, result: Pick<ToolResultPart, "output" | "structuredContent"> & Partial<Pick<ToolResultPart, "isError">>): string {
  const name = call && effectiveToolName(call.name, call.input);
  if (name === "bash") return commandDisplayOutput(result.output, result.isError === true);
  if (name === "vault_request" && !result.isError) {
    const metadata=result.structuredContent;
    if(metadata?.status === "saved" && typeof metadata.name === "string") return tr("Salvato nel vault: {name} · valore nascosto","Saved to vault: {name} · value hidden",{name:oneLine(metadata.name)});
    if(metadata?.status === "cancelled")return tr("Inserimento del segreto annullato.","Secret entry cancelled.");
    if(metadata?.status === "unavailable")return tr("Inserimento privato non disponibile · apri /voult.","Private entry unavailable · open /voult.");
  }
  if (name === "edit_file") {
    const text = plainText(result.output).trim();
    const prefix = /^(edits\[\d+\]:\s*)?errore:\s*/.exec(text);
    if (prefix) {
      const reason = text.slice(prefix[0].length);
      const index = prefix[1] ?? "";
      if (/^old_string non trovata\./.test(reason))
        return index + tr("Testo da sostituire non trovato; nessuna modifica applicata.", "Text to replace not found; no changes applied.");
      const matches = /^old_string presente (\d+) volte/.exec(reason);
      if (matches) return index + tr("Testo da sostituire ambiguo ({count} corrispondenze); nessuna modifica applicata.",
        "Ambiguous text to replace ({count} matches); no changes applied.", { count: matches[1]! });
      if (/^old_string non applicabile a questo file di segreti/.test(reason))
        return index + tr("Modifica non applicabile al file protetto; nessuna modifica applicata.", "Edit not applicable to the protected file; no changes applied.");
      if (/^il file contiene byte NUL/.test(reason))
        return tr("Il file contiene byte NUL e non puo' essere modificato come testo.", "The file contains NUL bytes and cannot be edited as text.");
    }
  }
  if (name !== "ask_user") return result.output;
  const status = result.structuredContent?.["status"];
  const output = plainText(result.output).trimStart();
  if (status === "answered") return result.output;
  if (status === "cancelled" || /^La richiesta e' stata interrotta\./.test(output)) return tr("Richiesta interrotta", "Request interrupted");
  if (status === "unanswered" || /^L'utente non ha risposto alla domanda\./.test(output)) return tr("Nessuna risposta ricevuta", "No answer received");
  if (status === "unavailable" || /^L'host non dispone di un canale per le domande\./.test(output)) return tr("Domande non disponibili in questa interfaccia", "Questions unavailable in this interface");
  if (status === "failed" || /^Il canale delle domande ha restituito un errore\./.test(output)) return tr("Impossibile ricevere la risposta", "Could not receive an answer");
  if (status === "pending" || /^Domanda inviata all'utente\./.test(output)) return tr("Domanda inviata · risposta in attesa", "Question sent · awaiting answer");
  return result.output;
}
