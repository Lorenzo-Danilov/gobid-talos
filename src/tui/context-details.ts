import type { ContextFrame } from "../gobidgroup/context-fabric.js";
import type { ContextReading } from "./context-meter.js";
import type { ContextSettingsSummary } from "./context-commands.js";
import { selectOption, type SelectOption } from "./selector.js";
import { getLanguage, tr } from "./i18n.js";

export interface ContextDetailsState {
  readonly reading: ContextReading;
  readonly settings: ContextSettingsSummary;
  readonly frame: ContextFrame | null;
  readonly model: string;
  readonly profile: string;
}

export function contextDetailOptions(state: ContextDetailsState): readonly SelectOption<string>[] {
  const { reading: r, settings: s } = state;
  const frame = state.frame?.reset ? null : state.frame;
  const receipt = frame?.receipt;
  const number = (value: number) => Math.round(value).toLocaleString(getLanguage());
  const tokens = (value: number) => `${number(value)} token`;
  const none = tr("Nessuno", "None"), unavailable = tr("Non disponibile", "Unavailable");
  const rows: SelectOption<string>[] = [];
  const add = (key: string, label: string, detail: string, hint: string, group: string) => {
    rows.push({ key, value: key, label, detail, hint, group });
  };
  const capacity = tr("Finestra e utilizzo", "Window and usage");
  add("model", tr("Modello", "Model"), state.model, tr("Modello selezionato per questa conversazione.", "Selected model for this conversation."), capacity);
  add("active", tr("Contesto attivo", "Active context"), `~${tokens(r.tokens)}`,
    tr("Stima del contesto inviato al modello: comprende riassunti e riferimenti recuperati.", "Estimated context sent to the model, including summaries and retrieved references."), capacity);
  add("window", tr("Finestra del modello", "Model window"), tokens(r.window),
    tr("Capacità totale della finestra, distinta dalle soglie di compattazione.", "Total window capacity, separate from compaction thresholds."), capacity);
  add("occupancy", tr("Occupazione finestra", "Window utilization"), r.window > 0 ? `${(r.tokens / r.window * 100).toLocaleString(getLanguage(), { maximumFractionDigits: 1 })}%` : unavailable,
    tr("Rapporto fra contesto attivo e finestra totale del modello.", "Active context as a share of the model's total window."), capacity);
  add("archive", tr("Archivio originale", "Original archive"), `~${tokens(r.archived.reduce((sum, block) => sum + block.tokens, 0))}`,
    tr("Cronologia conservata fuori dal contesto attivo: non occupa la finestra e può superarne la capacità.", "History stored outside active context: it does not occupy the window and can exceed its capacity."), capacity);
  add("nodes", tr("Nodi della sessione", "Session nodes"), number(r.nodes), tr("Numero totale di nodi salvati nella sessione, comprese eventuali diramazioni.", "Total nodes saved in this session, including any branches."), capacity);
  const compaction = tr("Budget e compattazione", "Budget and compaction");
  add("budget", tr("Budget operativo", "Working budget"), `~${tokens(r.workingTarget ?? s.usable)}`,
    tr("Budget del contesto attivo, con riserva per la risposta. Non è un limite per il singolo messaggio.", "Active context budget with response reserve. This is not a per-message limit."), compaction);
  add("compaction", tr("Compattazione automatica", "Automatic compaction"), s.enabled ? tr("Attiva", "Enabled") : tr("Disattivata", "Disabled"),
    tr("Riassume la cronologia quando il contesto raggiunge la soglia configurata.", "Summarizes history when context reaches the configured threshold."), compaction);
  add("threshold", tr("Soglia di compattazione", "Compaction threshold"), s.autoCompactAt === null ? tr("Disattivata", "Disabled") : `~${tokens(s.autoCompactAt)}`,
    tr("Soglia effettiva di avvio della compattazione; non cambia la capacità del modello.", "Effective compaction trigger; it does not change model capacity."), compaction);
  add("checkpoint", "Checkpoint", r.checkpointAt === undefined ? tr("Disattivato", "Disabled") : `~${tokens(r.checkpointAt)}`,
    tr("Soglia di preparazione del checkpoint del contesto.", "Context checkpoint preparation threshold."), compaction);
  const fabric = tr("Stato del contesto", "Context state");
  add("profile", tr("Profilo operativo", "Work profile"), frame?.activeMode ?? state.profile, tr("Profilo usato dal Context Fabric.", "Profile used by Context Fabric."), fabric);
  add("epoch", "Epoch", frame ? number(frame.epoch) : none, tr("Ciclo di contesto corrente; un reset apre un nuovo epoch.", "Current context cycle; a reset starts a new epoch."), fabric);
  add("turn", tr("Turno", "Turn"), frame ? number(frame.turn) : none, tr("Turno del frame corrente.", "Turn within the current frame."), fabric);
  add("mission", tr("Obiettivo", "Objective"), frame?.contract?.objective || frame?.mission || none,
    tr("Obiettivo della conversazione, incluse le precisazioni conservate nel contratto.", "Conversation objective, including clarifications retained in its contract."), fabric);
  add("contract", tr("Contratto dell’obiettivo", "Goal contract"), frame?.contract
    ? tr("{revisions} revisioni · {constraints} vincoli · {criteria} criteri", "{revisions} revisions · {constraints} constraints · {criteria} criteria", {
      revisions: frame.contract.revisions.length, constraints: frame.contract.constraints.length, criteria: frame.contract.successCriteria.length }) : none,
    frame?.contract ? [...frame.contract.constraints, ...frame.contract.successCriteria].join("\n") || tr("Nessun vincolo o criterio aggiuntivo.", "No additional constraints or criteria.")
      : tr("Nessun contratto attivo.", "No active contract."), fabric);
  add("pins", tr("Informazioni conservate", "Pinned information"), frame?.leases.filter(lease => lease.source === "pinned").map(lease => lease.term).join(", ") || none,
    tr("Informazioni fissate esplicitamente con /context pin.", "Information explicitly pinned with /context pin."), fabric);
  add("focus", tr("Focus temporaneo", "Temporary focus"), frame?.leases.filter(lease => lease.expiresAfterTurn !== null).map(lease => lease.term).join(", ") || none,
    tr("Termini e riferimenti con una scadenza nei turni successivi.", "Terms and references that expire in later turns."), fabric);
  add("fabric-budget", tr("Budget del Fabric", "Fabric budget"), receipt ? tokens(receipt.contextBudget) : unavailable,
    tr("Budget del contesto aggiuntivo compilato dal Fabric, distinto dalla finestra del modello.", "Budget for additional context compiled by Fabric, separate from the model window."), fabric);
  add("proof", tr("Catene di evidenze", "Proof chains"), receipt ? receipt.proofChains ? tr("Attive", "Enabled") : tr("Disattivate", "Disabled") : unavailable,
    tr("Collegamenti alle evidenze selezionate dal Context Fabric.", "Links to evidence selected by Context Fabric."), fabric);
  add("route", tr("Instradamento", "Routing"), receipt?.routeReasons.join("; ") || unavailable,
    tr("Motivi della selezione del profilo e del contesto operativo.", "Reasons for selecting the profile and working context."), fabric);
  return rows;
}

export async function showContextDetails(opts: Pick<Parameters<typeof selectOption<string>>[0], "ctl" | "theme" | "signal" | "terminalColumns"> & {
  readonly state: () => ContextDetailsState;
}): Promise<void> {
  const common = { ...opts, mouse: true, wide: true, commandList: true, striped: true,
    coloredRows: true, accentRows: true, labelRatio: .3, fullHeight: true, filterable: true };
  let currentKey: string | undefined;
  while (!opts.signal?.aborted) {
    const selected = await selectOption({ ...common, currentKey,
      title: tr("/context · Dettagli tecnici", "/context · Technical details"),
      searchPlaceholder: tr("Cerca parametro o valore", "Search parameter or value"), options: contextDetailOptions(opts.state()) });
    if (!selected) return;
    currentKey = selected.key;
    await selectOption({ ...common, title: selected.label, initialDetails: true, messageView: true,
      options: [{ ...selected, detail: `${selected.detail}\n\n${selected.group}\n\n${selected.hint}` }] });
  }
}
