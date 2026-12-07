import { describe, expect, test } from "bun:test";
import { RpcExtensionUi, UI_ITEMS_MAX, type RpcUiEvent } from "../src/rpc/extension-ui.js";

function setup() {
  const sent: RpcUiEvent[] = [];
  const value = new RpcExtensionUi((event) => sent.push(event));
  const lastRequest = () => sent.filter((event) => event.type === "ui_request").at(-1) as Extract<RpcUiEvent, { type: "ui_request" }>;
  return { value, sent, lastRequest };
}

describe("RpcExtensionUi", () => {
  test("confirm, select e input aspettano la risposta del client", async () => {
    const { value, lastRequest } = setup();
    const confirmed = value.ui.confirm("Elimino?", "tre file");
    expect(lastRequest()).toMatchObject({ kind: "confirm", title: "Elimino?", message: "tre file" });
    expect(value.answer(lastRequest().requestId, true)).toBe(true);
    expect(await confirmed).toBe(true);

    const picked = value.ui.select("Ambiente", [{ label: "prod", value: { id: 1 } }, { label: "dev", value: { id: 2 } }]);
    expect(lastRequest()).toMatchObject({ kind: "select", items: ["prod", "dev"] });
    value.answer(lastRequest().requestId, 1);
    expect(await picked).toEqual({ id: 2 });

    const typed = value.ui.input("Nome", { placeholder: "es. demo" });
    expect(lastRequest()).toMatchObject({ kind: "input", placeholder: "es. demo" });
    value.answer(lastRequest().requestId, "demo");
    expect(await typed).toBe("demo");
    expect(value.pendingCount).toBe(0);
  });

  test("valori non validi e annullamenti danno la risposta neutra", async () => {
    const { value, sent, lastRequest } = setup();
    const picked = value.ui.select("x", [{ label: "a", value: "a" }]);
    value.answer(lastRequest().requestId, 7);
    expect(await picked).toBeNull();
    const confirmed = value.ui.confirm("x", "y");
    value.cancelAll();
    expect(await confirmed).toBe(false);
    expect(sent.at(-1)).toMatchObject({ type: "ui_cancel" });
    expect(value.answer("sconosciuta", true)).toBe(false);
  });

  test("un segnale interrotto annulla la conferma", async () => {
    const { value, sent } = setup();
    const controller = new AbortController();
    const confirmed = value.ui.confirm("x", "y", controller.signal);
    controller.abort();
    expect(await confirmed).toBe(false);
    expect(sent.map((event) => event.type)).toEqual(["ui_request", "ui_cancel"]);
  });

  test("notifiche, stato e widget passano con limiti", () => {
    const { value, sent } = setup();
    value.ui.notify("ciao", "warn");
    value.ui.setStatus("git", "main");
    value.ui.setWidget("log", Array.from({ length: 100 }, (_, i) => `r${i}`));
    void value.ui.select("molti", Array.from({ length: UI_ITEMS_MAX + 10 }, (_, i) => ({ label: `v${i}`, value: i })));
    expect(sent[0]).toEqual({ type: "ui_notify", message: "ciao", level: "warn" });
    expect(sent[1]).toEqual({ type: "ui_status", key: "git", text: "main" });
    expect((sent[2] as { lines: string[] }).lines).toHaveLength(40);
    expect((sent[3] as { items: string[] }).items).toHaveLength(UI_ITEMS_MAX);
    value.cancelAll();
  });
});
