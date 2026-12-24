import { tr } from "./i18n.js";
import { ADVISOR_ALIASES, advisorAccepted, advisorSupportsMain, canAdvise, resolveAdvisorModel, type AdvisorEvent } from "../providers/advisor.js";


export interface AdvisorChoice { readonly key: string; readonly label: string; readonly detail: string; readonly value: string }

interface AdvisorCommandHost {
  readonly mainModel: string;
  readonly anthropic: boolean;
  readonly disabled: boolean;
  readonly current: string;
  readonly setAdvisor: (value: string) => void;
  readonly notify: (message: string, error?: boolean) => void;
  readonly pick?: (options: readonly AdvisorChoice[], current: string) => Promise<string | null>;
}

const OFF = new Set(["off", "none", "no"]);

export function advisorChoices(mainModel: string): AdvisorChoice[] {
  const rows = Object.entries(ADVISOR_ALIASES).filter(([, id]) => canAdvise(id)).map(([alias, id]) => ({
    key: alias, label: alias, value: alias,
    detail: id + (advisorAccepted(mainModel, id) ? "" : " · " + tr("meno capace del modello principale", "less capable than the main model")),
  }));
  return [{ key: "off", label: tr("Nessun consigliere", "No adviser"), detail: tr("Spento", "Off"), value: "off" }, ...rows];
}

function statusLine(host: AdvisorCommandHost): string {
  const advisor = resolveAdvisorModel(host.current);
  const aliases = Object.keys(ADVISOR_ALIASES).join(", ");
  if (!advisor) return tr("Advisor spento · /advisor {aliases} oppure un id claude-*", "Advisor off · /advisor {aliases} or a claude-* id", { aliases });
  return tr("Advisor: {model}", "Advisor: {model}", { model: advisor }) + caveat(host, advisor) + " · /advisor off";
}

function caveat(host: AdvisorCommandHost, advisor: string): string {
  if (!host.anthropic) return " · " + tr("si attiva con un modello Anthropic (API o abbonamento Claude Code)", "activates with an Anthropic model (API or Claude Code subscription)");
  if (!advisorSupportsMain(host.mainModel)) return " · " + tr("{model} non supporta l'advisor", "{model} does not support the advisor", { model: host.mainModel });
  if (!advisorAccepted(host.mainModel, advisor)) return " · " + tr("meno capace di {model}: non viene usato con questo modello", "less capable than {model}: not used with this model", { model: host.mainModel });
  return "";
}

export async function runAdvisorCommand(args: string, host: AdvisorCommandHost): Promise<void> {
  if (host.disabled) {
    host.notify(tr("Advisor disattivato dall'ambiente (TALOS_DISABLE_ADVISOR_TOOL).", "Advisor disabled by the environment (TALOS_DISABLE_ADVISOR_TOOL)."), true);
    return;
  }
  let arg = args.trim().toLowerCase();
  if (arg === "status" || (!arg && !host.pick)) { host.notify(statusLine(host)); return; }
  if (!arg) {
    const current = resolveAdvisorModel(host.current);
    const currentKey = Object.entries(ADVISOR_ALIASES).find(([alias, id]) => id === current || alias === host.current.trim().toLowerCase())?.[0] ?? (current ? "" : "off");
    const picked = await host.pick!(advisorChoices(host.mainModel), currentKey);
    if (picked === null) return;
    arg = picked;
  }
  if (OFF.has(arg)) {
    host.setAdvisor("");
    host.notify(tr("Advisor spento", "Advisor off"));
    return;
  }
  const advisor = resolveAdvisorModel(arg);
  if (!advisor) {
    host.notify(tr("Advisor non valido: {value}. Usa {aliases}, un id claude-* oppure off.", "Invalid advisor: {value}. Use {aliases}, a claude-* id or off.",
      { value: arg, aliases: Object.keys(ADVISOR_ALIASES).join(", ") }), true);
    return;
  }
  if (!canAdvise(advisor)) {
    host.notify(tr("{model} non può fare da advisor.", "{model} cannot act as an advisor.", { model: advisor }), true);
    return;
  }
  host.setAdvisor(ADVISOR_ALIASES[arg] ? arg : advisor);
  host.notify(tr("Advisor impostato su {model}", "Advisor set to {model}", { model: advisor }) + caveat(host, advisor));
}

export function advisorTranscriptLine(event: AdvisorEvent & { readonly model: string }): string | null {
  if (event.phase === "start") return null;
  if (event.phase === "reviewed") return tr("Advisor · {model} · consulenza ricevuta", "Advisor · {model} · reviewed", { model: event.model });
  if (event.phase === "declined") return tr("Advisor · {model} · ha rifiutato di consigliare su questa richiesta", "Advisor · {model} · declined to advise on this request", { model: event.model });
  return tr("Advisor non disponibile ({code})", "Advisor unavailable ({code})", { code: event.code });
}
