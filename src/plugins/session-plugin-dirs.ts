import { delimiter, resolve } from "node:path";
import { managedPolicy, ManagedPolicyError } from "../core/managed-policy.js";
import { assertMarketplace } from "./marketplace-policy.js";
import { preparePluginSource } from "./sources.js";
import { isZipSource } from "./zip-source.js";

export async function sessionPluginDirs(dirs: readonly string[], urls: readonly string[], cwd: string, env: NodeJS.ProcessEnv,
  prepare = preparePluginSource): Promise<{ value: string | undefined; cleanup(): void }> {
  if ((dirs.length || urls.length) && managedPolicy(env).sessionPluginsDisabled) throw new ManagedPolicyError("Le regole aziendali non permettono --plugin-dir e --plugin-url");
  const paths: string[] = [], cleanups: (() => void)[] = [];
  try {
    for (const dir of dirs) {
      if (!isZipSource(dir)) { paths.push(resolve(cwd, dir)); continue; }
      const source = await prepare(resolve(cwd, dir), cwd, env);
      cleanups.push(source.cleanup); paths.push(source.path);
    }
    for (const url of urls) {
      if (!/^https:\/\//.test(url)) throw new Error("--plugin-url accetta solo un repository Git o un file .zip in HTTPS: " + url);
      assertMarketplace(env, url, cwd);
      const source = await prepare(url, cwd, env);
      cleanups.push(source.cleanup); paths.push(source.path);
    }
  } catch (error) { for (const cleanup of cleanups) cleanup(); throw error; }
  const value = [env["TALOS_PLUGIN_DIRS"], ...paths].filter(Boolean).join(delimiter);
  return { value: value || undefined, cleanup: () => { for (const cleanup of cleanups.splice(0)) cleanup(); } };
}
