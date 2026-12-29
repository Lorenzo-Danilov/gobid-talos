import { parseUpdateVersion } from "../core/version-compare.js";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { stdin, stdout } from "node:process";
import type { CliArgs } from "../core/cli-args.js";
import { TALOS_VERSION } from "../core/version.js";
import { withResumeToken } from "../core/resume-token.js";
import { permittedUpdate, cachedTalosUpdate, checkForTalosUpdate, dismissUpdate, isDismissedUpdate, readUpdateCheck, shouldCheckForUpdate, TALOS_RELEASES_URL, UPDATE_CHECK_INTERVAL_MS, writeUpdateCheck, type TalosUpdate, type UpdateSource } from "../core/update-check.js";
import { installTalosUpdate, TALOS_INSTALL_ROOT, type UpdateResult, type UpdateFailure } from "../core/self-update.js";
import { detectInstallMethod, effectivePolicy, updatePolicy, type InstallMethod, type UpdatePolicy } from "../core/update-policy.js";
import { claimAutoUpdate, releaseAutoUpdate, scheduleAutoUpdate, takeAutoUpdateResult, waitForExit, writeAutoUpdateResult, type AutoUpdateResult } from "../core/update-auto.js";
import { nativeRuntime } from "../distribution/native-runtime.js";
import { initializeLanguage } from "./language-preference.js";
import { tr } from "./i18n.js";
import { installLabel, promptForUpdate, updatePaint, type UpdateChoice, type UpdatePaint } from "./update-prompt.js";
import { updateSteps } from "./update-steps.js";
import type { UpdateReminder } from "./update-reminder.js";

export { promptForUpdate, updatePromptText, type UpdateChoice } from "./update-prompt.js";

const BACKGROUND_CHECK_TIMEOUT_MS = 10_000;
const COMMAND_CHECK_TIMEOUT_MS = 15_000;

type CheckUpdate = typeof checkForTalosUpdate;

let backgroundNotice: Promise<UpdateReminder | null> = Promise.resolve(null);

export function pendingUpdateNotice(): Promise<UpdateReminder | null> {
  return backgroundNotice;
}

export function installMethod(): InstallMethod {
  return detectInstallMethod(TALOS_INSTALL_ROOT, Boolean(nativeRuntime()));
}

export function sourceFor(method: InstallMethod): UpdateSource {
  return method === "git" ? "github" : "npm";
}

export function updateNotice(update: TalosUpdate, method: InstallMethod = "git", policy: UpdatePolicy = "notify"): UpdateReminder {
  const message = tr("Talos {current} → {version}", "Talos {current} → {version}", { version: update.version, current: update.currentVersion });
  if (policy === "auto") return { tone: "info", title: tr("Aggiornamento pronto", "Update ready"), message,
    hint: tr("Verrà installato automaticamente quando chiudi Talos", "It will be installed automatically when you quit Talos") };
  const title = tr("Aggiornamento disponibile", "Update available");
  if (method === "unknown") return { tone: "info", title, message,
    hint: tr("Aggiorna con il gestore usato per installarlo o scarica la release: {url}", "Update with the package manager you used or download the release: {url}", { url: TALOS_RELEASES_URL }) };
  return { tone: "info", title, message,
    hint: tr("Scrivi ! talos update per aggiornare ora, oppure scegli Aggiorna al prossimo avvio", "Type ! talos update to update now, or choose Update at next startup") };
}

export function autoUpdateNotice(result: AutoUpdateResult): UpdateReminder {
  return result.ok
    ? { tone: "success", title: tr("Talos aggiornato", "Talos updated"), message: tr("ora usi la versione {version}", "you are now on version {version}", { version: result.version }) }
    : { tone: "warning", title: tr("Aggiornamento automatico non riuscito", "Automatic update failed"),
      message: tr("Talos {version} ({reason})", "Talos {version} ({reason})", { version: result.version, reason: result.reason ?? "?" }),
      hint: tr("Scrivi ! talos update per riprovare", "Type ! talos update to retry") };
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
  const cached = permittedUpdate(env, cachedTalosUpdate(currentVersion, record));
  if (record && now() - record.checkedAt < UPDATE_CHECK_INTERVAL_MS) return Promise.resolve(cached);
  return (deps.check ?? checkForTalosUpdate)({ currentVersion, env, cwd: deps.cwd ?? process.cwd(),
    source: deps.source ?? sourceFor(installMethod()), timeoutMs: BACKGROUND_CHECK_TIMEOUT_MS })
    .then(update => {
      writeUpdateCheck(env, { ...record, checkedAt: now(), tag: update?.tag ?? record?.tag ?? null });
      return update ?? cached;
    })
    .catch(() => cached);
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
  const record = readUpdateCheck(env);
  const cached = permittedUpdate(env, cachedTalosUpdate(TALOS_VERSION, record));
  const offered = isDismissedUpdate(cached, record) ? null : cached;
  const plan = startupPlan(deps.policy ?? updatePolicy(env, [process.cwd(), TALOS_INSTALL_ROOT]), method, offered);
  const done = finished ? autoUpdateNotice(finished) : null;
  if (!plan.check) { backgroundNotice = Promise.resolve(done); return null; }
  const check = deps.check ?? ((value, source) => checkUpdateInBackground(value, { source }));
  backgroundNotice = check(env, sourceFor(method)).then(update => {
    if (plan.policy === "auto" && update && (deps.schedule ?? scheduleAutoUpdate)(env)) return updateNotice(update, method, "auto");
    const fresh = plan.prompt ? backgroundNoticeFor(update, offered) : update;
    return fresh && !isDismissedUpdate(fresh, record) ? updateNotice(fresh, method, "notify") : done;
  }).catch(() => done);
  if (!plan.prompt || !offered) return null;
  initializeLanguage(env);
  const paint = updatePaint(stdout, env);
  return handleTalosUpdate(offered, {
    prompt: update => promptForUpdate(update, stdin, stdout, { method, paint }),
    install: update => installTalosUpdate(update, { env }),
    restart: root => restartTalos(env, root),
    dismiss: update => dismissUpdate(env, update.tag),
    write: text => { stdout.write(text); },
    tty: Boolean(stdout.isTTY),
    paint,
  });
}

