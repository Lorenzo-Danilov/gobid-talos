import * as nodeModule from "node:module";

export type FastCliRequest = "help" | "version";

const fastFlags: Readonly<Record<string, FastCliRequest>> = Object.freeze({
  "--help": "help",
  "-h": "help",
  "--version": "version",
  "-V": "version",
});

export function fastCliRequest(argv: readonly string[]): FastCliRequest | undefined {
  if (argv.length !== 1) return undefined;
  return Object.hasOwn(fastFlags, argv[0]!) ? fastFlags[argv[0]!] : undefined;
}

export type DaemonCliRequest = "thin" | "agent-daemon";

export function daemonCliRequest(argv: readonly string[]): DaemonCliRequest | undefined {
  if (argv.length === 1 && argv[0] === "--agent-daemon") return "agent-daemon";
  return argv[0] === "--thin" ? "thin" : undefined;
}

type CompileCacheModule = { readonly enableCompileCache?: () => unknown };

export function enableNodeCompileCache(
  versions: NodeJS.ProcessVersions = process.versions,
  env: NodeJS.ProcessEnv = process.env,
  moduleApi: CompileCacheModule = nodeModule as CompileCacheModule,
): boolean {
  if (versions["bun"] || env["NODE_DISABLE_COMPILE_CACHE"]) return false;
  if (typeof moduleApi.enableCompileCache !== "function") return false;
  try {
    moduleApi.enableCompileCache();
    return true;
  } catch {
    return false;
  }
}
