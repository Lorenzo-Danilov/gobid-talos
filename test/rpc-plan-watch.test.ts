import { describe, expect, test } from "bun:test";
import { planGroups, RpcPlanWatch, type PlanSource } from "../src/rpc/plan-watch.js";
import type { CastlePlan } from "../src/gobidgroup/plan-store.js";

function castle(status: "pending" | "running" | "completed" = "pending"): CastlePlan {
  return {
    slug: "master",
    title: "Test",
    maskTarget: "0x0003",
    custom: true,
    tasks: [
      { id: "T01", bit: 0, mask: "0x0001", title: "Scrivi i test", status, evidence: ["vecchia", "bun test: 3 pass"] },
      { id: "T02", bit: 1, mask: "0x0002", title: "Esegui il build", status: "pending" },
    ],
  };
}

describe("planGroups", () => {
  test("riduce il piano a gruppi e attivita' con l'ultima evidenza", () => {
    expect(planGroups([castle("completed")])).toEqual([
      { slug: "master", title: "Test", tasks: [
        { id: "T01", title: "Scrivi i test", status: "completed", evidence: "bun test: 3 pass" },
        { id: "T02", title: "Esegui il build", status: "pending" },
      ] },
    ]);
  });
});

describe("RpcPlanWatch", () => {
  test("segnala il piano solo quando la versione cambia", () => {
    let version = "v1";
    let current = [castle()];
    const source: PlanSource = { version: () => version, castles: () => current };
    const watch = new RpcPlanWatch(source);
    expect(watch.changed()?.[0]?.tasks[0]?.status).toBe("pending");
    expect(watch.changed()).toBeNull();
    version = "v2";
    current = [castle("running")];
    expect(watch.changed()?.[0]?.tasks[0]?.status).toBe("running");
    expect(watch.snapshot()[0]?.tasks).toHaveLength(2);
    expect(watch.changed()).toBeNull();
  });

  test("un piano illeggibile non interrompe il turno", () => {
    const watch = new RpcPlanWatch({ version: () => "x", castles: () => { throw new Error("rotto"); } });
    expect(watch.changed()).toBeNull();
  });
});
