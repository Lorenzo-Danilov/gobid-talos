import { runCommand, type CommandRunner } from "../core/pr-target.js";
import { compareRuns, reviewArms, reviewCase, sameGuides, scoreReview, type ReviewArm, type ReviewCase, type ReviewRun, type ReviewScore } from "../core/review-eval.js";
import type { ReviewBase } from "../core/review-eval-run.js";
import type { ReviewGuide } from "../core/code-review.js";
import type { tr as Translate } from "./i18n.js";

const MAX_PULL_REQUESTS = 50, MAX_RUNS = 10;
interface Options { readonly targets: readonly string[]; readonly runs: number; readonly before?: string; readonly model?: string; readonly yes: boolean; readonly list: boolean; readonly json: boolean }
interface Prepared { readonly test: ReviewCase; readonly arms: Readonly<Record<ReviewArm, readonly ReviewGuide[]>> }
export interface ReviewEvalIo {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly tr: typeof Translate;
  readonly write: (text: string) => void;
  readonly signal: AbortSignal;
  readonly command?: CommandRunner;
  readonly base?: (model?: string) => ReviewBase;
}

export function parseReviewEvalArgs(args: readonly string[]): Options | undefined {
  const targets: string[] = [], values = new Map<string, string>(), flags = new Set<string>();
  for (let index = 0; index < args.length; index++) {
    const word = args[index]!;
    if (["--runs", "--before", "--model"].includes(word)) {
      const value = args[++index];
      if (!value || value.startsWith("-") || values.has(word)) return undefined;
      values.set(word, value);
    } else if (["--yes", "--list", "--json"].includes(word)) flags.add(word);
    else if (word.startsWith("-")) return undefined;
    else targets.push(word);
  }
  const runs = Number(values.get("--runs") ?? 1);
  if (!targets.length || targets.length > MAX_PULL_REQUESTS || new Set(targets).size !== targets.length || !Number.isInteger(runs) || runs < 1 || runs > MAX_RUNS) return undefined;
  return { targets, runs, yes: flags.has("--yes"), list: flags.has("--list"), json: flags.has("--json"),
    ...(values.has("--before") ? { before: values.get("--before")! } : {}), ...(values.has("--model") ? { model: values.get("--model")! } : {}) };
}

async function configuredBase(env: NodeJS.ProcessEnv, cwd: string, model?: string): Promise<ReviewBase> {
  const [{ applyStoredCredentials }, { buildConfig }, { defaultRegistry }] = await Promise.all([import("../core/credentials.js"), import("../core/config.js"), import("../providers/registry.js")]);
  const configured = applyStoredCredentials(env), config = buildConfig({ cwd, model, env: configured }), resolved = defaultRegistry(configured).resolve(model ?? config.model);
  if (!resolved) throw new Error("modello non disponibile: " + (model ?? config.model));
  return { provider: resolved.provider, config: { ...config, model: resolved.modelId } };
}

