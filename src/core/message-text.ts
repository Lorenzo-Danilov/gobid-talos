import type { Message } from "./types.js";

export function joinedTextParts(message: Message, separator = "\n"): string {
  return message.content
    .filter((part) => part.type === "text")
    .map((part) => (part as { text: string }).text)
    .join(separator);
}

export function flattenMessage(message: Message, callSeparator: string): string {
  return message.content
    .map((part) => {
      if (part.type === "text") return part.text;
      if (part.type === "tool_call") return part.name + callSeparator + JSON.stringify(part.input);
      if (part.type === "image") return `[immagine ${part.mime}]`;
      if (part.type === "attachment") return `[${part.kind} ${part.mime} ${part.filename??""}]`;
      return part.output;
    })
    .join("\n");
}
