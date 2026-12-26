import { tr } from "./i18n.js";
import { relative } from "node:path";
import { RewindStore } from "../core/rewind.js";
import type { Harness } from "../core/bootstrap.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { selectOption } from "./selector.js";
import { canSummarize, moveTo } from "./branch-choice.js";

export async function showRewindMenu(harness: Harness, opts: PluginPanelOptions): Promise<boolean> {
  const store = new RewindStore(harness.config.cwd, harness.config.sessionDir, harness.session.id, harness.fsRoots);
  const branch = new Set(harness.session.nodeChain().map(node => node.id));
  const items = store.list().filter(item => item.endHead === undefined ? item.head === null || branch.has(item.head) : item.endHead !== null && branch.has(item.endHead));
  const common = { ...opts, commandList: true, wide: true, fullHeight: true };
  const show = async (lines: readonly string[]) => { await selectOption({ ...common, title: "/rewind", hint: tr("Esc torna alla chat", "Esc back to the chat"),
    options: lines.map(line => ({ label: line, detail: "", value: "close" })) }); };
  if (!items.length) { await show([tr("In questa chat non c'è ancora un punto a cui tornare.", "This chat has no point to go back to yet.")]); return false; }
  const selected = await selectOption({ ...common, title: "/rewind", hint: tr("Torna a com'era prima di una richiesta · le modifiche fatte da altri non si toccano", "Go back to before a request · changes made by others are not touched"),
    options: [...items].reverse().map(item => ({ label: item.prompt || tr("Richiesta con allegati", "Request with attachments"), detail: `${new Date(item.at).toLocaleString()} · ${Object.keys(item.files).length} file`, value: item.id })) });
  if (!selected) return false;
  const checkpoint = items.find(item => item.id === selected.value)!;
  const files = store.plan(checkpoint.id).map(entry => relative(harness.config.cwd, entry.file.path));
  const summarizable = canSummarize(harness, checkpoint.head);
  const action = await selectOption({ ...common, title: "/rewind · " + tr("Cosa ripristinare", "What to restore"), hint: files.length ? files.join(" · ") : tr("Nessun file modificato", "No files changed"),
    options: [
      { label: tr("File e conversazione", "Files and conversation"), detail: tr("I file tornano com'erano e la chat riparte da prima della richiesta", "Files go back and the chat restarts from before the request"), value: "both" },
      { label: tr("Solo i file", "Files only"), detail: tr("I file tornano com'erano, la chat resta", "Files go back, the chat stays"), value: "code" },
      { label: tr("Solo la conversazione", "Conversation only"), detail: tr("La chat riparte da prima della richiesta, i file restano", "The chat restarts from before the request, files stay"), value: "chat" },
      ...(summarizable ? [{ label: tr("Riassumi da qui", "Summarize from here"), detail: tr("Da questa richiesta in poi resta un riassunto, i file restano", "From this request on only a summary stays, files stay"), value: "summary" }] : []),
    ] });
  if (!action) return false;
  const approved = await selectOption({ ...common, title: tr("/rewind · confermi?", "/rewind · confirm?"), hint: `${checkpoint.prompt}\n${files.join("\n")}`,
    options: [{ label: tr("Torna indietro", "Go back"), detail: action.label, value: "go" },
      ...(summarizable && action.value === "both" ? [{ label: tr("Torna indietro e porta un riassunto", "Go back and bring a summary"), detail: tr("Il modello riassume la parte lasciata e lo aggiunge alla chat", "The model summarizes the part you leave and adds it to the chat"), value: "summary" }] : []),
      { label: tr("Annulla", "Cancel"), detail: tr("Lascia tutto com'è", "Leave everything as it is"), value: "" }] });
  if (!approved?.value || opts.signal.aborted) return false;
  const chat = action.value !== "code";
  if (chat && checkpoint.head !== null && !harness.session.tree().some(node => node.id === checkpoint.head)) throw new Error(tr("Questo punto della chat non è più disponibile", "This point in the chat is no longer available"));
  const restoreFiles = action.value === "both" || action.value === "code";
  const leave = () => store.leave(checkpoint.id, { head: harness.session.head, label: checkpoint.prompt, files: restoreFiles, chat });
  if (chat) await moveTo(harness, checkpoint.head, { summarize: action.value === "summary" || approved.value === "summary", filesRestored: restoreFiles, beforeMove: leave }, opts);
  else leave();
  await show([tr("Fatto, sei tornato indietro: {p0}", "Done, you are back: {p0}", { p0: action.label }), tr("/redo annulla, finché non mandi un'altra richiesta", "/redo undoes this, until you send another request"), ...files]);
  return true;
}

export async function redoRewind(harness: Harness, opts: PluginPanelOptions): Promise<string | null> {
  const store = new RewindStore(harness.config.cwd, harness.config.sessionDir, harness.session.id, harness.fsRoots), state = store.abandoned();
  if (!state) return tr("Niente da ripetere: /redo annulla l'ultimo /rewind, finché non mandi un'altra richiesta.", "Nothing to redo: /redo undoes the last /rewind, until you send another request.");
  const files = state.files.map(file => relative(harness.config.cwd, file.path));
  const approved = await selectOption({ ...opts, commandList: true, wide: true, fullHeight: true, title: tr("/redo · confermi?", "/redo · confirm?"), hint: [state.label, ...files].filter(Boolean).join("\n"),
    options: [
      { label: tr("Riporta tutto com'era prima di /rewind", "Bring back everything as it was before /rewind"), detail: state.restoresChat ? files.length ? tr("File e conversazione", "Files and conversation") : tr("Solo la conversazione", "Conversation only") : tr("Solo i file", "Files only"), value: true },
      { label: tr("Annulla", "Cancel"), detail: tr("Lascia tutto com'è", "Leave everything as it is"), value: false },
    ] });
  if (!approved?.value || opts.signal.aborted) return null;
  store.redo();
  if (state.restoresChat) harness.session.checkout(state.head);
  return tr("Fatto: sei di nuovo al punto lasciato con /rewind.", "Done: you are back where you left with /rewind.");
}
