import { unmarkPasted } from "../core/pasted-text.js";
import {hiddenConversationMessage} from "../core/message-visibility.js";
import { editFragments } from "../tools/builtin.js";
import type { AgentEvent, Message, ToolCallPart } from "../core/types.js";
import { oneLine } from "./terminal-text.js";
import { AgentSessions } from "./agent-sessions.js";
import { agentLabel } from "./agent-label.js";
import { tr } from "./i18n.js";
import { toolLabel } from "./tool-presentation.js";
import { runtimeError } from "./runtime-error.js";
import { innerCall } from "./readable-tool-presentation.js";

export type ReviewState = "running" | "ok" | "error" | "stopped" | "info";
export type ReviewKind = "tool" | "file" | "team" | "notice";
export interface ReviewChange {
  readonly before?: string;
  readonly after: string;
  readonly scope: "file" | "fragment" | "append" | "reported";
}
export interface ReviewEntry {
  readonly id: string;
  readonly kind: ReviewKind;
  readonly title: string;
  readonly tool?: string;
  readonly target: string;
  readonly actor: string;
  readonly state: ReviewState;
  readonly startedAt?: number;
  readonly endedAt?: number;
  readonly input?: Readonly<Record<string, unknown>>;
  readonly output?: string;
  readonly change?: ReviewChange;
  readonly parentId?: string;
  readonly role?: string;
  readonly parent?: string;
}

const CHANGES_FILES: ReadonlySet<string> = new Set(["edit_file", "write_file"]);

function recordedCall(call: ToolCallPart, succeeded: ReadonlySet<string>): ToolCallPart {
  const inner = innerCall(call);
  return inner !== call && CHANGES_FILES.has(inner.name) && succeeded.has(call.id) ? { ...call, ...inner } : call;
}

export function reviewTitle(name: string): string {
  return name === "bash" ? tr("Comando", "Command") : toolLabel(name);
}
function textSize(value: unknown, seen = new Set<object>()): number {
  if (typeof value === "string") return value.length;
  if (!value || typeof value !== "object" || seen.has(value)) return 0;
  seen.add(value);
  return Object.values(value).reduce<number>((size, child) => size + textSize(child, seen), 0);
}
export function callTarget(call: ToolCallPart): string {
  const i = call.input;
  return oneLine(String(i["path"] ?? i["command"] ?? i["pattern"] ?? i["query"] ??
    i["task"] ?? i["question"] ?? i["goal"] ?? call.name));
}

export class ReviewStore {
  readonly sessions = new AgentSessions();
  private items = new Map<string, ReviewEntry>();
  private sizes = new Map<string, number>();
  private retainedChars = 0;
  private callIndex = new Map<string, string>();
  private actorText = new Map<string, string>();
  private rawActors = new Set<string>();
  private sequence = 0;
  private run = 0;
  private _revision = 0;
  private _evicted = 0;
  private _running = false;
  private _label = "Pronto";
  private _goal = "";
  constructor(private readonly capacity = 2000, private readonly maxChars = 8_000_000) {}

  get revision(): number { return this._revision; }
  get evicted(): number { return this._evicted; }
  get running(): boolean { return this._running || [...this.items.values()].some(e => e.state === "running"); }
  get label(): string {
    if (!this._running && this.running) return tr("Collaboratori in esecuzione", "Workers running");
    switch (this._label) {
      case "Pronto": return tr("Pronto", "Ready");
      case "Avvio": return tr("Avvio", "Starting");
      case "Interrotto": return tr("Interrotto", "Interrupted");
      case "In attesa del prossimo messaggio": return tr("In attesa del prossimo messaggio", "Waiting for the next message");
      default: return this._label;
    }
  }
  get goal(): string { return this._goal; }
  entries(): readonly ReviewEntry[] { return [...this.items.values()]; }
  get(id: string): ReviewEntry | undefined { return this.items.get(id); }

  begin(goal: string): void {
    this.sessions.begin(goal);
    this.run += 1;
    this._running = true;
    this._label = "Avvio";
    this._goal = goal;
    this._revision += 1;
  }

