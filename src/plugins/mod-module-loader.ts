import * as moduleApi from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sep } from "node:path";

interface LoadResult { format: string; source?: string | Uint8Array; shortCircuit?: boolean }
interface ResolveResult { url: string; shortCircuit?: boolean }
interface HooksApi {
  registerHooks?(hooks: {
    load(url: string, context: unknown, next: (url: string, context: unknown) => LoadResult): LoadResult;
    resolve(specifier: string, context: { parentURL?: string }, next: (specifier: string, context: { parentURL?: string }) => ResolveResult): ResolveResult;
  }): { deregister(): void };
  stripTypeScriptTypes?(source: string, options: { mode: "transform"; sourceUrl: string }): string;
}

const STRIP_WARNING = /stripTypeScriptTypes is an experimental feature/;

export function withoutStripTypesWarning<T>(run: () => T): T {
  const emitWarning = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const message = typeof warning === "string" ? warning : warning.message;
    if (STRIP_WARNING.test(message)) return;
    (emitWarning as (...args: unknown[]) => void).call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  try { return run(); } finally { process.emitWarning = emitWarning; }
}

export function installModModuleLoader(root: string): () => void {
  if (process.versions.bun) return () => {};
  const native = moduleApi as unknown as HooksApi;
  if (!native.registerHooks || !native.stripTypeScriptTypes) return () => {};
  const prefix = pathToFileURL(root + sep).href;
  const hooks = native.registerHooks({
    resolve(specifier, context, next) {
      try { return next(specifier, context); }
      catch (error) {
        if (!context.parentURL?.startsWith(prefix) || !specifier.startsWith(".") || !/\.[cm]?js$/.test(specifier)) throw error;
        const target = new URL(specifier, context.parentURL);
        if (!target.href.startsWith(prefix) || target.search || target.hash) throw error;
        const extension = specifier.endsWith(".mjs") ? ".mts" : specifier.endsWith(".cjs") ? ".cts" : ".ts";
        target.pathname = target.pathname.replace(/\.[cm]?js$/, extension);
        if (!existsSync(fileURLToPath(target))) throw error;
        return next(target.href, context);
      }
    },
    load(url, context, next) {
      if (!url.startsWith(prefix)) return next(url, context);
      const path = fileURLToPath(url);
      if (/\.(?:jsx|tsx)$/.test(path)) throw new Error("Mod JSX/TSX su Node: fornire JavaScript precompilato con jsxImportSource claude-code, oppure usare Bun");
      if (!/\.[cm]?ts$/.test(path)) return next(url, context);
      const source = readFileSync(path, "utf8");
      if (Buffer.byteLength(source) > 512000) throw new Error("Modulo TypeScript della mod troppo grande");
      return { format: "module", source: withoutStripTypesWarning(() => native.stripTypeScriptTypes!(source, { mode: "transform", sourceUrl: url })), shortCircuit: true };
    },
  });
  return () => hooks.deregister();
}
