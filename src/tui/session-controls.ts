import type { UserInbox } from "../core/user-inbox.js";
import type { ContentPart } from "../core/types.js";
import { kingdomLive } from "../gobidgroup/kingdom-live.js";
import type { AgentSession } from "./agent-sessions.js";
import type { TuiTheme } from "./branding.js";
import { compactContextTokens } from "./context-bar.js";
import { buildUsageFooter } from "./usage-footer.js";
import { tr } from "./i18n.js";
import { fitLine } from "./terminal-text.js";
import { ContextMeter } from "./context-meter.js";

export interface ChatControls {
  send(id: string, input: string | readonly ContentPart[]): { ok: boolean; error?: string };
  stop(id: string): { ok: boolean; error?: string };
  close(id: string): boolean;
}

let chatControls: ChatControls | undefined;

export function bindChatControls(controls: ChatControls | undefined): void {
  chatControls = controls;
}

const meters = new WeakMap<object, { meter: ContextMeter; observed?: AgentSession["context"] }>();

export function workerFooter(session: AgentSession, width: number, theme: TuiTheme,
  usage: Parameters<typeof buildUsageFooter>[2] = { limits: new Map(), incomplete: false, missing: 0, unsaved: false },
  providerId: (model: string) => string = model => model.split("/")[0] ?? ""): readonly string[] {
  const source = kingdomLive.contextSource(session.kingdomId ?? "", session.actor);
  let reading;
  if (source) {
    let entry = meters.get(source.session);
    if (!entry) { entry = { meter: new ContextMeter() }; meters.set(source.session, entry); }
    const input = { ...source, env: source.env ?? process.env };
    if (session.context && entry.observed !== session.context) {
      entry.meter.observe(input, session.context); entry.observed = session.context;
    }
    reading = entry.meter.read(input);
  }
  const ctx = reading ?? session.context;
  const model = source?.config.model ?? session.context?.model ?? session.actor;
  const footer = buildUsageFooter({ model, cwd: source?.config.cwd ?? "", width,
    effort: source?.config.effort, fast: source?.config.fast,
    contextTokens: ctx?.tokens, contextWindow: ctx?.window, contextArchive: reading?.archived,
  }, theme, usage, providerId(model), { order: [] });
  return [...footer,
  fitLine(theme.muted(`  ${tr("Consumo cumulativo", "Cumulative usage")}: ${session.usageMissing ? "≥" : ""}${session.usageKnown
    ? compactContextTokens(session.inputTokens + session.outputTokens) : "—"} token`), width - 1)];
}

export function deleteWorker(session: AgentSession): { ok: boolean; error?: string } {
  if (session.id === "main") return { ok: false, error: tr("La sessione principale non si elimina", "Cannot delete the main session") };
  if (session.chat) chatControls?.close(session.id);
  else if (session.kingdomId) kingdomLive.release(session.kingdomId, session.actor);
  return { ok: true };
}

export function stopWorker(session: AgentSession): { ok: boolean; error?: string } {
  if (session.chat) return chatControls?.stop(session.id) ?? { ok: false, error: tr("Chat non attiva", "Chat inactive") };
  if (!session.kingdomId) return { ok: false, error: tr("Collaboratore non attivo", "Worker inactive") };
  return kingdomLive.stop(session.kingdomId, session.actor);
}

export function bindWorkerInbox(session: AgentSession, inbox: UserInbox): { ok: boolean; error?: string } {
  return kingdomLive.bindInbox(session.kingdomId ?? "", session.actor, inbox);
}

export function wakeWorker(session: AgentSession): { ok: boolean; error?: string } {
  return kingdomLive.wake(session.kingdomId ?? "", session.actor);
}

export function sendWorker(session: AgentSession, text: string, parts: readonly ContentPart[], immediate: boolean): { ok: boolean; error?: string } {
  if (session.chat) {
    if (!chatControls) return { ok: false, error: tr("Chat non attiva", "Chat inactive") };
    if (text.trimStart().startsWith("/")) return { ok: false, error: tr("Comando non disponibile per questa sessione", "Command unavailable for this session") };
    if (parts.length === 1 && parts[0]!.type === "text") return chatControls.send(session.id, parts[0]!.text);
    return chatControls.send(session.id, parts.some(part => part.type === "text") ? parts : parts.length ? [{ type: "text", text }, ...parts] : text);
  }
  if (!session.kingdomId) return { ok: false, error: tr("Collaboratore non attivo", "Worker inactive") };
  const compact = /^\/compact(?:\s+([\s\S]*))?\s*$/.exec(text.trim());
  if (compact) return kingdomLive.compact(session.kingdomId, session.actor, compact[1]);
  if (text.trimStart().startsWith("/")) return { ok: false,
    error: tr("Comando non disponibile per questa sessione", "Command unavailable for this session") };
  return kingdomLive.deliver(session.kingdomId, session.actor, text, undefined, parts, immediate);
}