  finish(interrupted = false): void {
    this.sessions.finish();
    for (const entry of this.items.values()) {
      if (entry.state === "running" && entry.actor === "Talos") this.put({ ...entry, state: "stopped", endedAt: Date.now() });
    }
    this._running = false;
    this._label = interrupted ? tr("Interrotto", "Stopped") : tr("In attesa del prossimo messaggio", "Waiting for the next message");
    this._revision += 1;
  }

  reset(history: readonly Message[] = []): void {
    this.sessions.reset();
    this.items.clear();
    this.sizes.clear();
    this.retainedChars = 0;
    this.callIndex.clear();
    this.actorText.clear();
    this.rawActors.clear();
    this.sequence = 0;
    this.run = 0;
    this._evicted = 0;
    this._running = false;
    this._label = "Pronto";
    this._goal = "";
    const succeeded = new Set(history.flatMap(message => message.content.flatMap(part => part.type === "tool_result" && !part.isError ? [part.callId] : [])));
    for (const message of history) {
      if (message.role === "user"&&!message.isMeta&&message.origin?.kind!=="plugin"&&!hiddenConversationMessage(message)) this._goal = unmarkPasted(message.content.filter(p => p.type === "text").map(p => p.text).join("\n"));
      for (const part of message.content) {
        if (part.type === "tool_call") this.record({ type: "tool_call", call: recordedCall(part, succeeded) }, undefined);
        else if (part.type === "tool_result") this.record({ type: "tool_result", result: part }, undefined);
      }
    }
    for (const e of this.items.values()) {
      this.put({ ...e, startedAt: undefined, endedAt: undefined, state: e.state === "running" ? "stopped" : e.state });
    }
    this._revision += 1;
  }

  toolEntry(callId: string): ReviewEntry | undefined {
    return this.items.get(this.callIndex.get(`Talos:${callId}`) ?? this.callId(callId));
  }

  change(callId: string, change: ReviewChange): void {
    const id = this.callIndex.get(`Talos:${callId}`) ?? this.callId(callId);
    const entry = this.items.get(id);
    if (entry) this.put({ ...entry, change });
  }

  record(event: AgentEvent, at: number | undefined = Date.now(), actor = "Talos"): void {
    if (event.type === "kingdom" && (event.phase === "tool" || event.phase === "say" || event.phase === "inbox")
      && this.rawActors.has(event.slug)) return;
    this.sessions.record(event, at, actor);
    switch (event.type) {
      case "status": this._label = oneLine(event.label); this._revision += 1; break;
      case "turn_start": this._label = tr("Elaborazione", "Working"); this._revision += 1; break;
      case "text":
        { const label = tr("Scrive la risposta", "Writing the answer"); if (this._label !== label) { this._label = label; this._revision += 1; } }
        break;
      case "tool_call": {
        const call = event.call;
        if (actor === "Talos") this._label = `${reviewTitle(call.name)} · ${callTarget(call)}`;
        const id = this.callId(call.id, actor);
        this.callIndex.set(`${actor}:${call.id}`, id);
        this.put({ id, kind: "tool", title: reviewTitle(call.name), tool: call.name,
          target: callTarget(call), actor, state: "running", startedAt: at,
          input: call.input, parentId: event.parentId });
        break;
      }
      case "tool_result": {
        if (actor === "Talos") this._label = tr("Elaborazione", "Working");
        const id = this.callIndex.get(`${actor}:${event.result.callId}`) ?? this.callId(event.result.callId, actor);
        const entry = this.items.get(id);
        const input = entry?.input;
        const editing = entry?.tool === "edit_file";
        const writing = entry?.tool === "write_file";
        const change: ReviewChange | undefined = !event.result.isError && input && (editing || writing)
          ? { before: editing ? editFragments(input).before : undefined,
            after: editing ? editFragments(input).after : String(input["content"] ?? ""),
            scope: editing ? "fragment" : input["append"] === true ? "append" : "reported" }
          : undefined;
        this.put({ ...(entry ?? { id, kind: "tool", title: "Risultato", target: event.result.callId, actor }),
          state: event.result.isError ? (event.result._meta?.["talosArgsRetry"] === true ? "stopped" : "error") : "ok", output: event.result.output, endedAt: at,
          ...(change ? { change } : {}) });
        break;
      }
      case "error": this.notice(tr("Errore", "Error"), runtimeError(event.message), "error", at, actor); break;
      case "compacted": this.notice(tr("Contesto riassunto", "Context summarized"), `Stima locale: ${event.tokensBefore} → ${event.tokensAfter} token.\n${event.anchors?.join("\n") ?? ""}`, "info", at); break;
      case "user_message": this.notice(tr("Messaggio ricevuto", "Message received"), event.text, "info", event.at); break;
      case "workspace_message": this.notice(tr("Sessione {p0}", "Session {p0}", { p0: event.message.fromLabel }), event.message.text, "info", at); break;
      case "kingdom": this.recordKingdom(event, at); break;
    }
  }