export async function runReviewEvalCommand(args: readonly string[], io: ReviewEvalIo): Promise<number> {
  const { tr, write, signal, cwd } = io, command = io.command ?? runCommand, options = parseReviewEvalArgs(args);
  if (!options) {
    write(tr("Uso: talos code-review eval <pull request...> [--list | --yes] [--runs N] [--before commit] [--model ID] [--json]", "Usage: talos code-review eval <pull requests...> [--list | --yes] [--runs N] [--before commit] [--model ID] [--json]"));
    return 2;
  }
  if (!options.list && !options.yes) {
    write(tr("La prova fa almeno {count} review a pagamento con il modello e gli invia il codice delle pull request. Usa --list per vedere cosa verrebbe provato, --yes per avviarla.",
      "The test runs at least {count} paid reviews with the model and sends it the code of the pull requests. Use --list to see what would be tested, --yes to start it.", { count: options.targets.length * options.runs * 2 }));
    return 2;
  }
  const before = options.before ?? "HEAD";
  try {
    const root = (await command("git", ["rev-parse", "--show-toplevel"], cwd)).trim(), prepared: Prepared[] = [], skipped: string[] = [];
    for (const target of options.targets) {
      signal.throwIfAborted();
      try {
        const test = await reviewCase(target, root, command), arms = await reviewArms(test, root, before, command);
        if (sameGuides(arms)) skipped.push(tr("#{number}: le regole di REVIEW.md per questi file sono uguali a quelle di {commit}; con --before indica il commit prima della modifica", "#{number}: the REVIEW.md rules for these files are the same as in {commit}; use --before to name the commit before the change", { number: test.number, commit: before }));
        else prepared.push({ test, arms });
      } catch (error) { signal.throwIfAborted(); skipped.push((error as Error).message); }
    }
    if (!options.json) {
      for (const { test } of prepared) write(tr("#{number} {title}: {count} problemi segnalati da persone, {files} file", "#{number} {title}: {count} problems reported by people, {files} files", { number: test.number, title: test.title, count: test.expected.length, files: test.files.length }));
      for (const reason of skipped) write(tr("Saltata: {reason}", "Skipped: {reason}", { reason }));
    }
    if (options.list) { if (options.json) write(JSON.stringify({ cases: prepared.map(({ test }) => ({ number: test.number, commit: test.commit, files: test.files.length, expected: test.expected })), skipped }, null, 2)); return prepared.length ? 0 : 1; }
    if (!prepared.length) { write(tr("Nessuna pull request adatta alla prova.", "No pull request is suitable for the test.")); return 1; }
    const base = io.base ? io.base(options.model) : await configuredBase(io.env, root, options.model), { runReviewCase } = await import("../core/review-eval-run.js"), results: ReviewRun[] = [];
    for (const { test, arms } of prepared) for (let run = 1; run <= options.runs; run++) for (const arm of ["before", "after"] as const) {
      signal.throwIfAborted();
      try {
        const findings = await runReviewCase(test, arms[arm], base, root, command, signal), score = scoreReview(test.expected, findings);
        results.push({ number: test.number, arm, run, findings, score });
        if (!options.json) write(`#${test.number} · ${arm === "before" ? tr("senza la modifica", "without the change") : tr("con la modifica", "with the change")} · ${run}/${options.runs}: ${scoreText(score, tr)}`);
      } catch (error) {
        signal.throwIfAborted();
        results.push({ number: test.number, arm, run, error: (error as Error).message });
        if (!options.json) write(tr("#{number}: review non riuscita ({reason})", "#{number}: review failed ({reason})", { number: test.number, reason: (error as Error).message }));
      }
    }
    const comparison = compareRuns(results);
    if (options.json) write(JSON.stringify({ model: base.config.model, ...comparison, skipped, cases: prepared.map(({ test }) => ({ number: test.number, commit: test.commit, expected: test.expected })), results }, null, 2));
    else {
      write(""); write(tr("Senza la modifica a REVIEW.md: {score}", "Without the REVIEW.md change: {score}", { score: scoreText(comparison.before, tr) }));
      write(tr("Con la modifica a REVIEW.md: {score}", "With the REVIEW.md change: {score}", { score: scoreText(comparison.after, tr) }));
      write(comparison.outcome === "better" ? tr("Esito: con la modifica le review trovano più problemi.", "Result: with the change, reviews find more problems.")
        : comparison.outcome === "worse" ? tr("Esito: con la modifica le review trovano meno problemi.", "Result: with the change, reviews find fewer problems.")
        : tr("Esito: differenza troppo piccola o pochi dati per decidere. Aggiungi pull request o --runs.", "Result: the difference is too small, or there is too little data, to decide. Add pull requests or --runs."));
      write(tr("Il confronto guarda file e riga dei commenti, non il loro significato: controlla i dettagli con --json.", "The comparison looks at the file and line of the comments, not their meaning: check the details with --json."));
    }
    return comparison.pairs && !comparison.failed ? 0 : 1;
  } catch (error) {
    if (signal.aborted) return 130;
    write(tr("Errore: {p0}", "Error: {p0}", { p0: (error as Error).message }));
    return 2;
  }
}

function scoreText(score: ReviewScore, tr: typeof Translate): string {
  return tr("{found} problemi trovati su {expected}, più {other} altre segnalazioni", "{found} of {expected} problems found, plus {other} other reports", { found: score.found, expected: score.expected, other: score.other });
}
