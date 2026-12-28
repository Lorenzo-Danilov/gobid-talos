import type { Harness } from "../core/bootstrap.js";
import { sessionAccountChanged } from "../core/session-account.js";
import { customProviderProblems } from "../core/custom-providers.js";
import { unknownAllowedTools } from "../core/allowed-tools.js";
import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";
import { oneLine, plainText } from "./terminal-text.js";

export type NoticeHarness = Pick<Harness, "session" | "workspaceSession" | "config" | "providers" | "env"> & Partial<Pick<Harness, "tools">>;

export function openElsewhereNotice(harness: NoticeHarness): string {
  const id = harness.session.id;
  const twins = harness.workspaceSession?.peers().filter((peer) => peer.sessionId === id) ?? [];
  if (!twins.length) return "";
  const working = twins.find((peer) => peer.state === "busy");
  return working
    ? tr("Questa chat è aperta anche in un altro terminale, che sta lavorando{task}: scrivendo da tutti e due le risposte si mescolano.",
      "This chat is also open in another terminal, which is working{task}: writing from both mixes the answers.", { task: working.task ? ` (${oneLine(plainText(working.task))})` : "" })
    : tr("Questa chat è aperta anche in un altro terminale: scrivendo da tutti e due le risposte si mescolano.",
      "This chat is also open in another terminal: writing from both mixes the answers.");
}

export function writeOpenElsewhere(harness: NoticeHarness, output: { write(text: string): void }, theme: Pick<TuiTheme, "yellow">): void {
  try {
    const notice = openElsewhereNotice(harness);
    if (notice) output.write(theme.yellow("\n  " + notice + "\n"));
  } catch { }
}

export function accountChanged(harness: NoticeHarness): boolean {
  const provider = harness.providers.resolve(harness.config.model)?.provider;
  return Boolean(provider && sessionAccountChanged(harness.config.sessionDir, harness.session.id, provider.id, harness.env));
}

export function accountChangedNotice(harness: NoticeHarness): string {
  return accountChanged(harness)
    ? tr("Questa chat era stata usata con un altro account: da ora consuma l'account attuale e gli manda la conversazione.",
      "This chat was used with another account: from now on it uses the current account and sends it the conversation.")
    : "";
}

export function missingToolsNotice(harness: NoticeHarness): string {
  const names = unknownAllowedTools(harness.env, harness.tools?.names() ?? []);
  return names.length ? tr("Strumenti di --tools che non esistono: {names}", "Tools named in --tools that do not exist: {names}", { names: names.join(", ") }) : "";
}

export function ignoredProvidersNotice(harness: NoticeHarness): string {
  const problems = customProviderProblems(harness.env);
  return problems.length ? tr("Servizi ignorati in config.json: {names}", "Services ignored in config.json: {names}", { names: problems.map(({ id, reason }) => `${oneLine(plainText(id))} (${reason})`).join("; ") }) : "";
}

export function sessionNotices(harness: NoticeHarness): readonly string[] {
  return [openElsewhereNotice, accountChangedNotice, missingToolsNotice, ignoredProvidersNotice].flatMap((notice) => {
    try { return [notice(harness)].filter(Boolean); } catch { return []; }
  });
}
