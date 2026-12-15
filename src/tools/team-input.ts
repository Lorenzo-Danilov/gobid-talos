import { posix } from "node:path";
import type { SpawnAgentSpec, ToolContext } from "../core/types.js";
import { GobidGroupPlanStore } from "../gobidgroup/plan-store.js";
import { validateTeamGraph } from "../gobidgroup/team-scheduler.js";
import { planBlockers } from "../gobidgroup/plan-progress.js";
import type { CastlePlan, PlanTask } from "../gobidgroup/plan-store.js";
import { AGENT_ASSIGNMENT, type TeamMember } from "../gobidgroup/team-session.js";

export function memberSlug(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
}

export function parseTeamMembers(raw: unknown, ctx: ToolContext): readonly SpawnAgentSpec[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 32) throw new Error("members richiede da 1 a 32 collaboratori");
  const members = raw.map((value): SpawnAgentSpec => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("ogni collaboratore deve essere un oggetto");
    const m = value as Record<string, unknown>;
    const slug = memberSlug(stringField(m, "slug"));
    const goal = stringField(m, "mandate");
    const castle = stringField(m, "group") || stringField(m, "castle");
    if (!slug || (!goal && !castle)) throw new Error("ogni collaboratore richiede slug e mandate oppure group");
    const effort = stringField(m, "effort").toLowerCase();
    if (effort && !["low", "medium", "high", "max"].includes(effort)) throw new Error(`effort non valido: ${effort}`);
    const after = stringListField(m, "after").map(memberSlug);
    if (after.some((slug) => !slug)) throw new Error("dipendenza senza slug valido");
    const area = stringListField(m, "area").map((path) => posix.normalize(path.replaceAll("\\", "/")));
    if (area.some((path) => /[*?\[\]{}]/.test(path))) throw new Error("area richiede percorsi, non glob");
    const tasks = stringListField(m, "tasks");
    if (tasks.length && !castle) throw new Error("tasks richiede group");
    const tools = m["tools"];
    if (tools !== undefined && (!tools || typeof tools !== "object" || Array.isArray(tools))) throw new Error("tools deve essere un oggetto allow/deny");
    if (tools) for (const key of ["allow", "deny"]) knownTools(stringListField(tools as Record<string, unknown>, key), key, ctx);
    return {
      slug, goal,
      ...(castle ? { castle } : {}), ...(tasks.length ? { tasks } : {}),
      ...(area.length ? { area } : {}), ...(after.length ? { after: [...new Set(after)] } : {}),
      ...(stringField(m, "parent") ? { parent: stringField(m, "parent") } : {}),
      ...(stringField(m, "role") ? { role: stringField(m, "role") } : {}),
      ...(stringField(m, "model") ? { model: stringField(m, "model") } : {}),
      ...(effort ? { effort } : {}), ...(stringField(m, "instructions") ? { instructions: stringField(m, "instructions") } : {}),
      ...(tools ? { tools: {
        ...("allow" in tools ? { allow: stringListField(tools as Record<string, unknown>, "allow") } : {}),
        ...("deny" in tools ? { deny: stringListField(tools as Record<string, unknown>, "deny") } : {}),
      } } : {}),
    };
  });
  validateTeamGraph(members);
  if (!members.some((member) => member.castle)) return members;
  const scope = ctx.planStoreId ?? ctx.roomStoreId ?? ctx.sessionId;
  if (!ctx.sessionDir || !scope) throw new Error("lista non disponibile per assegnare gruppi e attivita");
  const store = GobidGroupPlanStore.open(ctx.sessionDir, scope, { strict: true });
  const owners = new Map<string, string>();
  const resolved = members.map((member): SpawnAgentSpec => {
    if (!member.castle) return member;
    const castle = store.castle(member.castle);
    if (!castle) throw new Error(`gruppo non trovato: ${member.castle}`);
    if (ctx.planCastle && ctx.planCastle !== castle.slug) throw new Error(`delega fuori dal gruppo assegnato: ${castle.slug}`);
    const tasks = selectTasks(castle, member.tasks);
    if (!tasks.length || tasks.every((task) => task.status === "completed")) throw new Error(`nessun task aperto: ${castle.slug}`);
    for (const task of tasks) {
      if (ctx.planTasks && !ctx.planTasks.includes(task.id)) throw new Error(`delega fuori dai task assegnati: ${castle.slug}/${task.id}`);
      const ref = `${castle.slug}/${task.id}`;
      const previous = owners.get(ref);
      if (previous) throw new Error(`task ${ref} assegnato sia a ${previous} sia a ${member.slug}`);
      owners.set(ref, member.slug);
    }
    const after = new Set(member.after ?? []);
    if (castle.after && store.castle(castle.after)?.tasks.some((task) => task.status !== "completed")) {
      const prerequisites = members.filter((candidate) => candidate.castle === castle.after);
      if (!prerequisites.length) throw new Error(`prerequisito ${castle.after} ancora aperto e non assegnato`);
      for (const prerequisite of prerequisites) after.add(prerequisite.slug);
    }
    if (castle.after && !store.castle(castle.after)) throw new Error(`prerequisito mancante: ${castle.after}`);
    return { ...member, tasks: tasks.map((task) => task.id), ...(after.size ? { after: [...after] } : {}),
      goal: member.goal || `${castle.title}: ${tasks.map((task) => `${task.id} ${task.title}`).join("; ")}` };
  });
  const completeDependencies = resolved.map((member): SpawnAgentSpec => {
    if (!member.castle) return member;
    const after = new Set(member.after ?? []);
    for (const blocker of planBlockers(store.castles(), member.castle)) {
      if (blocker.reason !== "incomplete") throw new Error(`prerequisito ${blocker.castle}: ${blocker.reason}`);
      for (const task of store.castle(blocker.castle)!.tasks.filter((task) => task.status !== "completed")) {
        const owner = owners.get(`${blocker.castle}/${task.id}`);
        if (!owner) throw new Error(`prerequisito non assegnato: ${blocker.castle}/${task.id}`);
        after.add(owner);
      }
    }
    return { ...member, ...(after.size ? { after: [...after] } : {}) };
  });
  validateTeamGraph(completeDependencies);
  return completeDependencies;
}

