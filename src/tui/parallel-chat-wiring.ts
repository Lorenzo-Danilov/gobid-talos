import { isCommandPermission, permissionQuestion } from "./permission-question.js";
import type { ConfirmOrigin } from "../core/types.js";
import type { TalosBypassLevel } from "../core/config.js";
import { bypassAccepts } from "../core/permission-policy.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import type { ParallelChat } from "./parallel-chats.js";
import type { ParallelChatHost } from "./parallel-chat-host.js";
import { autoApproves, type PermMode } from "./perm-mode.js";
import { selectOption } from "./selector.js";
import { askRefusalNote, REFUSE_WITH_NOTE, refusalOptions } from "./refusal-choice.js";
import { oneLine } from "./terminal-text.js";
import { tr } from "./i18n.js";

export interface ChatPermissionOptions {
  readonly ctl: () => InputControl | undefined;
  readonly theme: () => TuiTheme;
  readonly terminalColumns: () => number;
  readonly mode: () => PermMode;
  readonly bypassLevel: () => TalosBypassLevel | undefined;
}

export function chatPermissionGate(o: ChatPermissionOptions) {
  const confirm = async (chat: ParallelChat, action: string, detail: string, signal: AbortSignal, origin?: ConfirmOrigin): Promise<boolean> => {
    const mode = o.mode();
    const hookAsks = action === "hook_permission_request" || action === "sandbox_escape" || action === "permission_rule_ask";
    if (mode === "bypassPermissions" && bypassAccepts(o.bypassLevel(), action)) return true;
    if (!hookAsks && autoApproves(mode, action)) return true;
    if (mode === "dontAsk") return false;
    if (mode === "plan") return action === "bash" && /^(?:pwd|git status(?: --short)?|git diff(?: --stat)?|git log -\d+)$/.test(detail.trim());
    const ctl = o.ctl();
    if (!ctl || signal.aborted) return false;
    const name = oneLine(chat.title) || tr("Nuova chat", "New chat");
    const choice = await selectOption<boolean | typeof REFUSE_WITH_NOTE>({
      signal, permission: true, ...(origin?.permission ? { permissionPrompt: origin.permission } : {}),
      permissionText: !isCommandPermission(action), permissionFolders: origin?.folders,
      title: `Chat «${name}» · ${permissionQuestion(action)}`,
      hint: detail,
      options: [
        { key: "yes", label: tr("Sì, esegui", "Yes, run it"), detail: tr("solo per questa volta", "just this once"), value: true },
        { key: "no", label: tr("No, annulla", "No, cancel"), detail: tr("blocca l'azione", "block the action"), value: false },
        ...refusalOptions(),
      ],
      currentKey: "yes", ctl, theme: o.theme(), terminalColumns: o.terminalColumns,
    });
    if (choice?.value === REFUSE_WITH_NOTE) return await askRefusalNote(ctl, signal) === "back" ? confirm(chat, action, detail, signal, origin) : false;
    return choice?.value === true;
  };
  return confirm;
}

export interface ChatNavigation {
  readonly host: () => ParallelChatHost;
  readonly view: (id: string) => boolean;
  readonly viewed: () => string;
  readonly notify: (text: string, failed?: boolean) => void;
  readonly showChats?: () => void;
}

export async function newParallelChat(nav: ChatNavigation): Promise<void> {
  try {
    const chat = await nav.host().create();
    nav.view(chat.id);
    nav.showChats?.();
  } catch (error) {
    nav.notify(tr("Nuova chat non avviata: {error}", "New chat not started: {error}", { error: error instanceof Error ? error.message : String(error) }), true);
  }
}

export function switchChat(nav: ChatNavigation, id: string): boolean {
  const host = nav.host();
  if (id !== "main" && !host.chats.get(id)) return false;
  const shown = nav.view(id);
  if (shown) host.viewed(id);
  return shown;
}

export async function handleChatLink(nav: ChatNavigation, href: string): Promise<void> {
  if (href === "talos-chat:new") return newParallelChat(nav);
  const close = /^talos-chat:close:(.+)$/.exec(href);
  if (close) { closeChat(nav, decodeURIComponent(close[1]!)); return; }
  const open = /^talos-chat:open:(.+)$/.exec(href);
  if (open) { switchChat(nav, decodeURIComponent(open[1]!)); return; }
  const resume = /^talos-chat:resume:(.+)$/.exec(href);
  if (!resume) return;
  try {
    const chat = await nav.host().resume(decodeURIComponent(resume[1]!));
    switchChat(nav, chat === "main" ? "main" : chat.id);
  } catch (error) {
    nav.notify(tr("Chat non riaperta: {error}", "Chat not reopened: {error}", { error: error instanceof Error ? error.message : String(error) }), true);
  }
}

export function closeChat(nav: ChatNavigation, id: string): boolean {
  if (id === "main" || !nav.host().chats.get(id)) return false;
  const ids = nav.host().ids(), wasViewed = nav.viewed() === id;
  if (!nav.host().close(id)) return false;
  if (wasViewed) {
    const index = ids.indexOf(id);
    switchChat(nav, ids[index + 1] ?? ids[index - 1] ?? "main");
  }
  return true;
}

export function handleChatKey(nav: ChatNavigation, key: "new" | number): boolean {
  if (key === "new") { void newParallelChat(nav); return true; }
  const id = nav.host().ids()[key];
  return id ? switchChat(nav, id) : false;
}
