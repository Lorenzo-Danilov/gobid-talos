import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));

export function dashboardBuild({ required = false, env = process.env } = {}) {
  const folder = env.TALOS_DASHBOARD_BUILD ? resolve(env.TALOS_DASHBOARD_BUILD) : join(repo, "packages/dashboard/out");
  if (existsSync(join(folder, "index.html"))) return folder;
  if (env.TALOS_DASHBOARD_BUILD) throw new Error(`TALOS_DASHBOARD_BUILD has no index.html: ${folder}`);
  if (required) throw new Error("A release needs the dashboard: build it in packages/dashboard, or set TALOS_DASHBOARD_BUILD to its out folder");
  return undefined;
}

export function dashboardResource(folder) {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath ?? entry.path, entry.name));
  return JSON.stringify(Object.fromEntries(files.map(file => [relative(folder, file).split(sep).join("/"), readFileSync(file).toString("base64")])));
}
