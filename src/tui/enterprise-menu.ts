import { enterpriseView } from "../core/enterprise-view.js";
import { errorText } from "../core/values.js";
import { INTEGRATION_KINDS } from "../integrations/definition.js";
import { IntegrationStore, type Integration } from "../integrations/store.js";
import type { TuiTheme } from "./branding.js";
import { companyText, integrationKindText, mapText, rulesText, runLine, runText } from "./enterprise-text.js";
import { tr } from "./i18n.js";
import { askConfirm, showMessage } from "./menu-dialogs.js";
import type { InputControl } from "./repl.js";
import { selectOption } from "./selector.js";
import { oneLine, plainText } from "./terminal-text.js";

export interface EnterpriseMenuOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly ctl: InputControl;
  readonly theme: TuiTheme;
  terminalColumns(): number;
  readonly signal: AbortSignal;
  readonly args?: string;
}

const frameOf = ({ ctl, theme, terminalColumns, signal }: EnterpriseMenuOptions) => ({ ctl, theme, terminalColumns, signal,
  commandList: true, wide: true, fullHeight: true, striped: true, coloredRows: true, accentRows: true, labelRatio: .36 });
type Frame = ReturnType<typeof frameOf>;

const when = (at: number): string => new Date(at).toLocaleString();

async function showRuns(frame: Frame, store: IntegrationStore, item: Integration): Promise<void> {
  const title = `/integrations · ${oneLine(item.name)}`;
  while (!frame.signal.aborted) {
    const runs = store.runs(item.id);
    if (!runs.length) return showMessage(frame, title, tr("Nessuna esecuzione ancora.", "No runs yet."));
    const choice = await selectOption({ ...frame, title, hint: tr("Le ultime esecuzioni, dalla più recente", "The latest runs, most recent first"),
      options: runs.map(run => ({ key: run.id, label: when(run.startedAt), detail: runLine(run), value: run })) });
    if (!choice) return;
    await showMessage(frame, title, plainText(runText(choice.value, item)));
  }
}

async function showIntegration(frame: Frame, store: IntegrationStore, item: Integration): Promise<void> {
  const title = `/integrations · ${oneLine(item.name)}`;
  while (!frame.signal.aborted) {
    const [last] = store.runs(item.id, 1);
    const choice = await selectOption({ ...frame, title, hint: [integrationKindText(item.kind), item.framework, item.automationFlow && tr("regole: {flow}", "rules: {flow}", { flow: item.automationFlow }), item.url].filter(Boolean).map(text => oneLine(text!)).join(" · "), options: [
      { label: tr("Mappa dei passi", "Step map"), detail: tr("Tutti i passi e dove portano, con l'ultimo esito", "Every step and where it leads, with the latest result"), value: "map" as const },
      { label: tr("Esecuzioni", "Runs"), detail: last ? `${when(last.startedAt)} · ${runLine(last)}` : tr("Nessuna esecuzione ancora.", "No runs yet."), value: "runs" as const },
      { label: tr("Togli dall'elenco", "Remove from the list"), detail: tr("Cancella mappa ed esecuzioni salvate; l'applicazione non viene toccata", "Deletes the saved map and runs; the application is not touched"), value: "remove" as const },
    ] });
    if (!choice) return;
    if (choice.value === "map") await showMessage(frame, title, plainText(mapText(item, last)));
    else if (choice.value === "runs") await showRuns(frame, store, item);
    else if (await askConfirm(frame, title, tr("Cancella mappa ed esecuzioni salvate; l'applicazione non viene toccata", "Deletes the saved map and runs; the application is not touched"), tr("Conferma", "Confirm"))) {
      store.remove(item.id);
      return;
    }
  }
}

