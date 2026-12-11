import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { MemoryStore } from "./memory-store.js";


export type PlanTaskStatus = "pending" | "running" | "completed" | "failed" | "suspended";

export interface PlanTask {
  readonly id: string;
  readonly bit: number;
  readonly mask: string;
  readonly title: string;
  readonly status: PlanTaskStatus;
  readonly evidence?: readonly string[];
  readonly tokens?: number;
  readonly ms?: number;
  readonly notes?: readonly string[];
  readonly skills?: readonly string[];
  readonly weight?: number;
  readonly files?: readonly string[];
  readonly compact?: boolean;
}

export interface TaskMeta {
  readonly title: string;
  readonly skills: readonly string[];
  readonly weight?: number;
  readonly files: readonly string[];
  readonly compact: boolean;
}

export function parseTaskTokens(raw: string): TaskMeta {
  const skills = new Set<string>();
  const files = new Set<string>();
  let weight: number | undefined;
  let compact = false;
  let title = raw;

  title = title.replace(/@skill:\s*([A-Za-z0-9_,:\-]+)/gi, (_m, list: string) => {
    for (const s of list.split(",").map((x) => x.trim()).filter(Boolean)) skills.add(s);
    return "";
  });
  title = title.replace(/@file:\s*([^\s]+)/gi, (_m, list: string) => {
    for (const f of list.split(",").map((x) => x.trim()).filter(Boolean)) files.add(f);
    return "";
  });
  title = title.replace(/@w:\s*(\d)/gi, (_m, n: string) => {
    const v = Number(n);
    if (v >= 1 && v <= 5) weight = v;
    return "";
  });
  title = title.replace(/@compact\b/gi, () => { compact = true; return ""; });

  return {
    title: title.replace(/\s{2,}/g, " ").trim(),
    skills: [...skills],
    files: [...files],
    weight,
    compact,
  };
}

export interface CastlePlan {
  readonly slug: string;
  readonly title: string;
  readonly maskTarget: string;
  readonly custom: true;
  readonly tasks: readonly PlanTask[];
  readonly notes?: readonly string[];
  readonly skills?: readonly string[];
  readonly after?: string;
}

export interface KingdomPlan {
  readonly castles: readonly CastlePlan[];
}

function hexMask(value: number): string {
  return `0x${value.toString(16).padStart(4, "0")}`;
}

function buildCastle(slug: string, title: string, taskTitles: readonly string[], after?: string): CastlePlan {
  const raw = taskTitles.map((t) => t.trim()).filter(Boolean).slice(0, 16);
  const tasks: PlanTask[] = raw.map((t, i) => {
    const meta = parseTaskTokens(t);
    return {
      id: `T${String(i + 1).padStart(2, "0")}`,
      bit: i,
      mask: hexMask(1 << i),
      title: meta.title || t,
      status: "pending",
      ...(meta.skills.length ? { skills: meta.skills } : {}),
      ...(meta.files.length ? { files: meta.files } : {}),
      ...(meta.weight ? { weight: meta.weight } : {}),
      ...(meta.compact ? { compact: true } : {}),
    };
  });
  return {
    slug: slug.trim() || "master",
    title: title.trim() || slug.trim() || "gruppo",
    maskTarget: hexMask(tasks.length ? (1 << tasks.length) - 1 : 0),
    custom: true,
    tasks,
    ...(after && after.trim() ? { after: after.trim() } : {}),
  };
}

export class GobidGroupPlanStore {
  private kingdom: KingdomPlan = { castles: [] };

  private memoryStore?: MemoryStore;
  private get memory(): MemoryStore { return this.memoryStore ??= this.openMemory(); }

  private constructor(private readonly file: string, private readonly openMemory: () => MemoryStore) {}

  static version(sessionDir: string, sessionId: string): string {
    try {
      const st = statSync(join(sessionDir, `${sessionId}.castle.json`), { bigint: true });
      return `${st.mtimeNs}:${st.ctimeNs}:${st.size}:${st.ino}`;
    } catch { return "none"; }
  }

