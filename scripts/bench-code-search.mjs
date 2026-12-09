import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const option = (name, fallback) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : fallback; };
const repo = resolve(import.meta.dirname, "..");
const root = resolve(option("--root", repo));
const runs = Number(option("--runs", "20"));
const grepQuery = option("--grep", "queryBackgroundMode");
const findQuery = option("--find", "instant frame stdin terminal input message");
const outlineFile = resolve(root, option("--outline", "src/tui/markdown.ts"));
const agentgrepPublished = { grep: 30.9, find: 6.1, rgBaseline: 8.2 };
const search = await import(pathToFileURL(join(repo, "dist", "tools", "code-search.js")).href);

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  return { mean: Number(mean.toFixed(3)), median: Number(sorted[Math.floor(sorted.length / 2)].toFixed(3)), min: Number(sorted[0].toFixed(3)) };
}

function timed(fn) {
  const start = performance.now();
  const result = fn();
  return [performance.now() - start, result];
}

async function timedAsync(fn) {
  const start = performance.now();
  const result = await fn();
  return [performance.now() - start, result];
}

async function measure(fn) {
  search.clearSourceCache();
  const [cold, sample] = await timedAsync(fn);
  search.buildPendingVocabulary();
  const warm = [];
  for (let i = 0; i < runs; i++) warm.push((await timedAsync(fn))[0]);
  return { coldMs: Number(cold.toFixed(3)), warmMs: stats(warm), sample };
}

function measureCommand(command, argv) {
  const probe = spawnSync(command, ["--version"], { encoding: "utf8" });
  if (probe.error) return null;
  const samples = [];
  for (let i = 0; i < runs + 2; i++) {
    const start = performance.now();
    spawnSync(command, argv, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (i >= 2) samples.push(performance.now() - start);
  }
  return stats(samples);
}

const grep = await measure(() => search.grepProjectAsync(root, { query: grepQuery }));
const find = await measure(() => search.findFilesAsync(root, { terms: [findQuery] }));
const outline = await measure(() => search.outlineSource(search.readSourceText(outlineFile) ?? "", search.extensionOf(outlineFile)));
const report = {
  runtime: typeof Bun === "undefined" ? `node ${process.version}` : `bun ${Bun.version}`,
  root,
  runs,
  warmState: "after the background vocabulary build that runs between agent calls",
  files: search.listSourceFiles(root).length,
  talos: {
    grep: { coldMs: grep.coldMs, warmMs: grep.warmMs, matches: grep.sample.matches, files: grep.sample.files.length },
    find: { coldMs: find.coldMs, warmMs: find.warmMs, top: find.sample.results.slice(0, 3).map(result => result.rel) },
    outline: { coldMs: outline.coldMs, warmMs: outline.warmMs, symbols: outline.sample.length },
  },
  rgProcessMs: measureCommand("rg", ["-n", grepQuery, root]),
  agentgrepProcessMs: option("--agentgrep") ? {
    grep: measureCommand(option("--agentgrep"), ["grep", "--path", root, grepQuery]),
    find: measureCommand(option("--agentgrep"), ["find", "--path", root, ...findQuery.split(/\s+/)]),
    outline: measureCommand(option("--agentgrep"), ["outline", outlineFile]),
  } : null,
  agentgrepPublishedMs: agentgrepPublished,
};
console.log(JSON.stringify(report, null, 2));
