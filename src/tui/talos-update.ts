import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { stdin, stdout } from "node:process";
import type { Readable, Writable } from "node:stream";
import type { CliArgs } from "../core/cli-args.js";
import { TALOS_VERSION } from "../core/version.js";
import { cachedTalosUpdate, checkForTalosUpdate, parseUpdateVersion, readUpdateCheck, shouldCheckForUpdate, TALOS_RELEASES_URL, UPDATE_CHECK_INTERVAL_MS, writeUpdateCheck, type TalosUpdate, type UpdateSource } from "../core/update-check.js";
import { installTalosUpdate, TALOS_INSTALL_ROOT, type UpdateResult, type UpdateFailure } from "../core/self-update.js";
import { detectInstallMethod, effectivePolicy, updatePolicy, type InstallMethod, type UpdatePolicy } from "../core/update-policy.js";
import { claimAutoUpdate, releaseAutoUpdate, scheduleAutoUpdate, takeAutoUpdateResult, waitForExit, writeAutoUpdateResult, type AutoUpdateResult } from "../core/update-auto.js";
import { nativeRuntime } from "../distribution/native-runtime.js";
import { initializeLanguage } from "./language-preference.js";
import { tr } from "./i18n.js";

export const UPDATE_NOTICE_MS = 12_000;
const BACKGROUND_CHECK_TIMEOUT_MS = 10_000;
const COMMAND_CHECK_TIMEOUT_MS = 15_000;

type CheckUpdate = typeof checkForTalosUpdate;

let backgroundNotice: Promise<string | null> = Promise.resolve(null);

export function pendingUpdateNotice(): Promise<string | null> {
  return backgroundNotice;
}

export function installMethod(): InstallMethod {
  return detectInstallMethod(TALOS_INSTALL_ROOT, Boolean(nativeRuntime()));
}

export function sourceFor(method: InstallMethod): UpdateSource {
  return method === "git" ? "github" : "npm";
}

export function updateNotice(update: TalosUpdate, method: InstallMethod = "git", policy: UpdatePolicy = "notify"): string {
  const values = { version: update.version, current: update.currentVersion, url: TALOS_RELEASES_URL };
  if (policy === "auto") return tr("Talos {version} disponibile (ora {current}) · verra' installato automaticamente alla chiusura",
    "Talos {version} available (current {current}) · it will be installed automatically when you quit", values);
  if (method === "unknown") return tr("Talos {version} disponibile (ora {current}) · aggiorna con il gestore usato per installarlo o scarica la release: {url}",
    "Talos {version} available (current {current}) · update with the package manager you used or download the release: {url}", values);
  return tr("Talos {version} disponibile (ora {current}) · al prossimo avvio scegli se aggiornare, oppure esegui talos update",
    "Talos {version} available (current {current}) · choose whether to update at next startup, or run talos update", values);
}

export function autoUpdateNotice(result: AutoUpdateResult): string {
  return result.ok
    ? tr("Talos aggiornato automaticamente a {version}", "Talos was updated automatically to {version}", { version: result.version })
    : tr("Aggiornamento automatico a {version} non riuscito ({reason}) · esegui talos update", "Automatic update to {version} failed ({reason}) · run talos update",
      { version: result.version, reason: result.reason ?? "?" });
}

export function checkUpdateInBackground(env: NodeJS.ProcessEnv, deps: {
  readonly currentVersion?: string;
  readonly now?: () => number;
  readonly check?: CheckUpdate;
  readonly source?: UpdateSource;
  readonly cwd?: string;
} = {}): Promise<TalosUpdate | null> {
  const currentVersion = deps.currentVersion ?? TALOS_VERSION;
  const now = deps.now ?? Date.now;
  const record = readUpdateCheck(env);
  const cached = cachedTalosUpdate(currentVersion, record);
  if (record && now() - record.checkedAt < UPDATE_CHECK_INTERVAL_MS) return Promise.resolve(cached);
  return (deps.check ?? checkForTalosUpdate)({ currentVersion, env, cwd: deps.cwd ?? process.cwd(),
    source: deps.source ?? sourceFor(installMethod()), timeoutMs: BACKGROUND_CHECK_TIMEOUT_MS })
    .then(update => {
      writeUpdateCheck(env, { checkedAt: now(), tag: update?.tag ?? record?.tag ?? null });
      return update ?? cached;
    })
    .catch(() => cached);
}

