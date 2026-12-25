import { joinDotted } from "../core/text.js";
import { memberSlug } from "../tools/team-input.js";
import { agentName } from "./agent-label.js";
import { tr } from "./i18n.js";
import { oneLine, plainText } from "./terminal-text.js";
import { stringOrEmpty } from "../core/values.js";

type Input = Readonly<Record<string, unknown>>;

export interface TeamMessage {
  readonly from: string;
  readonly to: string;
  readonly text: string;
}

const SENDERS: ReadonlySet<string> = new Set(["team_say", "send_message", "kingdom_send"]);
const READERS: ReadonlySet<string> = new Set(["team_inbox", "team_wait", "kingdom_inbox", "kingdom_wait"]);
const MESSAGE_START = /^(\S+) -> (\S+): /gm;

const clip = (value: unknown, max: number): string => {
  const text = oneLine(plainText(stringOrEmpty(value)));
  return text.length <= max ? text : text.slice(0, max - 1) + "…";
};
const membersOf = (input: Input): readonly Input[] => Array.isArray(input["members"]) ? input["members"].filter((member): member is Input => Boolean(member) && typeof member === "object") : [];
const names = (list: string): string => list.split(/,\s*/).map(name => agentName(name.trim())).filter(Boolean).join(", ");

export function teamSlugs(name: string, input: Input): readonly string[] {
  return name === "team_engage" ? membersOf(input).map(member => memberSlug(stringOrEmpty(member["slug"]))).filter(Boolean) : [];
}

export function parseTeamMessages(output: string): readonly TeamMessage[] {
  const text = plainText(output), starts = [...text.matchAll(MESSAGE_START)];
  return starts.map((start, index) => ({ from: start[1]!, to: start[2]!, text: text.slice(start.index + start[0].length, starts[index + 1]?.index ?? text.length).trim() }));
}

export function teamMessagesOf(name: string, input: Input, output: string): readonly TeamMessage[] {
  if (READERS.has(name)) return parseTeamMessages(output);
  const text = plainText(stringOrEmpty(input["text"]) || stringOrEmpty(input["message"])).trim();
  return SENDERS.has(name) && text ? [{ from: "", to: stringOrEmpty(input["to"]), text }] : [];
}

export function teamToolLabel(name: string): string | null {
  switch (name) {
    case "team_engage": return "Team";
    case "team_say": case "send_message": case "kingdom_send": return tr("Messaggio", "Message");
    case "team_inbox": case "kingdom_inbox": return tr("Messaggi", "Messages");
    case "team_wait": case "kingdom_wait": return tr("Attesa", "Wait");
    case "team_report": return tr("Risultati", "Results");
    case "list_agents": return tr("Collaboratori", "Agents");
    case "agent": return tr("Collaboratore", "Agent");
    case "agent_stop": return tr("Ferma", "Stop");
    default: return null;
  }
}

export function teamToolArg(name: string, input: Input): string | null {
  switch (name) {
    case "team_engage": {
      const members = membersOf(input), why = clip(input["why"], 80);
      const who = members.length === 1 ? tr("affida il lavoro a {name}", "hands work to {name}", { name: agentName(stringOrEmpty(members[0]!["slug"])) }) : tr("avvia {count} collaboratori", "starts {count} agents", { count: members.length });
      return joinDotted([who, why]);
    }
    case "team_say": case "send_message": case "kingdom_send": {
      const to = stringOrEmpty(input["to"]), tasks = Array.isArray(input["tasks"]) ? input["tasks"].map(String).join(", ") : "";
      return joinDotted([to ? tr("a {name}", "to {name}", { name: agentName(to) }) : tr("a tutto il team", "to the whole team"),
        input["group"] ? tr("nuovo incarico: {work}", "new assignment: {work}", { work: [agentName(stringOrEmpty(input["group"])), tasks].filter(Boolean).join(" ") }) : ""]);
    }
    case "team_wait": case "kingdom_wait": return input["from"] ? tr("un messaggio da {name}", "a message from {name}", { name: agentName(stringOrEmpty(input["from"])) }) : tr("un messaggio dal team", "a message from the team");
    case "team_inbox": case "kingdom_inbox": return tr("dal team", "from the team");
    case "team_report": return tr("del team", "of the team");
    case "list_agents": return "";
    case "agent": return clip(input["description"], 80);
    case "agent_stop": return agentName(stringOrEmpty(input["name"]));
    default: return null;
  }
}

