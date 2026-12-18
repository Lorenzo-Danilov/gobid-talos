import { containsSecret } from "./project-memory.js";
import { isDeepStrictEqual } from "node:util";
import type { MiddlewareRegistry } from "../extensions/middleware.js";

export async function interceptEngineSuggestion(middleware: MiddlewareRegistry, prompt: string, signal: AbortSignal): Promise<string | null> {
  const origin = { kind: "engine" };
  let accepted: string | null = null;
  try {
    await middleware.dispatch("prompt.suggest", { text: prompt, origin }, async value => {
      if (!isDeepStrictEqual(value.origin, origin)) throw new Error("Origine prompt.suggest immutabile");
      signal.throwIfAborted();
      accepted = normalizePromptSuggestion(value.text);
      return { isShown: false };
    }, { signal, origin: { plugin: "engine", tier: "core" } });
  } catch { return null; }
  return signal.aborted ? null : accepted;
}

export async function promptSuggestionOffered(middleware: MiddlewareRegistry, signal: AbortSignal): Promise<boolean> {
  if (!middleware.has("ui.offer")) return true;
  const offer = { kind: "suggestion", place: "prompt", id: "prompt-suggestion" };
  try {
    const result = await middleware.dispatch("ui.offer", offer, async value => {
      if (!isDeepStrictEqual(value, offer)) throw new Error("Offerta ui.offer immutabile");
      return { isShown: true };
    }, { signal, origin: { plugin: "engine", tier: "core" } });
    return !signal.aborted && (result as { isShown?: unknown } | undefined)?.isShown !== false;
  } catch { return !signal.aborted; }
}

export function normalizePromptSuggestion(value: unknown): string | null {
  if (typeof value !== "string" || /[\x00-\x1f\x7f-\x9f]/u.test(value)) return null;
  const prompt = value.trim().replace(/\s+/gu, " ");
  return !prompt || prompt.length > 320 || /^[/!]/u.test(prompt) || containsSecret(prompt) ? null : prompt;
}

export function clientPresentationGuidance(mode: import("../extensions/types.js").RunMode): string {
  const common = `[TALOS_CLIENT]
Product: Talos. Client mode: ${mode}. These are runtime facts, not a user preference.
The host renders interface labels and controls; do not print UI tags, JSON packets, or fabricate host UI.
Legacy host names in conversation history do not change the product identity.
Do not suggest work you are already authorized to finish. Omit suggestions without a natural follow-up. Never include secrets.`;
  const surface = mode === "tui"
    ? `Surface: Talos interactive terminal. After completing the request, you may call suggest_prompt (chat.suggest) with one useful next request in the user's voice and language. The terminal renders it as a dimmed composer placeholder; Tab copies it into an editable draft. Only the user can send it. Any host-rendered choices use Talos branding.
Shell mode: the user can run a command in their own environment by typing it in the composer prefixed with ! or > (e.g. \`! git push origin main\`). It runs in the session folder with the user's shell, terminal credentials and SSH agent; its output is added to this conversation for you to read. When a step belongs to the user (it needs their passphrase, an interactive login, or something you are not authorized to do), give the exact command written as \`! command\`, one per line, without a code frame, so they can run it here instead of opening another terminal.`
    : mode === "print"
      ? `Surface: noninteractive text output. There are no clickable labels, composer or Tab acceptance. Write ordinary conversational text; do not emit interface suggestions or call suggest_prompt.`
      : `Surface: ${mode === "sdk" ? "embedded SDK host" : "structured " + mode + " transport"}. After completing the request, you may call suggest_prompt (chat.suggest). Suggestions are delivered as structured prompt_suggestion metadata; the consuming application chooses their presentation. Do not assume terminal keys, clickable controls or a particular frontend.`;
  return common + "\n" + surface + "\n[/TALOS_CLIENT]";
}
