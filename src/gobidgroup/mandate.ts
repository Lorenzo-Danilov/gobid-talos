import type { CastlePlan, PlanTask, PlanTaskStatus, GobidGroupPlanStore } from "./plan-store.js";


export interface MandateRoom {
  readonly ref: string;
  readonly title: string;
  readonly status: PlanTaskStatus;
  readonly weight?: number;
  readonly files?: readonly string[];
  readonly skills?: readonly string[];
}

export interface CastleMandate {
  readonly castle: string;
  readonly title: string;
  readonly rooms: readonly MandateRoom[];
  readonly closed: readonly string[];
  readonly after?: string;
  readonly partial: boolean;
  readonly skills?: readonly string[];
}

const OPEN_STATES: readonly PlanTaskStatus[] = ["pending", "running", "failed"];

function toRoom(task: PlanTask): MandateRoom {
  return {
    ref: task.id,
    title: task.title,
    status: task.status,
    ...(task.weight ? { weight: task.weight } : {}),
    ...(task.files?.length ? { files: [...task.files] } : {}),
    ...(task.skills?.length ? { skills: [...task.skills] } : {}),
  };
}

function selects(refs: readonly string[], task: PlanTask): boolean {
  const wanted = refs.map((r) => r.trim().toLowerCase()).filter(Boolean);
  return wanted.includes(task.id.toLowerCase()) || wanted.includes(String(task.bit));
}

export function mandateFromCastle(castle: CastlePlan, refs?: readonly string[]): CastleMandate | null {
  const wanted = (refs ?? []).map((r) => String(r).trim()).filter(Boolean);
  const chosen = wanted.length ? castle.tasks.filter((t) => selects(wanted, t)) : castle.tasks;
  const rooms = chosen.filter((t) => OPEN_STATES.includes(t.status)).map(toRoom);
  if (!rooms.length) return null;
  const closed = chosen.filter((t) => t.status === "completed").map((t) => t.id);
  return {
    castle: castle.slug,
    title: castle.title,
    rooms,
    closed,
    ...(castle.after ? { after: castle.after } : {}),
    partial: wanted.length > 0 && chosen.length < castle.tasks.length,
    ...(castle.skills?.length ? { skills: [...castle.skills] } : {}),
  };
}

export function mandateFor(
  store: GobidGroupPlanStore,
  slug: string,
  refs?: readonly string[],
): CastleMandate | null {
  const castle = store.castle(slug);
  return castle ? mandateFromCastle(castle, refs) : null;
}

export function mandateGoal(mandate: CastleMandate): string {
  const rooms = mandate.rooms.map((r) => `${r.ref} ${r.title}`).join("; ");
  return `Porta a termine il gruppo "${mandate.title}" del piano: ${rooms}.`;
}

function roomLine(room: MandateRoom): string {
  const parts = [`  ${room.ref}`];
  if (room.weight) parts.push(`[w${room.weight}]`);
  parts.push(room.title);
  if (room.status === "running") parts.push("· gia' aperta");
  if (room.status === "failed") parts.push("· fallita, da riprendere");
  if (room.files?.length) parts.push(`· file: ${room.files.join(", ")}`);
  if (room.skills?.length) parts.push(`· skill: ${room.skills.join(", ")}`);
  return parts.join(" ");
}

export function formatMandate(mandate: CastleMandate, canDelegate: boolean): string {
  const total = mandate.rooms.length;
  const closed = mandate.closed.length
    ? `@attivita[chiuse]: ${mandate.closed.join(", ")} (NON rifarle)`
    : `@attivita[chiuse]: nessuna`;
  const scope = mandate.partial
    ? `@confine[attivita]: hai SOLO i ref elencati; le altre attivita del gruppo sono di qualcun altro`
    : `@confine[attivita]: tutto il gruppo e' tuo`;
  const growth = canDelegate
    ? `@crescita[scomposizione]: se una attivita si rivela grande, o gobidgroup_addtasks(group="${mandate.castle}") per spezzarla in sotto-attivita, o team_engage per affidare le attivita a un tuo team (una voce per ref: slug="T01", goal=cosa fare); NON lavorare fuori dal piano`
    : `@crescita[scomposizione]: nessuna ulteriore delega da qui; se la attivita e' troppo grande chiudi cio' che e' verificabile e dillo nel report`;
  const growthRel = canDelegate
    ? `@R3: @attivita[mie] -> @crescita[scomposizione]  [ scomponi o delega, non sforare ]`
    : `@R3: @attivita[mie] -> @crescita[scomposizione]  [ niente delega: riporta il limite ]`;
  return `MANDATO
INDICE
1 = gruppo
2 = attivita
3 = avanzamento
4 = crescita

DEFINIZIONI
@gruppo[assegnato]: ${mandate.castle} "${mandate.title}"${mandate.after ? ` · dopo ${mandate.after}` : ""}
@attivita[mie]: ${total} da chiudere
${mandate.rooms.map(roomLine).join("\n")}
${closed}
${scope}
@avanzamento[marcatura]: appena APRI una attivita gobidgroup_mark(group="${mandate.castle}", task="<ref>", status="running"), appena la CHIUDI status="completed" con evidence concreta (file + test/comando + risultato), oppure "failed" col motivo in gobidgroup_note. E' l'unico modo in cui l'utente ti vede avanzare
${growth}${mandate.skills?.length ? `\n@skill[gruppo]: ${mandate.skills.join(", ")} (richiamale quando servono, non tutte subito)` : ""}

RELAZIONI
@R1: @gruppo[assegnato] -> @attivita[mie]  [ il piano e' il mandato: non re-inventarlo ]
@R2: @attivita[mie] -> @avanzamento[marcatura]  [ una marcatura per attivita, in tempo reale ]
${growthRel}

OUTPUT: chiudi le tue attivita una per una marcandole; nel report finale elenca i ref chiusi, quelli falliti e i file toccati.`;
}
