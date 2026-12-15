import type { ExtensionUi } from "../extensions/types.js";
import { copyText } from "../tui/clipboard-text.js";
import { toolNotices } from "../core/tool-notices.js";

type Data = Record<string, unknown>;
export type ModNotifyResult = { isSent: true; channel: "client" } | { isSent: false; reason: "disabled" | "no-channel" | "no-surface" | "refused" };

const only = (value: unknown, keys: readonly string[], name: string): Data => {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) throw new Error(`Opzioni ${name} non valide`);
  return value as Data;
};
const textProp = (value: unknown, name: string): string => {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && typeof (value as Data).text === "string") return String((value as Data).text);
  throw new Error(`${name} richiede un testo`);
};

export type ModCopyResult = { isCopied: true } | { isCopied: false; reason: "no-surface" | "no-clipboard" | "unanswered" | "refused" };

export function createModUiBasics(plugin: string, ui: ExtensionUi, lifetime: AbortSignal, surface: "terminal" | null = "terminal", copy: (text: string) => Promise<boolean> = text => copyText(text)) {
  const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; settle(result: ModNotifyResult): void }>();
  const sent = new Set<string>();
  lifetime.addEventListener("abort", () => {
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.settle({ isSent: false, reason: "refused" }); }
    pending.clear();
  }, { once: true });
  return {
    status: (value?: string | Data) => { ui.setStatus(plugin, value === undefined ? "" : textProp(value, "ui.status")); },
    toast: (value?: string | Data, options?: Data) => {
      const settings = only(options, ["timeoutMs", "place", "key", "priority"], "ui.toast");
      if (settings.place !== undefined && settings.place !== "bar" || settings.priority !== undefined && !["low", "medium"].includes(String(settings.priority))) throw new Error("Opzioni ui.toast non valide");
      if (value === undefined) return;
      const message = textProp(value, "ui.toast");
      if (message) ui.notify(message, "info");
    },
    log: (value: string | Data, options?: Data) => { only(options, ["to"], "ui.log"); ui.notify(textProp(value, "ui.log"), "info"); },
    ask: async (question: string | Data, options?: readonly string[] | Data): Promise<string> => {
      const title = textProp(typeof question === "string" ? question : { text: (question as Data)?.text ?? (question as Data)?.question }, "ui.ask");
      const settings = Array.isArray(options) ? { options } : only(options, ["options", "header", "multiSelect"], "ui.ask");
      if (settings.multiSelect !== undefined) throw new Error("ui.ask con multiSelect non e' ancora supportato da Talos");
      const choices = settings.options;
      const heading = typeof settings.header === "string" && settings.header.trim() ? settings.header + ": " + title : title;
      if (choices === undefined) return await ui.input(heading) ?? "";
      if (!Array.isArray(choices) || !choices.length || choices.some(choice => typeof choice !== "string")) throw new Error("Opzioni ui.ask non valide");
      return await ui.select(heading, choices.map(choice => ({ label: choice, value: choice }))) ?? "";
    },
    notify: (value: string | Data, options?: Data): Promise<ModNotifyResult> => {
      lifetime.throwIfAborted();
      const settings = only(options, ["title", "key", "delayMs", "at", "untilBack"], "ui.notify");
      const message = textProp(value, "ui.notify"), key = settings.key === undefined ? undefined : String(settings.key);
      const full = typeof settings.title === "string" && settings.title.trim() ? settings.title + ": " + message : message;
      const delay = typeof settings.delayMs === "number" ? settings.delayMs : typeof settings.at === "number" ? settings.at - Date.now() : 0;
      if (!Number.isFinite(delay)) throw new Error("Opzioni ui.notify non valide");
      const send = (): ModNotifyResult => { ui.notify(full, "info"); if (key) sent.add(key); return { isSent: true, channel: "client" }; };
      if (key) { const prior = pending.get(key); if (prior) { clearTimeout(prior.timer); prior.settle({ isSent: false, reason: "refused" }); pending.delete(key); } sent.delete(key); }
      if (delay <= 0) return Promise.resolve(send());
      return new Promise(resolve => {
        const id = key ?? Symbol("notify").toString() + Math.random();
        const timer = setTimeout(() => { pending.delete(id); resolve(send()); }, Math.min(delay, 2147483647));
        timer.unref?.();
        pending.set(id, { timer, settle: resolve });
      });
    },
    copy: async (value: Data): Promise<ModCopyResult> => {
      const args = only(value, ["text", "surface"], "ui.copy");
      if (typeof args.text !== "string") throw new Error("ui.copy richiede un testo");
      if (!surface || args.surface !== undefined && args.surface !== surface) return { isCopied: false, reason: "no-surface" };
      lifetime.throwIfAborted();
      return await copy(args.text) ? { isCopied: true } : { isCopied: false, reason: "no-clipboard" };
    },
    selection: async (): Promise<undefined> => undefined,
    view: async (value: Data = {}): Promise<{ deny?: string }> => {
      const args = only(value, ["agentId", "isScrolledBack"], "ui.view");
      if (args.agentId !== undefined && (typeof args.agentId !== "string" || !args.agentId)) throw new Error("ui.view: agentId non valido");
      lifetime.throwIfAborted();
      if (!ui.view) return { deny: "Questo client non cambia vista" };
      const agentId = args.agentId as string | undefined;
      return ui.view(agentId) ? {} : { deny: agentId ? "Agente " + agentId + " non disponibile o vista occupata" : "Vista occupata" };
    },
    notice: (toolUseId: string, text: string | undefined) => {
      if (typeof toolUseId !== "string" || !toolUseId || text !== undefined && typeof text !== "string") throw new Error("ui.notice richiede tool_use_id e un testo");
      lifetime.throwIfAborted();
      toolNotices.set(plugin, toolUseId, text);
    },
    place: async (value: Data) => {
      const args = only(value, ["id"], "ui.place");
      if (typeof args.id !== "string" || !args.id) throw new Error("ui.place richiede un id");
      lifetime.throwIfAborted();
      return ui.place ? ui.place(plugin, args.id) : { isPlaced: false as const, reason: "no-surface" };
    },
    cancelNotify: async (key: string): Promise<{ isSent: boolean }> => {
      if (typeof key !== "string" || !key) throw new Error("ui.cancelNotify richiede una key");
      const entry = pending.get(key);
      if (!entry) return { isSent: sent.has(key) };
      clearTimeout(entry.timer); pending.delete(key); entry.settle({ isSent: false, reason: "refused" });
      return { isSent: false };
    },
  };
}