export type UpdateChoice = "skip" | "update" | "cancel";

export function updatePromptText(update: TalosUpdate): string {
  return `\n  ${tr("Aggiornamento disponibile per Talos", "Talos update available")}\n\n`
    + `  ${update.currentVersion} → ${update.version}\n\n`
    + `  1. ${tr("Salta per ora", "Skip for now")}\n`
    + `  2. ${tr("Aggiorna subito", "Update now")}\n\n`;
}

export function promptForUpdate(update: TalosUpdate, input: Readable = stdin, output: Writable = stdout): Promise<UpdateChoice> {
  output.write(updatePromptText(update));
  const rl = createInterface({ input, output });
  return new Promise(resolve => {
    let settled = false;
    const finish = (choice: UpdateChoice): void => {
      if (settled) return;
      settled = true;
      rl.close();
      resolve(choice);
    };
    rl.on("SIGINT", () => { output.write("\n"); finish("cancel"); });
    rl.on("close", () => finish("cancel"));
    const ask = (): void => {
      rl.question(`  ${tr("Scegli", "Choose")} [1/2] (1): `, answer => {
        const value = answer.trim();
        if (!value || value === "1") finish("skip");
        else if (value === "2") finish("update");
        else {
          output.write(`  ${tr("Inserisci 1 o 2.", "Enter 1 or 2.")}\n`);
          ask();
        }
      });
    };
    ask();
  });
}

export function backgroundNoticeFor(update: TalosUpdate | null, offered: TalosUpdate | null): TalosUpdate | null {
  return update && update.tag !== offered?.tag ? update : null;
}

export function startupPlan(policy: UpdatePolicy, method: InstallMethod, offered: TalosUpdate | null): {
  readonly policy: UpdatePolicy; readonly prompt: boolean; readonly check: boolean;
} {
  const effective = effectivePolicy(policy, method);
  return { policy: effective, check: effective !== "disable",
    prompt: effective === "notify" && method !== "unknown" && offered !== null };
}

export async function offerStartupUpdate(args: CliArgs, env: NodeJS.ProcessEnv, deps: {
  readonly method?: InstallMethod;
  readonly schedule?: (env: NodeJS.ProcessEnv) => boolean;
  readonly check?: (env: NodeJS.ProcessEnv, source: UpdateSource) => Promise<TalosUpdate | null>;
  readonly isTTY?: boolean;
  readonly policy?: UpdatePolicy;
} = {}): Promise<number | null> {
  const tty = deps.isTTY ?? (Boolean(stdin.isTTY) && Boolean(stdout.isTTY));
  if (!shouldCheckForUpdate(args, env, tty, tty)) return null;
  const method = deps.method ?? installMethod();
  const finished = takeAutoUpdateResult(env);
  const offered = cachedTalosUpdate(TALOS_VERSION, readUpdateCheck(env));
  const plan = startupPlan(deps.policy ?? updatePolicy(env, [process.cwd(), TALOS_INSTALL_ROOT]), method, offered);
  const done = finished ? autoUpdateNotice(finished) : null;
  if (!plan.check) { backgroundNotice = Promise.resolve(done); return null; }
  const check = deps.check ?? ((value, source) => checkUpdateInBackground(value, { source }));
  backgroundNotice = check(env, sourceFor(method)).then(update => {
    if (plan.policy === "auto" && update && (deps.schedule ?? scheduleAutoUpdate)(env)) return updateNotice(update, method, "auto");
    const fresh = plan.prompt ? backgroundNoticeFor(update, offered) : update;
    return fresh ? updateNotice(fresh, method, "notify") : done;
  }).catch(() => done);
  if (!plan.prompt || !offered) return null;
  initializeLanguage(env);
  return handleTalosUpdate(offered, {
    prompt: promptForUpdate,
    install: update => installTalosUpdate(update, { env }),
    restart: () => restartTalos(env),
    write: text => { stdout.write(text); },
  });
}

