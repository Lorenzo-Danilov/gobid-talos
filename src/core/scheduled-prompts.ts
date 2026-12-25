import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { talosConfigDir } from "./env-paths.js";
import { readConfigObject, updateConfigObject } from "./config-storage.js";
import { runtimeEvents } from "./runtime-events.js";
import { processIdentity } from "./process-identity.js";
import type { ScheduledWorkflow } from "./scheduled-workflow.js";

export interface ScheduledPrompt { readonly id: string; readonly sessionId: string; readonly prompt: string; readonly createdAt: number; readonly expiresAt: number; readonly everySeconds?: number; readonly cron?: string; readonly timeZone: string; nextAt: number; active: boolean; lastAt?: number; readonly updatedAt?: number; readonly workflow?: ScheduledWorkflow; readonly stopped?: "changed"; readonly cancelled?: true }
function cronPart(source: string, min: number, max: number): Set<number> {
  const values = new Set<number>();
  for (const branch of source.split(",")) {
    const match = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(branch); if (!match) throw new Error("Campo cron non valido");
    const range = match[1] === "*" ? [min, max] : match[1]!.split("-").map(Number), start = range[0]!, end = range[1] ?? (match[2] ? max : start), step = Number(match[2] ?? 1);
    if (start < min || end > max || end < start || step < 1 || step > max - min + 1) throw new Error("Intervallo cron non valido");
    for (let value = start; value <= end; value += step) values.add(value);
  }
  return values;
}
export function nextCron(expression: string, after: number, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone): number {
  const parts = expression.trim().split(/\s+/); if (parts.length !== 5) throw new Error("Cron richiede cinque campi: minuti ore giorno mese settimana");
  const fields = [cronPart(parts[0]!, 0, 59), cronPart(parts[1]!, 0, 23), cronPart(parts[2]!, 1, 31), cronPart(parts[3]!, 1, 12), cronPart(parts[4]!, 0, 7)];
  if (fields[4]!.has(7)) fields[4]!.add(0);
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone, minute: "numeric", hour: "numeric", hourCycle: "h23", day: "numeric", month: "numeric", weekday: "short" });
  for (let at = Math.floor(after / 60000) * 60000 + 60000, count = 0; count < 1100000; at += 60000, count++) {
    const clock = Object.fromEntries(formatter.formatToParts(at).map(part => [part.type, part.value]));
    const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(clock["weekday"]!);
    const day = fields[2]!.has(Number(clock["day"])), week = fields[4]!.has(weekday), matchesDay = parts[2] === "*" || parts[4] === "*" ? day && week : day || week;
    if (matchesDay && fields[0]!.has(Number(clock["minute"])) && fields[1]!.has(Number(clock["hour"])) && fields[3]!.has(Number(clock["month"]))) return at;
    if (!matchesDay || !fields[1]!.has(Number(clock["hour"])) || !fields[3]!.has(Number(clock["month"]))) { const skip = Math.max(1, 30 - Number(clock["minute"]) % 30); at += (skip - 1) * 60000; count += skip - 1; }
  }
  throw new Error("Cron senza occorrenze nei prossimi due anni");
}
export interface ScheduledDelivery { readonly id: string; readonly task: ScheduledPrompt; state: "queued" | "running" | "completed" | "failed"; readonly owner?: { token: string; pid: number; identity: string }; readonly error?: string }
interface Timing { readonly everySeconds?: number; readonly cron?: string; readonly timeZone: string; readonly nextAt: number }
const TIMING_KEYS = ["every_seconds", "cron", "at"] as const;
function scheduledText(value: unknown): string {
  const prompt = String(value ?? "").trim(); if (!prompt || prompt.length > 16000) throw new Error("Prompt pianificato non valido");
  return prompt;
}
function readTiming(input: Readonly<Record<string, unknown>>, now: number, zone?: string): Timing {
  const every = input["every_seconds"] === undefined ? undefined : Number(input["every_seconds"]), cron = typeof input["cron"] === "string" ? input["cron"] : undefined, at = input["at"] === undefined ? undefined : Date.parse(String(input["at"]));
  if ([every, cron, at].filter(value => value !== undefined).length !== 1) throw new Error("Indica every_seconds, cron oppure at");
  if (every !== undefined && (!Number.isFinite(every) || every < 1 || every > 30 * 86400)) throw new Error("Intervallo: 1 secondo–30 giorni");
  const timeZone = String(input["time_zone"] ?? zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone); new Intl.DateTimeFormat("en-US", { timeZone });
  const nextAt = cron ? nextCron(cron, now, timeZone) : every !== undefined ? now + every * 1000 : at!;
  if (!Number.isFinite(nextAt) || nextAt <= now) throw new Error("La prossima esecuzione deve essere nel futuro");
  return { everySeconds: every, cron, timeZone, nextAt };
}
function readExpiry(input: Readonly<Record<string, unknown>>, nextAt: number, now: number, current?: number): number {
  const expiresAt = input["expires_at"] !== undefined ? Date.parse(String(input["expires_at"])) : current !== undefined && current > nextAt ? current : Math.max(now + 3 * 86400000, nextAt + 60000);
  if (!Number.isFinite(expiresAt) || expiresAt <= nextAt || expiresAt > now + 366 * 86400000) throw new Error("Scadenza non valida o superiore a un anno");
  return expiresAt;
}
export function checkSchedule(input: Readonly<Record<string, unknown>>, now = Date.now()): void {
  if (input["prompt"] !== undefined) scheduledText(input["prompt"]);
  if (TIMING_KEYS.some(key => input[key] !== undefined)) readTiming(input, now);
}
export type ScheduledWorkflowStarter = (delivery: ScheduledDelivery, scheduler: ScheduledPrompts, token: string) => void;
export class ScheduledPrompts {
  private readonly file: string;
  constructor(env: NodeJS.ProcessEnv) { const directory = talosConfigDir(env); mkdirSync(directory, { recursive: true, mode: 0o700 }); this.file = join(directory, "scheduled-prompts.json"); }
  list(sessionId: string): readonly ScheduledPrompt[] { const entries = readConfigObject(this.file)["tasks"]; return (Array.isArray(entries) ? entries as ScheduledPrompt[] : []).filter(entry => entry.sessionId === sessionId); }
  create(sessionId: string, input: Readonly<Record<string, unknown>>, now = Date.now(), workflow?: ScheduledWorkflow): ScheduledPrompt {
    const prompt = scheduledText(workflow ? `Workflow ${workflow.name}` : input["prompt"]); if (!sessionId) throw new Error("Prompt pianificato non valido");
    const timing = readTiming(input, now);
    const task: ScheduledPrompt = { id: randomUUID(), sessionId, prompt, createdAt: now, expiresAt: readExpiry(input, timing.nextAt, now), ...timing, active: true, ...(workflow ? { workflow } : {}) };
    updateConfigObject(this.file, data => {
      const tasks = Array.isArray(data["tasks"]) ? data["tasks"] as ScheduledPrompt[] : [];
      if (tasks.filter(item => item.active && item.sessionId === sessionId).length >= 50) throw new Error("Massimo 50 prompt pianificati per sessione");
      if (workflow && tasks.some(item => item.active && item.expiresAt > now && item.workflow?.name === workflow.name && item.workflow.cwd === workflow.cwd)) throw new Error(`Il workflow ${workflow.name} e' gia' pianificato in questo progetto: modifica o annulla quella pianificazione`);
      return { ...data, tasks: [...tasks.filter(item => item.active || item.stopped && item.expiresAt > now || item.lastAt && item.lastAt > now - 86400000), task] };
    }); return task;
  }
  editable(id: string, sessionId: string): ScheduledPrompt {
    const task = this.list(sessionId).find(item => item.id === id && (item.active || item.stopped));
    if (!task) throw new Error("Pianificazione non attiva in questa sessione");
    return task;
  }
  update(id: string, sessionId: string, input: Readonly<Record<string, unknown>>, now = Date.now(), workflow?: ScheduledWorkflow): ScheduledPrompt {
    const current = this.editable(id, sessionId);
    if (current.workflow && input["prompt"] !== undefined) throw new Error("Questa pianificazione avvia un workflow: si modifica il workflow, non il testo");
    if (Boolean(current.workflow) !== Boolean(workflow)) throw new Error("Una pianificazione non cambia tipo: annullala e creane una nuova");
    const newTiming = TIMING_KEYS.some(key => input[key] !== undefined);
    if (!newTiming && !workflow && ["prompt", "time_zone", "expires_at"].every(key => input[key] === undefined)) throw new Error("Indica cosa cambiare: prompt, orario, time_zone o expires_at");
    const prompt = input["prompt"] === undefined ? current.prompt : scheduledText(input["prompt"]);
    let saved: ScheduledPrompt | undefined;
    updateConfigObject(this.file, data => {
      const tasks = Array.isArray(data["tasks"]) ? data["tasks"] as ScheduledPrompt[] : [], live = tasks.find(item => item.id === id && item.sessionId === sessionId && (item.active || item.stopped));
      if (!live) throw new Error("Pianificazione non attiva in questa sessione");
      const timing = newTiming ? readTiming(input, now, live.timeZone)
        : live.cron && (input["time_zone"] !== undefined || live.nextAt <= now) ? readTiming({ cron: live.cron, time_zone: input["time_zone"] ?? live.timeZone }, now)
        : live.everySeconds && live.nextAt <= now ? readTiming({ every_seconds: live.everySeconds, time_zone: input["time_zone"] ?? live.timeZone }, now)
        : { everySeconds: live.everySeconds, cron: live.cron, timeZone: String(input["time_zone"] ?? live.timeZone), nextAt: live.nextAt };
      new Intl.DateTimeFormat("en-US", { timeZone: timing.timeZone });
      const { stopped: _stopped, ...rest } = live;
      const task: ScheduledPrompt = { ...rest, ...timing, prompt, expiresAt: readExpiry(input, timing.nextAt, now, live.expiresAt), active: true, updatedAt: now, ...(workflow ? { workflow } : {}) };
      saved = task;
      const deliveries = Array.isArray(data["deliveries"]) ? data["deliveries"] as ScheduledDelivery[] : [];
      return { ...data, tasks: tasks.map(item => item === live ? task : item),
        deliveries: deliveries.map(item => item.state === "queued" && item.task.id === id && item.task.sessionId === sessionId ? { ...item, task: { ...item.task, prompt, updatedAt: now, ...(workflow ? { workflow } : {}) } } : item) };
    });
    if (prompt !== current.prompt) runtimeEvents.discard(sessionId, event => event.source === "scheduled_prompt" && (event.data as { id?: string }).id === id);
    return saved!;
  }
  stop(id: string, sessionId: string): void {
    updateConfigObject(this.file, data => ({ ...data, tasks: (Array.isArray(data["tasks"]) ? data["tasks"] as ScheduledPrompt[] : []).map(task => task.id === id && task.sessionId === sessionId ? { ...task, active: false, stopped: "changed" as const } : task) }));
  }
  deliveries(sessionId: string): readonly ScheduledDelivery[] { const data = readConfigObject(this.file)["deliveries"]; return (Array.isArray(data) ? data as ScheduledDelivery[] : []).filter(item => item.task.sessionId === sessionId); }
  claim(id: string, sessionId: string, token: string): boolean {
    let claimed = false; const identity = processIdentity(process.pid); if (!identity) throw new Error("Identità processo non disponibile");
    updateConfigObject(this.file, data => ({ ...data, deliveries: (Array.isArray(data["deliveries"]) ? data["deliveries"] as ScheduledDelivery[] : []).map(item => {
      if (item.id !== id || item.task.sessionId !== sessionId || item.state !== "queued") return item;
      claimed = true; return { ...item, state: "running", owner: { token, pid: process.pid, identity } };
    }) })); return claimed;
  }
  recover(sessionId?: string, releasedToken?: string): void {
    const stale = (item: ScheduledDelivery) => item.state === "running" && (!sessionId || item.task.sessionId === sessionId)
      && (releasedToken ? item.owner?.token === releasedToken : !item.owner || processIdentity(item.owner.pid) !== item.owner.identity);
    const entries = readConfigObject(this.file)["deliveries"] as ScheduledDelivery[] | undefined;
    if (!Array.isArray(entries) || !entries.some(stale)) return;
    updateConfigObject(this.file, data => ({ ...data, deliveries: (data["deliveries"] as ScheduledDelivery[]).map(item => stale(item)
      ? { ...item, state: "failed", error: "Esecuzione interrotta: verifica i risultati prima di un retry esplicito; gli effetti potrebbero essere già avvenuti." } : item) }));
  }
  acknowledge(id: string, sessionId: string, success: boolean, token?: string, error?: string): void {
    updateConfigObject(this.file, data => ({ ...data, deliveries: (Array.isArray(data["deliveries"]) ? data["deliveries"] as ScheduledDelivery[] : []).map(item => item.id === id && item.task.sessionId === sessionId && (!token || item.state === "running" && item.owner?.token === token) ? { ...item, state: success ? "completed" : "failed", ...(error ? { error } : {}) } : item) }));
  }
  retry(id: string, sessionId: string): void {
    updateConfigObject(this.file, data => {
      const deliveries = Array.isArray(data["deliveries"]) ? data["deliveries"] as ScheduledDelivery[] : [];
      if (!deliveries.some(item => item.id === id && item.task.sessionId === sessionId && item.state === "failed" && item.task.expiresAt > Date.now())) throw new Error("Consegna fallita non disponibile o scaduta");
      return { ...data, deliveries: deliveries.map(item => { if (item.id !== id || item.task.sessionId !== sessionId) return item; const { owner: _owner, error: _error, ...rest } = item; return { ...rest, state: "queued" }; }) };
    });
  }
  cancel(id: string, sessionId: string): void {
    if (!this.list(sessionId).some(task => task.id === id)) throw new Error("Pianificazione non appartenente alla sessione");
    updateConfigObject(this.file, data => ({ ...data, tasks: (data["tasks"] as ScheduledPrompt[]).map(task => task.id === id && task.sessionId === sessionId ? { ...task, active: false, stopped: undefined, cancelled: true as const } : task), deliveries: (Array.isArray(data["deliveries"]) ? data["deliveries"] as ScheduledDelivery[] : []).filter(item => item.task.id !== id || item.task.sessionId !== sessionId) }));
    runtimeEvents.discard(sessionId, event => event.source === "scheduled_prompt" && (event.data as { id?: string }).id === id);
  }
  tick(sessionId: string, now = Date.now()): readonly ScheduledPrompt[] {
    const due: ScheduledPrompt[] = [];
    if (!this.list(sessionId).some(task => task.active && (task.nextAt <= now || task.expiresAt <= now))) return due;
    updateConfigObject(this.file, data => {
      const tasks = (Array.isArray(data["tasks"]) ? data["tasks"] as ScheduledPrompt[] : []).map(task => {
      if (task.sessionId !== sessionId || !task.active) return task;
      if (task.expiresAt <= now) return { ...task, active: false };
      if (task.nextAt > now) return task;
      due.push(task);
      return { ...task, lastAt: now, active: !!(task.everySeconds || task.cron), nextAt: task.cron ? nextCron(task.cron, now, task.timeZone) : task.everySeconds ? now + task.everySeconds * 1000 : task.nextAt };
      });
      const counts = new Map<string, number>();
      const deliveries = (Array.isArray(data["deliveries"]) ? data["deliveries"] as ScheduledDelivery[] : []).filter(item => item.state === "running" || item.task.expiresAt > now - 86400000).reverse().filter(item => { if (["queued", "running"].includes(item.state)) return true; const count = (counts.get(item.task.sessionId) ?? 0) + 1; counts.set(item.task.sessionId, count); return count <= 200; }).reverse();
      for (const task of due) if (!deliveries.some(item => item.task.id === task.id && item.task.sessionId === sessionId && ["queued", "running"].includes(item.state))) deliveries.push({ id: "schedule:" + task.id + ":" + task.nextAt, task, state: "queued" });
      return { ...data, tasks, deliveries };
    });
    return due;
  }
}
function outdated(event: { readonly id: string; readonly data: unknown }, delivery: ScheduledDelivery): boolean {
  const prompt = (event.data as { prompt?: unknown } | undefined)?.prompt;
  return prompt !== undefined && prompt !== delivery.task.prompt;
}
export function startScheduledPrompts(env: NodeJS.ProcessEnv, session: () => string, startWorkflow?: ScheduledWorkflowStarter): () => void {
  const scheduler = new ScheduledPrompts(env), token = randomUUID();
  const unclaim = runtimeEvents.onClaim(event => {
    const delivery = event.source === "scheduled_prompt" ? scheduler.deliveries(event.sessionId).find(item => item.id === event.id) : undefined;
    return delivery && !outdated(event, delivery) ? scheduler.claim(event.id, event.sessionId, token) : delivery ? false : undefined;
  });
  const unsubscribe = runtimeEvents.onSettled((event, success) => { if (event.source === "scheduled_prompt" && scheduler.deliveries(event.sessionId).some(item => item.id === event.id)) scheduler.acknowledge(event.id, event.sessionId, success, token); });
  const timer = setInterval(() => {
    try {
      const id = session(); scheduler.recover(id); scheduler.tick(id);
      for (const delivery of scheduler.deliveries(id).filter(item => item.state === "queued" && item.task.expiresAt > Date.now())) {
        const task = delivery.task;
        if (task.workflow) { startWorkflow?.(delivery, scheduler, token); continue; }
        runtimeEvents.publish(task.sessionId, "scheduled_prompt", { id: task.id, deliveryId: delivery.id, prompt: task.prompt, authorizedAt: task.updatedAt ?? task.createdAt, dueAt: task.nextAt, recovery: "Verify prior session results before repeating side effects after a restart." }, delivery.id);
      }
    } catch { }
  }, 1000); timer.unref(); return () => {
    clearInterval(timer); unsubscribe(); unclaim();
    try { scheduler.recover(undefined, token); } catch { }
  };
}
