import { MAX_STACK, parsePullRequest, remoteFor, type CommandRunner, type PullRequestRef, type PullRequestScope } from "./pr-target.js";
import { recordOrEmpty } from "./values.js";

async function scopeOf(raw: unknown, cwd: string, command: CommandRunner): Promise<PullRequestScope> {
  const data = recordOrEmpty(raw), refs = recordOrEmpty(data["diff_refs"]), number = data["iid"], project = data["project_id"];
  const [title, url, baseBranch, headBranch] = [data["title"], data["web_url"], data["target_branch"], data["source_branch"]];
  const [base, start, headCommit] = [refs["base_sha"], refs["start_sha"], refs["head_sha"] ?? data["sha"]];
  if (!Number.isInteger(number) || !Number.isInteger(project) || [title, url, baseBranch, headBranch, headCommit].some(value => typeof value !== "string")) throw new Error("risposta di glab non valida");
  const repository = parsePullRequest(url as string)?.repository;
  if (!repository) throw new Error("indirizzo della merge request non riconosciuto");
  const remote = await remoteFor(repository, cwd, command), place = `refs/talos/pr/${number}`;
  await command("git", ["fetch", "--no-tags", "--quiet", "--end-of-options", remote, `+refs/heads/${baseBranch}:${place}/base`, `+refs/merge-requests/${number}/head:${place}/head`], cwd);
  return { number: number as number, title: (title as string).replace(/\s+/g, " ").trim().slice(0, 200), repository, baseBranch: baseBranch as string, headBranch: headBranch as string, headCommit: headCommit as string,
    range: `${place}/base...${place}/head`, gitlab: { project: project as number, base: typeof base === "string" ? base : "", start: typeof start === "string" ? start : "" } };
}

export async function resolveMergeRequests(ref: PullRequestRef, stack: boolean, cwd: string, command: CommandRunner): Promise<readonly PullRequestScope[]> {
  const selector = [...(ref.number === undefined ? [] : [String(ref.number)]), ...(ref.repository ? ["--repo", `https://${ref.repository}`] : [])];
  const scopes: PullRequestScope[] = [];
  let data: unknown = JSON.parse(await command("glab", ["mr", "view", ...selector, "--output", "json"], cwd));
  while (data) {
    const scope = await scopeOf(data, cwd, command);
    scopes.unshift(scope);
    if (!stack) break;
    const host = scope.repository.split("/")[0]!, address = `projects/${scope.gitlab!.project}/merge_requests?state=opened&per_page=2&source_branch=${encodeURIComponent(scope.baseBranch)}`;
    const parents = JSON.parse(await command("glab", ["api", "--hostname", host, address], cwd)) as unknown[];
    if (parents.length > 1) throw new Error(`piu' merge request aperte partono da ${scope.baseBranch}: indica il ramo da esaminare`);
    const parent = recordOrEmpty(parents[0])["iid"];
    if (parent === undefined || scopes.some(item => item.number === parent)) break;
    if (scopes.length >= MAX_STACK) throw new Error(`la pila supera ${MAX_STACK} merge request`);
    data = JSON.parse(await command("glab", ["api", "--hostname", host, `projects/${scope.gitlab!.project}/merge_requests/${parent}`], cwd));
  }
  return scopes;
}