function failureMessage(reason: UpdateFailure): string {
  switch (reason) {
    case "verification": return tr(
      "Release non disponibile o verifica della firma fallita. Nessun file installato. Riprova piu' tardi.",
      "Release unavailable or signature verification failed. No files installed. Try again later.");
    case "modified": return tr(
      "Il repository di Talos contiene modifiche locali. Salvale prima di aggiornare.",
      "The Talos repository has local changes. Save them before updating.");
    case "diverged": return tr(
      "Il repository di Talos ha una cronologia divergente dalla release. Aggiornalo manualmente.",
      "The Talos repository has diverged from this release. Update it manually.");
    case "unsupported": return tr(
      "Installazione non riconosciuta. Aggiorna Talos con il gestore usato per installarlo.",
      "Installation not recognized. Update Talos with the package manager used to install it.");
    case "install": return tr(
      "Installazione non completata. Riprova l'aggiornamento con il gestore usato per installare Talos, poi riavvia talos.",
      "Installation did not complete. Retry the update with the package manager used to install Talos, then restart talos.");
    case "version": return tr(
      "La release non contiene il pacchetto Talos della versione richiesta.",
      "The release does not contain the requested Talos package version.");
    case "download": return tr(
      "Aggiornamento non riuscito. Verifica la connessione e l'accesso GitHub e riprova.",
      "Update failed. Check your connection and GitHub access, then try again.");
    case "build": return tr(
      "Release scaricata, ma installazione non completata. Nel repository di Talos esegui bun install --frozen-lockfile e bun run install:cli, poi riavvia talos.",
      "Release downloaded, but installation did not complete. In the Talos repository run bun install --frozen-lockfile and bun run install:cli, then restart talos.");
  }
}

export async function handleTalosUpdate(update: TalosUpdate, hooks: {
  readonly prompt: (update: TalosUpdate) => Promise<UpdateChoice>;
  readonly install: (update: TalosUpdate) => Promise<UpdateResult>;
  readonly restart: () => Promise<number>;
  readonly write: (text: string) => void;
}): Promise<number | null> {
  const choice = await hooks.prompt(update);
  if (choice === "cancel") return 130;
  if (choice === "skip") return null;
  hooks.write(`\n  ${tr("Aggiornamento di Talos a {version}…", "Updating Talos to {version}…", { version: update.version })}\n`);
  const result = await hooks.install(update);
  if (!result.ok) {
    hooks.write(`\n  ${failureMessage(result.reason)}\n  ${TALOS_RELEASES_URL}\n\n`);
    return result.changed ? 1 : null;
  }
  hooks.write(`\n  ${tr("Talos aggiornato a {version}. Riavvio…", "Talos updated to {version}. Restarting…", { version: update.version })}\n\n`);
  return hooks.restart();
}

function restartTalos(env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise(resolve => {
    const child = spawn(process.execPath, process.argv.slice(1), {
      cwd: process.cwd(), env: { ...env, TALOS_NO_UPDATE_CHECK: "1" }, stdio: "inherit", shell: false,
    });
    const ignore = (): void => {};
    process.on("SIGINT", ignore);
    const finish = (code: number): void => { process.off("SIGINT", ignore); resolve(code); };
    child.on("error", () => {
      stdout.write(`  ${tr("Riavvia talos per usare la nuova versione.", "Restart talos to use the new version.")}\n`);
      finish(1);
    });
    child.on("close", (code, signal) => finish(code ?? (signal === "SIGINT" ? 130 : 1)));
  });
}

export type UpdateCommandArgs = { readonly kind: "latest" } | { readonly kind: "target"; readonly version: string }
  | { readonly kind: "worker"; readonly parentPid: number } | { readonly kind: "invalid" };

export function parseUpdateCommandArgs(args: readonly string[]): UpdateCommandArgs {
  if (!args.length) return { kind: "latest" };
  if (args.length === 2 && args[0] === "--after" && /^[1-9]\d{0,9}$/.test(args[1]!)) return { kind: "worker", parentPid: Number(args[1]) };
  const target = args.length === 1 ? parseUpdateVersion(args[0]) : null;
  return target && !target.prerelease ? { kind: "target", version: target.version } : { kind: "invalid" };
}

