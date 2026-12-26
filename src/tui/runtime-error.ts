import { tr } from "./i18n.js";

export function isUserInterruption(message: string): boolean {
  return /^(?:interrotto|interrupted|richiesta interrotta|request interrupted|the operation was aborted\.?|this operation was aborted\.?)$/i.test(message.trim());
}

export function runtimeError(message: string): string {
  const limit = budgetError(message);
  if (limit) return limit;
  const repeated = repeatError(message);
  if (repeated) return repeated;
  switch (message) {
    case "interrotto": return tr("interrotto", "Interrupted");
    case "Il contesto supera la finestra del modello anche dopo la compattazione. La sessione resta recuperabile.": return tr("Il contesto supera la finestra del modello anche dopo la compattazione. La sessione resta recuperabile.", "The context exceeds the model window even after compaction. The session can still be recovered.");
    case "Il provider ha interrotto il turno senza fornire dettagli.": return tr("Il provider ha interrotto il turno senza fornire dettagli.", "The provider interrupted the turn without providing details.");
    case "Il provider ha terminato con tool_use senza fornire una tool call valida. Il task non e' stato completato; riprova mantenendo questa sessione.": return tr("Il provider ha terminato con tool_use senza fornire una tool call valida. Il task non è stato completato; riprova mantenendo questa sessione.", "The provider ended with tool_use without a valid tool call. The task was not completed; retry in this session.");
    case "Il provider ha chiuso il turno senza una risposta finale. Il task non e' stato dichiarato completato; riprova mantenendo questa sessione.": return tr("Il provider ha chiuso il turno senza una risposta finale. Il task non è stato dichiarato completato; riprova mantenendo questa sessione.", "The provider ended the turn without a final response. The task was not marked complete; retry in this session.");
    case "La delega richiesta non e' stata autorizzata; il task non viene dichiarato completato.": return tr("La delega richiesta non è stata autorizzata; il task non viene dichiarato completato.", "The requested delegation was not authorized; the task is not marked complete.");
  }
  const turns = /^pausa al tetto di (\d+) turni per questo giro \(TALOS_MAX_TURNS per alzarlo\); la validazione del piano riprende le attivita rimaste$/.exec(message);
  if (turns) return tr("Pausa al limite di {count} turni per questo giro (TALOS_MAX_TURNS per alzarlo); la validazione del piano riprende le attività rimaste.", "Paused at the limit of {count} turns for this run (increase TALOS_MAX_TURNS to raise it); plan validation resumes the remaining tasks.", { count: turns[1]! });
  const output = /^Risposta incompleta: raggiunto il limite di output dopo (\d+) continuazion[ei]\. Il task non e' stato marcato completato; riprendi dalla stessa sessione\.$/.exec(message);
  if (output) return tr("Risposta incompleta: limite di output raggiunto. Continuazioni eseguite: {count}. Il task non è stato marcato completato; riprendi dalla stessa sessione.", "Incomplete response: output limit reached. Continuations used: {count}. The task was not marked complete; resume in the same session.", { count: output[1]! });
  const tasks = /^Task incompleto: restano (.+)\. Il turno e' stato fermato senza dichiarare un falso completamento; riprendilo nella stessa sessione\.$/.exec(message);
  if (tasks) return tr("Task incompleto: restano {tasks}. Il turno è stato fermato senza dichiarare un falso completamento; riprendilo nella stessa sessione.", "Incomplete task: {tasks} remain. The turn stopped without claiming completion; resume in the same session.", { tasks: tasks[1]! });
  return message;
}

export function repeatError(message: string): string | undefined {
  const repeated = /^Chiamata ripetuta senza progressi: (.+) per (\d+) volte$/.exec(message);
  return repeated ? tr("Ho ripetuto {count} volte {tool} ottenendo sempre lo stesso risultato, quindi mi sono fermato.", "I repeated {tool} {count} times and always got the same result, so I stopped.", { tool: repeated[1]!, count: repeated[2]! }) : undefined;
}

export function budgetError(message: string): string | undefined {
  const reached = /^Tetto di (turni|token|spesa) raggiunto: (\S+) su (\S+)$/.exec(message);
  if (reached) {
    const values = { used: reached[2]!, limit: reached[3]! };
    if (reached[1] === "turni") return tr("Mi sono fermato dopo {used} turni: il tetto è {limit}.", "I stopped after {used} turns: the limit is {limit}.", values);
    if (reached[1] === "token") return tr("Mi sono fermato dopo {used} token: il tetto è {limit}.", "I stopped after {used} tokens: the limit is {limit}.", values);
    return tr("Mi sono fermato a {used} $ di spesa: il tetto è {limit} $.", "I stopped at ${used} spent: the limit is ${limit}.", values);
  }
  const unknown = /^Tetto di spesa non applicabile: prezzo di (\S+) sconosciuto$/.exec(message);
  return unknown ? tr("Non conosco il prezzo di {model}, quindi non posso rispettare il tetto di spesa. Usa un tetto di token o un altro modello.", "I do not know the price of {model}, so I cannot keep to the spending limit. Use a token limit or another model.", { model: unknown[1]! }) : undefined;
}
