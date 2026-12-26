import { accessSync, constants, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildConfig } from "./config.js";
import { applyStoredCredentials } from "./credentials.js";
import { defaultRegistry, resolveStartupModel, type ProviderRegistry } from "../providers/registry.js";
import { auditConfigFiles } from "./config-file-audit.js";
import { inItalian, type Translator } from "./translator.js";
import { globalConfigPath } from "./global-config-file.js";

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
  readonly tr?: Translator;
}

function worst(a: DoctorStatus, b: DoctorStatus): DoctorStatus {
  const rank: Record<DoctorStatus, number> = { ok: 0, warn: 1, fail: 2 };
  return rank[b] > rank[a] ? b : a;
}

export function runDoctor(input: DoctorInput, deps: DoctorDeps = {}): DoctorReport {
  const makeRegistry = deps.registry ?? defaultRegistry;
  const tr = deps.tr ?? inItalian;
  const checks: DoctorCheck[] = [];
  const push = (id: string, label: string, status: DoctorStatus, detail: string): void => {
    checks.push({ id, label, status, detail });
  };

  const bunVersion = (globalThis as { Bun?: { version?: string } }).Bun?.version ?? "";
  const nodeVersion = process.versions?.node ?? "";
  push(
    "runtime",
    tr("programma", "program"),
    bunVersion || nodeVersion ? "ok" : "fail",
    bunVersion ? `bun ${bunVersion} (node ${nodeVersion})` : nodeVersion ? `node ${nodeVersion}` : tr("ambiente non riconosciuto", "unknown environment"),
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
      tr("impostazioni", "settings"),
      "ok",
      config.loadedConfigFiles.length
        ? tr("lette da {paths}", "read from {paths}", { paths: config.loadedConfigFiles.join(", ") })
        : tr("quelle di partenza, nessun file personale", "the standard ones, no personal file"),
    );
  } catch (err) {
    push("config", tr("impostazioni", "settings"), "fail", tr("non leggibili: {reason}", "not readable: {reason}", { reason: (err as Error).message }));
  }

  const env = applyStoredCredentials(input.env);
  const storedPath = globalConfigPath(input.env);
  const stored = storedPath && existsSync(storedPath);
  let providerIds: string[] = [];
  try {
    providerIds = makeRegistry(env).list().map((p) => p.id);
    push(
      "providers",
      tr("accessi", "sign-ins"),
      providerIds.length ? "ok" : "fail",
      providerIds.length
        ? providerIds.join(", ") + (stored ? tr(" · salvati in {path}", " · saved in {path}", { path: storedPath }) : "")
        : tr("nessun account collegato: apri Talos e usa /login", "no account connected: open Talos and use /login"),
    );
  } catch (err) {
    push("providers", tr("accessi", "sign-ins"), "fail", (err as Error).message);
  }

  if (providerIds.length) {
    try {
      const startup = resolveStartupModel(makeRegistry(env), configuredModel);
      const fellBack = configuredModel && startup.model !== configuredModel;
      push(
        "model",
        tr("modello", "model"),
        fellBack ? "warn" : "ok",
        fellBack
          ? tr("{name} non è disponibile con i tuoi account: verrà usato {other}", "{name} is not available with your accounts: {other} will be used", { name: configuredModel, other: startup.model })
          : startup.model,
      );
    } catch (err) {
      push("model", tr("modello", "model"), "fail", (err as Error).message);
    }
  } else {
    push("model", tr("modello", "model"), "warn", tr("{name}: serve prima un account collegato", "{name}: connect an account first", { name: configuredModel || "-" }));
  }

  if (sessionDir) {
    try {
      mkdirSync(sessionDir, { recursive: true });
      const probe = join(sessionDir, `.doctor-${process.pid}.tmp`);
      writeFileSync(probe, "ok");
      rmSync(probe, { force: true });
      push("sessions", tr("chat salvate", "saved chats"), "ok", sessionDir);
    } catch (err) {
      push("sessions", tr("chat salvate", "saved chats"), "fail", tr("non posso salvare in {path}: {reason}", "cannot save in {path}: {reason}", { path: sessionDir, reason: (err as Error).message }));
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
      tr("file progetto", "project files"),
      readable ? "ok" : "warn",
      `${localDirs.join(", ")}${readable ? "" : tr(" (alcuni non si possono leggere)", " (some cannot be read)")}`,
    );
  } else {
    push("local", tr("file progetto", "project files"), "ok", tr("nessuna impostazione o estensione propria", "no settings or extensions of its own"));
  }

  const brokenFiles = auditConfigFiles({ cwd, env: input.env, trusted: true, tr });
  if (brokenFiles.length) push("files", tr("file rotti", "broken files"), "warn", brokenFiles.map((file) => `${file.path}: ${file.reason}`).join("\n" + " ".repeat(21)));

  const status = checks.reduce<DoctorStatus>((acc, check) => worst(acc, check.status), "ok");
  return { cwd, checks, status };
}

const STATUS_MARK: Record<DoctorStatus, string> = { ok: "✓", warn: "!", fail: "×" };

export function renderDoctorReport(report: DoctorReport, tr: Translator = inItalian): string {
  const lines: string[] = [];
  lines.push(tr("Controllo di Talos in {path}", "Talos check in {path}", { path: report.cwd }));
  for (const check of report.checks) {
    lines.push(`  ${STATUS_MARK[check.status]} ${check.label.padEnd(16)} ${check.detail}`);
  }
  lines.push(
    report.status === "ok"
      ? tr("Tutto in ordine.", "Everything is fine.")
      : report.status === "warn"
        ? tr("Talos funziona, ma controlla le righe con !", "Talos works, but check the lines marked !")
        : tr("Talos non può lavorare finché non risolvi le righe con ×", "Talos cannot work until you fix the lines marked ×"),
  );
  return lines.join("\n");
}

export function doctorExitCode(report: DoctorReport): number {
  return report.status === "fail" ? 1 : 0;
}
