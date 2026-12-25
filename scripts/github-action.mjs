import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const PACKAGE = "gobidgroup-talos";
const PERMISSION_MODES = ["normal", "plan", "acceptEdits", "auto", "dontAsk", "bypassPermissions"];
const LIMITS = [["--max-turns", "ACTION_MAX_TURNS"], ["--max-tokens", "ACTION_MAX_TOKENS"], ["--max-cost", "ACTION_MAX_COST"]];
const RUNNER_FILES = ["GITHUB_ENV", "GITHUB_PATH", "GITHUB_OUTPUT", "GITHUB_STATE", "GITHUB_STEP_SUMMARY"];

export function talosCall(env) {
  const read = name => (env[name] ?? "").trim();
  const prompt = read("ACTION_PROMPT"), model = read("ACTION_MODEL"), mode = read("ACTION_PERMISSION_MODE") || "normal";
  if (!prompt) throw new Error("The prompt input is empty");
  if (!model) throw new Error("The model input is empty: write it as provider/model");
  if (!PERMISSION_MODES.includes(mode)) throw new Error(`Unknown permission-mode: use ${PERMISSION_MODES.join(", ")}`);
  const kept = Object.entries(env).filter(([name]) => !name.startsWith("ACTION_") && !RUNNER_FILES.includes(name));
  return {
    args: ["-p", "--model", model, ...(mode === "bypassPermissions" ? ["--yolo"] : []), ...LIMITS.flatMap(([flag, name]) => read(name) ? [flag, read(name)] : []), "--", prompt],
    env: { ...Object.fromEntries(kept), TALOS_PERM_MODE: mode },
  };
}

export function talosVersion(env) {
  const version = (env["ACTION_VERSION"] ?? "").trim() || JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  if (!/^[0-9A-Za-z][0-9A-Za-z.-]*$/.test(version)) throw new Error("The version input is not valid");
  return version;
}

function install(version, env) {
  const folder = join(env["RUNNER_TEMP"] || tmpdir(), `talos-${version}`), windows = process.platform === "win32";
  const done = spawnSync("npm", ["install", "--prefix", windows ? `"${folder}"` : folder, "--no-save", "--no-audit", "--no-fund", "--ignore-scripts", `${PACKAGE}@${version}`], { cwd: tmpdir(), stdio: "inherit", shell: windows });
  if (done.status !== 0) throw new Error(`Talos ${version} could not be installed from npm`);
  return join(folder, "node_modules", PACKAGE, "dist", "index.js");
}

function publish(env, result) {
  const mark = randomUUID();
  if (env["GITHUB_OUTPUT"]) appendFileSync(env["GITHUB_OUTPUT"], `result<<${mark}\n${result}\n${mark}\n`);
  if (env["GITHUB_STEP_SUMMARY"] && result) appendFileSync(env["GITHUB_STEP_SUMMARY"], `${result}\n`);
}

export async function runAction(env, entry) {
  const call = talosCall(env), program = entry ?? install(talosVersion(env), env), token = randomUUID(), chunks = [];
  process.stdout.write(`::stop-commands::${token}\n`);
  const code = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [program, ...call.args], { env: call.env, stdio: ["ignore", "pipe", "inherit"] });
    child.stdout.on("data", chunk => { chunks.push(chunk); process.stdout.write(chunk); });
    child.on("error", reject); child.on("close", status => resolve(status ?? 1));
  }).finally(() => process.stdout.write(`\n::${token}::\n`));
  publish(env, Buffer.concat(chunks).toString("utf8").trim());
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.exitCode = await runAction(process.env, process.argv[2]); }
  catch (error) { process.stdout.write(`::error::${error.message}\n`); process.exitCode = 1; }
}
