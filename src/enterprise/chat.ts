import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Talos, installedTalos, type TalosEvent } from "../client/client.js";
import { isRecord } from "../core/values.js";
import { EnterpriseError } from "./errors.js";
import { withoutSecrets } from "./hidden-values.js";
import { optionalText, requiredFlag, requiredText, type OperationInput } from "./operation.js";
import { placeOf, projectOf } from "./projects.js";

export type ChatEvent =
  | { readonly type: "chat"; readonly chat: string }
  | { readonly type: "text"; readonly delta: string }
  | { readonly type: "tool"; readonly id: string; readonly name: string; readonly input: unknown }
  | { readonly type: "tool_end"; readonly id: string; readonly failed: boolean }
  | { readonly type: "permission"; readonly id: string; readonly action: string; readonly detail: string }
  | { readonly type: "answered"; readonly id: string; readonly allow: boolean }
  | { readonly type: "done" }
  | { readonly type: "problem"; readonly error: string };
export interface ChatTurn { run(send: (event: ChatEvent) => void, signal: AbortSignal): Promise<void> }

const newChat = (): string => `s-${Date.now().toString(36)}-${randomUUID()}`;

function shown(event: TalosEvent): ChatEvent | undefined {
  if (event.type === "text") return { type: "text", delta: String(event["delta"] ?? "") };
  const call = event["call"], result = event["result"];
  if (event.type === "tool_call" && isRecord(call)) return withoutSecrets({ type: "tool" as const, id: String(call["id"]), name: String(call["name"]), input: call["input"] });
  if (event.type === "tool_result" && isRecord(result)) return { type: "tool_end", id: String(result["callId"]), failed: result["isError"] === true };
  return undefined;
}

export class ChatTurns {
  private readonly open = new Map<string, Map<string, (allow: boolean) => void>>();

  constructor(private readonly env: NodeJS.ProcessEnv, private readonly command: readonly string[] = installedTalos()) {}

  start(input: OperationInput): ChatTurn {
    const text = requiredText(input, "text"), asked = optionalText(input, "chat"), { sessions } = projectOf(input, this.env), { folder } = placeOf(input, this.env);
    if (asked && !existsSync(join(sessions, asked + ".jsonl"))) throw new EnterpriseError(`chat sconosciuta: ${asked}`, "not_found");
    const chat = asked ?? newChat();
    if (this.open.has(chat)) throw new EnterpriseError("questa chat sta gia' rispondendo", "conflict");
    const waiting = new Map<string, (allow: boolean) => void>();
    this.open.set(chat, waiting);
    return { run: (send, signal) => this.run({ chat, text, folder, waiting }, send, signal) };
  }

  answer(input: OperationInput): { readonly id: string; readonly allow: boolean } {
    const id = requiredText(input, "id"), allow = requiredFlag(input, "allow"), settle = this.open.get(requiredText(input, "chat"))?.get(id);
    if (!settle) throw new EnterpriseError("questa richiesta non aspetta piu' una risposta", "not_found");
    settle(allow);
    return { id, allow };
  }

  private async run({ chat, text, folder, waiting }: { readonly chat: string; readonly text: string; readonly folder: string; readonly waiting: Map<string, (allow: boolean) => void> }, send: (event: ChatEvent) => void, signal: AbortSignal): Promise<void> {
    let talos: Talos | undefined;
    const refuse = (): void => { for (const settle of [...waiting.values()]) settle(false); };
    signal.addEventListener("abort", refuse, { once: true });
    try {
      signal.throwIfAborted();
      send({ type: "chat", chat });
      talos = new Talos({ cwd: folder, env: this.env, command: [...this.command, "--session-id", chat], onPermission: (action, detail) => new Promise<boolean>(resolve => {
        if (signal.aborted) { resolve(false); return; }
        const id = randomUUID();
        waiting.set(id, allow => { waiting.delete(id); resolve(allow); send({ type: "answered", id, allow }); });
        send(withoutSecrets({ type: "permission" as const, id, action, detail }));
      }) });
      await talos.ask(text, { signal, onEvent: event => { const found = shown(event); if (found) send(found); } });
      send({ type: "done" });
    } catch (error) {
      if (!signal.aborted) send({ type: "problem", error: error instanceof Error ? error.message : String(error) });
    } finally {
      signal.removeEventListener("abort", refuse);
      refuse();
      try { await talos?.close(); } finally { this.open.delete(chat); }
    }
  }
}
