import type { Harness } from "../core/bootstrap.js";
import { approvedText, approveText, downloadText, remoteAddress, remoteSources, remoteTextsToReview, saveRemoteSource, type ApprovedText, type DownloadedText, type RemoteSource, type RemoteTextKind } from "../core/remote-texts.js";
import { changedLines } from "../tools/project-instructions.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { notifyStatus } from "./command-feedback.js";
import { tr } from "./i18n.js";
import { selectOption } from "./selector.js";

const TITLE = "/instructions";
const kindName = (kind: RemoteTextKind): string => kind === "skill" ? tr("Skill", "Skill") : tr("Istruzioni", "Instructions");

export function remoteTextReview(found: DownloadedText, before: ApprovedText | undefined): string {
  return [
    tr("Indirizzo: {url}", "Address: {url}", { url: found.url }), tr("Impronta: {digest}", "Fingerprint: {digest}", { digest: found.digest }),
    ...(before ? [tr("Impronta approvata prima: {digest}", "Fingerprint approved before: {digest}", { digest: before.digest }), "", tr("Righe cambiate", "Changed lines"), changedLines(before.text, found.text)] : ["", found.text]),
  ].join("\n");
}

export async function showRemoteTextsMenu(harness: Pick<Harness, "env" | "reloadSkills">, opts: PluginPanelOptions): Promise<void> {
  const { env } = harness, common = { ...opts, commandList: true, fullHeight: true, wide: true, striped: true, accentRows: true, title: TITLE };
  const say = async (label: string, detail: string): Promise<void> => { await selectOption({ ...common, messageView: true, options: [{ label, detail, value: true }] }); };
  const review = async (source: RemoteSource): Promise<boolean> => {
    const found = await downloadText(env, source, { signal: opts.signal }), before = approvedText(env, source);
    if (before?.digest === found.digest) { await say(kindName(source.kind), tr("Il testo è quello già approvato", "The text is the one already approved")); return true; }
    await say(kindName(source.kind), [remoteTextReview(found, before).trimEnd(), "", tr("Chiudi questa pagina per decidere se approvarlo", "Close this page to decide whether to approve it")].join("\n"));
    const answer = await selectOption({ ...common, hint: `${found.url}\n${found.digest}`, options: [
      { label: tr("Annulla", "Cancel"), detail: before ? tr("Resta il testo approvato prima", "The text approved before stays") : tr("Talos non lo usa", "Talos does not use it"), value: false },
      { label: tr("Approva questo testo", "Approve this text"), detail: tr("Se cambia, Talos te lo chiede di nuovo. Vale dalla prossima richiesta", "If it changes, Talos asks again. Applies from the next request"), value: true },
    ] });
    if (!answer?.value) return false;
    approveText(env, source, found); harness.reloadSkills();
    notifyStatus(opts.ctl, tr("Testo approvato", "Text approved"));
    return true;
  };
  const add = async (kind: RemoteTextKind): Promise<void> => {
    const typed = await opts.ctl.promptInput(tr("Indirizzo https del testo", "https address of the text"), { panelTitle: TITLE, placeholder: "https://", maxLength: 2_000, signal: opts.signal });
    if (!typed?.trim()) return;
    const url = remoteAddress(typed);
    if (!url) { await say(tr("Non riuscito", "It did not work"), tr("Serve un indirizzo https", "An https address is needed")); return; }
    if (await review({ url, kind, managed: false })) saveRemoteSource(env, kind, url, true);
  };
  const manage = async (source: RemoteSource): Promise<void> => {
    const chosen = await selectOption({ ...common, hint: source.url, options: [
      { label: tr("Controlla ora", "Check now"), detail: tr("Scarica il testo e ti mostra cosa è cambiato", "Downloads the text and shows what changed"), value: "check" },
      ...(source.managed ? approvedText(env, source) ? [{ label: tr("Non usarlo più", "Stop using it"), detail: tr("Toglie la tua approvazione", "Removes your approval"), value: "forget" }] : []
        : [{ label: tr("Togli", "Remove"), detail: tr("Talos dimentica indirizzo e testo", "Talos forgets the address and the text"), value: "remove" }]),
    ] });
    if (chosen?.value === "check") { await review(source); return; }
    if (!chosen) return;
    approveText(env, source, undefined);
    if (chosen.value === "remove") saveRemoteSource(env, source.kind, source.url, false);
    harness.reloadSkills();
  };
  while (!opts.signal.aborted) {
    const chosen = await selectOption<RemoteSource | RemoteTextKind>({ ...common, hint: tr("Testi da indirizzi web che Talos segue solo dopo che li hai letti e approvati", "Texts from web addresses that Talos follows only after you read and approve them"), options: [
      ...remoteSources(env).map(source => ({ label: source.url, detail: [kindName(source.kind), source.managed ? tr("Scelto dall'azienda", "Chosen by your company") : "", approvedText(env, source) ? tr("Approvato", "Approved") : tr("Da approvare", "To approve")].filter(Boolean).join(" · "), value: source })),
      { label: tr("Aggiungi istruzioni", "Add instructions"), detail: tr("Un file di testo o Markdown valido per tutti i progetti", "A text or Markdown file for every project"), value: "instructions" },
      { label: tr("Aggiungi una skill", "Add a skill"), detail: tr("Un file SKILL.md con name e description", "A SKILL.md file with name and description"), value: "skill" },
    ] });
    if (!chosen) return;
    try { await (typeof chosen.value === "string" ? add(chosen.value) : manage(chosen.value)); }
    catch (error) { await say(tr("Non riuscito", "It did not work"), (error as Error).message); }
  }
}

export async function announceRemoteTexts(env: NodeJS.ProcessEnv, signal: AbortSignal, show: (text: string) => void): Promise<void> {
  const waiting = await remoteTextsToReview(env, { signal });
  if (waiting && !signal.aborted) show(tr("Istruzioni da indirizzi web nuove o cambiate: leggile in /instructions", "New or changed instructions from web addresses: read them in /instructions"));
}
