export interface OpenPlanTask { readonly ref: string; readonly title: string; readonly status: string }

export const PLAN_WAKE_TOTAL_LIMIT = 40;

export interface PlanWakeDecision { readonly wake: boolean; readonly stalled: number; readonly total: number }

export class PlanWakeTracker {
  private lastOpen = Number.POSITIVE_INFINITY;
  private stalled = 0;
  private total = 0;
  constructor(private readonly stallLimit: number, private readonly totalLimit = PLAN_WAKE_TOTAL_LIMIT) {}
  decide(openCount: number): PlanWakeDecision {
    if (openCount < this.lastOpen) this.stalled = 0;
    this.lastOpen = openCount;
    if (this.stalled >= this.stallLimit || this.total >= this.totalLimit) return { wake: false, stalled: this.stalled, total: this.total };
    this.stalled += 1; this.total += 1;
    return { wake: true, stalled: this.stalled, total: this.total };
  }
}

export function planWakeContext(open: readonly OpenPlanTask[]): string {
  const lines = open.map(task => `- ${task.ref} (${task.status}): ${task.title}`).join("\n");
  return "[TALOS_PLAN_WAKE]\nLa to-do non e' finita: il turno riprende per completarla per intero.\n"
    + `Attivita' aperte:\n${lines}\n`
    + "Prosegui adesso con la prossima attivita', verificala e marcala completed con prove concrete. Non fermarti a riassumere.\n"
    + "Se un'attivita' non si puo' completare per un motivo tecnico concreto (strumento o accesso mancante, errore esterno, decisione o input che spetta all'utente), "
    + "sospendila con gobidgroup_mark status=\"suspended\" ed evidence con il motivo e cio' che serve per riprenderla, poi passa alla successiva.";
}
