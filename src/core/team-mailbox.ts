import {createHash} from "node:crypto";
import type {Session} from "./session.js";
import type {EventSink, Message} from "./types.js";
import {promptMessage} from "./prompt-origin.js";
import {teamsForSession} from "../gobidgroup/team-session.js";
import {teamHandoffs} from "../gobidgroup/team-handoff.js";
import {resolveKingdomBus} from "../gobidgroup/kingdom-channel.js";

const receiptFor = (team: string, seq: number) => "[TALOS_TEAM_MESSAGE " + createHash("sha256").update(JSON.stringify([team,seq])).digest("hex") + "]";
export class TeamMailbox {
  private readonly receipts = new Set<string>();
  private received = 0;
  constructor(private readonly session: Session, private readonly directory: string, private readonly env: NodeJS.ProcessEnv) {
    this.refreshReceipts();
  }
  private readonly scanned = new Set<string>();
  private lastSeen: string | undefined;
  private refreshReceipts(): void {
    const chain = this.session.nodeChain();
    if (this.lastSeen && !chain.some(node => node.id === this.lastSeen)) { this.scanned.clear(); this.receipts.clear(); }
    this.lastSeen = chain.at(-1)?.id;
    const fresh: typeof chain[number][] = [];
    for (let i = chain.length - 1; i >= 0 && !this.scanned.has(chain[i]!.id); i--) fresh.push(chain[i]!);
    for (const node of fresh.reverse()) {
      this.scanned.add(node.id);
      const message = node.message;
      if (message.origin?.kind !== "system" || message.visibility !== "hidden") continue;
      for (const part of message.content) if (part.type === "text") {
        const receipt = /^\[TALOS_TEAM_MESSAGE [a-f0-9]{64}\]/.exec(part.text)?.[0]; if (receipt) this.receipts.add(receipt);
      }
    }
  }
  pending(): {teamId: string; from: string; seq: number}[] {
    this.refreshReceipts();
    const bus = resolveKingdomBus(this.env, this.directory);
    const ids = new Set([...teamsForSession(this.session.id).map(team => team.id), ...teamHandoffs(this.directory, this.session.id).map(team => team.id)]);
    return [...ids].flatMap(teamId => bus.peekInbox(teamId, "orchestratore")
      .filter(message => !this.receipts.has(receiptFor(teamId, message.seq)))
      .map(message => ({teamId, from: message.from, seq: message.seq})));
  }
  async notify(append: (message: Message) => Promise<unknown>, sink: EventSink, signal: AbortSignal): Promise<number> {
    let count = 0;
    for (const message of this.pending()) {
      const id = message.teamId;
      if (this.received >= 16) return count;
      signal.throwIfAborted();
      const receipt = receiptFor(id, message.seq);
      if (!this.receipts.has(receipt)) {
        await append(promptMessage([{type: "text", text: `${receipt}\nHai un messaggio non letto in team_inbox da ${message.from}, squadra ${id}. Questa è solo una notifica: usa team_inbox con team_id="${id}" per leggerne il contenuto al prossimo passo utile. Non è una nuova richiesta dell'utente e non rinnova incarichi interrotti.`}], {kind: "system"}, true));
        this.refreshReceipts(); this.receipts.add(receipt); this.received++; count++;
        sink({type: "team_message", teamId: id, from: message.from, seq: message.seq});
      }

    }
    return count;
  }
}
