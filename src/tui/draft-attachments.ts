import { existsSync } from "node:fs";
import { IMAGE_REF } from "./attachment-refs.js";
import type { ImageRegistry } from "./image-attachments.js";
import { tr } from "./i18n.js";
import type { PasteRegistry } from "./paste-collapse.js";

export interface PortableDraft { readonly text: string; readonly images: Readonly<Record<string, string>> }

export function portableDraft(text: string, images: Pick<ImageRegistry, "get">, pastes: Pick<PasteRegistry, "expand">): PortableDraft {
  const paths = [...text.matchAll(new RegExp(IMAGE_REF, "gi"))].flatMap(match => {
    const path = images.get(Number(match[1]))?.path;
    return path ? [[match[1]!, path] as const] : [];
  });
  return { text: pastes.expand(text), images: Object.fromEntries(paths) };
}

export function restoredDraft(draft: PortableDraft, images: Pick<ImageRegistry, "addFile">): string {
  const refs = new Map(Object.entries(draft.images).filter(([, path]) => existsSync(path)).map(([index, path]) => [index, images.addFile(path).ref]));
  return draft.text.replace(new RegExp(IMAGE_REF, "gi"), (_ref, index: string) => refs.get(index) ?? tr("(immagine non più disponibile)", "(image no longer available)"));
}
