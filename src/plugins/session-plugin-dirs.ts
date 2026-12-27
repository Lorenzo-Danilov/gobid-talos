import { delimiter, resolve } from "node:path";
import { managedPolicy, ManagedPolicyError } from "../core/managed-policy.js";
import { assertMarketplace } from "./marketplace-policy.js";
import { preparePluginSource } from "./sources.js";

export async function sessionPluginDirs(dirs: readonly string[], urls: readonly string[], cwd: string, env: NodeJS.ProcessEnv,
  prepare = preparePluginSource): Promise<{ value: string | undefined; cleanup(): void }> {
  if ((dirs.length || urls.length) && managedPolicy(env).sessionPluginsDisabled) throw new ManagedPolicyError("Le regole aziendali non permettono --plugin-dir e --plugin-url");
  const paths = dirs.map(dir => resolve(cwd, dir)), cleanups: (() => void)[] = [];
  try {
    for (const url of urls) {
      if (!/^https:\/\//.test(url)) throw new Error("--plugin-url accetta solo un repository Git HTTPS: " + url);
      assertMarketplace(env, url, cwd);
      const source = await prepare(url, cwd, env);
      cleanups.push(source.cleanup); paths.push(source.path);
    }
  } catch (error) { for (const cleanup of cleanups) cleanup(); throw error; }
  const value = [env["TALOS_PLUGIN_DIRS"], ...paths].filter(Boolean).join(delimiter);
  return { value: value || undefined, cleanup: () => { for (const cleanup of cleanups.splice(0)) cleanup(); } };
}
