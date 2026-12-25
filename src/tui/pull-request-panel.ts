import { branchPullRequest, openPullRequests, PullRequestError, runGh, type CheckState, type PullRequest, type RunGh } from "../core/pull-requests.js";
import { openUrl } from "../providers/open-browser.js";
import { tr } from "./i18n.js";
import { showMessage, type MenuFrame } from "./menu-dialogs.js";
import { selectOption, type SelectOption } from "./selector.js";
import { plainText } from "./terminal-text.js";

type Action = { readonly type: "open"; readonly url: string } | { readonly type: "ask"; readonly prompt: string } | { readonly type: "show"; readonly number: number } | { readonly type: "refresh" };

const CHECK_LABELS: Readonly<Record<CheckState, () => string>> = {
  failed: () => tr("non superato", "failed"), running: () => tr("in corso", "running"), passed: () => tr("superato", "passed"), skipped: () => tr("saltato", "skipped"),
};
const CHECK_ORDER: readonly CheckState[] = ["failed", "running", "passed", "skipped"];
const of = (pull: PullRequest, state: CheckState) => pull.checks.filter(check => check.state === state);

export function pullRequestSummary(pull: PullRequest): string {
  const status = pull.state === "MERGED" ? tr("unita", "merged") : pull.state === "CLOSED" ? tr("chiusa", "closed") : pull.draft ? tr("bozza", "draft") : tr("aperta", "open");
  const review = pull.review === "APPROVED" ? tr("approvata", "approved") : pull.review === "CHANGES_REQUESTED" ? tr("modifiche richieste", "changes requested") : pull.review === "REVIEW_REQUIRED" ? tr("da approvare", "needs review") : "";
  const failed = of(pull, "failed").length, running = of(pull, "running").length, passed = of(pull, "passed").length;
  const checks = failed ? tr("{count} controlli non superati", "{count} checks failed", { count: failed }) : running ? tr("{count} controlli in corso", "{count} checks running", { count: running })
    : passed ? tr("controlli superati", "checks passed") : "";
  return [status, review, checks, pull.conflicts ? tr("conflitti da risolvere", "conflicts to resolve") : ""].filter(Boolean).join(" · ");
}

function requests(pull: PullRequest): readonly SelectOption<Action>[] {
  const values = { number: pull.number, names: of(pull, "failed").map(check => plainText(check.name)).slice(0, 8).join(", "), base: pull.base }, ask = (prompt: string): Action => ({ type: "ask", prompt });
  return [
    ...(values.names ? [{ label: tr("Correggi i controlli non superati", "Fix the failed checks"), detail: values.names,
      value: ask(tr("Nella pull request #{number} non sono superati questi controlli: {names}. Leggi i log con gh, trova la causa, correggi e verifica in locale. Chiedimi prima di fare commit o push.", "In pull request #{number} these checks failed: {names}. Read the logs with gh, find the cause, fix it and verify locally. Ask me before committing or pushing.", values)) }] : []),
    ...(pull.conflicts ? [{ label: tr("Risolvi i conflitti", "Resolve the conflicts"), detail: `${pull.branch} ← ${pull.base}`,
      value: ask(tr("La pull request #{number} ha conflitti con {base}. Risolvili nel ramo locale e verifica. Chiedimi prima di fare commit o push.", "Pull request #{number} conflicts with {base}. Resolve the conflicts on the local branch and verify. Ask me before committing or pushing.", values)) }] : []),
    { label: tr("Leggi i commenti e proponi le modifiche", "Read the comments and propose changes"), detail: tr("Talos riassume cosa viene chiesto", "Talos summarizes what is being asked"),
      value: ask(tr("Leggi con gh i commenti e le revisioni della pull request #{number}. Riassumi cosa viene chiesto e proponi le modifiche, senza pubblicare nulla.", "Use gh to read the comments and reviews of pull request #{number}. Summarize what is being asked and propose the changes, without publishing anything.", values)) },
  ];
}

