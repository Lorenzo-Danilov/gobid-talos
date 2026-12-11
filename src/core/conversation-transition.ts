import type { Harness } from "./bootstrap.js";
import { existsSync } from "node:fs";
import { Session, sessionFilePath } from "./session.js";
import { gateConversationLoad } from "./mod-native-events.js";

export async function changeConversation(harness: Harness, target: { id: string } | { fresh: true; name?: string }, signal: AbortSignal): Promise<Session> {
  if (["session.start", "session.end"].some(event => harness.tools.middleware.isDispatching(event)))
    throw new Error("Cambio conversazione non consentito da un hook lifecycle attivo");
  const change = async () => {
    signal.throwIfAborted();
    if ("id" in target) {
      if (target.id === harness.session.id) return harness.session;
      if (!existsSync(sessionFilePath(harness.config.sessionDir, target.id))) throw new Error("Sessione non trovata");
      Session.load(harness.config.sessionDir, target.id);
    }
    const skip = await gateConversationLoad(harness.tools.middleware, "id" in target ? { id: target.id } : {}, signal);
    if (skip !== undefined) throw new Error("Cambio conversazione annullato da una mod: " + skip);
    await harness.host.emit("session_shutdown", { reason: "id" in target ? "resume" : "clear" });
    const session = "id" in target ? harness.loadSession(target.id) : harness.newSession();
    if ("fresh" in target && target.name !== undefined) session.setName(target.name);
    await harness.host.emit("session_start", { reason: "id" in target ? "resume" : "new" });
    return session;
  };
  return harness.execution ? harness.execution.run(change, signal) : change();
}
