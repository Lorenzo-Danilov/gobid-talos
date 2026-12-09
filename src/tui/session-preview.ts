import {hiddenConversationMessage,continuationSummary} from "../core/message-visibility.js";
import type { Session } from "../core/session.js";
import { visibleUserText } from "./session-replay.js";
import { peerMessageFromText } from "./peer-message-card.js";
import { tr } from "./i18n.js";

export function sessionPreview(session: Session): readonly string[] {
  const messages = session.nodeChain().filter(node => !hiddenConversationMessage(node.message)&&(node.message.role === "user" || node.message.role === "assistant")).slice(-8);
  const rows = [session.name&&!continuationSummary(session.name)?session.name:session.id, session.id, "", tr("Ultimi messaggi della conversazione", "Latest conversation messages"), ""];
  let budget = 12_000;
  for (const node of messages) {
    const raw = node.message.content.flatMap(part => part.type === "text" ? [part.text] : []).join("\n");
    const peer = node.message.role === "user" ? peerMessageFromText(raw) : null;
    const text = peer ? peer.text : node.message.role === "user" ? visibleUserText(raw) : raw;
    if (!text.trim()) continue;
    const clipped = text.slice(0, Math.min(3000, budget));
    budget -= clipped.length;
    rows.push(peer ? tr("SESSIONE {from}", "SESSION {from}", { from: peer.from }) : node.message.role === "user" ? tr("TU", "YOU") : "TALOS", clipped + (clipped.length < text.length ? "…" : ""), "");
    if (budget <= 0) break;
  }
  return rows;
}
