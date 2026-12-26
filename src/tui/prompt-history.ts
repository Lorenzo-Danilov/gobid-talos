import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { listSessions, sessionFilePath } from "../core/session.js";
import { hiddenConversationMessage } from "../core/message-visibility.js";
import type { Message } from "../core/types.js";
import { tr } from "./i18n.js";
import { showMessage, type MenuFrame } from "./menu-dialogs.js";
import { peerMessageFromText } from "./peer-message-card.js";
import type { InputControl } from "./repl.js";
import { IMAGE_REF } from "./attachment-refs.js";
import { selectOption, selectorClosed } from "./selector.js";
import { visibleUserText } from "./session-replay.js";
import { oneLine, plainText } from "./terminal-text.js";

const MAX_SESSIONS = 60;
const MAX_PROMPTS = 1000;
const MAX_LINE = 1_000_000;
const IMAGE_SOURCE = /^\[Image:\s*source:\s*[^\r\n]+\][ \t]*$/gmi;
const IMAGE_MARK = new RegExp(`${IMAGE_REF}(?:[ \\t]*\\(file: [^)\\r\\n]*\\))?[ \\t]*`, "gi");
const searching = new WeakSet<object>();
const UNSAFE = /[\x00-\x08\x0b-\x1f\x7f]/g;

export interface PastPrompt { readonly text: string; readonly at: number }

export function writtenPrompt(message: Message): string {
  if (message.role !== "user" || message.isMeta || message.origin && message.origin.kind !== "composer" || hiddenConversationMessage(message)) return "";
  if (message.content.some(part => part.type === "tool_result")) return "";
  const written = message.content.flatMap(part => part.type === "text" ? [part.text] : []).join("\n\n");
  const raw = message.content.some(part => part.type === "image") ? written.replace(IMAGE_SOURCE, "").replace(IMAGE_MARK, "") : written;
  if (peerMessageFromText(raw)) return "";
  const text = visibleUserText(raw);
  return (raw.includes("<bash-input>") ? text.split("\n")[0]! : text).replace(/\r\n?/g, "\n").replace(UNSAFE, "").trim();
}

async function promptsOf(file: string, signal?: AbortSignal): Promise<PastPrompt[]> {
  const found: PastPrompt[] = [], stream = createReadStream(file, { encoding: "utf8" });
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      if (signal?.aborted) break;
      if (line.length > MAX_LINE || !line.includes('"role":"user"')) continue;
      try {
        const node = JSON.parse(line) as { message?: Message; ts?: number };
        const text = Array.isArray(node.message?.content) ? writtenPrompt(node.message) : "";
        if (text) found.push({ text, at: typeof node.ts === "number" ? node.ts : 0 });
      } catch { }
    }
  } catch { } finally { stream.destroy(); }
  return found;
}

export async function pastPrompts(sessionDir: string, signal?: AbortSignal): Promise<readonly PastPrompt[]> {
  const newest = new Map<string, PastPrompt>();
  for (const session of listSessions(sessionDir).slice(0, MAX_SESSIONS)) {
    if (signal?.aborted || newest.size >= MAX_PROMPTS) break;
    for (const prompt of await promptsOf(sessionFilePath(sessionDir, session.id), signal))
      if ((newest.get(prompt.text)?.at ?? -1) < prompt.at) newest.set(prompt.text, prompt);
  }
  return [...newest.values()].sort((left, right) => right.at - left.at).slice(0, MAX_PROMPTS);
}

export async function showPromptHistory(ctl: Pick<InputControl, "composerText" | "replaceComposer" | "screenKey">, frame: MenuFrame, sessionDir: string, initial = "", choose: typeof selectOption = selectOption): Promise<void> {
  const title = tr("Messaggi già scritti", "Messages you wrote before");
  const wanted = initial.trim().toLowerCase(), screen = ctl.screenKey ?? ctl;
  if (searching.has(screen)) return;
  searching.add(screen);
  const prompts = await pastPrompts(sessionDir, frame.signal).then(found => found.filter(prompt => prompt.text.toLowerCase().includes(wanted))).finally(() => { searching.delete(screen); });
  if (frame.signal?.aborted) return;
  if (!prompts.length) return showMessage(frame, title, tr("Nessun messaggio trovato in questo progetto.", "No messages found in this project."), choose);
  const chosen = await choose<unknown>({ ...frame, title, commandList: true, wide: true, fullHeight: true, striped: true, filterable: true,
    hint: tr("{count} messaggi, dal più recente · Invio lo mette nel campo senza inviarlo · Esc chiude", "{count} messages, newest first · Enter puts it in the field without sending · Esc closes", { count: prompts.length }),
    searchPlaceholder: tr("Una parola o una frase", "A word or a sentence"),
    options: prompts.map((prompt, index) => ({ key: String(index), label: oneLine(plainText(prompt.text)).slice(0, 400), detail: prompt.at ? new Date(prompt.at).toLocaleString() : "", value: index })) });
  if (typeof chosen?.value !== "number") return;
  await selectorClosed();
  if (!ctl.replaceComposer?.(prompts[chosen.value]!.text))
    await showMessage(frame, title, tr("Non posso scrivere nel campo del messaggio adesso.", "The message field cannot be changed right now."), choose);
}
