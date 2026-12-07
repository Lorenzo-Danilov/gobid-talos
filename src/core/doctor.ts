import { accessSync, constants, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildConfig } from "./config.js";
import { applyStoredCredentials, credentialsPath } from "./credentials.js";
import { defaultRegistry, resolveStartupModel, type ProviderRegistry } from "../providers/registry.js";

export type DoctorStatus = "ok" | "warn" | "fail";

export interface DoctorCheck {
  readonly id: string;
  readonly label: string;
  readonly status: DoctorStatus;
  readonly detail: string;
}

export interface DoctorReport {
  readonly cwd: string;
  readonly checks: readonly DoctorCheck[];
  readonly status: DoctorStatus;
}

export interface DoctorInput {
  readonly cwd?: string;
  readonly model?: string;
  readonly env: NodeJS.ProcessEnv;
}

export interface DoctorDeps {
  readonly registry?: (env: NodeJS.ProcessEnv) => ProviderRegistry;
}

function worst(a: DoctorStatus, b: DoctorStatus): DoctorStatus {
  const rank: Record<DoctorStatus, number> = { ok: 0, warn: 1, fail: 2 };
  return rank[b] > rank[a] ? b : a;
}

export function runDoctor(input: DoctorInput, deps: DoctorDeps = {}): DoctorReport {
  const makeRegistry = deps.registry ?? defaultRegistry;
  const checks: DoctorCheck[] = [];
  const push = (id: string, label: string, status: DoctorStatus, detail: string): void => {
    checks.push({ id, label, status, detail });
  };

  const bunVersion = (globalThis as { Bun?: { version?: string } }).Bun?.version ?? "";
  const nodeVersion = process.versions?.node ?? "";
  push(
    "runtime",
    "runtime",
    bunVersion || nodeVersion ? "ok" : "fail",
    bunVersion ? `bun ${bunVersion} (node ${nodeVersion})` : nodeVersion ? `node ${nodeVersion}` : "runtime non riconosciuto",
  );

  let cwd = input.cwd ?? process.cwd();
  let sessionDir = "";
  let configuredModel = input.model ?? "";
  try {
    const config = buildConfig({ ...(input.cwd !== undefined ? { cwd: input.cwd } : {}), ...(input.model !== undefined ? { model: input.model } : {}), env: input.env });
    cwd = config.cwd;
    sessionDir = config.sessionDir;
    configuredModel = config.model;
    push(
      "config",
      "configurazione",
      "ok",
      config.loadedConfigFiles.length
        ? `caricata da: ${config.loadedConfigFiles.join(", ")}`
        : "default (nessun file di config)",
    );
  } catch (err) {
    push("config", "configurazione", "fail", `buildConfig fallita: ${(err as Error).message}`);
  }

  const env = applyStoredCredentials(input.env);
  const storedPath = credentialsPath(input.env);
  const stored = storedPath && existsSync(storedPath);
  let providerIds: string[] = [];
  try {
    providerIds = makeRegistry(env).list().map((p) => p.id);
    push(
      "providers",
      "provider",
      providerIds.length ? "ok" : "fail",
      providerIds.length
        ? `${providerIds.length} configurati: ${providerIds.join(", ")}${stored ? ` (credenziali: ${storedPath})` : ""}`
        : "nessun provider con credenziali: esporta una API key (es. ANTHROPIC_API_KEY) o usa un login OAuth",
    );
  } catch (err) {
    push("providers", "provider", "fail", (err as Error).message);
  }

  if (providerIds.length) {
    try {
      const startup = resolveStartupModel(makeRegistry(env), configuredModel);
      const fellBack = configuredModel && startup.model !== configuredModel;
      push(
        "model",
        "modello",
        fellBack ? "warn" : "ok",
        fellBack
          ? `"${configuredModel}" non instradabile: fallback a ${startup.model}`
          : startup.model,
      );
    } catch (err) {
      push("model", "modello", "fail", (err as Error).message);
    }
  } else {
    push("model", "modello", "warn", `configurato ${configuredModel || "(default)"}; nessun provider per instradarlo`);
  }

  if (sessionDir) {
    try {
      mkdirSync(sessionDir, { recursive: true });
      const probe = join(sessionDir, `.doctor-${process.pid}.tmp`);
      writeFileSync(probe, "ok");
      rmSync(probe, { force: true });
      push("sessions", "sessioni", "ok", sessionDir);
    } catch (err) {
      push("sessions", "sessioni", "fail", `directory non scrivibile: ${sessionDir} (${(err as Error).message})`);
    }
  }

  const localDirs = [".talos/extensions", ".talos/config.json", "talos.config.json", "AGENTS.md"]
    .filter((rel) => existsSync(join(cwd, rel)));
  if (localDirs.length) {
    let readable = true;
    for (const rel of localDirs) {
      try { accessSync(join(cwd, rel), constants.R_OK); } catch { readable = false; }
    }
    push(
      "local",
      "risorse locali",
      readable ? "ok" : "warn",
      `${localDirs.join(", ")}${readable ? "" : " (non tutte leggibili)"}`,
    );
  } else {
    push("local", "risorse locali", "ok", "nessuna (il progetto non definisce estensioni/skill)");
  }

  const status = checks.reduce<DoctorStatus>((acc, check) => worst(acc, check.status), "ok");
  return { cwd, checks, status };
}

const STATUS_MARK: Record<DoctorStatus, string> = { ok: "ok  ", warn: "WARN", fail: "FAIL" };

export function renderDoctorReport(report: DoctorReport): string {
  const lines: string[] = [];
  lines.push(`talos doctor — ${report.cwd}`);
  for (const check of report.checks) {
    lines.push(`  [${STATUS_MARK[check.status]}] ${check.label.padEnd(14)} ${check.detail}`);
  }
  lines.push(
    report.status === "ok"
      ? "tutto in ordine."
      : report.status === "warn"
        ? "avvisi presenti: la sessione parte ma con fallback."
        : "problemi bloccanti: risolvi i FAIL prima di avviare una sessione.",
  );
  return lines.join("\n");
}

export function doctorExitCode(report: DoctorReport): number {
  return report.status === "fail" ? 1 : 0;
}
