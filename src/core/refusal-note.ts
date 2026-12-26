import type { ToolResultPart } from "./types.js";

const MAX_NOTE = 4000;
const META = "talosUserRefusal";

export function cleanRefusalNote(text: string): string {
  return text.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").trim().slice(0, MAX_NOTE);
}

export function withRefusalNote(result: ToolResultPart, note: string): ToolResultPart {
  if (!note) return result;
  const line = "L'utente ha rifiutato l'azione e ha scritto cosa fare invece: " + note, meta = { ...result._meta, [META]: note };
  if (result.output.includes(line)) return { ...result, _meta: meta };
  return { ...result, output: result.output + "\n" + line, content: [...(result.content ?? [{ type: "text", text: result.output }]), { type: "text", text: line }], _meta: meta };
}

export function refusalNoteOf(result: ToolResultPart): string {
  const note = result._meta?.[META];
  return typeof note === "string" ? note : "";
}
