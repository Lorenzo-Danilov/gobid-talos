import { MemoryStore, type MemoryEvent } from "./memory-store.js";
import { RoomMemory, roomDisplayTitle, type RoomRecord } from "./room-memory.js";
import { DecisionStore, isRecognizedDecision, type DecisionEvent } from "./decision-promotion.js";
import { GobidGroupVisionStore, type Vision } from "./vision.js";
import type { CastlePlan } from "./plan-store.js";
import { loadContextPlan, projectPlanEvents } from "./context-plan-events.js";

export class ContextStoreReader {
  private readonly plans = new Map<string, readonly CastlePlan[] | null>();
  private readonly eventViews = new Map<string, readonly MemoryEvent[]>();
  private readonly frontiers = new Map<string, readonly RoomRecord[]>();
  private readonly visionViews = new Map<string, readonly Vision[]>();
  private readonly decisionViews = new Map<string, readonly DecisionEvent[]>();
  private readonly staleDecisions = new Map<string, ReadonlySet<string>>();

  constructor(private readonly sessionDir: string) {}

  plan(scope: string): readonly CastlePlan[] | null {
    return this.once(this.plans, scope, () => loadContextPlan(this.sessionDir, scope), null);
  }

  events(scope: string): readonly MemoryEvent[] {
    return this.once(this.eventViews, scope, () => {
      const stale = this.staleDecisionIds(scope);
      return projectPlanEvents(MemoryStore.open(this.sessionDir, scope).all(), this.plan(scope))
        .filter((event) => !(event.type === "room.closed" && stale.has(event.subject) && event.body.includes("@decision.made[")))
        .map((event) => {
          const room = event.type === "room.closed" ? event.payload?.["room"] as RoomRecord | undefined : undefined;
          const title = room && typeof room.title === "string" && typeof room.body === "string" ? roomDisplayTitle(room) : event.summary;
          return title === event.summary ? event : { ...event, summary: title };
        });
    }, []);
  }

  rooms(scope: string): readonly RoomRecord[] {
    return this.once(this.frontiers, scope, () => {
      const stale = this.staleDecisionIds(scope);
      return RoomMemory.open(this.sessionDir, scope).frontier()
        .filter((room) => !(stale.has(room.room) && room.body.includes(`@decision.made[${room.room}]`)))
        .map((room) => { const title = roomDisplayTitle(room); return title === room.title ? room : { ...room, title }; });
    }, []);
  }

  visions(scope: string): readonly Vision[] {
    return this.once(this.visionViews, scope, () => GobidGroupVisionStore.open(this.sessionDir, scope).all(), []);
  }

  decisions(scope: string): readonly DecisionEvent[] {
    return this.once(this.decisionViews, scope, () => DecisionStore.open(this.sessionDir, scope).all().filter(isRecognizedDecision), []);
  }

  private staleDecisionIds(scope: string): ReadonlySet<string> {
    return this.once(this.staleDecisions, scope, () => new Set(DecisionStore.open(this.sessionDir, scope).all()
      .filter((event) => !isRecognizedDecision(event)).map((event) => event.id)), new Set<string>());
  }

  private once<T>(cache: Map<string, T>, scope: string, load: () => T, fallback: T): T {
    if (cache.has(scope)) return cache.get(scope)!;
    let value: T;
    try { value = load(); } catch { value = fallback; }
    cache.set(scope, value);
    return value;
  }
}
