import { tr } from "./i18n.js";
import { buildConfig, DEFAULT_UI, InvalidConfigError } from "../core/config.js";
import { resetInvalidConfig } from "../core/config-storage.js";
import { makeTheme } from "./branding.js";
import { selectOption } from "./selector.js";
import { startupLinear } from "./screen-reader.js";

export type RecoveryChoice = "reset" | "manual";
export const recoveryOptions = () => [
  { value: "reset" as const, label: tr("Torna alle impostazioni iniziali", "Go back to the default settings"), detail: tr("Una copia del file rovinato resta salvata. Potresti dover accedere di nuovo.", "A copy of the damaged file is kept. You may need to sign in again.") },
  { value: "manual" as const, label: tr("No, lo sistemo io", "No, I will fix it myself"), detail: tr("Esci senza toccare il file.", "Exit without touching the file.") },
];

async function chooseRecovery(): Promise<RecoveryChoice | null> {
  let rows = 0;
  const selected = await selectOption<RecoveryChoice>({
    title: tr("Le impostazioni non si leggono: cosa vuoi fare?", "The settings cannot be read: what do you want to do?"),
    options: recoveryOptions(), current: "manual", theme: makeTheme(DEFAULT_UI),
    filterable: false, terminalColumns: () => process.stdout.columns || 80,
    ctl: {
      linear: startupLinear(process.env),
      pause() {}, resume() {}, write: (text) => { process.stdout.write(text); },
      setOverlay(lines) {
        if (rows) process.stdout.write(`\x1b[${rows}A\r\x1b[J`);
        rows = lines?.length ?? 0;
        if (lines) process.stdout.write(lines.join("\n") + "\n");
      },
    },
  });
  return selected?.value ?? null;
}

export async function prepareStartupConfig(
  opts: Parameters<typeof buildConfig>[0],
  interactive: boolean,
  choose: () => Promise<RecoveryChoice | null> = chooseRecovery,
  write: (text: string) => void = (text) => { process.stderr.write(text); },
): Promise<boolean> {
  for (;;) {
    try { buildConfig(opts); return true; } catch (error) {
      if (!(error instanceof InvalidConfigError) || !interactive) throw error;
      write(`\n${tr("Le impostazioni non si leggono: {p0}", "The settings cannot be read: {p0}", { p0: error.path })}\n`);
      if (await choose() !== "reset") {
        write(`${tr("Correggi {p0} e riavvia Talos. Nessun file è stato modificato.", "Fix {p0} and restart Talos. No file was changed.", { p0: error.path })}\n`);
        return false;
      }
      try {
        const backup = resetInvalidConfig(error.path);
        write(backup ? `Impostazioni reimpostate. Backup: ${backup}\n` : `${tr("Il file è già a posto: riprovo.", "The file is already fixed: trying again.")}\n`);
      } catch {
        write(`${tr("Ripristino non riuscito: {p0}. Controlla di poter scrivere nel file e correggilo a mano.", "Restore failed: {p0}. Check that the file is writable and fix it by hand.", { p0: error.path })}\n`);
        return false;
      }
    }
  }
}
