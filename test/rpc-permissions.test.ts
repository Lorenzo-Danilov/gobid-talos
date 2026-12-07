import { describe, expect, test } from "bun:test";
import { RpcPermissionBroker, parsePermissionMode, type RpcPermissionRequest } from "../src/rpc/permissions.js";

function brokerWith(fallback: boolean) {
  const requests: RpcPermissionRequest[] = [];
  const broker = new RpcPermissionBroker(async () => fallback, (request) => requests.push(request));
  return { broker, requests };
}

describe("RpcPermissionBroker", () => {
  test("in modalita auto usa la risposta predefinita senza chiedere", async () => {
    const { broker, requests } = brokerWith(true);
    expect(await broker.confirm("bash", "ls")).toBe(true);
    expect(requests).toEqual([]);
  });

  test("in modalita interactive chiede al client e attende la risposta", async () => {
    const { broker, requests } = brokerWith(false);
    broker.setMode("interactive");
    const decision = broker.confirm("write_file", "src/a.ts");
    expect(requests).toEqual([{ requestId: "perm-1", action: "write_file", detail: "src/a.ts" }]);
    expect(broker.pendingCount).toBe(1);
    expect(broker.answer("perm-1", true)).toBe(true);
    expect(await decision).toBe(true);
    expect(broker.pendingCount).toBe(0);
  });

  test("una risposta a una richiesta sconosciuta o gia' chiusa viene rifiutata", async () => {
    const { broker } = brokerWith(false);
    broker.setMode("interactive");
    const decision = broker.confirm("bash", "rm");
    expect(broker.answer("perm-9", true)).toBe(false);
    expect(broker.answer("perm-1", false)).toBe(true);
    expect(broker.answer("perm-1", true)).toBe(false);
    expect(await decision).toBe(false);
  });

  test("l'interruzione del turno nega la richiesta in attesa", async () => {
    const { broker } = brokerWith(true);
    broker.setMode("interactive");
    const controller = new AbortController();
    const decision = broker.confirm("bash", "make", controller.signal);
    controller.abort();
    expect(await decision).toBe(false);
    expect(broker.pendingCount).toBe(0);
  });

  test("un segnale gia' interrotto nega senza chiedere", async () => {
    const { broker, requests } = brokerWith(true);
    broker.setMode("interactive");
    const controller = new AbortController();
    controller.abort();
    expect(await broker.confirm("bash", "make", controller.signal)).toBe(false);
    expect(requests).toEqual([]);
  });

  test("tornare in auto nega le richieste ancora aperte", async () => {
    const { broker } = brokerWith(true);
    broker.setMode("interactive");
    const first = broker.confirm("bash", "a");
    const second = broker.confirm("bash", "b");
    broker.setMode("auto");
    expect(await first).toBe(false);
    expect(await second).toBe(false);
    expect(broker.mode).toBe("auto");
  });
});

describe("modalita allow", () => {
  test("approva tutto senza chiedere e chiude le richieste aperte", async () => {
    const { broker, requests } = brokerWith(false);
    broker.setMode("interactive");
    const pending = broker.confirm("bash", "a");
    broker.setMode("allow");
    expect(await pending).toBe(false);
    expect(await broker.confirm("write_file", "b")).toBe(true);
    expect(requests.map((request) => request.detail)).toEqual(["a"]);
  });
});

describe("parsePermissionMode", () => {
  test("accetta solo auto, interactive e allow", () => {
    expect(parsePermissionMode("allow")).toBe("allow");
    expect(parsePermissionMode("auto")).toBe("auto");
    expect(parsePermissionMode("interactive")).toBe("interactive");
    expect(parsePermissionMode("yolo")).toBeNull();
    expect(parsePermissionMode(undefined)).toBeNull();
  });
});
