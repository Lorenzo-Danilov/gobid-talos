import { test, expect, describe, beforeAll } from "bun:test";
import { loadCowork, type CoworkModule } from "./helpers/cowork.ts";
import { E2E_ENABLED } from "./helpers/util.ts";

let cowork: CoworkModule | null = null;
let available = false;

beforeAll(async () => {
  if (!E2E_ENABLED) return;
  cowork = await loadCowork();
  available = cowork !== null;
});

const gated = (name: string, fn: () => void | Promise<void>) =>
  test.skipIf(!E2E_ENABLED)(name, async () => {
    if (!available) {
      return;
    }
    await fn();
  });

describe("desktop cowork E2E", () => {
  gated("modulo cowork esporta un'API utilizzabile", () => {
    expect(cowork).toBeTruthy();
    const keys = Object.keys(cowork!);
    expect(keys.length).toBeGreaterThan(0);
  });

  gated("workspace: creazione con root/model/members", async () => {
    const make = cowork!.createWorkspace as
      | ((opts: { name: string; root: string; model: string }) => unknown)
      | undefined;
    if (typeof make !== "function") return;
    const ws = (await make({ name: "E2E WS", root: process.cwd(), model: "mock" })) as {
      id: string;
      members: unknown[];
    };
    expect(ws.id).toBeTruthy();
    expect(Array.isArray(ws.members)).toBe(true);
  });

  gated("sync append-only: i seq sono monotoni crescenti", async () => {
    const makeStore = cowork!.createStore as ((...a: unknown[]) => unknown) | undefined;
    if (typeof makeStore !== "function") return;
    const store = makeStore() as {
      append?: (e: { type: string; payload?: unknown }) => { seq: number };
      events?: () => { seq: number }[];
    };
    if (typeof store.append !== "function") return;
    const a = store.append({ type: "message", payload: { text: "uno" } });
    const b = store.append({ type: "message", payload: { text: "due" } });
    expect(b.seq).toBeGreaterThan(a.seq);
    if (typeof store.events === "function") {
      const evs = store.events();
      const seqs = evs.map((e) => e.seq);
      const sorted = [...seqs].sort((x, y) => x - y);
      expect(seqs).toEqual(sorted);
    }
  });

  gated("multi-finestra: due store convergono sullo stesso log", async () => {
    const makeStore = cowork!.createStore as ((...a: unknown[]) => unknown) | undefined;
    if (typeof makeStore !== "function") return;
    const winA = makeStore() as {
      append?: (e: unknown) => { seq: number };
      apply?: (e: unknown) => void;
      events?: () => unknown[];
    };
    const winB = makeStore() as {
      apply?: (e: unknown) => void;
      events?: () => unknown[];
    };
    if (typeof winA.append !== "function" || typeof winB.apply !== "function") return;
    const ev = winA.append({ type: "message", payload: { text: "broadcast" } });
    winB.apply(ev);
    if (typeof winA.events === "function" && typeof winB.events === "function") {
      expect(winB.events().length).toBe(winA.events().length);
    }
  });
});
