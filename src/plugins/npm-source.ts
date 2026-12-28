import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { internalEnvironment } from "../core/internal-env.js";
import { recordOrEmpty } from "../core/values.js";
import { pluginJson } from "./paths.js";

const DOWNLOAD_MS = 180_000;
const PACKAGE = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(?:@[\w.~^+-]{1,64})?$/;

function run(program: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<void> {
  return new Promise((done, fail) => {
    const windows = process.platform === "win32" && program === "npm";
    const child = spawn(program, windows ? args.map(item => `"${item}"`) : [...args], { cwd, shell: windows, windowsHide: true, stdio: ["ignore", "ignore", "pipe"], env, signal });
    let errors = "";
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { errors = (errors + chunk).slice(-2000); });
    const timer = setTimeout(() => { child.kill(); fail(new Error("Download del pacchetto npm scaduto.")); }, DOWNLOAD_MS);
    child.once("error", () => { clearTimeout(timer); fail(new Error(`${program} non disponibile.`)); });
    child.once("close", code => { clearTimeout(timer); if (code === 0) done(); else fail(new Error(`Pacchetto npm non scaricato: ${errors.trim().split("\n")[0] ?? ""}`.trim())); });
  });
}

export async function prepareNpmPlugin(source: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<{ path: string; cleanup(): void }> {
  const [name = "", registry] = source.slice(4).split("#registry=");
  if (!PACKAGE.test(name)) throw new Error("Nome del pacchetto npm non valido.");
  if (registry !== undefined && (!/^https:\/\/[^\s"'@?#]+$/.test(registry))) throw new Error("Il registro npm richiede un indirizzo https senza credenziali.");
  const dir = mkdtempSync(join(tmpdir(), "talos-plugin-npm-")), environment = internalEnvironment(env, {}, { remote: true });
  try {
    await run("npm", ["pack", name, "--ignore-scripts", ...(registry ? ["--registry", registry] : [])], dir, environment, signal);
    const archive = readdirSync(dir).find(file => file.endsWith(".tgz"));
    if (!archive) throw new Error("Pacchetto npm non scaricato.");
    await run("tar", ["-xzf", archive], dir, environment, signal);
    const folder = join(dir, "package"), manifest = join(folder, "package.json");
    if (existsSync(manifest) && !existsSync(join(folder, "node_modules")) && Object.keys(recordOrEmpty(pluginJson(manifest)["dependencies"])).length)
      await run("npm", ["install", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", "--package-lock=false", ...(registry ? ["--registry", registry] : [])], folder, environment, signal);
    return { path: folder, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  } catch (error) { rmSync(dir, { recursive: true, force: true }); throw error; }
}