  recordActor(actor: string, event: AgentEvent): void {
    this.rawActors.add(actor);
    if (event.type === "status" || event.type === "text") this.sessions.record(event, Date.now(), actor);
    if (event.type === "status") {
      this.put({ id: `status:${this.run}:${actor}`, kind: "notice", actor, title: "Stato",
        target: oneLine(event.label), output: event.label, state: "info", startedAt: Date.now() });
      return;
    }
    if (event.type === "text") {
      const text = (this.actorText.get(actor) ?? "") + event.delta;
      this.actorText.set(actor, text);
      this.put({ id: `stream:${this.run}:${actor}`, kind: "notice", actor, title: tr("Scrive la risposta", "Writing the answer"),
        target: tr("Scrive un aggiornamento", "Writing an update"), output: text, state: "info", startedAt: Date.now() });
      return;
    }
    if (event.type === "tool_call" || event.type === "done" || event.type === "error") {
      const text = this.actorText.get(actor);
      if (text?.trim()) this.notice("Aggiornamento", text, "info", Date.now(), actor);
      this.actorText.delete(actor);
      this.remove(`stream:${this.run}:${actor}`);
    }
    if (event.type === "turn_start" || event.type === "done" || event.type === "error") {
      this.record({ type: "kingdom", phase: "vassal", slug: actor,
        state: event.type === "turn_start" ? "active" : event.type === "done" ? "done" : "error",
        ...(event.type === "error" ? { label: runtimeError(event.message) } : {}) });
    }
    if (event.type === "done" || event.type === "error") this.finishActor(actor);
    this.record(event, Date.now(), actor);
  }

