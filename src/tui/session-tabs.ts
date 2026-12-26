import type { AgentSession } from "./agent-sessions.js";
import { agentLabel } from "./agent-label.js";
import { ink, type PanelPalette } from "./panel-kit.js";
import { fgRgb, bgRgb } from "./rgb.js";
import { fitLine, hyperlink, oneLine, plainText, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";

export const SESSION_TAB_PREFIX = "talos-session:";
export const SESSION_TAB_PICK = "talos-chat:pick";
export const chatCloseHref = (id: string): string => `talos-chat:close:${encodeURIComponent(id)}`;
export const sessionTabHref = (id: string): string => SESSION_TAB_PREFIX + encodeURIComponent(id);
export const sessionTabId = (href: string): string | undefined =>
  href.startsWith(SESSION_TAB_PREFIX) ? decodeURIComponent(href.slice(SESSION_TAB_PREFIX.length)) : undefined;

const TAB_TITLE_MAX = 24;
const TAB_TITLE_MIN = 6;

interface Tab { readonly id: string; readonly title: string; readonly running: boolean; readonly key: string; readonly closable: boolean }

export function sessionTabTitle(session: AgentSession): string {
  return oneLine(session.chat ? session.actor : agentLabel(session.actor)) || tr("Nuova chat", "New chat");
}

function tabCells(tab: Tab, titleMax: number): number {
  return 1 + (tab.key ? terminalWidth(tab.key) + 1 : 0) + Math.min(titleMax, terminalWidth(tab.title)) + 2 + 1 + (tab.closable ? 2 : 0);
}

function paintTab(tab: Tab, active: boolean, titleMax: number, p: PanelPalette): string {
  const fill = active ? p.primary : p.chip;
  const text = active ? p.onPrimary : p.text;
  const face = bgRgb(fill) + fgRgb(text) + (active ? "\x1b[1m" : "");
  const key = tab.key ? fgRgb(active ? p.onPrimary : p.faint) + tab.key + " " + fgRgb(text) : "";
  const dot = tab.running ? fgRgb(active ? p.onPrimary : p.accent) + "●" + fgRgb(text) : " ";
  const title = plainText(fitLine(tab.title, titleMax));
  const pad = " ".repeat(Math.max(0, Math.min(titleMax, terminalWidth(tab.title)) - terminalWidth(title)));
  const open = hyperlink(sessionTabHref(tab.id), face + " " + key + title + pad + " " + dot + " " + "\x1b[0m");
  return tab.closable ? open + hyperlink(chatCloseHref(tab.id), face + fgRgb(active ? p.onPrimary : p.faint) + "× " + "\x1b[0m") : open;
}

export interface SessionTabsOptions {
  readonly palette: PanelPalette;
  readonly newTab?: boolean;
}

export function sessionTabsRow(sessions: readonly AgentSession[], activeId: string, width: number, o: SessionTabsOptions): string {
  const p = o.palette;
  const tabs: Tab[] = sessions.map((session, index) => ({ id: session.id, title: sessionTabTitle(session), running: session.running, key: index < 9 ? String(index + 1) : "", closable: !!session.chat }));
  if (!tabs.length) return "";
  const plus = o.newTab ? hyperlink(SESSION_TAB_PICK, bgRgb(p.chip) + fgRgb(p.accent) + "\x1b[1m + \x1b[0m") : "";
  const reserved = (plus ? terminalWidth(plus) + 1 : 0) + 4;
  const room = Math.max(1, width - reserved);
  let titleMax = TAB_TITLE_MAX;
  const total = (max: number, list: readonly Tab[]) => list.reduce((sum, tab) => sum + tabCells(tab, max) + 1, 0);
  while (titleMax > TAB_TITLE_MIN && total(titleMax, tabs) > room) titleMax--;
  const activeIndex = Math.max(0, tabs.findIndex(tab => tab.id === activeId));
  let start = 0, end = tabs.length;
  while (total(titleMax, tabs.slice(start, end)) > room && end - start > 1) {
    if (activeIndex - start > end - 1 - activeIndex) start++;
    else end--;
  }
  const shown = tabs.slice(start, end).map(tab => paintTab(tab, tab.id === tabs[activeIndex]!.id, titleMax, p));
  const before = start ? hyperlink(sessionTabHref(tabs[start - 1]!.id), ink(p.accent, `‹${start}`)) + " " : "";
  const after = end < tabs.length ? " " + hyperlink(sessionTabHref(tabs[end]!.id), ink(p.accent, `${tabs.length - end}›`)) : "";
  const row = " " + before + shown.join(" ") + after + (plus ? " " + plus : "");
  return terminalWidth(row) <= width ? row : fitLine(row, width);
}