function failureMessage(reason: UpdateFailure): string {
  switch (reason) {
    case "verification": return tr(
      "Release non disponibile o verifica della firma fallita. Nessun file installato. Riprova più tardi.",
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
  readonly restart: (root?: string) => Promise<number>;
  readonly write: (text: string) => void;
  readonly dismiss?: (update: TalosUpdate) => void;
  readonly tty?: boolean;
  readonly paint?: UpdatePaint;
}): Promise<number | null> {
  const choice = await hooks.prompt(update);
  if (choice === "cancel") return 130;
  if (choice === "dismiss") { hooks.dismiss?.(update); return null; }
  if (choice === "skip") return null;
  const steps = updateSteps(hooks.write, { tty: hooks.tty, paint: hooks.paint });
  steps.intro(tr("Aggiornamento di Talos", "Talos update"));
  const result = await steps.task(tr("Aggiornamento di Talos a {version}…", "Updating Talos to {version}…", { version: update.version }),
    () => hooks.install(update), outcome => installedLabel(update, outcome));
  if (!result.ok) {
    steps.failure(failureMessage(result.reason), TALOS_RELEASES_URL);
    return result.changed ? 1 : null;
  }
  steps.outro(tr("Talos aggiornato a {version}. Riavvio…", "Talos updated to {version}. Restarting…", { version: update.version }), "success");
  return hooks.restart(result.root);
}

function installedLabel(update: TalosUpdate, outcome: UpdateResult): string | null {
  return outcome.ok ? tr("Installata la versione {version}", "Installed version {version}", { version: update.version }) : null;
}

function restartTalos(env: NodeJS.ProcessEnv, root?: string): Promise<number> {
  return new Promise(resolve => {
    const child = spawn(process.execPath, root ? [join(root, "dist/index.js"), ...process.argv.slice(2)] : process.argv.slice(1), {
      cwd: process.cwd(), env: withResumeToken({ ...env, TALOS_NO_UPDATE_CHECK: "1" }), stdio: "inherit", shell: false,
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
  readonly tty?: boolean;
  readonly paint?: UpdatePaint;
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
  const steps = updateSteps(write, { tty: deps.tty, paint: deps.paint });
  steps.intro(tr("Aggiornamento di Talos", "Talos update"));
  steps.info(tr("Installazione", "Install"), installLabel(method));
  if (method === "native") {
    steps.failure(tr("Questa installazione di Talos non si aggiorna da sola: scarica la release da {url}", "This Talos installation cannot update itself: download the release from {url}", { url: TALOS_RELEASES_URL }));
    return 1;
  }
  const update = parsed.kind === "target"
    ? (parsed.version === parseUpdateVersion(currentVersion)?.version ? null : { currentVersion, version: parsed.version, tag: `v${parsed.version}` })
    : await steps.task(method === "git" ? tr("Controllo dei tag di Talos sul ramo Production…", "Checking Talos tags on the Production branch…")
      : tr("Controllo delle release di Talos…", "Checking Talos releases…"),
    () => (deps.check ?? checkForTalosUpdate)({ currentVersion, env, cwd: process.cwd(),
      source: deps.source ?? sourceFor(method), timeoutMs: COMMAND_CHECK_TIMEOUT_MS }),
    found => found ? tr("Trovata la versione {version}", "Found version {version}", { version: found.version })
      : tr("Nessuna versione più recente", "No newer version"));
  if (!update) {
    steps.outro(tr("Talos {version} è già aggiornato.", "Talos {version} is already up to date.", { version: currentVersion }), "success");
    return 0;
  }
  steps.info(tr("Versione", "Version"), `${currentVersion} → ${update.version}`);
  const result = await steps.task(tr("Aggiornamento di Talos a {version}…", "Updating Talos to {version}…", { version: update.version }),
    () => (deps.install ?? (selected => installTalosUpdate(selected, { env })))(update), outcome => installedLabel(update, outcome));
  if (!result.ok) {
    steps.failure(failureMessage(result.reason), TALOS_RELEASES_URL);
    return 1;
  }
  steps.outro(tr("Talos aggiornato a {version}. Riavvia talos per usare la nuova versione.", "Talos updated to {version}. Restart talos to use the new version.", { version: update.version }), "success");
  return 0;
}
