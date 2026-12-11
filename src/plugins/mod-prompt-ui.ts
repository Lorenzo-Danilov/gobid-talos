import { isDeepStrictEqual } from "node:util";
import type { ExtensionContext } from "../extensions/types.js";
import type { ToolContext } from "../core/types.js";

type Data = Record<string, unknown>;
export function modPromptUi(plugin: string, ctx: ExtensionContext, current: () => ToolContext | undefined, signal: AbortSignal,
  invoke: (event: string, input: Data, core: (input: Data) => Promise<unknown>) => Promise<unknown>, canRead: () => boolean = () => false) {
  const sessionId = current()?.sessionId;
  const box = () => {
    signal.throwIfAborted();
    const currentId = current()?.sessionId, candidate = ctx.promptBox;
    return sessionId && currentId === sessionId && candidate?.sessionId() === sessionId ? candidate : undefined;
  };
  const empty = () => ({ text: "", cursor: 0 });
  const read = () => { try { return canRead() ? box()?.read() ?? empty() : empty(); } catch { return empty(); } };
  const readAfterFill = async () => {
    if (!canRead()) return empty();
    try {
      const value = await invoke("prompt.read", {}, async () => read()) as Data;
      if (!box() || value?.deny !== undefined || value?.drop !== undefined || typeof value?.text !== "string"
        || !Number.isInteger(value.cursor) || Number(value.cursor) < 0 || Number(value.cursor) > value.text.length) return empty();
      return { text: value.text, cursor: Number(value.cursor) };
    } catch { return empty(); }
  };
  const text = (input: Data) => {
    if (typeof input.text !== "string" || input.text.length > 256000 || /[\x00-\x08\x0b-\x1f\x7f]/.test(input.text)) throw new Error("Testo del prompt non valido");
    return input.text;
  };
  return {
    read,
    fill: async (input: Data) => {
      if (Object.keys(input).some(key => !["text", "mode"].includes(key))) throw new Error("Opzione prompt.fill non supportata");
      const origin = { kind: "plugin", name: plugin }, mode = input.mode ?? "replace";
      text(input);
      const result = await invoke("prompt.fill", { text: input.text, mode, origin }, async value => {
        if (!isDeepStrictEqual(value.origin, origin)) throw new Error("Origine prompt.fill immutabile");
        const nextMode = value.mode ?? mode;
        if (!["replace", "append", "insert"].includes(String(nextMode))) throw new Error("Modalità prompt.fill non valida");
        const filled = box()?.fill(text(value), nextMode as "replace" | "append" | "insert", { kind: "plugin", name: plugin });
        return { isFilled: filled?.isFilled ?? false, ...await readAfterFill() };
      }) as Data;
      return canRead() ? result : { isFilled: result?.isFilled === true, ...empty() };
    },
    suggest: async (input: Data) => {
      if (Object.keys(input).some(key => key !== "text")) throw new Error("Opzione prompt.suggest non supportata");
      text(input); const origin = { kind: "plugin", name: plugin };
      return invoke("prompt.suggest", { text: input.text, origin }, async value => {
        if (!isDeepStrictEqual(value.origin, origin)) throw new Error("Origine prompt.suggest immutabile");
        return box()?.suggest(text(value)) ?? { isShown: false };
      });
    },
  };
}
