import { pendingText } from "../core/user-inbox.js";
import { unmarkPasted } from "../core/pasted-text.js";
import { findImageRefs, type ImageRegistry } from "./image-attachments.js";
import type { QueuedPrompt } from "./prompt-queue.js";
import { IMAGE_REF } from "./attachment-refs.js";
import { tr } from "./i18n.js";

export function restoreQueuedInput(entry: QueuedPrompt, images: ImageRegistry): QueuedPrompt {
  const oldRefs = findImageRefs(entry.text);
  const replacements = new Map<number, string>();
  const extra: string[] = [];
  const restoredImages = entry.parts.filter(part => part.type === "image").map((part, index) => {
    const restored = images.addData(Buffer.from(part.data, "base64"), part.mime, tr("ripresa dalla coda", "restored from the queue"));
    if (oldRefs[index] !== undefined) replacements.set(oldRefs[index]!, restored.ref);
    else extra.push(restored.ref);
    return { ...part, source: restored.ref };
  });
  const text = [unmarkPasted(pendingText(entry)).replace(new RegExp(IMAGE_REF, "gi"), (ref, id: string) => replacements.get(Number(id)) ?? ref), ...extra].join(" ");
  return { ...entry, text, parts: [{ type: "text", text }, ...restoredImages] };
}
