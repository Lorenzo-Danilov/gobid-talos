import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const seconds = (span) => span?.started_at && span?.finished_at ? (Date.parse(span.finished_at) - Date.parse(span.started_at)) / 1000 : undefined;

export function interruptedTrial(config, exceptionText) {
  const type = /([A-Za-z]+Error)\b[^\n]*\s*$/.exec(exceptionText.trim())?.[1] ?? "error";
  const timedOut = /timed out after ([\d.]+) seconds/.exec(exceptionText)?.[1];
  const agentSpan = timedOut ? { agent_execution: { started_at: new Date(0).toISOString(), finished_at: new Date(Number(timedOut) * 1000).toISOString() } } : {};
  return { task_name: config.task?.path, task_id: { git_commit_id: config.task?.git_commit_id }, agent_info: undefined, exception_info: { exception_type: type }, ...agentSpan };
}

function trialResults(jobDir) {
  return readdirSync(jobDir)
    .map(name => join(jobDir, name))
    .filter(dir => statSync(dir).isDirectory())
    .map(dir => {
      if (existsSync(join(dir, "result.json"))) return JSON.parse(readFileSync(join(dir, "result.json"), "utf8"));
      if (existsSync(join(dir, "config.json")) && existsSync(join(dir, "exception.txt")))
        return interruptedTrial(JSON.parse(readFileSync(join(dir, "config.json"), "utf8")), readFileSync(join(dir, "exception.txt"), "utf8"));
      return null;
    })
    .filter(trial => trial?.task_name);
}

export function summarizeJob(trials) {
  const perTask = {};
  for (const trial of trials) {
    const reward = trial.exception_info ? 0 : Number(trial.verifier_result?.rewards?.reward ?? 0);
    perTask[trial.task_name] = { reward, agentSeconds: seconds(trial.agent_execution), ...(trial.exception_info ? { error: String(trial.exception_info.exception_type ?? "error") } : {}) };
  }
  const rewards = Object.values(perTask);
  const first = trials.find(trial => trial.agent_info) ?? {};
  return {
    version: first.agent_info?.version ?? "-",
    model: first.agent_info?.model_info?.name,
    total: rewards.length,
    solved: rewards.filter(task => task.reward >= 1).length,
    errors: rewards.filter(task => task.error).length,
    perTask,
    commit: first.task_id?.git_commit_id,
  };
}

export function qualityRecord(jobs, measuredAt = new Date().toISOString()) {
  const harnesses = Object.fromEntries(Object.entries(jobs).map(([id, trials]) => [id, summarizeJob(trials)]));
  const tasks = [...new Set(Object.values(harnesses).flatMap(h => Object.keys(h.perTask)))].sort();
  const first = Object.values(harnesses)[0] ?? {};
  return { measuredAt, benchmark: "terminal-bench@2.0", runner: "harbor", commit: first.commit, model: first.model, attempts: 1, tasks,
    harnesses: Object.fromEntries(Object.entries(harnesses).map(([id, { commit, ...rest }]) => [id, rest])) };
}

function main() {
  const args = process.argv.slice(2);
  const jobs = {};
  for (let index = 0; index < args.length; index++) {
    if (args[index] !== "--job") continue;
    const [id, dir] = args[index + 1].split("=");
    const jobDir = readdirSync(dir).map(name => join(dir, name)).filter(path => statSync(path).isDirectory() && existsSync(join(path, "result.json"))).sort().at(-1) ?? dir;
    jobs[id] = trialResults(jobDir);
  }
  if (!Object.keys(jobs).length) throw new Error("usage: node scripts/bench-harbor.mjs --job talos=<jobs dir> --job claude=<jobs dir> [--save-results bench/results.json]");
  const record = qualityRecord(jobs);
  const saveIndex = args.indexOf("--save-results");
  if (saveIndex >= 0) {
    const path = resolve(args[saveIndex + 1]);
    const store = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
    writeFileSync(path, JSON.stringify({ ...store, quality: record }, null, 2) + "\n");
  }
  console.log(JSON.stringify(record, null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
