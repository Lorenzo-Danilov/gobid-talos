import type { GobidGroupState, GobidGroupCastle, GobidGroupTask } from "./runtime.js";


export interface ReviewOptions {
  readonly enabled: boolean;
  readonly minRooms: number;
}

export function reviewOptions(env: NodeJS.ProcessEnv): ReviewOptions {
  const flag = (env["TALOS_REVIEWER"] ?? "").trim().toLowerCase();
  const enabled = !(flag === "0" || flag === "off" || flag === "false" || flag === "no");
  const n = Number(env["TALOS_REVIEWER_MIN_ROOMS"]);
  const minRooms = Number.isFinite(n) && n >= 2 ? n : 5;
  return { enabled, minRooms };
}

function completedTasks(c: GobidGroupCastle): readonly GobidGroupTask[] { return c.tasks.filter((t) => t.status === "completed"); }
function open(c: GobidGroupCastle): readonly GobidGroupTask[] { return c.tasks.filter((t) => t.status === "pending" || t.status === "running"); }

export function shouldReview(state: GobidGroupState, minRooms: number): boolean {
  const rooms = state.kingdom.castles.flatMap((c) => c.tasks);
  if (rooms.length < minRooms) return false;
  const anyDone = rooms.some((t) => t.status === "completed");
  const anyOpen = rooms.some((t) => t.status === "pending" || t.status === "running");
  return anyDone && anyOpen;
}

function fmtMs(ms?: number): string {
  if (ms === undefined) return "?";
  return ms < 1000 ? `${ms}ms` : `${Math.round(ms / 1000)}s`;
}
function fmtKiloTok(n?: number): string {
  if (n === undefined) return "?";
  if (n >= 1000) { const v = n / 1000; return `${v >= 10 ? Math.round(v) : v.toFixed(1)}k`; }
  return `${n}`;
}

export function buildRoomMetricsDigest(state: GobidGroupState): string {
  const lines: string[] = [];
  for (const c of state.kingdom.castles) {
    const d = completedTasks(c);
    const o = open(c);
    lines.push(`@gruppo[${c.slug}]: titolo="${c.title}", fatte=${d.length}/${c.tasks.length}${c.after ? `, dopo=${c.after}` : ""}`);
    if (c.notes?.length) lines.push(`  note_gruppo: ${c.notes.join(" | ")}`);
    for (const t of d) {
      const note = t.notes?.length ? ` · note: ${t.notes.join(" | ")}` : "";
      const sk = t.skills?.length ? ` · skill: ${t.skills.join(",")}` : "";
      lines.push(`  fatta ${t.id} "${t.title}" · ↓${fmtKiloTok(t.tokens)} · ${fmtMs(t.ms)}${sk}${note}`);
    }
    for (const t of o) {
      const sk = t.skills?.length ? ` · skill: ${t.skills.join(",")}` : "";
      const w = t.weight ? ` · peso ${t.weight}` : "";
      lines.push(`  da_fare ${t.id} "${t.title}"${w}${sk}`);
    }
    const withTok = d.filter((t) => t.tokens !== undefined);
    if (withTok.length) {
      const tot = withTok.reduce((s, t) => s + (t.tokens ?? 0), 0);
      const avg = Math.round(tot / withTok.length);
      const top = withTok.reduce((m, t) => ((t.tokens ?? 0) > (m.tokens ?? 0) ? t : m), withTok[0]!);
      lines.push(`  metriche: totale ↓${fmtKiloTok(tot)}, media ↓${fmtKiloTok(avg)}/attivita, piu' costosa ${top.id} (↓${fmtKiloTok(top.tokens)})`);
    }
  }
  return lines.join("\n");
}

export function buildReviewerPrompt(digest: string): string {
  return `[GOBIDGROUP_REVISIONE]
Sei il REVISORE del team (piano di lavoro). NON rifai il lavoro gia' fatto: analizzi
le attivita completate (token e durata) e le note, e migliori SOLO le attivita rimaste.

INDICE
1 = metriche
2 = analisi
3 = azione

DEFINIZIONI
@metriche[piano]: digest sotto (attivita fatte con token/durata + attivita da fare)
@analisi[obiettivo]: trova attivita costose/lente, lavoro ridondante, passi mancanti
@azione[consentite]: gobidgroup_addtasks (aggiungi attivita rimaste), gobidgroup_note (annota analisi/ordine consigliato sulle attivita o sul gruppo), gobidgroup_skill (abbina skill utili in anticipo). Per il dettaglio di una attivita fatta usa recall.

RELAZIONI
@R1: @metriche[piano] -> @analisi[obiettivo]  [ leggi prima di agire ]
@R2: @analisi[obiettivo] -> @azione[consentite]  [ agisci solo sulle attivita da fare ]

REGOLE
- NON marcare attivita (niente gobidgroup_mark) e NON eseguire il lavoro: solo revisione e riorganizzazione.
- Sii conciso: poche azioni mirate. Se il piano e' gia' ottimale, dillo in una riga e fermati.
- Usa le note per indicare l'ORDINE ottimale delle attivita rimaste (non puoi riordinare i bit).

METRICHE
${digest}

OUTPUT: una breve sintesi in notazione + le azioni (addrooms/note/skill) applicate alle sole attivita rimaste.`;
}