  static open(sessionDir: string, sessionId: string, options: { strict?: boolean } = {}): GobidGroupPlanStore {
    const store = new GobidGroupPlanStore(join(sessionDir, `${sessionId}.castle.json`), () => MemoryStore.open(sessionDir, sessionId));
    if (existsSync(store.file)) {
      try {
        const raw = JSON.parse(readFileSync(store.file, "utf8")) as Partial<KingdomPlan> & Partial<CastlePlan>;
        if (options.strict) {
          const castles = raw && (Array.isArray(raw.castles) ? raw.castles : Array.isArray(raw.tasks) ? [raw] : null);
          if (!castles || !castles.every(validStoredCastle)
            || new Set(castles.map((castle) => castle.slug)).size !== castles.length) {
            throw new Error("formato del piano non valido");
          }
        }
        if (raw && Array.isArray((raw as KingdomPlan).castles)) {
          store.kingdom = { castles: (raw as KingdomPlan).castles };
        } else if (raw && Array.isArray((raw as CastlePlan).tasks)) {
          store.kingdom = { castles: [raw as CastlePlan] };
        }
      } catch (error) {
        if (options.strict) throw new Error(`piano illeggibile (${store.file}): ${(error as Error).message}`);
      }
    }
    return store;
  }

  castles(): readonly CastlePlan[] {
    return this.kingdom.castles;
  }

  hasAny(): boolean {
    return this.kingdom.castles.length > 0;
  }

  runningTaskRef(): string | null {
    for (const c of this.kingdom.castles) {
      const t = c.tasks.find((task) => task.status === "running");
      if (t) return `${c.slug}/${t.id}`;
    }
    return null;
  }

  setCastle(slug: string, title: string, taskTitles: readonly string[], after?: string): CastlePlan {
    const castle = buildCastle(slug, title, taskTitles, after);
    const rest = this.kingdom.castles.filter((c) => c.slug !== castle.slug);
    this.kingdom = { castles: [...rest, castle] };
    this.persist();
    this.memory.append(castleEvent("plan.castle.set", castle));
    return castle;
  }

  mark(slug: string, idOrBit: string, status: PlanTaskStatus, evidence?: string): PlanTask | null {
    const target = (slug || "master").trim();
    let hit: PlanTask | null = null;
    const castles = this.kingdom.castles.map((c) => {
      if (c.slug !== target) return c;
      const tasks = c.tasks.map((t) => {
        if (t.id.toLowerCase() === idOrBit.trim().toLowerCase() || String(t.bit) === idOrBit.trim()) {
          const proof = evidence?.trim();
          const restart = status === "pending" || status === "failed" || status === "suspended"
            || (status === "running" && t.status !== "running");
          const previousEvidence = restart ? [] : (t.evidence ?? []);
          hit = {
            ...t,
            status,
            ...(restart ? { evidence: [], tokens: undefined, ms: undefined } : {}),
            ...(proof ? { evidence: [...previousEvidence, proof].slice(-8) } : {}),
          };
          return hit;
        }
        return t;
      });
      return { ...c, tasks };
    });
    this.kingdom = { castles };
    if (hit) {
      this.persist();
      this.memory.append(taskEvent("plan.task.marked", target, hit));
    }
    return hit;
  }

  addEvidence(slug: string, idOrBit: string, evidence: string): PlanTask | null {
    const target = (slug || "master").trim();
    const proof = evidence.trim();
    if (!proof) return null;
    let hit: PlanTask | null = null;
    const castles = this.kingdom.castles.map((c) => {
      if (c.slug !== target) return c;
      const tasks = c.tasks.map((t) => {
        if (t.id.toLowerCase() !== idOrBit.trim().toLowerCase() && String(t.bit) !== idOrBit.trim()) return t;
        const previous = t.evidence ?? [];
        const evidenceRows = previous.at(-1) === proof ? previous : [...previous, proof].slice(-8);
        hit = { ...t, evidence: evidenceRows };
        return hit;
      });
      return { ...c, tasks };
    });
    this.kingdom = { castles };
    if (hit) {
      this.persist();
      this.memory.append(taskEvent("plan.task.evidence", target, hit));
    }
    return hit;
  }

  setRoomTokens(slug: string, idOrBit: string, tokens: number): void {
    this.setRoomMetrics(slug, idOrBit, { tokens });
  }

