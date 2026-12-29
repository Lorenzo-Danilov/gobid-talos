import type { Harness } from "../core/bootstrap.js";
import { DanilovPlanStore } from "../danilov/plan-store.js";
import type { ActivityGroup } from "./activity-facts.js";

export function storedPlanReader(harness: () => Pick<Harness, "config" | "session">): () => readonly ActivityGroup[] {
  let seen = "", groups: readonly ActivityGroup[] = [];
  return () => {
    const { config, session } = harness(), version = `${session.id}\0${DanilovPlanStore.version(config.sessionDir, session.id)}`;
    if (version === seen) return groups;
    seen = version;
    groups = DanilovPlanStore.open(config.sessionDir, session.id).castles();
    return groups;
  };
}
