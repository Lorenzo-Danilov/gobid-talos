import type { Harness } from "../core/bootstrap.js";
import { TALOS_VERSION } from "../core/version.js";
import { liveMessages } from "../live/live-conversation.js";
import { newLiveInstance, registerLiveInstance } from "../live/live-registry.js";
import { LiveControlServer } from "../live/live-server.js";
import type { LiveCommand, LiveHost, LiveResult, LiveTab } from "../live/live-protocol.js";
import type { AgentSessions } from "./agent-sessions.js";
import { BUILTIN_COMMANDS } from "./commands.js";
import { listMemories, readMemory, readMemoryIndex } from "../core/project-memory.js";
import { ProjectVault } from "../core/project-vault.js";
import { createModelControl } from "../rpc/model-control.js";
import { tr } from "./i18n.js";
import { closeChat, handleChatLink, newParallelChat, type ChatNavigation } from "./parallel-chat-wiring.js";
import { isChatId } from "./parallel-chats.js";
import { rgbHex } from "../live/live-frame.js";

export interface LiveInput {
  readonly viewedSession: string;
  readonly waitingForUser: boolean;
  readonly panelOpen: boolean;
  externalInput(line: string, tab: string): LiveResult;
  externalKeys(sequence: string): LiveResult;
  screenText(): readonly string[];
  screenFrame(): { readonly lines: readonly string[]; readonly columns: number; readonly rows: number; readonly cursor?: { readonly row: number; readonly col: number } };
  requestStop(): boolean;
  viewAgent(id?: string): boolean;
  setRoomStatus(label: string | null, state?: "running" | "done" | "failed", durationMs?: number): void;
}

export interface LiveWiring {
  readonly harness: () => Harness;
  readonly input: () => LiveInput | undefined;
  readonly sessions: () => AgentSessions;
  readonly nav: ChatNavigation;
  readonly model: () => string;
  readonly permissions: () => string;
  readonly extensionCommands?: () => readonly LiveCommand[];
  readonly colors: () => { readonly background: readonly number[]; readonly foreground: readonly number[] };
}

function tabKind(id: string): LiveTab["kind"] {
  return id === "main" ? "main" : isChatId(id) ? "chat" : "agent";
}

export function liveHost(w: LiveWiring): LiveHost {
  const viewed = (): string => w.input()?.viewedSession ?? "main";
  const tabs = (): LiveTab[] => {
    const current = viewed(), order = new Map(w.nav.host().ids().map((id, index) => [id, index + 1]));
    return w.sessions().list().filter(session => session.id === "main" || session.live)
      .map(session => ({ id: session.id, kind: tabKind(session.id), running: session.running, activity: session.running ? session.activity : "", viewed: session.id === current,
        title: session.id === "main" ? w.harness().session.name || tr("Principale", "Main") : session.actor || tr("Nuova chat", "New chat") }))
      .sort((a, b) => (a.id === "main" ? -1 : b.id === "main" ? 1 : (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99)));
  };
  const busy = (): LiveResult => ({ ok: false, error: "the terminal is not ready" });
  return {
    state: () => ({ cwd: w.harness().config.cwd, title: w.harness().session.name || "", model: w.model(), permissions: w.permissions(),
      viewed: viewed(), waitingForUser: w.input()?.waitingForUser ?? false, panelOpen: w.input()?.panelOpen ?? false, tabs: tabs() }),
    read: (tab, limit) => {
      const harness = tab === "main" ? w.harness() : w.nav.host().harnessFor(tab);
      if (harness) return liveMessages(harness.session.nodeChain().map(node => node.message), limit);
      const session = w.sessions().get(tab);
      return session ? [{ role: "assistant" as const, text: session.transcript.slice(-Math.max(1, limit)).join("\n") }] : undefined;
    },
    submit: (tab, text, origin) => {
      const input = w.input();
      if (!input) return busy();
      const result = input.externalInput(text, tab);
      if (result.ok) input.setRoomStatus(tr("Messaggio da {client}", "Message from {client}", { client: origin || tr("un agente esterno", "an external agent") }), "running", 4000);
      return result;
    },
    view: tab => w.input()?.viewAgent(tab) ?? false,
    newChat: async () => { await newParallelChat(w.nav); return viewed(); },
    resume: async sessionId => { await handleChatLink(w.nav, `talos-chat:resume:${encodeURIComponent(sessionId)}`); return viewed(); },
    close: tab => closeChat(w.nav, tab),
    stop: tab => {
      if (tab === "main") return w.input()?.requestStop() ?? false;
      return isChatId(tab) ? w.nav.host().chats.stop(tab).ok : false;
    },
    saved: () => w.nav.host().sidebar().saved.map(session => ({ id: session.id, title: session.title })),
    commands: () => {
      const seen = new Set<string>(), out: LiveCommand[] = [];
      for (const command of [...BUILTIN_COMMANDS.map(entry => ({ name: entry.name, description: entry.desc })), ...(w.extensionCommands?.() ?? [])]) {
        if (seen.has(command.name)) continue;
        seen.add(command.name); out.push(command);
      }
      return out;
    },
    memories: (name, query) => {
      const dir = w.harness().config.memoryDir;
      if (!dir) return { index: "", memories: [] };
      if (name) {
        const entry = readMemory(dir, name);
        return { index: "", memories: entry ? [{ name: entry.name, description: entry.description, type: entry.type, body: entry.body }] : [] };
      }
      const needle = query?.toLowerCase();
      const all = listMemories(dir).filter(entry => !needle || `${entry.name} ${entry.description} ${entry.body}`.toLowerCase().includes(needle));
      return { index: needle ? "" : readMemoryIndex(dir), memories: all.map(entry => ({ name: entry.name, description: entry.description, type: entry.type })) };
    },
    models: refresh => createModelControl(w.harness()).describe(refresh),
    vault: () => { try { return new ProjectVault(w.harness().config.cwd, w.harness().env).names(); } catch { return []; } },
    screen: () => w.input()?.screenText() ?? [],
    frame: () => {
      const colors = w.colors(), frame = w.input()?.screenFrame() ?? { lines: [], columns: 80, rows: 0 };
      return { ...frame, background: rgbHex(colors.background), foreground: rgbHex(colors.foreground) };
    },
    keys: sequence => w.input()?.externalKeys(sequence) ?? busy(),
    subscribe: listener => w.sessions().subscribe(listener),
  };
}

export async function startLiveControl(w: LiveWiring, env: NodeJS.ProcessEnv): Promise<() => void> {
  if (env["TALOS_LIVE"] === "0") return () => {};
  const instance = newLiveInstance(env, w.harness().config.cwd, TALOS_VERSION);
  const unregister = registerLiveInstance(instance, env);
  const server = new LiveControlServer(liveHost(w), { token: instance.token });
  try { await server.listen(instance.socket); }
  catch (error) { unregister(); server.close(); throw error; }
  let stopped = false;
  const stop = (): void => { if (stopped) return; stopped = true; server.close(); unregister(); };
  process.once("exit", stop);
  return stop;
}
