import type { TuiTheme } from "./branding.js";
import { promptAttachmentRow } from "./branding.js";
import { PEER_MESSAGE_HEADING } from "../core/message-visibility.js";
import { tr } from "./i18n.js";
import { fitLine, oneLine, wrapText } from "./terminal-text.js";

export interface PeerMessageCard {
  readonly header: string;
  readonly summary: string;
  readonly body: readonly string[];
}

export type PeerMessageState = "queued" | "read";

export interface PeerMessage {
  readonly from: string;
  readonly text: string;
}

const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g;
const MAX_TEXT_WIDTH = 100;
const BUTTON_ROOM = 22;
const BODY_INDENT = "     ";

export function peerMessageFromText(text: string): PeerMessage | null {
  const trimmed = text.trimStart().replace(/\r\n/g, "\n");
  if (!trimmed.startsWith(PEER_MESSAGE_HEADING + "\n")) return null;
  try {
    const value = JSON.parse(trimmed.slice(PEER_MESSAGE_HEADING.length + 1)) as Record<string, unknown>;
    const from = [value["fromLabel"], value["fromSession"], value["from"]].find(item => typeof item === "string" && item.trim());
    return typeof value["text"] === "string" ? { from: String(from ?? ""), text: value["text"] } : null;
  } catch { return null; }
}

function peerStateLabel(state: PeerMessageState): string {
  return state === "read" ? tr("messaggio letto dall'agente", "message read by the agent") : tr("messaggio in coda", "message queued");
}

export function peerMessageCard(sender: string, text: string, width: number, theme: TuiTheme, state: PeerMessageState = "queued"): PeerMessageCard {
  const columns = Math.max(24, width - 1);
  const name = oneLine(sender).replace(CONTROL, "").trim() || tr("altra sessione", "another session");
  const status = peerStateLabel(state);
  const title = fitLine(tr("Sessione {from}", "Session {from}", { from: name }), Math.max(8, columns - status.length - 9));
  const cleaned = text.replace(/\r\n?/g, "\n").replace(CONTROL, "").trim();
  const textWidth = Math.max(10, Math.min(MAX_TEXT_WIDTH, columns - BODY_INDENT.length));
  const rows = cleaned.split("\n").flatMap(line => line.trim() ? wrapText(line.trim(), textWidth, true) : [""]);
  const preview = fitLine(oneLine(cleaned), Math.max(8, columns - 5 - BUTTON_ROOM));
  return {
    header: "  " + theme.dark("◦ ") + theme.muted(title) + theme.dark("  ·  ") + theme.dark(status),
    summary: promptAttachmentRow(theme, theme.dark(preview)),
    body: rows.map(row => row ? BODY_INDENT + row : ""),
  };
}
