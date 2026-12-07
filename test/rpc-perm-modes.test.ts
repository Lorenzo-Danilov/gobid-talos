import { describe, expect, test } from "bun:test";
import { modeAwareConfirm, parsePermMode, type RpcPermAnswer, type RpcPermModeHost } from "../src/rpc/perm-modes.js";
import type { TalosPermMode } from "../src/core/config.js";
import type { PermissionDecision } from "../src/core/permission-review.js";

function setup(mode: TalosPermMode, answers: RpcPermAnswer[] = [], review?: PermissionDecision) {
  let current = mode;
  const asked: string[] = [];
  const notes: string[] = [];
  const host: RpcPermModeHost = {
    get: () => current,
    set: (next) => { current = next; },
    bypassLevel: () => undefined,
    ...(review ? { review: async () => review } : {}),
  };
  const confirm = modeAwareConfirm(host, async (action) => {
    asked.push(action);
    return answers.shift() ?? false;
  }, (text) => notes.push(text));
  return { confirm, asked, notes, mode: () => current };
}

describe("modeAwareConfirm", () => {
  test("normal chiede, acceptEdits approva solo le modifiche", async () => {
    const normal = setup("normal", [true]);
    expect(await normal.confirm("bash", "ls")).toBe(true);
    expect(normal.asked).toEqual(["bash"]);
    const edits = setup("acceptEdits", [false]);
    expect(await edits.confirm("write_file", "a.ts")).toBe(true);
    expect(await edits.confirm("bash", "rm x")).toBe(false);
    expect(edits.asked).toEqual(["bash"]);
  });

  test("plan consente solo comandi di lettura, dontAsk nega senza chiedere", async () => {
    const plan = setup("plan");
    expect(await plan.confirm("bash", "git status")).toBe(true);
    expect(await plan.confirm("write_file", "a.ts")).toBe(false);
    const deny = setup("dontAsk");
    expect(await deny.confirm("bash", "ls")).toBe(false);
    expect(plan.asked.concat(deny.asked)).toEqual([]);
  });

  test("bypass approva tutto tranne le richieste che devono sempre chiedere", async () => {
    const bypass = setup("bypassPermissions", [false]);
    expect(await bypass.confirm("bash", "rm -rf build")).toBe(true);
    expect(await bypass.confirm("sandbox_escape", "x")).toBe(false);
    expect(bypass.asked).toEqual(["sandbox_escape"]);
  });

  test("auto usa il revisore e chiede quando il revisore non decide", async () => {
    expect(await setup("auto", [], { decision: "allow", reason: "ok" }).confirm("bash", "ls")).toBe(true);
    const denied = setup("auto", [], { decision: "deny", reason: "rischioso" });
    expect(await denied.confirm("bash", "rm -rf /")).toBe(false);
    expect(denied.notes).toEqual(["Auto: rischioso"]);
    const unsure = setup("auto", [true], { decision: "ask", reason: "dubbio" });
    expect(await unsure.confirm("bash", "curl x")).toBe(true);
    expect(unsure.asked).toEqual(["bash"]);
  });

  test("scegliere una modalita' dalla richiesta la applica e rivaluta l'azione", async () => {
    const edits = setup("normal", ["acceptEdits"]);
    expect(await edits.confirm("edit_file", "a.ts")).toBe(true);
    expect(edits.mode()).toBe("acceptEdits");
    const bypass = setup("normal", ["bypassPermissions"]);
    expect(await bypass.confirm("bash", "make")).toBe(true);
    expect(bypass.mode()).toBe("bypassPermissions");
  });

  test("parsePermMode accetta solo le modalita' Talos", () => {
    expect(parsePermMode("plan")).toBe("plan");
    expect(parsePermMode("allow")).toBeNull();
  });
});