type UpdateCommandDeps = {
  readonly currentVersion?: string;
  readonly check?: CheckUpdate;
  readonly install?: (update: TalosUpdate) => Promise<UpdateResult>;
  readonly source?: UpdateSource;
  readonly method?: InstallMethod;
  readonly policy?: () => UpdatePolicy;
  readonly waitForParent?: (pid: number) => Promise<boolean>;
  readonly pid?: number;
};

export async function runAutoUpdateWorker(env: NodeJS.ProcessEnv, parentPid: number, write: (text: string) => void, deps: UpdateCommandDeps = {}): Promise<number> {
  const pid = deps.pid ?? process.pid;
  if (!claimAutoUpdate(env, pid)) return 0;
  try {
    if (!await (deps.waitForParent ?? (value => waitForExit(value)))(parentPid)) return 1;
    const method = deps.method ?? installMethod();
    const policy = deps.policy?.() ?? updatePolicy(env, [TALOS_INSTALL_ROOT]);
    if (effectivePolicy(policy, method) !== "auto") return 0;
    const currentVersion = deps.currentVersion ?? TALOS_VERSION;
    const update = await (deps.check ?? checkForTalosUpdate)({ currentVersion, env, cwd: TALOS_INSTALL_ROOT,
      source: deps.source ?? sourceFor(method), timeoutMs: COMMAND_CHECK_TIMEOUT_MS });
    if (!update) return 0;
    write(`[${new Date().toISOString()}] Talos ${currentVersion} -> ${update.version}\n`);
    const result = await (deps.install ?? (selected => installTalosUpdate(selected, { env })))(update);
    writeAutoUpdateResult(env, { version: update.version, ok: result.ok, at: Date.now(), ...(result.ok ? {} : { reason: result.reason }) });
    write(`[${new Date().toISOString()}] ${result.ok ? "ok" : "failed: " + result.reason}\n`);
    return result.ok ? 0 : 1;
  } finally { releaseAutoUpdate(env, pid); }
}

export async function runTalosUpdateCommand(env: NodeJS.ProcessEnv, write: (text: string) => void, deps: UpdateCommandDeps = {}, args: readonly string[] = []): Promise<number> {
  const parsed = parseUpdateCommandArgs(args);
  if (parsed.kind === "invalid") {
    write(`\n  ${tr("Uso: talos update [versione]", "Usage: talos update [version]")}\n\n`);
    return 2;
  }
  if (parsed.kind === "worker") return runAutoUpdateWorker(env, parsed.parentPid, write, deps);
  const currentVersion = deps.currentVersion ?? TALOS_VERSION;
  const method = deps.method ?? installMethod();
  if (method === "native") {
    write(`\n  ${tr("Questa installazione di Talos non si aggiorna da sola: scarica la release da {url}", "This Talos installation cannot update itself: download the release from {url}", { url: TALOS_RELEASES_URL })}\n\n`);
    return 1;
  }
  write(`\n  ${method === "git" ? tr("Controllo dei tag di Talos sul ramo Production…", "Checking Talos tags on the Production branch…")
    : tr("Controllo delle release di Talos…", "Checking Talos releases…")}\n`);
  const update = parsed.kind === "target"
    ? (parsed.version === parseUpdateVersion(currentVersion)?.version ? null : { currentVersion, version: parsed.version, tag: `v${parsed.version}` })
    : await (deps.check ?? checkForTalosUpdate)({ currentVersion, env, cwd: process.cwd(),
      source: deps.source ?? sourceFor(method), timeoutMs: COMMAND_CHECK_TIMEOUT_MS });
  if (!update) {
    write(`  ${tr("Talos {version} e' gia' aggiornato.", "Talos {version} is already up to date.", { version: currentVersion })}\n\n`);
    return 0;
  }
  write(`  ${tr("Aggiornamento di Talos a {version}…", "Updating Talos to {version}…", { version: update.version })}\n`);
  const result = await (deps.install ?? (selected => installTalosUpdate(selected, { env })))(update);
  if (!result.ok) {
    write(`\n  ${failureMessage(result.reason)}\n  ${TALOS_RELEASES_URL}\n\n`);
    return 1;
  }
  write(`\n  ${tr("Talos aggiornato a {version}. Riavvia talos per usare la nuova versione.", "Talos updated to {version}. Restart talos to use the new version.", { version: update.version })}\n\n`);
  return 0;
}
