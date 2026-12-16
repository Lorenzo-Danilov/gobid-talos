import type { AttachmentPart, Message } from "../core/types.js";

export function retireStaleAttachments(messages: readonly Message[], unsupported: (part: AttachmentPart) => boolean, keepLatest = true): Message[] {
  let current = -1;
  for (let index = messages.length - 1; keepLatest && index >= 0; index -= 1) {
    if (messages[index]!.role === "user") {
      current = index;
      break;
    }
  }
  return messages.map((message, index) => {
    if (index === current || message.role !== "user" || !message.content.some((part) => part.type === "attachment" && unsupported(part))) return message;
    return {
      ...message,
      content: message.content.map((part) => part.type === "attachment" && unsupported(part)
        ? { type: "text" as const, text: `[Allegato ${part.kind} ${part.filename ?? part.mime} non inviato: il modello attuale non lo supporta]` }
        : part),
    };
  });
}