function selectTasks(castle: CastlePlan, refs?: readonly string[]): readonly PlanTask[] {
  if (!refs?.length) return castle.tasks.filter((task) => task.status !== "completed");
  const picked = refs.map((ref) => {
    const task = castle.tasks.find((task) => task.id.toLowerCase() === ref.toLowerCase() || String(task.bit) === ref);
    if (!task) throw new Error(`attivita non trovata: ${castle.slug}/${ref}`);
    return task;
  });
  return picked.filter((task, index) => picked.findIndex((other) => other.id === task.id) === index);
}

export function planScope(ctx: ToolContext): string | undefined {
  return ctx.planStoreId ?? ctx.roomStoreId ?? ctx.sessionId;
}

const finishedMember = (member: TeamMember): boolean => member.status === "completed" || member.status === "failed";

export function mandateStillOpen(ctx: ToolContext, castle?: string, refs?: readonly string[]): boolean {
  const scope = planScope(ctx);
  if (!castle || !ctx.sessionDir || !scope) return true;
  try {
    const plan = GobidGroupPlanStore.open(ctx.sessionDir, scope).castle(castle);
    if (!plan) return false;
    return selectTasks(plan, refs).some((task) => task.status !== "completed");
  } catch { return true; }
}

export function reassignMember(member: TeamMember, castle?: string, tasks?: readonly string[]): TeamMember {
  const { castle: _castle, tasks: _tasks, after: _after, ...kept } = member;
  const base = member[AGENT_ASSIGNMENT];
  let assignment = base;
  if (base) {
    const { castle: _c, tasks: _t, after: _a, ...rest } = base;
    assignment = { ...rest, ...(castle ? { castle, ...(tasks?.length ? { tasks } : {}) } : {}) };
  }
  return { ...kept, ...(assignment ? { [AGENT_ASSIGNMENT]: assignment } : {}),
    ...(castle ? { castle, ...(tasks?.length ? { tasks } : {}) } : {}) };
}

export interface PlanHandoff {
  readonly castle: string;
  readonly tasks: readonly string[];
  readonly forced: readonly string[];
  readonly previousAfter: string;
}