  setRoomMetrics(slug: string, idOrBit: string, metrics: { tokens?: number; ms?: number }): void {
    const target = (slug || "master").trim();
    let touched = false;
    const castles = this.kingdom.castles.map((c) => {
      if (c.slug !== target) return c;
      const tasks = c.tasks.map((t) => {
        if (t.id.toLowerCase() === idOrBit.trim().toLowerCase() || String(t.bit) === idOrBit.trim()) {
          touched = true;
          return {
            ...t,
            ...(metrics.tokens !== undefined ? { tokens: metrics.tokens } : {}),
            ...(metrics.ms !== undefined ? { ms: metrics.ms } : {}),
          };
        }
        return t;
      });
      return { ...c, tasks };
    });
    this.kingdom = { castles };
    if (touched) {
      this.persist();
      this.memory.append({
        type: "plan.task.metrics",
        domain: "plan",
        subject: `${target}/${idOrBit.trim()}`,
        summary: `metriche attivita ${target}/${idOrBit.trim()}`,
        body: [`tokens=${metrics.tokens ?? ""}`, `ms=${metrics.ms ?? ""}`].filter((x) => !x.endsWith("=")).join(" "),
        terms: [target, idOrBit, "metriche", "tokens", "durata"],
        links: [{ rel: "updates", target: `${target}/${idOrBit.trim()}`, domain: "plan" }],
        payload: { castle: target, task: idOrBit.trim(), metrics },
      });
    }
  }

  addTasks(slug: string, taskTitles: readonly string[]): readonly PlanTask[] {
    const target = (slug || "master").trim();
    const castle = this.kingdom.castles.find((c) => c.slug === target);
    if (!castle) return [];
    const base = castle.tasks.length;
    const room = Math.max(0, 30 - base);
    const titles = taskTitles.map((t) => t.trim()).filter(Boolean).slice(0, room);
    if (!titles.length) return [];
    const added: PlanTask[] = titles.map((t, i) => {
      const bit = base + i;
      const meta = parseTaskTokens(t);
      return {
        id: `T${String(bit + 1).padStart(2, "0")}`,
        bit,
        mask: hexMask(1 << bit),
        title: meta.title || t,
        status: "pending" as PlanTaskStatus,
        ...(meta.skills.length ? { skills: meta.skills } : {}),
        ...(meta.files.length ? { files: meta.files } : {}),
        ...(meta.weight ? { weight: meta.weight } : {}),
        ...(meta.compact ? { compact: true } : {}),
      };
    });
    const tasks = [...castle.tasks, ...added];
    const next: CastlePlan = { ...castle, tasks, maskTarget: hexMask((1 << tasks.length) - 1) };
    this.kingdom = { castles: this.kingdom.castles.map((c) => (c.slug === target ? next : c)) };
    this.persist();
    this.memory.append({
      type: "plan.tasks.added",
      domain: "plan",
      subject: target,
      summary: `aggiunte ${added.length} attivita a ${target}`,
      body: added.map((t) => `${t.id}: ${t.title}`).join("\n"),
      terms: [target, ...added.flatMap((t) => [t.id, t.title])],
      links: added.map((t) => ({ rel: "contains", target: `${target}/${t.id}`, domain: "plan" })),
      payload: { castle: target, tasks: added },
    });
    return added;
  }

  addNote(slug: string, idOrBit: string | null, note: string): boolean {
    const target = (slug || "master").trim();
    const text = note.trim();
    if (!text) return false;
    let touched = false;
    const castles = this.kingdom.castles.map((c) => {
      if (c.slug !== target) return c;
      if (!idOrBit) { touched = true; return { ...c, notes: [...(c.notes ?? []), text] }; }
      const tasks = c.tasks.map((t) => {
        if (t.id.toLowerCase() === idOrBit.trim().toLowerCase() || String(t.bit) === idOrBit.trim()) {
          touched = true;
          return { ...t, notes: [...(t.notes ?? []), text] };
        }
        return t;
      });
      return { ...c, tasks };
    });
    this.kingdom = { castles };
    if (touched) {
      this.persist();
      const subject = noteSubject(target, idOrBit);
      this.memory.append({
        type: "note.added",
        domain: "notes",
        subject,
        summary: text,
        body: text,
        terms: [target, idOrBit ?? "", ...text.split(/\s+/)],
        links: [{ rel: "annotates", target: subject, domain: "plan" }],
        payload: { castle: target, task: idOrBit, note: text },
      });
    }
    return touched;
  }

