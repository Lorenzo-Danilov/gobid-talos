import { buildConfig, DEFAULT_UI, InvalidConfigError } from "../core/config.js";
import { resetInvalidConfig } from "../core/config-storage.js";
import { makeTheme } from "./branding.js";
import { selectOption } from "./selector.js";

export type RecoveryChoice = "reset" | "manual";
export const recoveryOptions = [
  { value: "reset" as const, label: "Reimposta le impostazioni predefinite", detail: "Conserva un backup del file corrotto. Potrebbe essere necessario accedere di nuovo." },
  { value: "manual" as const, label: "No, aggiusto manualmente", detail: "Esci senza modificare il file di configurazione." },
];

async function chooseRecovery(): Promise<RecoveryChoice | null> {
  let rows = 0;
  const selected = await selectOption<RecoveryChoice>({
    title: "Configurazione non valida: come vuoi procedere?",
    options: recoveryOptions, current: "manual", theme: makeTheme(DEFAULT_UI),
    filterable: false, terminalColumns: () => process.stdout.columns || 80,
    ctl: {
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
      write(`\nConfigurazione JSON non valida: ${error.path}\n`);
      if (await choose() !== "reset") {
        write(`Correggi o ripristina ${error.path}, quindi riavvia Talos. Nessun file modificato per questa scelta.\n`);
        return false;
      }
      try {
        const backup = resetInvalidConfig(error.path);
        write(backup ? `Impostazioni reimpostate. Backup: ${backup}\n` : "Il file è già stato corretto; riprovo il caricamento.\n");
      } catch {
        write(`Ripristino non riuscito: ${error.path}. Controlla i permessi e correggi il file manualmente.\n`);
        return false;
      }
    }
  }
}
