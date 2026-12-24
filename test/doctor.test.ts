import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { doctorExitCode, renderDoctorReport, runDoctor } from "../src/core/doctor.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import type { Provider } from "../src/core/types.js";

function fakeRegistry(providers: readonly Provider[]): () => ProviderRegistry {
  return () => {
    const reg = new ProviderRegistry();
    for (const provider of providers) reg.register(provider);
    return reg;
  };
}

const anthropicLike: Provider = {
  id: "anthropic",
  label: "Anthropic",
  models: ["claude-sonnet-4-6"],
  complete: async () => ({ text: "", toolCalls: [], stopReason: "end", usage: { inputTokens: 0, outputTokens: 0 } }),
};

function bareEnv(home: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    ...extra,
  };
}

describe("runDoctor", () => {
  test("senza credenziali: provider FAIL, exit code 1", () => {
    const home = mkdtempSync(join(tmpdir(), "talos-doctor-home-"));
    const cwd = mkdtempSync(join(tmpdir(), "talos-doctor-cwd-"));
    try {
      const report = runDoctor({ cwd, env: bareEnv(home) }, { registry: fakeRegistry([]) });
      const providers = report.checks.find((c) => c.id === "providers");
      expect(providers?.status).toBe("fail");
      expect(report.status).toBe("fail");
      expect(doctorExitCode(report)).toBe(1);
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("con una API key: provider ok, sessioni scrivibili, exit code 0", () => {
    const home = mkdtempSync(join(tmpdir(), "talos-doctor-home-"));
    const cwd = mkdtempSync(join(tmpdir(), "talos-doctor-cwd-"));
    try {
      const report = runDoctor(
        { cwd, model: "anthropic/claude-sonnet-4-6", env: bareEnv(home, { ANTHROPIC_API_KEY: "sk-test" }) },
        { registry: fakeRegistry([anthropicLike]) },
      );
      expect(report.checks.find((c) => c.id === "providers")?.status).toBe("ok");
      expect(report.checks.find((c) => c.id === "sessions")?.status).toBe("ok");
      expect(report.checks.find((c) => c.id === "model")?.status).toBe("ok");
      expect(report.status).toBe("ok");
      expect(doctorExitCode(report)).toBe(0);
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("modello non instradabile: WARN con fallback dichiarato", () => {
    const home = mkdtempSync(join(tmpdir(), "talos-doctor-home-"));
    const cwd = mkdtempSync(join(tmpdir(), "talos-doctor-cwd-"));
    try {
      const report = runDoctor({
        cwd,
        model: "openai/gpt-fantasma",
        env: bareEnv(home, { ANTHROPIC_API_KEY: "sk-test" }),
      }, { registry: fakeRegistry([anthropicLike]) });
      const model = report.checks.find((c) => c.id === "model");
      expect(model?.status).toBe("warn");
      expect(model?.detail).toContain("non è disponibile con i tuoi account");
      expect(report.status).toBe("warn");
      expect(doctorExitCode(report)).toBe(0);
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("risorse locali del progetto elencate", () => {
    const home = mkdtempSync(join(tmpdir(), "talos-doctor-home-"));
    const cwd = mkdtempSync(join(tmpdir(), "talos-doctor-cwd-"));
    try {
      writeFileSync(join(cwd, "AGENTS.md"), "# progetto\n");
      const report = runDoctor({ cwd, env: bareEnv(home, { ANTHROPIC_API_KEY: "sk-test" }) });
      const local = report.checks.find((c) => c.id === "local");
      expect(local?.status).toBe("ok");
      expect(local?.detail).toContain("AGENTS.md");
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("render leggibile con marcatori di stato", () => {
    const home = mkdtempSync(join(tmpdir(), "talos-doctor-home-"));
    const cwd = mkdtempSync(join(tmpdir(), "talos-doctor-cwd-"));
    try {
      const report = runDoctor({ cwd, env: bareEnv(home) }, { registry: fakeRegistry([]) });
      const text = renderDoctorReport(report);
      expect(text).toContain("Controllo di Talos");
      expect(text).toContain("× accessi");
      expect(text).toContain("non può lavorare");
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
