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
      notifyStatus(ctl, theme.yellow(`\n  ${tr("⚠ Restano attività aperte ({p0}/{p1} fatte): {p2} · continuo", "⚠ Tasks still open ({p0}/{p1} done): {p2} · continuing", { p0: done, p1: total, p2: pending.join(", ") })}\n`));
      ctl.setStatus(tr("verifica", "checking"));
    } else if (notice.type === "goal_check") ctl.setStatus(notice.running ? tr("verifico la completezza del goal", "checking goal completion") : null);
    else if (notice.type === "goal_uncertain") notifyStatus(ctl, theme.red(`\n  ${tr("⚠ Non riesco a controllare se il lavoro è completo: {p0}", "⚠ Could not check whether the work is complete: {p0}", { p0: notice.reason })}\n`));
    else {
      notifyStatus(ctl, theme.yellow(`\n  ${tr("⚠ L'obiettivo non è ancora completo: mancano {p0} parti · continuo", "⚠ The goal is not complete yet: {p0} parts missing · continuing", { p0: notice.missing.length })}\n`));
      for (const missing of notice.missing) notifyStatus(ctl, theme.dim(`     · ${missing}\n`));
    }
  };
}
