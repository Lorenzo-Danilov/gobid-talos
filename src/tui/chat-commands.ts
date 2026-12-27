import { errorText } from "../core/values.js";
import type { AgentDeps } from "../core/agent.js";
import type { Harness } from "../core/bootstrap.js";
import type { ConversationFolds } from "./session-views.js";
import type { InputControl } from "./repl.js";
import { switchChat, newParallelChat, type ChatNavigation } from "./parallel-chat-wiring.js";
import { tr } from "./i18n.js";

export type CommandTarget = "conversation" | "shared" | "main";

const MAIN_ONLY = new Set(["loop", "monitor", "collab", "collaboratori", "kingdoms", "warm", "move", "sposta"]);
const SHARED = new Set(["voult", "vault", "workspace", "add-dir", "remove-dir", "cd", "cwd", "setup", "onboarding", "sandbox", "permissions",
  "mcp", "memory", "memoria", "feedback", "changelog", "release-notes", "doctor", "checkup", "remote", "remoto", "dive", "model", "models",
  "theme", "themes", "login", "arch", "architettura", "settings", "config", "vibe", "profile", "reload", "reload-ext", "hook", "hooks", "enterprise", "azienda", "integrations", "integrazioni",
  "reload-plugins", "plugins", "plugin", "extensions", "ext", "finestra", "window", "verbosity", "reduced-motion", "screen-reader", "autocompact", "language", "lang", "lingua",
  "idioma", "sprache", "fast", "notification", "notifications", "notifiche", "advisor", "fallback", "effort", "reply-language", "style", "output-style", "stile", "quit", "exit"]);
const SIGN_IN = new Set(["login", "setup", "onboarding", "model", "models", "config", "settings"]);
const OPENS_ELSEWHERE = new Set(["new", "resume", "chats", "sessions"]);
const FILLS_FIELD = new Set(["editor", "history", "cronologia", "suspend", "sospendi", "drafts", "bozze"]);
const NOTICE_MS = 8000;
const PROGRESS_MS = 600_000;

const menuClosed = (): Promise<void> => new Promise(resolve => { setImmediate(resolve); });

export function commandTarget(name: string): CommandTarget {
  return MAIN_ONLY.has(name) ? "main" : SHARED.has(name) ? "shared" : "conversation";
}

export interface ChatCommandContext {
  readonly harness: Harness;
  readonly main: Harness;
  blocked(name: string): string | undefined;
  open(sessionId: string): Promise<boolean>;
  fresh(replace: boolean): Promise<void>;
  redraw(): void;
  compact(instructions?: string): void;
  settled(name: string): void;
}

export function chatCommandContext(id: string, nav: ChatNavigation, main: () => Harness, mainBusy: () => boolean): ChatCommandContext | undefined {
  const host = nav.host(), harness = host.harnessFor(id);
  if (!harness) return undefined;
  const working = () => host.chats.busy(id);
  const disposable = () => !harness.session.head && !working();
  return {
    harness,
    get main() { return main(); },
    blocked: name => {
      const target = commandTarget(name);
      if (target === "main") return tr("/{command} funziona solo nella chat principale: aprila con Alt+1", "/{command} only works in the main chat: open it with Alt+1", { command: name });
      if (target === "shared") return mainBusy() ? tr("/{command} cambia tutte le chat: riprova quando la principale ha finito", "/{command} changes every chat: try again when the main one has finished", { command: name }) : undefined;
      return working() && !OPENS_ELSEWHERE.has(name) && !FILLS_FIELD.has(name) ? tr("/{command}: disponibile quando questa chat ha finito. Esc la interrompe", "/{command}: available when this chat has finished. Esc stops it", { command: name }) : undefined;
    },
    open: async sessionId => {
      const replace = disposable();
      try {
        const chat = await host.resume(sessionId), target = chat === "main" ? "main" : chat.id;
        if (target === id) return true;
        await menuClosed();
        if (!switchChat(nav, target)) return false;
        if (replace) host.close(id);
        return true;
      } catch (error) {
        nav.notify(tr("Chat non riaperta: {error}", "Chat not reopened: {error}", { error: errorText(error) }), true);
        return false;
      }
    },
    fresh: async replace => {
      if (disposable()) return;
      await menuClosed();
      await newParallelChat(nav);
      if (replace && nav.viewed() !== id) host.close(id);
    },
    redraw: () => host.redraw(id),
    compact: instructions => {
      void host.compact(id, instructions).then(done => {
        if (!done) nav.notify(tr("Nessuna compattazione necessaria; contesto conservato.", "No compaction needed; context preserved."));
      }, error => nav.notify(tr("Compattazione non riuscita: {detail}", "Compaction failed: {detail}", { detail: errorText(error) }), true));
    },
    settled: name => {
      if (SIGN_IN.has(name)) host.reloadProviders();
      host.chats.refreshTitle(id);
    },
  };
}

export function chatCommandControl(input: InputControl, folds: ConversationFolds, mainBusy: () => boolean): InputControl {
  const notice = (label: string | null, state: "running" | "done" | "failed" = "running"): void =>
    input.setRoomStatus?.(label, "done", state === "running" ? PROGRESS_MS : state === "failed" ? NOTICE_MS : undefined);
  const replaced: Partial<InputControl> = {
    setStatus: label => notice(label),
    setRoomStatus: notice,
    setCompacting: () => {},
    writeConversation: text => notice(text, "done"),
    expandFold: folds.expandFold,
    expandAllFolds: folds.expandAllFolds,
  };
  return new Proxy(input, {
    get(target, prop, receiver) {
      if (prop === "busyCommands") return mainBusy();
      if (Object.hasOwn(replaced, prop)) return replaced[prop as keyof InputControl];
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export interface CommandTurn {
  readonly skill?: AgentDeps["skill"];
  readonly mcpPrompt?: AgentDeps["mcpPrompt"];
  readonly inspection?: { readonly context: string };
}

export function commandTurnDeps(deps: AgentDeps, turn: CommandTurn): AgentDeps {
  const { skill, mcpPrompt, inspection } = turn;
  return { ...deps, ...(mcpPrompt ? { mcpPrompt } : {}), ...(skill ? { skill } : {}),
    ...(inspection ? { promptAlreadyChecked: true, config: { ...deps.config, system: deps.config.system + (inspection.context ? "\n[HOOK_CONTEXT]\n" + inspection.context : "") } } : {}) };
}
