import { withKeys } from "./key-bindings.js";
import type { TuiTheme } from "./branding.js";
import type { ChatState } from "./parallel-chats.js";
import { fitLine, hyperlink, oneLine, spreadRow, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { pinnedLabel } from "../core/session-order.js";

export type SidebarView = "session" | "chats";

export interface SidebarChat {
  readonly id: string;
  readonly title: string;
  readonly state: ChatState;
  readonly preview: string;
  readonly active: boolean;
  readonly main?: boolean;
}

export interface SidebarSavedChat {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: number;
  readonly pinned?: boolean;
}

export interface SidebarChats {
  readonly view: SidebarView;
  readonly open: readonly SidebarChat[];
  readonly saved: readonly SidebarSavedChat[];
  readonly now?: number;
}

export const CHAT_NEW_HREF = "talos-chat:new";
export const SIDEBAR_SAVED_VISIBLE = 6;
export const chatOpenHref = (id: string): string => `talos-chat:open:${encodeURIComponent(id)}`;
export const chatResumeHref = (id: string): string => `talos-chat:resume:${encodeURIComponent(id)}`;
export const SIDEBAR_VIEW_HREF: Readonly<Record<SidebarView, string>> = {
  session: "talos-sidebar:toggle:view-session", chats: "talos-sidebar:toggle:view-chats",
};

export function chatMarker(state: ChatState, t: TuiTheme): string {
  if (state === "running") return t.accent("●");
  if (state === "waiting") return t.yellow("!");
  if (state === "done") return t.green("✓");
  if (state === "error") return t.red("✕");
  return t.dark("○");
}

export function chatStateLabel(state: ChatState, main = false): string {
  if (state === "running") return tr("elabora", "working");
  if (state === "waiting") return tr("permesso", "approval");
  if (state === "done") return tr("pronta", "ready");
  if (state === "error") return tr("errore", "error");
  return main ? tr("principale", "main") : "";
}

function stateInk(state: ChatState, t: TuiTheme): (text: string) => string {
  if (state === "running") return t.accent;
  if (state === "waiting") return t.yellow;
  if (state === "done") return t.green;
  if (state === "error") return t.red;
  return t.dark;
}

export function relativeAge(updatedAt: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - updatedAt) / 60_000));
  if (minutes < 1) return tr("ora", "now");
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.round(hours / 24);
  return tr("{count} g", "{count} d", { count: days });
}

export function sidebarBackRow(width: number, t: TuiTheme): string {
  return spreadRow(hyperlink(SIDEBAR_VIEW_HREF.session, t.muted("‹ " + tr("Sessione", "Session"))), t.bold(t.silver(tr("Chat", "Chats"))), width);
}

function chatEntry(chat: SidebarChat, index: number, width: number, t: TuiTheme, detailed: boolean): string[] {
  const label = chatStateLabel(chat.state, chat.main);
  const key = index < 9 ? t.dark(String(index + 1)) : "";
  const right = detailed ? key : (label ? stateInk(chat.state, t)(label) + " " : "") + key;
  const lead = chat.active ? t.accent("›") : " ";
  const titleWidth = Math.max(1, width - 4 - terminalWidth(right) - 1);
  const title = fitLine(oneLine(chat.title) || tr("Nuova chat", "New chat"), titleWidth);
  const head = hyperlink(chatOpenHref(chat.id), lead + " " + chatMarker(chat.state, t) + " " + (chat.active ? t.bold(t.silver(title)) : t.silver(title)));
  const rows = [spreadRow(head, right, width)];
  if (!detailed) return rows;
  const preview = oneLine(chat.preview);
  const status = label ? stateInk(chat.state, t)(label) : "";
  const detail = status && preview ? status + t.dark(" · ") + t.muted(preview) : status || t.muted(preview);
  if (detail) rows.push(hyperlink(chatOpenHref(chat.id), "    " + fitLine(detail, Math.max(1, width - 4))));
  return rows;
}

export function chatListRows(chats: SidebarChats, width: number, t: TuiTheme): string[] {
  const rows: string[] = [];
  chats.open.forEach((chat, index) => { if (index) rows.push(""); rows.push(...chatEntry(chat, index, width, t, true)); });
  rows.push("", spreadRow(hyperlink(CHAT_NEW_HREF, " " + t.bold(t.accent("+ " + tr("Nuova chat", "New chat")))), t.dark(withKeys("Alt+N")), width));
  const saved = chats.saved.slice(0, SIDEBAR_SAVED_VISIBLE);
  if (saved.length) {
    rows.push("", spreadRow(t.bold(t.silver(tr("Recenti in questa cartella", "Recent in this folder"))), t.dark(String(chats.saved.length)), width));
    for (const chat of saved) {
      const age = t.dark(relativeAge(chat.updatedAt, chats.now));
      const title = fitLine(pinnedLabel(oneLine(chat.title) || chat.id, chat.pinned), Math.max(1, width - 5 - terminalWidth(age)));
      rows.push(spreadRow(hyperlink(chatResumeHref(chat.id), "    " + t.muted(title)), age, width));
    }
  }
  return rows;
}
