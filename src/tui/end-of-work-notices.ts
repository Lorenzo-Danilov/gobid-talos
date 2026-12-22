import type { EndOfWorkNotice } from "../gobidgroup/end-of-work.js";
import type { InputControl } from "./repl.js";
import { tr } from "./i18n.js";
import { notifyStatus } from "./command-feedback.js";
import type { TuiTheme } from "./branding.js";

export function endOfWorkNotices(ctl: InputControl, theme: TuiTheme): (notice: EndOfWorkNotice) => void {
  return notice => {
    if (notice.type === "stopped") notifyStatus(ctl, notice.reason, notice.unavailable);
    else if (notice.type === "open_tasks") {
      const { done, total, pending } = notice.verdict;
      notifyStatus(ctl, theme.yellow(`\n  ⚠ validazione: ${done}/${total} attivita · da completare: ${pending.join(", ")} → riprendo il lavoro\n`));
      ctl.setStatus(tr("verifica", "checking"));
    } else if (notice.type === "goal_check") ctl.setStatus(notice.running ? tr("verifico la completezza del goal", "checking goal completion") : null);
    else if (notice.type === "goal_uncertain") notifyStatus(ctl, theme.red(`\n  ⚠ completezza non verificabile: ${notice.reason}\n`));
    else {
      notifyStatus(ctl, theme.yellow(`\n  ⚠ completezza: il goal non e' completo, mancano ${notice.missing.length} pezzi → continuo\n`));
      for (const missing of notice.missing) notifyStatus(ctl, theme.dim(`     · ${missing}\n`));
    }
  };
}
