import { describe, expect, test } from "bun:test";
import {
  executionPathKey,
  executionTargetKey,
  localExecutionTarget,
  normalizeExecutionTarget,
  workspaceUri,
} from "../src/core/execution-target.js";

describe("execution target", () => {
  test("local segue la piattaforma del processo host", () => {
    expect(localExecutionTarget("win32")).toEqual({ kind: "local", platform: "windows" });
    expect(localExecutionTarget("darwin")).toEqual({ kind: "local", platform: "macos" });
    expect(localExecutionTarget("linux")).toEqual({ kind: "local", platform: "linux" });
  });

  test("WSL e SSH hanno autorita' stabili", () => {
    const wsl = normalizeExecutionTarget({ kind: "wsl", distro: "Ubuntu" }, "win32");
    const ssh = normalizeExecutionTarget({ kind: "ssh", host: "prod-eu", platform: "linux" }, "darwin");
    expect(executionTargetKey(wsl)).toBe("wsl:ubuntu");
    expect(executionTargetKey(ssh)).toBe("ssh:prod-eu");
    expect(workspaceUri(wsl, "/home/me/App")).toBe("talos-wsl://Ubuntu/home/me/App");
  });

  test("la sensibilita' alle maiuscole dipende dal target, non dal client", () => {
    const windows = normalizeExecutionTarget({ kind: "ssh", host: "win", platform: "windows" });
    const linux = normalizeExecutionTarget({ kind: "ssh", host: "linux", platform: "linux" });
    expect(executionPathKey(windows, "C:\\Repo\\Foo.ts")).toBe("c:\\repo\\foo.ts");
    expect(executionPathKey(linux, "/repo/Foo.ts")).toBe("/repo/Foo.ts");
  });

  test("rifiuta autorita' con metacaratteri di shell", () => {
    expect(() => normalizeExecutionTarget({ kind: "ssh", host: "prod; rm -rf /" })).toThrow();
    expect(() => normalizeExecutionTarget({ kind: "wsl", distro: "Ubuntu && whoami" })).toThrow();
  });
});