  bindSkills(slug: string, idOrBit: string | null, skills: readonly string[]): boolean {
    const target = (slug || "master").trim();
    const add = skills.map((s) => s.trim()).filter(Boolean);
    if (!add.length) return false;
    const merge = (cur: readonly string[] | undefined): string[] => [...new Set([...(cur ?? []), ...add])];
    let touched = false;
    const castles = this.kingdom.castles.map((c) => {
      if (c.slug !== target) return c;
      if (!idOrBit) { touched = true; return { ...c, skills: merge(c.skills) }; }
      const tasks = c.tasks.map((t) => {
        if (t.id.toLowerCase() === idOrBit.trim().toLowerCase() || String(t.bit) === idOrBit.trim()) {
          touched = true;
          return { ...t, skills: merge(t.skills) };
        }
        return t;
      });
      return { ...c, tasks };
    });
    this.kingdom = { castles };
    if (touched) {
      this.persist();
      const subject = noteSubject(target, idOrBit);
      this.memory.append({
        type: "skill.bound",
        domain: "skills",
        subject,
        summary: `skill abbinate: ${add.join(", ")}`,
        body: add.join("\n"),
        terms: [target, idOrBit ?? "", ...add],
        links: [
          { rel: "prepares", target: subject, domain: "plan" },
          ...add.map((skill) => ({ rel: "uses", target: skill, domain: "skills" })),
        ],
        payload: { castle: target, task: idOrBit, skills: add },
      });
    }
    return touched;
  }

  setAfter(slug: string, after: string): boolean {
    const target = (slug || "master").trim();
    let touched = false;
    const castles = this.kingdom.castles.map((c) => {
      if (c.slug !== target) return c;
      touched = true;
      return { ...c, after: after.trim() || undefined };
    });
    this.kingdom = { castles };
    if (touched) {
      this.persist();
      this.memory.append({
        type: "plan.after.set",
        domain: "plan",
        subject: target,
        summary: `${target} dopo ${after.trim()}`,
        body: `@after[${target}]: ${after.trim()}`,
        terms: [target, after.trim(), "after", "dipendenza"],
        links: [{ rel: "after", target: after.trim(), domain: "plan" }],
        payload: { castle: target, after: after.trim() },
      });
    }
    return touched;
  }

  castle(slug: string): CastlePlan | undefined {
    return this.kingdom.castles.find((c) => c.slug === (slug || "master").trim());
  }

  clear(): void {
    this.kingdom = { castles: [] };
    try {
      if (existsSync(this.file)) rmSync(this.file);
    } catch {
    }
    this.memory.append({
      type: "plan.cleared",
      domain: "plan",
      subject: "kingdom",
      summary: "piano cancellato",
      body: "",
      terms: ["piano", "clear"],
      payload: {},
    });
  }

  private persist(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(this.kingdom, null, 2) + "\n", "utf8");
      renameSync(temporary, this.file);
    } finally {
      try { rmSync(temporary, { force: true }); } catch { }
    }
  }
}

function validStoredCastle(value: unknown): value is CastlePlan {
  if (!value || typeof value !== "object") return false;
  const castle = value as CastlePlan;
  const strings = (items: unknown): boolean => items === undefined
    || (Array.isArray(items) && items.every((item) => typeof item === "string"));
  return typeof castle.slug === "string" && Boolean(castle.slug.trim()) && typeof castle.title === "string"
    && (castle.after === undefined || typeof castle.after === "string") && strings(castle.notes) && strings(castle.skills)
    && Array.isArray(castle.tasks) && castle.tasks.every((task) => task && typeof task.id === "string"
      && typeof task.title === "string" && ["pending", "running", "completed", "failed", "suspended"].includes(task.status)
      && strings(task.evidence) && strings(task.notes) && strings(task.files) && strings(task.skills))
    && new Set(castle.tasks.map((task) => task.id)).size === castle.tasks.length;
}

function noteSubject(castle: string, idOrBit: string | null): string {
  return idOrBit ? `${castle}/${idOrBit.trim()}` : castle;
}

function castleEvent(type: string, castle: CastlePlan) {
  return {
    type,
    domain: "plan",
    subject: castle.slug,
    summary: castle.title,
    body: castle.tasks.map((t) => `${t.id}: ${t.title} [${t.status}]`).join("\n"),
    terms: [castle.slug, castle.title, ...castle.tasks.flatMap((t) => [t.id, t.title])],
    links: castle.tasks.map((t) => ({ rel: "contains", target: `${castle.slug}/${t.id}`, domain: "plan" })),
    payload: { castle },
  };
}

function taskEvent(type: string, castle: string, task: PlanTask) {
  return {
    type,
    domain: "plan",
    subject: `${castle}/${task.id}`,
    summary: `${task.status}: ${task.title}`,
    body: `@task[${castle}/${task.id}]: status=${task.status}, title="${task.title}"${task.evidence?.length ? `, evidence="${task.evidence.join(" | ")}"` : ""}`,
    terms: [castle, task.id, task.status, task.title],
    links: [{ rel: "belongs_to", target: castle, domain: "plan" }],
    payload: { castle, task, evidence: task.evidence ?? [] },
  };
}