function details(pull: PullRequest): readonly SelectOption<Action>[] {
  const checks = CHECK_ORDER.flatMap(state => of(pull, state));
  return [
    { label: tr("Apri nel browser", "Open in the browser"), detail: pull.url, value: { type: "open", url: pull.url } },
    ...(pull.state === "OPEN" ? requests(pull) : []),
    ...checks.map((check, index) => ({ key: `check:${index}`, label: plainText(check.name), detail: CHECK_LABELS[check.state](), value: { type: "open" as const, url: check.url ?? pull.url } })),
  ];
}

function problemText(error: unknown): string {
  const problem = error instanceof PullRequestError ? error.problem : "failed";
  if (problem === "no-gh") return tr("Serve il programma gh di GitHub: installalo da cli.github.com e riprova.", "GitHub's gh program is needed: install it from cli.github.com and try again.");
  if (problem === "signed-out") return tr("gh non è collegato al tuo account. Scrivi: ! gh auth login", "gh is not signed in to your account. Type: ! gh auth login");
  if (problem === "no-repository") return tr("Questa cartella non è collegata a un repository GitHub.", "This folder is not connected to a GitHub repository.");
  return tr("Non riesco a leggere le pull request: {reason}", "I cannot read the pull requests: {reason}", { reason: plainText((error as Error).message) });
}

export async function pullRequestPanel(cwd: string, frame: MenuFrame, run: RunGh = runGh, choose: typeof selectOption = selectOption): Promise<string | undefined> {
  const signal = frame.signal ?? new AbortController().signal, title = tr("Pull request", "Pull requests");
  let selected: number | undefined;
  while (!signal.aborted) {
    let pull: PullRequest | undefined, others: readonly PullRequest[] = [];
    try {
      [pull, others] = await Promise.all([branchPullRequest(cwd, signal, run, selected), selected ? [] : openPullRequests(cwd, signal, run)]);
    } catch (error) { if (!signal.aborted) await showMessage(frame, title, problemText(error), choose); return undefined; }
    const options: SelectOption<Action>[] = [
      ...(pull ? details(pull) : [{ label: tr("Crea la pull request di questo ramo", "Create this branch's pull request"), detail: tr("Talos scrive titolo e descrizione e ti chiede conferma", "Talos writes title and description and asks you to confirm"),
        value: { type: "ask" as const, prompt: tr("Prepara la pull request di questo ramo: controlla le modifiche, scrivi titolo e descrizione e mostrameli. Chiedimi conferma prima di pubblicare con gh.", "Prepare this branch's pull request: check the changes, write the title and description and show them to me. Ask me to confirm before publishing with gh.") } }]),
      ...others.filter(other => other.number !== pull?.number).map(other => ({ key: `pull:${other.number}`, label: `#${other.number} ${plainText(other.title)}`, detail: pullRequestSummary(other), value: { type: "show" as const, number: other.number } })),
      { label: tr("Aggiorna", "Refresh"), detail: tr("Rileggi lo stato da GitHub", "Read the status from GitHub again"), value: { type: "refresh" } },
    ];
    const choice = await choose<unknown>({ ...frame, title: pull ? `#${pull.number} ${plainText(pull.title)}` : title, commandList: true, wide: true, fullHeight: true, striped: true, filterable: true,
      hint: pull ? `${pullRequestSummary(pull)} · +${pull.additions} -${pull.deletions}` : tr("Questo ramo non ha ancora una pull request", "This branch has no pull request yet"), options });
    const action = choice?.value as Action | undefined;
    if (!action) { if (!selected) return undefined; selected = undefined; continue; }
    if (action.type === "ask") return action.prompt;
    if (action.type === "show") selected = action.number;
    if (action.type === "open" && !(await openUrl(action.url, { print: () => {} })).opened) await showMessage(frame, title, action.url, choose);
  }
  return undefined;
}
