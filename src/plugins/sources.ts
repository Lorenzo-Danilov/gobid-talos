import { existsSync, lstatSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { homeDirFromEnv } from "../core/env-paths.js";
import { internalEnvironment } from "../core/internal-env.js";
import { catalogEntries } from "./catalog-entries.js";
import { inspectPlugin } from "./manifest.js";
import { prepareNpmPlugin } from "./npm-source.js";
import { pluginPath } from "./paths.js";
import { isZipSource, prepareZipPlugin } from "./zip-source.js";
export interface PluginCandidate { label: string; path: string; source: string; relevance?: unknown }
export function pluginCandidates(directory: string, source = "Cartella"): readonly PluginCandidate[] {
  try { const plugin = inspectPlugin(directory); return [{ label: plugin.name, path: plugin.root, source }]; } catch { }
  return catalogEntries(directory, source).flatMap(entry => entry.candidate ? [entry.candidate] : []);
}
export function installedPluginSources(env: NodeJS.ProcessEnv, cwd: string): readonly PluginCandidate[] {
  const home = homeDirFromEnv(env), out = new Map<string, PluginCandidate>();
  const roots = [
    { path: join(env["CLAUDE_CONFIG_DIR"] || join(home, ".claude"), "plugins"), label: "Claude Code" },
    { path: join(env["CODEX_HOME"] || join(home, ".codex"), "plugins"), label: "Codex" },
    { path: join(home, ".agents", "plugins"), label: "Agent Plugins" },
    { path: cwd, label: "Progetto" },
  ];
  let visited = 0;
  const walk = (path: string, label: string, depth: number) => {
    if (++visited > 1800 || !existsSync(path)) return;
    const stat = lstatSync(path); if (!stat.isDirectory() || stat.isSymbolicLink()) return;
    const found = pluginCandidates(path, label);
    if (found.length) { for (const item of found) out.set(item.path, item); return; }
    if (depth <= 0) return;
    for (const entry of readdirSync(path).slice(0, 300)) if (!["node_modules", ".git", "skills", "agents"].includes(entry)) {
      try { walk(join(path, entry), label, depth - 1); } catch { }
    }
  };
  for (const root of roots) { try { walk(root.path, root.label, root.path === cwd ? 1 : 5); } catch { } }
  return [...out.values()].sort((a, b) => a.label.localeCompare(b.label));
}
export async function preparePluginSource(value: string, cwd: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<{ path: string; cleanup(): void }> {
  if (value.trim().startsWith("npm:")) return prepareNpmPlugin(value.trim(), env, signal);
  let source = value.trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
  if (/^[\w.-]+\/[\w.-]+$/.test(source) && !existsSync(resolve(cwd, source))) source = `https://github.com/${source}.git`;
  if (!/^https?:\/\//.test(source)) {
    if (source.startsWith("~/")) source = join(homeDirFromEnv(env), source.slice(2));
    if (process.platform !== "win32" && /^[a-z]:[\\/]/i.test(source)) source = `/mnt/${source[0]!.toLowerCase()}/${source.slice(3).replace(/\\/g, "/")}`;
    return isZipSource(source) ? prepareZipPlugin(resolve(cwd, source), signal) : { path: resolve(cwd, source), cleanup() {} };
  }
  const url = new URL(source);
  if (url.protocol !== "https:" || url.username || url.password || url.search) throw new Error("Usa un repository Git HTTPS senza credenziali nell’URL.");
  if (!url.hash && isZipSource(url.pathname)) return prepareZipPlugin(url.href, signal);
  const [fragment = "", folder] = (url.hash ? decodeURIComponent(url.hash.slice(1)) : "").split("&path="); url.hash = "";
  const commit = fragment.startsWith("commit=") ? fragment.slice(7) : "";
  const branch = commit ? "" : fragment;
  if (commit && !/^[a-fA-F0-9]{7,64}$/.test(commit)) throw new Error("Commit Git non valido.");
  if (branch && (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}$/.test(branch) || branch.includes(".."))) throw new Error("Branch Git non valido.");
  const dir = mkdtempSync(join(tmpdir(), "talos-plugin-import-")), path = join(dir, "source");
  const run = (args: string[]) => new Promise<void>((done, fail) => {
    const child = spawn("git", ["-c", "core.hooksPath=" + join(dir, "no-hooks"), "-c", "protocol.file.allow=never", ...args],
      { shell: false, windowsHide: true, stdio: ["ignore", "ignore", "pipe"], env: internalEnvironment(env, { GIT_TERMINAL_PROMPT: "0" }, { remote: true }), signal });
    let errors = ""; child.stderr!.setEncoding("utf8").on("data", (chunk: string) => { errors = (errors + chunk).slice(-2000); });
    const timer = setTimeout(() => { child.kill(); fail(new Error("Download del plugin scaduto.")); }, 45000);
    child.once("error", () => { clearTimeout(timer); fail(new Error("Git non disponibile o download non riuscito.")); });
    child.once("close", code => { clearTimeout(timer); code === 0 ? done() : fail(new Error(`Repository non accessibile: controlla URL e accesso Git. ${errors.trim().split("\n").at(-1) ?? ""}`.trim())); });
  });
  try {
    await run(["clone", "--depth", "1", "--no-recurse-submodules", ...(branch ? ["--branch", branch] : []), "--", url.href, path]);
    if (commit) { await run(["-C", path, "fetch", "--depth", "1", "origin", commit]); await run(["-C", path, "checkout", "--detach", "FETCH_HEAD"]); }
    const plugin = folder ? pluginPath(path, folder) : path;
    if (!existsSync(plugin)) throw new Error(`Cartella non trovata nel repository: ${folder}`);
    return { path: plugin, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  } catch (error) { rmSync(dir, { recursive: true, force: true }); throw error; }
}
