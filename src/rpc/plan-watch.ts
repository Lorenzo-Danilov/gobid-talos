import { GobidGroupPlanStore, type CastlePlan, type PlanTaskStatus } from "../gobidgroup/plan-store.js";

export interface RpcPlanTask {
  readonly id: string;
  readonly title: string;
  readonly status: PlanTaskStatus;
  readonly evidence?: string;
}

export interface RpcPlanGroup {
  readonly slug: string;
  readonly title: string;
  readonly after?: string;
  readonly tasks: readonly RpcPlanTask[];
}

const EVIDENCE_MAX = 280;

export function planGroups(castles: readonly CastlePlan[]): RpcPlanGroup[] {
  return castles.map((castle) => ({
    slug: castle.slug,
    title: castle.title,
    ...(castle.after ? { after: castle.after } : {}),
    tasks: castle.tasks.map((task) => {
      const evidence = task.evidence?.at(-1)?.trim();
      return {
        id: task.id,
        title: task.title,
        status: task.status,
        ...(evidence ? { evidence: evidence.length > EVIDENCE_MAX ? `${evidence.slice(0, EVIDENCE_MAX)}...` : evidence } : {}),
      };
    }),
  }));
}

export interface PlanSource {
  version(): string;
  castles(): readonly CastlePlan[];
}

export function sessionPlanSource(sessionDir: () => string, sessionId: () => string): PlanSource {
  return {
    version: () => `${sessionId()}\0${GobidGroupPlanStore.version(sessionDir(), sessionId())}`,
    castles: () => GobidGroupPlanStore.open(sessionDir(), sessionId()).castles(),
  };
}

export class RpcPlanWatch {
  private seen: string | null = null;

  constructor(private readonly source: PlanSource) {}

  snapshot(): RpcPlanGroup[] {
    this.seen = this.source.version();
    return planGroups(this.source.castles());
  }

  changed(): RpcPlanGroup[] | null {
    let version: string;
    try {
      version = this.source.version();
    } catch {
      return null;
    }
    if (version === this.seen) return null;
    this.seen = version;
    try {
      return planGroups(this.source.castles());
    } catch {
      return null;
    }
  }
}
