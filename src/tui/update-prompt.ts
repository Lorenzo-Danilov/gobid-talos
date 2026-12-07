import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { stdin, stdout } from "node:process";
import type { Readable, Writable } from "node:stream";
import type { CliArgs } from "../core/cli-args.js";
import { TALOS_VERSION } from "../core/version.js";
import { cachedTalosUpdate, checkForTalosUpdate, readUpdateCheck, shouldCheckForUpdate, TALOS_RELEASES_URL, UPDATE_CHECK_INTERVAL_MS, writeUpdateCheck, type TalosUpdate } from "../core/update-check.js";
import { installTalosUpdate, TALOS_INSTALL_ROOT, type UpdateResult, type UpdateFailure } from "../core/self-update.js";
import { initializeLanguage } from "./language-preference.js";
import { tr } from "./i18n.js";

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

function refreshUpdateCheck(env: NodeJS.ProcessEnv, knownTag: string | null): void {
  void checkForTalosUpdate({ currentVersion: TALOS_VERSION, env, cwd: process.cwd(),
    source: existsSync(join(TALOS_INSTALL_ROOT, ".git")) ? "github" : "npm" })
    .then(update => writeUpdateCheck(env, { checkedAt: Date.now(), tag: update?.tag ?? knownTag }))
    .catch(() => {});
}

export async function offerStartupUpdate(args: CliArgs, env: NodeJS.ProcessEnv): Promise<number | null> {
  if (!shouldCheckForUpdate(args, env, Boolean(stdin.isTTY), Boolean(stdout.isTTY))) return null;
  const record = readUpdateCheck(env);
  if (!record || Date.now() - record.checkedAt >= UPDATE_CHECK_INTERVAL_MS) refreshUpdateCheck(env, record?.tag ?? null);
  const update = cachedTalosUpdate(TALOS_VERSION, record);
  if (!update) return null;
  initializeLanguage(env);
  return handleTalosUpdate(update, {
    prompt: promptForUpdate,
    install: update => installTalosUpdate(update, { env }),
    restart: () => restartTalos(env),
    write: text => { stdout.write(text); },
  });
}
