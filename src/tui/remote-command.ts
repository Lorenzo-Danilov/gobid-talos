import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";
import { RemoteError, avviaRemoto, fermaRemoto, providerRemote, sessioneRemota } from "../remote/index.js";

interface Uscita {
  write(text: string): void;
  writeConversation?(text: string): void;
}

function nonAttendibile(cwd: string): string {
  return tr("Claude Code non considera ancora attendibile questa cartella. Apri claude in {cwd}, accetta la fiducia nella cartella, poi riprova /remote.", "Claude Code does not trust this folder yet. Open claude in {cwd}, accept the folder trust prompt, then run /remote again.", { cwd });
}

function messaggioErrore(e: unknown, cwd: string): string {
  const code = e instanceof RemoteError ? e.code : "uscito";
  if (code === "non_attendibile") return nonAttendibile(cwd);
  if (code === "non_installato") return tr("Comando claude non trovato: installa Claude Code e accedi con claude, poi riprova.", "claude command not found: install Claude Code and sign in with claude, then try again.");
  return tr("Il controllo remoto di Claude Code si e' chiuso subito: prova claude remote-control nel terminale per vedere il motivo.", "Claude Code remote control exited immediately: run claude remote-control in a terminal to see why.");
}

export async function comandoRemoto(
  args: string,
  out: Uscita,
  theme: TuiTheme,
  env: NodeJS.ProcessEnv,
  cwd: string,
  providerId: string | undefined,
  avvisa: (testo: string) => void,
): Promise<void> {
  const azione = args.trim().toLowerCase();
  const attiva = sessioneRemota();

  if (azione === "off" || azione === "stop") {
    out.write((await fermaRemoto())
      ? theme.green(`\n  ${tr("Controllo remoto chiuso.", "Remote control closed.")}\n`)
      : theme.dim(`\n  ${tr("Il controllo remoto non è attivo.", "Remote control is not active.")}\n`));
    return;
  }

  if (azione === "status" || azione === "stato") {
    out.write(attiva
      ? `\n  ${tr("Controllo remoto di Claude Code attivo.", "Claude Code remote control on.")}${attiva.url() ? " " + attiva.url() : ""}\n`
      : theme.dim(`\n  ${tr("Il controllo remoto non è attivo. /remote per accenderlo.", "Remote control is not active. /remote to turn it on.")}\n`));
    return;
  }

  if (azione && azione !== "on") {
    out.write(theme.yellow(`\n  ${tr("Uso: /remote, /remote status, /remote off", "Usage: /remote, /remote status, /remote off")}\n`));
    return;
  }

  if (attiva) {
    out.write(`\n  ${tr("Controllo remoto già attivo.", "Remote control already on.")}${attiva.url() ? " " + attiva.url() : ""}\n`);
    return;
  }

  const remote = providerRemote(providerId, cwd, env);
  if (!remote) {
    out.write(theme.yellow(`\n  ${tr("Il provider attuale ({provider}) non offre un controllo remoto. Con Claude Code (/model) /remote usa claude remote-control.", "The current provider ({provider}) has no remote control. With Claude Code (/model), /remote uses claude remote-control.", { provider: providerId ?? "-" })}\n`));
    return;
  }

  const scrivi = out.writeConversation?.bind(out) ?? out.write.bind(out);
  scrivi([
    "",
    `  ${theme.green(tr("Avvio il controllo remoto di Claude Code", "Starting Claude Code remote control"))}`,
    `  ${theme.dim(tr("Apre una sessione Claude Code su questo progetto, raggiungibile da claude.ai/code e dall'app Claude. Non controlla questa conversazione di Talos.", "It opens a Claude Code session on this project, reachable from claude.ai/code and the Claude app. It does not control this Talos conversation."))}`,
    "",
  ].join("\n"));
  try {
    await avviaRemoto(remote, cwd, env,
      line => scrivi(`  ${theme.dim("claude │")} ${line}\n`),
      code => avvisa(tr("Controllo remoto chiuso (uscita {code})", "Remote control closed (exit {code})", { code: String(code ?? "-") })),
      () => out.write(theme.yellow(`\n  ${nonAttendibile(cwd)}\n`)));
    scrivi(`  ${theme.dim(tr("/remote status per lo stato, /remote off per chiudere.", "/remote status for the state, /remote off to close."))}\n`);
  } catch (e) {
    out.write(theme.yellow(`\n  ${messaggioErrore(e, cwd)}\n`));
  }
}
