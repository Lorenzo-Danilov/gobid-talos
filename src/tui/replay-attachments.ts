import type {Message} from "../core/types.js";
import {IMAGE_REF} from "./attachment-refs.js";
import {oneLine} from "./terminal-text.js";
import {tr} from "./i18n.js";

export function replayImagePrompt(message: Message): string | undefined {
  const images = message.content.filter(part => part.type === "image");
  if (!images.length) return undefined;
  const hints: string[] = [];
  const text = message.content.filter(part => part.type === "text").map(part => part.text)
    .join("\n\n").replace(/^\[Image:\s*source:\s*([^\r\n]+)\][ \t]*$/gmi, (_line, source: string) => {
      hints.push(source.trim()); return "";
    }).replace(new RegExp(`(${IMAGE_REF}) \\(file: [^)\\r\\n]*\\)`, "gi"), "$1").trim();
  const references = [...new Set([...text.matchAll(new RegExp(IMAGE_REF, "gi"))].map(match => Number(match[1])))];
  const badges = images.map((image, index) => {
    const sourceRef = image.source?.match(new RegExp(`^${IMAGE_REF}$`, "i"));
    const number = sourceRef ? Number(sourceRef[1]) : references[index] ?? index + 1;
    if (references.includes(number)) return undefined;
    const source = sourceRef ? undefined : image.source || hints[index];
    const filename = source && !/^(?:data:|https?:)/i.test(source)
      ? oneLine(source.split(/[\\/]/).at(-1) ?? "").slice(0, 80) : "";
    return `[Image #${number}] · ${tr("allegata", "attached")}${filename ? ` · ${filename}` : ""}`;
  });
  return [text, badges.filter(Boolean).join("\n")].filter(Boolean).join("\n\n");
}