export async function showIntegrationsMenu(opts: EnterpriseMenuOptions): Promise<void> {
  const frame = frameOf(opts), store = new IntegrationStore(opts.env);
  let initial = opts.args?.trim();
  while (!opts.signal.aborted) {
    const { integrations, broken } = store.catalog();
    const named = initial ? integrations.find(item => item.id === initial) : undefined;
    initial = "";
    if (named) { await showIntegration(frame, store, named); continue; }
    if (!integrations.length && !broken.length) return showMessage(frame, "/integrations", tr("Nessuna integrazione collegata.\nUn'applicazione compare qui quando comunica a Talos la mappa dei suoi passi.\nGuida: docs/integrazioni.md", "No integrations connected.\nAn application appears here when it reports the map of its steps to Talos.\nGuide: docs/integrazioni.md"));
    const choice = await selectOption<Integration | string>({ ...frame, title: "/integrations", filterable: true, searchPlaceholder: tr("Cerca un'integrazione", "Search an integration"),
      hint: tr("Flussi, applicazioni e servizi che usano Talos su questo computer", "Flows, applications and services that use Talos on this computer"), options: [
        ...INTEGRATION_KINDS.flatMap(kind => integrations.filter(item => item.kind === kind)).map(item => {
          const [last] = store.runs(item.id, 1);
          return { key: item.id, label: oneLine(item.name), group: integrationKindText(item.kind), value: item,
            detail: [integrationKindText(item.kind), item.framework, tr("{count} passi", "{count} steps", { count: item.nodes.length }), last ? runLine(last) : tr("mai eseguita", "never run")].filter(Boolean).map(text => oneLine(text!)).join(" · ") };
        }),
        ...broken.map(item => ({ key: item.id, label: item.id, detail: oneLine(item.reason), tone: "error" as const, value: item.id })),
      ] });
    if (!choice) return;
    if (typeof choice.value !== "string") await showIntegration(frame, store, choice.value);
    else if (await askConfirm(frame, "/integrations", tr("La mappa di {name} non si legge. Vuoi toglierla dall'elenco?", "The map of {name} cannot be read. Remove it from the list?", { name: choice.value }), tr("Conferma", "Confirm"))) store.remove(choice.value);
  }
}

async function showFlows(frame: Frame, opts: EnterpriseMenuOptions): Promise<void> {
  const title = "/enterprise · " + tr("Flussi aziendali", "Company flows"), { flows } = enterpriseView(opts.env);
  if (!flows.length) return showMessage(frame, title, tr("Nelle regole aziendali non ci sono flussi.\nL'amministratore li aggiunge in automationFlows.", "There are no flows in the company rules.\nThe administrator adds them in automationFlows."));
  while (!opts.signal.aborted) {
    const choice = await selectOption({ ...frame, title, hint: tr("Regole in più che valgono dentro una singola applicazione", "Extra rules that apply inside a single application"),
      options: flows.map(flow => ({ key: flow.name, label: flow.name, detail: [flow.active ? tr("attivo ora", "active now") : undefined, flow.description ?? rulesText(flow.rules).split("\n")[0]].filter(Boolean).map(text => oneLine(text!)).join(" · "), value: flow })) });
    if (!choice) return;
    await showMessage(frame, `/enterprise · ${choice.value.name}`, plainText([...(choice.value.description ? [choice.value.description, ""] : []), rulesText(choice.value.rules)].join("\n")));
  }
}

export async function showEnterpriseMenu(opts: EnterpriseMenuOptions): Promise<void> {
  const frame = frameOf(opts), title = "/enterprise";
  let initial = opts.args?.trim().toLowerCase();
  while (!opts.signal.aborted) {
    try {
      const view = enterpriseView(opts.env), { integrations } = new IntegrationStore(opts.env).catalog();
      const section = initial;
      initial = "";
      const choice = section === "rules" || section === "flows" || section === "integrations" ? { value: section } : await selectOption({ ...frame, title,
        hint: view.activeFlow ? tr("Talos lavora con il flusso {flow}", "Talos is working with the {flow} flow", { flow: view.activeFlow }) : tr("Cosa ha deciso l'azienda e quali applicazioni usano Talos", "What the company decided and which applications use Talos"), options: [
          { label: tr("Regole aziendali", "Company rules"), detail: view.problem ? oneLine(view.problem) : view.present ? tr("Attive su questo computer", "Active on this computer") : tr("Nessuna su questo computer", "None on this computer"), value: "rules" as const },
          { label: tr("Flussi aziendali", "Company flows"), detail: tr("{count} nelle regole", "{count} in the rules", { count: view.flows.length }), value: "flows" as const },
          { label: tr("Integrazioni", "Integrations"), detail: tr("{count} collegate", "{count} connected", { count: integrations.length }), value: "integrations" as const },
        ] });
      if (!choice) return;
      if (choice.value === "rules") await showMessage(frame, title, plainText(companyText(view)));
      else if (choice.value === "flows") await showFlows(frame, opts);
      else await showIntegrationsMenu({ ...opts, args: "" });
    } catch (error) {
      return showMessage(frame, title, plainText(errorText(error)));
    }
  }
}
