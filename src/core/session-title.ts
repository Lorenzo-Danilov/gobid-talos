import {continuationSummary} from "./message-visibility.js";
import { stripVTControlCharacters } from "node:util";
import { unmarkPasted } from "./pasted-text.js";

export function titleSource(prompt: string): string {
  const match = /^\/(?:skill:)?([A-Za-z0-9_.:-]+)(?:\s+([\s\S]*))?$/.exec(prompt.trim());
  if (!match) return prompt;
  return match[2]?.trim() || match[1]!.replace(/^.*:/, "").replace(/[-_]+/g, " ");
}

export function sessionTitle(source: string): string {
  const lines = stripVTControlCharacters(unmarkPasted(source)).split(/\r?\n/).map(line => line.trim().replace(/^#{1,6}\s+/, ""));
  if(continuationSummary(lines.join("\n")))return "";
  const goal = /^(?:GOAL|OBIETTIVO(?:_ATTIVITA|_CASTELLO)?)\s*[:=]\s*(.*)$/i;
  const clean = (line: string): string => line.replace(/\s+(?:MODE|CHECKPOINT(?:_PRECEDENTE)?|INDICE|OUTPUT)\s*[:=].*$/i, "").replace(/\s+/g, " ").trim().slice(0, 100);
  for (const line of lines) {
    const match = goal.exec(line);
    if (match?.[1]?.trim()) return clean(match[1]);
  }
  for (const line of lines) {
    if (!line || /^[\[@<]|^```|^\d+\s*=/.test(line)) continue;
    if (/^(?:INDICE(?:_MEMORIA)?|INDEX|DEFINIZIONI|DEFINITIONS|RELAZIONI|RELATIONS|OUTPUT|GOAL|OBIETTIVO|MODE|CHECKPOINT(?:_PRECEDENTE)?|ATTIVITA_ARCHIVIATE)(?:\s*[:=\d].*|\s*)$/i.test(line)) continue;
    return clean(line);
  }
  return "";
}
