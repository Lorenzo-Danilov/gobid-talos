import { codeReviewPrompt, parseCodeReviewArgs, projectFiles, reviewChangedFiles, rulesForReview, type CodeReviewRequest, type ReviewGuide } from "../core/code-review.js";
import { resolvePullRequests, runCommand, type CommandRunner, type PullRequestScope } from "../core/pr-target.js";
import { filesInside, resolveReviewTarget } from "../core/review-target.js";
import { tr } from "./i18n.js";

async function pullRequestScopes(request: CodeReviewRequest, cwd: string, command: CommandRunner): Promise<readonly PullRequestScope[]> {
  if (!request.pullRequest) return [];
  const scopes = await resolvePullRequests(request.pullRequest, request.stack === true, cwd, command);
  if (request.fix && (await command("git", ["rev-parse", "HEAD"], cwd)).trim() !== scopes.at(-1)!.headCommit) {
    throw new Error(`--fix corregge i file aperti: apri prima il ramo ${scopes.at(-1)!.headBranch} aggiornato`);
  }
  return scopes;
}

export async function codeReviewInput(args: string, cwd: string, command: CommandRunner = runCommand): Promise<{ readonly input: string } | { readonly error: string }> {
  const parsed = parseCodeReviewArgs(args);
  if ("error" in parsed) return { error: tr("/code-review: {detail}", "/code-review: {detail}", { detail: parsed.error }) };
  let request: CodeReviewRequest = parsed;
  let files: readonly string[], scopes: readonly PullRequestScope[], guides: readonly ReviewGuide[];
  try {
    request = await resolveReviewTarget(parsed, cwd, command);
    scopes = await pullRequestScopes(request, cwd, command);
    files = request.all ? await projectFiles(cwd) : scopes.length ? [...new Set((await Promise.all(scopes.map(scope => reviewChangedFiles(cwd, scope.range)))).flat())] : await reviewChangedFiles(cwd, request.target);
    files = await filesInside(files, request.paths, cwd, command);
    guides = files.length ? await rulesForReview(request, files, scopes, cwd, command) : [];
  } catch (error) { return { error: tr("/code-review: impossibile leggere le modifiche ({detail})", "/code-review: cannot read the changes ({detail})", { detail: ((error as Error).message.split("\n")[0] ?? "").slice(0, 200) }) }; }
  if (!files.length) return { error: tr("/code-review: nessuna modifica da esaminare", "/code-review: no changes to review") };
  return { input: codeReviewPrompt(request, files, guides, scopes) };
}