function messageCount(count: number): string {
  return count === 1 ? tr("1 messaggio nuovo", "1 new message") : tr("{count} messaggi nuovi", "{count} new messages", { count });
}

function progressSummary(text: string): string | null {
  if (/^squadra terminata con errori/m.test(text) || /^Sono presenti incarichi falliti/m.test(text)) return tr("Concluso con errori", "Finished with errors");
  const working = /(?:stanno ancora lavorando:?|non hanno ancora finito dopo \d+s:) ([^\n]+?)\.(?:\s|$)/.exec(text);
  if (working) return tr("Ancora al lavoro: {names}", "Still working: {names}", { names: names(working[1]!) });
  if (/^nessuna risposta entro/.test(text)) return tr("Nessun messaggio per ora", "No messages yet");
  if (/^attesa interrotta/.test(text)) return tr("Attesa interrotta", "Stopped waiting");
  if (/^nessuna squadra al lavoro/.test(text)) return tr("Nessun team al lavoro", "No team is working");
  return null;
}

function agentsSummary(text: string): string | null {
  try {
    const value = JSON.parse(text) as { agents?: unknown; sessions?: unknown };
    const agents = Array.isArray(value.agents) ? value.agents.length : 0, sessions = Array.isArray(value.sessions) ? value.sessions.length : 0;
    if (!agents && !sessions) return tr("Nessuno al momento", "None right now");
    return joinDotted([agents === 1 ? tr("1 collaboratore", "1 agent") : agents ? tr("{count} collaboratori", "{count} agents", { count: agents }) : "",
      sessions === 1 ? tr("1 altra sessione", "1 other session") : sessions ? tr("{count} altre sessioni", "{count} other sessions", { count: sessions }) : ""]);
  } catch { return null; }
}

export function teamToolSummary(name: string, output: string): string | null {
  const text = plainText(output).trim();
  switch (name) {
    case "team_engage":
      if (/^Squadra al lavoro/.test(text)) return tr("Avviato in background", "Started in background");
      return /^Ingaggio rifiutato/.test(text) ? tr("Non avviato: hai rifiutato", "Not started: you declined") : null;
    case "agent": return /avviato in background/.test(text) ? tr("Avviato in background", "Started in background") : null;
    case "team_say": case "send_message": case "kingdom_send":
      if (/aveva finito: ripreso/.test(text)) return tr("Riprende il lavoro", "Back to work");
      if (/^errore: messaggio vuoto/.test(text)) return tr("Non inviato: il messaggio era vuoto", "Not sent: the message was empty");
      return /^(?:detto|consegnato|inviato) /.test(text) ? tr("Inviato", "Sent") : progressSummary(text);
    case "team_inbox": case "kingdom_inbox": case "team_wait": case "kingdom_wait": {
      const count = parseTeamMessages(text).length;
      if (count) return messageCount(count);
      if (/^niente di nuovo/.test(text)) return tr("Nessun messaggio nuovo", "No new messages");
      return progressSummary(text) ?? (/^la squadra ha finito/.test(text) ? tr("Il team ha finito", "The team has finished") : null);
    }
    case "team_report": return progressSummary(text) ?? tr("Il team ha finito", "The team has finished");
    case "list_agents": return agentsSummary(text);
    case "agent_stop": return /fermato$/.test(text) ? tr("Fermato", "Stopped") : /ha gia' finito$/.test(text) ? tr("Aveva già finito", "Had already finished") : null;
    default: return null;
  }
}
