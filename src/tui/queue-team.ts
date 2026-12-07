import type { ContentPart } from "../core/types.js";
import type { QueuedPrompt } from "./prompt-queue.js";

export function teamPrompt(entries: readonly QueuedPrompt[]): QueuedPrompt {
  const first = entries[0]!;
  const heading = `Ingaggia il team e implementa tutte le ${entries.length} richieste in coda.`;
  const parts: ContentPart[] = [{ type: "text", text: heading + "\n"
    + "Organizza i collaboratori con team_engage, oppure assegna questi incarichi al team già attivo con team_say. "
    + "Distribuisci le attività indipendenti in parallelo, includendo il testo completo e gli allegati pertinenti. "
    + "Rispetta l'ordine quando ci sono dipendenze e coordina le modifiche agli stessi file. "
    + "Porta avanti anche il lavoro già in corso. Segui ogni richiesta fino all'implementazione, "
    + "raccogli i risultati, integrali e verifica il risultato complessivo. "
    + "Nella risposta finale rendi conto di tutte le richieste e di eventuali blocchi concreti." }];
  for (const [index, entry] of entries.entries()) {
    parts.push({ type: "text", text: `\nRichiesta ${index + 1} di ${entries.length}` }, ...entry.parts);
  }
  return { ...first, parts, text: [heading, ...entries.map((entry, index) =>
    `Richiesta ${index + 1} di ${entries.length}\n${entry.text}`)].join("\n\n") };
}

export function groupTeamPrompts(entries: readonly QueuedPrompt[]): readonly QueuedPrompt[] {
  const seen = new Set<string>();
  return entries.flatMap(entry => {
    if (!entry.teamBatchId) return [entry];
    if (seen.has(entry.teamBatchId)) return [];
    seen.add(entry.teamBatchId);
    return [teamPrompt(entries.filter(item => item.teamBatchId === entry.teamBatchId))];
  });
}
