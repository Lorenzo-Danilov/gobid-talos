import type { PortableDraft } from "./draft-attachments.js";
import { withKeys } from "./key-bindings.js";
import { DraftStash, MAX_DRAFT_CHARS, MAX_DRAFTS, type Draft } from "./draft-stash.js";
import { tr } from "./i18n.js";
import { showMessage, type MenuFrame } from "./menu-dialogs.js";
import type { InputControl } from "./repl.js";
import { selectOption, selectorClosed } from "./selector.js";
import { oneLine, plainText } from "./terminal-text.js";

export interface DraftHost {
  readonly ctl: Pick<InputControl, "composerText" | "replaceComposer" | "setRoomStatus">;
  readonly stash: DraftStash;
  readonly portable: (text: string) => PortableDraft;
  readonly restored: (draft: PortableDraft) => string;
  readonly frame: MenuFrame;
  readonly choose?: typeof selectOption;
}

const DELETE = "delete";
const draftParts = ({ text, images }: PortableDraft) => [text, images] as const;

function putAside(host: DraftHost, text: string): void {
  let saved: Draft | undefined;
  try { saved = host.stash.save(...draftParts(host.portable(text))); } catch { saved = undefined; }
  if (!saved) {
    host.ctl.setRoomStatus?.(tr("Bozza non salvata: al massimo {count} bozze da {size} caratteri", "Draft not saved: at most {count} drafts of {size} characters", { count: MAX_DRAFTS, size: MAX_DRAFT_CHARS }), "failed");
    return;
  }
  host.ctl.replaceComposer?.("");
  host.ctl.setRoomStatus?.(withKeys(tr("Bozza messa da parte · Ctrl+S nel campo vuoto per riprenderla", "Draft put aside · Ctrl+S in the empty field to get it back")), "done", 5000);
}

export async function stashDraft(host: DraftHost): Promise<void> {
  const text = host.ctl.composerText?.();
  if (text === undefined) return;
  if (text.trim()) putAside(host, text);
  else await showDrafts(host);
}

export async function showDrafts(host: DraftHost, deleting = false): Promise<void> {
  const choose = host.choose ?? selectOption, title = deleting ? tr("Elimina una bozza", "Delete a draft") : tr("Bozze messe da parte", "Drafts put aside"), drafts = host.stash.list();
  if (!drafts.length) return deleting ? undefined : showMessage(host.frame, title, withKeys(tr("Nessuna bozza. Scrivi un messaggio e premi Ctrl+S per metterlo da parte.", "No drafts. Write a message and press Ctrl+S to put it aside.")), choose);
  const chosen = await choose<unknown>({ ...host.frame, title, commandList: true, wide: true, fullHeight: true, striped: true, filterable: true,
    hint: deleting ? tr("Invio elimina la bozza · Esc torna indietro", "Enter deletes the draft · Esc goes back") : tr("Invio la riporta nel campo senza inviarla · Esc chiude", "Enter puts it back in the field without sending · Esc closes"),
    searchPlaceholder: tr("Una parola o una frase", "A word or a sentence"),
    options: [...drafts.map(draft => ({ key: draft.id, label: oneLine(plainText(draft.text)).slice(0, 400), detail: new Date(draft.at).toLocaleString(), value: draft.id })),
      ...(deleting ? [] : [{ key: DELETE, label: tr("Elimina una bozza…", "Delete a draft…"), detail: "", value: DELETE }])] });
  if (chosen?.value === DELETE) { await showDrafts(host, true); return showDrafts(host); }
  const draft = drafts.find(item => item.id === chosen?.value);
  if (!draft) return;
  if (deleting) { host.stash.remove(draft.id); return showDrafts(host, true); }
  await selectorClosed();
  if (!host.ctl.replaceComposer?.(host.restored(draft))) return showMessage(host.frame, title, tr("Non posso scrivere nel campo del messaggio adesso.", "The message field cannot be changed right now."), choose);
  host.stash.remove(draft.id);
}
