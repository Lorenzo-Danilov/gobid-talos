import type { Message } from "./types.js";


export interface AnchoredNote {
  readonly index: number;
  readonly text: string;
  readonly mark: string;
}

const anchorable = (message: Message | undefined): boolean => message?.role === "user" || message?.role === "tool";

function fingerprint(message: Message | undefined): string {
  if (!message) return "";
  const parts = message.content.map((part) => part.type === "text" ? `t:${part.text.length}:${part.text.slice(0, 80)}`
    : part.type === "tool_result" ? `r:${part.callId}` : part.type === "tool_call" ? `c:${part.id}` : part.type);
  return `${message.role}|${message.content.length}|${parts.join("|")}`;
}

export class TurnContextAnchors {
  private notes: AnchoredNote[] = [];
  private sent: readonly string[] = [];
  private length = 0;

  reset(): void {
    this.notes = [];
    this.sent = [];
    this.length = 0;
  }

  place(messages: readonly Message[], blocks: readonly string[]): readonly Message[] | null {
    const last = messages.length - 1;
    const wanted = blocks.filter(Boolean);
    if (messages.length < this.length || this.notes.some((note) => fingerprint(messages[note.index]) !== note.mark)) this.reset();
    if (!this.notes.length) {
      if (!wanted.length) { this.length = messages.length; return messages; }
      if (!anchorable(messages[last])) return null;
      this.notes = [{ index: last, mark: fingerprint(messages[last]),
        text: `[TALOS_TURN_CONTEXT]\n${wanted.join("\n\n")}\n[/TALOS_TURN_CONTEXT]` }];
      this.sent = wanted;
    } else {
      const fresh = wanted.filter((block) => !this.sent.includes(block));
      if (fresh.length) {
        if (!anchorable(messages[last])) return null;
        this.notes.push({ index: last, mark: fingerprint(messages[last]),
          text: "[TALOS_CONTEXT_UPDATE]\nQuesti blocchi sostituiscono quelli con lo stesso nome nelle note di contesto precedenti.\n\n"
            + `${fresh.join("\n\n")}\n[/TALOS_CONTEXT_UPDATE]` });
      }
      this.sent = wanted;
    }
    this.length = messages.length;
    return messages.map((message, index) => {
      const extra = this.notes.filter((note) => note.index === index);
      return extra.length ? { ...message, content: [...message.content, ...extra.map((note) => ({ type: "text" as const, text: note.text }))] } : message;
    });
  }
}

const bySession = new WeakMap<object, TurnContextAnchors>();
export function turnContextAnchorsFor(session: object): TurnContextAnchors {
  let anchors = bySession.get(session);
  if (!anchors) { anchors = new TurnContextAnchors(); bySession.set(session, anchors); }
  return anchors;
}

export function anchoredTurnContext(providerId: string, env: NodeJS.ProcessEnv): boolean {
  if (/^(0|off|false)$/i.test(env["TALOS_TURN_CONTEXT_ANCHORED"] ?? "")) return false;
  return providerId === "anthropic" || providerId === "claude-code";
}