  private recordKingdom(e: Extract<AgentEvent, { type: "kingdom" }>, at?: number): void {
    if (e.phase === "start") {
      for (const member of e.castles) {
        this.put({ id: `team:${this.run}:${member.slug}`, kind: "team", title: member.slug,
          actor: member.slug, target: member.goal, role: member.role, parent: member.parent,
          state: "info", output: member.after.length ? `In coda · dopo ${member.after.join(", ")}` : "In coda", startedAt: at });
      }
    } else if (e.phase === "tool") {
      const key = `${e.slug}:${e.callId}`;
      const id = e.state === "start" ? this.callId(e.callId, e.slug) : this.callIndex.get(key) ?? this.callId(e.callId, e.slug);
      this.callIndex.set(key, id);
      const prev = this.items.get(id);
      this.put({ ...prev, id, kind: "tool", title: reviewTitle(e.tool), tool: e.tool, actor: e.slug,
        target: e.command ?? e.args ?? prev?.target ?? e.tool,
        state: e.state === "start" ? "running" : e.state === "error" ? "error" : "ok",
        startedAt: prev?.startedAt ?? e.at, endedAt: e.state === "start" ? undefined : e.at,
        input: e.command ? { command: e.command } : prev?.input ?? { argomenti: e.args ?? "" },
        output: e.output ?? prev?.output });
    } else if (e.phase === "file") {
      this.put({ id: `file:${++this.sequence}`, kind: "file", title: tr("Modifica segnalata", "Reported change"), target: e.path,
        actor: e.slug, state: "info", startedAt: at, output: tr("Modifica riferita dal collaboratore: potrebbe non essere completa.", "Change reported by the agent: it may not be complete."),
        change: e.edit ? { before: e.edit.oldString, after: e.edit.newString ?? e.edit.content ?? "", scope: "reported" } : undefined });
    } else if (e.phase === "vassal") {
      const id = this.actorId(e.slug);
      const prev = this.items.get(id);
      this.put({ ...prev, id, kind: "team", title: e.slug, actor: e.slug,
        target: e.goal ?? prev?.target ?? e.label ?? "Collaboratore",
        role: e.role ?? prev?.role, parent: e.parent ?? prev?.parent,
        output: e.label ?? prev?.output, startedAt: prev?.startedAt ?? at,
        state: e.state === "error" ? "error" : e.state === "done" ? "ok" : "running",
        endedAt: e.state === "done" || e.state === "error" ? at : undefined });
      if (e.state === "done" || e.state === "error") this.finishActor(e.slug);
    } else if (e.phase === "end") {
      for (const report of e.reports) {
        const id = this.actorId(report.slug);
        const prev = this.items.get(id);
        this.put({ ...prev, id, kind: "team", title: report.slug, actor: report.slug,
          target: prev?.target ?? report.role ?? "Collaboratore", endedAt: at,
          state: report.ok ? "ok" : "error", output: [report.summary, report.error].filter(Boolean).join("\n") });
        this.finishActor(report.slug);
      }
    } else if (e.phase === "say" || e.phase === "note" || e.phase === "notice" || e.phase === "message" || e.phase === "inbox") {
      const actor = "slug" in e ? e.slug : "from" in e ? e.from : "Talos";
      this.notice(e.phase === "message" ? `${agentLabel(actor)} → ${agentLabel(e.to)}` : e.phase === "inbox" ? `Messaggio ${e.state === "read" ? "letto" : "in coda"}` : "Aggiornamento", e.text, "info", at, actor);
    } else if (e.phase === "task") {
      const id = `task:${this.run}:${e.slug}:${e.workstreamId}:${e.taskRef}`;
      this.put({ id, kind: "team", title: e.taskRef, target: e.workstreamId, actor: e.slug,
        state: e.status === "completed" ? "ok" : e.status === "failed" ? "error" : e.status === "running" ? "running" : "info", startedAt: e.at });
    } else if (e.phase === "usage") {
      this.put({ id: `usage:${this.run}:${e.slug}`, kind: "team", title: "Consumi", target: e.slug, actor: e.slug,
        state: "info", startedAt: e.at, output: `Input: ${e.inputTokens}\nOutput: ${e.outputTokens}\nTotale: ${e.totalTokens}\nTurni: ${e.turns}` +
          (e.costUsd === undefined ? "" : `\nCosto USD: ${e.costUsd}`) });
    }
  }

  private actorId(actor: string): string {
    return [...this.items.values()].find(e => e.id.startsWith("team:") && e.actor === actor && e.state === "running")?.id ?? `team:${this.run}:${actor}`;
  }
  private finishActor(actor: string): void {
    for (const entry of this.items.values()) {
      if (entry.actor === actor && entry.state === "running") this.put({ ...entry, state: "stopped", endedAt: Date.now() });
    }
  }

  private callId(id: string, actor = "Talos"): string { return `call:${this.run}:${actor}:${id}`; }
  private notice(title: string, output: string, state: ReviewState, at?: number, actor = "Talos"): void {
    this.put({ id: `notice:${++this.sequence}`, kind: "notice", title, target: oneLine(output).slice(0, 200), actor, state, output, startedAt: at });
  }
  private put(entry: ReviewEntry): void {
    const size = textSize(entry);
    this.retainedChars += size - (this.sizes.get(entry.id) ?? 0);
    this.sizes.set(entry.id, size);
    this.items.set(entry.id, entry);
    while (this.items.size > this.capacity || this.retainedChars > this.maxChars) {
      const oldest = [...this.items.values()].find(e => e.state !== "running");
      if (oldest) {
        this.remove(oldest.id);
        for (const [key, id] of this.callIndex) if (id === oldest.id) this.callIndex.delete(key);
        this._evicted += 1;
      } else break;
    }
    this._revision += 1;
  }

  private remove(id: string): void {
    this.retainedChars -= this.sizes.get(id) ?? 0;
    this.sizes.delete(id);
    this.items.delete(id);
  }
}
