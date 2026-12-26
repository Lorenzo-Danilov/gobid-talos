import type { Harness } from "../core/bootstrap.js";
import type { TuiTheme } from "./branding.js";
import type { InputControl } from "./repl.js";
import { tr } from "./i18n.js";
import { selectOption } from "./selector.js";
import { accountChanged, accountChangedNotice } from "./session-notices.js";

export interface AccountPromptOptions {
  readonly ctl: InputControl;
  readonly theme: TuiTheme;
  readonly terminalColumns: () => number;
  readonly signal: AbortSignal;
  readonly interactive?: boolean;
  readonly choose?: typeof selectOption;
}

export async function confirmAccountChange(harness: Harness, options: AccountPromptOptions): Promise<boolean> {
  if (!accountChanged(harness)) return true;
  const { ctl, theme, terminalColumns, signal } = options;
  if (!(options.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY))) {
    ctl.write(theme.yellow("\n  " + accountChangedNotice(harness) + "\n"));
    return true;
  }
  const choice = await (options.choose ?? selectOption)({ ctl, theme, terminalColumns, signal, commandList: true, fullHeight: true, wide: true, striped: true,
    title: tr("L'account è cambiato", "The account has changed"), hint: accountChangedNotice(harness),
    options: [
      { label: tr("Continua con l'account attuale", "Continue with the current account"), detail: tr("Non te lo chiedo più per questa chat", "You will not be asked again for this chat"), value: true },
      { label: tr("Non inviare", "Do not send"), detail: tr("Puoi cambiare account con /login o aprire una chat nuova con /new", "You can switch account with /login or open a new chat with /new"), value: false },
    ] });
  if (choice?.value) return true;
  ctl.write(theme.yellow("\n  " + tr("Messaggio non inviato: la chat resta com'era.", "Message not sent: the chat stays as it was.") + "\n"));
  return false;
}