export function planHandoff(ctx: ToolContext, members: readonly TeamMember[], slug: string,
  group: string, refs: readonly string[], force: boolean): PlanHandoff {
  const scope = planScope(ctx);
  if (!ctx.sessionDir || !scope) throw new Error("piano non disponibile per assegnare gruppi e attivita");
  const store = GobidGroupPlanStore.open(ctx.sessionDir, scope, { strict: true });
  const castle = store.castle(group);
  if (!castle) throw new Error(`gruppo non trovato: ${group}`);
  const open = selectTasks(castle, refs).filter((task) => task.status !== "completed");
  if (!open.length) throw new Error(`nessun task aperto in ${castle.slug}${refs.length ? ` fra ${refs.join(", ")}` : ""}: sono tutti completati`);
  const ids = open.map((task) => task.id);
  for (const other of members) {
    if (other.slug === slug || other.castle !== castle.slug || finishedMember(other)) continue;
    const taken = ids.filter((id) => !other.tasks?.length || other.tasks.some((ref) =>
      castle.tasks.some((task) => task.id === id && (task.id.toLowerCase() === ref.toLowerCase() || String(task.bit) === ref))));
    if (taken.length) throw new Error(`${castle.slug}/${taken.join(",")} e' gia' assegnato a ${other.slug} (ancora al lavoro): un task ha un solo proprietario. Aspetta che finisca o riassegna a lui`);
  }
  const forced: string[] = [];
  for (const blocker of planBlockers(store.castles(), castle.slug)) {
    if (blocker.reason !== "incomplete") throw new Error(`${castle.slug} ha un prerequisito inutilizzabile: ${blocker.castle} (${blocker.reason}); correggi il piano`);
    const pending = store.castle(blocker.castle)!.tasks.filter((task) => task.status !== "completed");
    const who = (task: PlanTask): string => {
      const owner = members.find((m) => m.castle === blocker.castle && !finishedMember(m) && (!m.tasks?.length || m.tasks.some((ref) =>
        task.id.toLowerCase() === ref.toLowerCase() || String(task.bit) === ref)));
      return owner ? `${task.id} in corso da ${owner.slug}` : `${task.id} non assegnato`;
    };
    const detail = `${blocker.castle} (${pending.map(who).join("; ") || "senza attivita"})`;
    forced.push(detail);
  }
  if (forced.length && !force) {
    throw new Error(`${castle.slug} attende ${forced.join(", ")}. Aspetta che finisca (team_wait) e riprova, `
      + `oppure ripeti team_say con force=true per partire subito: la dipendenza viene tolta dal piano con una nota.`);
  }
  return { castle: castle.slug, tasks: ids, forced, previousAfter: castle.after ?? "" };
}

export function applyPlanHandoff(ctx: ToolContext, handoff: PlanHandoff, slug: string): void {
  if (!handoff.forced.length) return;
  const scope = planScope(ctx);
  if (!ctx.sessionDir || !scope) return;
  const store = GobidGroupPlanStore.open(ctx.sessionDir, scope, { strict: true });
  store.setAfter(handoff.castle, "");
  store.addNote(handoff.castle, null, `force: dipendenza da ${handoff.previousAfter} ignorata (${handoff.forced.join(", ")}) per passaggio di consegna a ${slug}`);
}

function knownTools(names: readonly string[], key: string, ctx: ToolContext): void {
  const registry = ctx.tools;
  if (!registry || !names.length) return;
  const unknown = names.filter((name) => !registry.get(name));
  if (!unknown.length) return;
  const valid = [...new Set([...(registry.defs?.() ?? []), ...(registry.catalog?.() ?? [])].map((def) => def.name))].sort();
  throw new Error(`tools.${key}: strumenti inesistenti ${unknown.map((name) => `"${name}"`).join(", ")}. `
    + `Usa nomi esatti, oppure ometti tools per dare al collaboratore gli stessi strumenti dell'orchestratore. Disponibili: ${valid.join(", ")}`);
}

function stringField(input: Record<string, unknown>, key: string): string {
  const value = input[key];
  if (value === undefined) return "";
  if (typeof value !== "string") throw new Error(`${key} deve essere una stringa`);
  return value.trim();
}

function stringListField(input: Record<string, unknown>, key: string): string[] {
  const value = input[key];
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) throw new Error(`${key} deve contenere stringhe non vuote`);
  return value.map((item: string) => item.trim());
}
