import type { Harness } from "../core/bootstrap.js";
import { visiblePromptText } from "../core/prompt-origin.js";
import { goToPoint } from "./branch-choice.js";
import { chatPoint, type ChatPoint } from "./chat-tree.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { TreeScreen } from "./tree-screen.js";

export interface ChatMove { readonly prompt?: string }

const MAX_PROMPT = 200_000;
const EXPANDED_FILES = /\n\n<file path="[\s\S]*$/;

export async function showChatTree(harness: Harness, opts: PluginPanelOptions): Promise<ChatMove | undefined> {
  const { ctl, theme, signal } = opts, { session } = harness, nodes = session.tree();
  const choice = await new Promise<ChatPoint | null>(resolve => {
    const screen = new TreeScreen({ points: nodes.map(chatPoint), head: session.head, theme: () => theme, label: id => session.label(id), setLabel: (id, text) => session.setLabel(id, text),
      done: point => { signal.removeEventListener("abort", abort); resolve(point); } });
    const abort = (): void => ctl.dismissScreen!(screen);
    signal.addEventListener("abort", abort, { once: true });
    ctl.showScreen!(screen);
  });
  if (!choice || signal.aborted) return undefined;
  await new Promise(resolve => setImmediate(resolve));
  const request = choice.kind === "request", target = request ? choice.parentId : choice.id;
  if (target === session.head && !request) return undefined;
  if (!await goToPoint(harness, target, opts)) return undefined;
  if (!request) return {};
  const text = visiblePromptText(nodes.find(node => node.id === choice.id)!.message).replace(EXPANDED_FILES, "");
  return { prompt: text.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").slice(0, MAX_PROMPT) };
}
