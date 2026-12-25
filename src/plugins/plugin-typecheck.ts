import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export interface TypeFinding { readonly file: string; readonly line: number; readonly column: number; readonly code: string; readonly message: string }
export interface TypeCompiler { readonly runner: string; readonly script: string }
export type TypecheckOutcome =
  | { readonly status: "checked"; readonly findings: readonly TypeFinding[] }
  | { readonly status: "unavailable" | "failed"; readonly findings: readonly [] };

const TIMEOUT_MS = 60_000, MAX_OUTPUT = 8 * 1024 * 1024, MAX_FINDINGS = 100;
const UNRESOLVED = new Set(["TS2306", "TS2307", "TS2503", "TS2688", "TS2694", "TS2702", "TS2709", "TS2792", "TS6053", "TS7016"]);
const RUNTIME_GLOBALS = ["process", "Buffer", "global", "console", "fetch", "Request", "Response", "Headers", "FormData", "Blob", "File", "URL", "URLSearchParams", "URLPattern",
  "AbortController", "AbortSignal", "Event", "EventTarget", "CustomEvent", "MessageEvent", "MessageChannel", "MessagePort", "BroadcastChannel", "WebSocket", "EventSource", "CloseEvent",
  "TextEncoder", "TextDecoder", "TextEncoderStream", "TextDecoderStream", "CompressionStream", "DecompressionStream", "ReadableStream", "WritableStream", "TransformStream",
  "ReadableStreamDefaultReader", "WritableStreamDefaultWriter", "DOMException", "crypto", "Crypto", "CryptoKey", "SubtleCrypto", "performance", "navigator", "WebAssembly", "Bun",
  "setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "clearImmediate", "queueMicrotask", "structuredClone", "atob", "btoa", "BodyInit", "HeadersInit", "RequestInit", "ResponseInit", "BufferSource"];

export const MOD_TYPE_DECLARATIONS = [
  ...RUNTIME_GLOBALS.map(name => `declare var ${name}: any; type ${name}<A = any, B = any> = any;`),
  ...["", "/testing", "/jsx-runtime", "/jsx-dev-runtime"].map(path => `declare module "claude-code${path}";`),
  'declare module "claude-code/*";', 'declare module "node:*";',
  "interface ImportMeta { [name: string]: any }",
  "declare namespace NodeJS { type Timeout = any; type Timer = any; type Immediate = any; type ProcessEnv = any; type ErrnoException = any; type Signals = any; type Platform = any; type ReadableStream = any; type WritableStream = any; }",
  "declare namespace JSX { type Element = any; type ElementType = any; interface IntrinsicElements { [name: string]: any } }",
].join("\n") + "\n";

function realPath(path: string): string | undefined {
  try { return realpathSync(path); } catch { return undefined; }
}

function contains(folder: string, path: string): boolean {
  const inside = relative(folder, path);
  return inside === "" || inside !== ".." && !inside.startsWith(".." + sep) && !isAbsolute(inside);
}

function suppliedByPlugin(root: string, path: string): boolean {
  if (contains(root, path)) return true;
  for (let folder = dirname(root); ; folder = dirname(folder)) {
    if (contains(join(folder, "node_modules"), path)) return true;
    if (dirname(folder) === folder) return false;
  }
}

function searchPath(env: NodeJS.ProcessEnv): readonly string[] {
  return String(env["PATH"] ?? env["Path"] ?? "").split(delimiter).filter(isAbsolute);
}

function javascriptRunner(root: string, env: NodeJS.ProcessEnv): string | undefined {
  const names = process.platform === "win32" ? ["node.exe", "bun.exe"] : ["node", "bun"];
  if (names.includes(basename(process.execPath).toLowerCase())) return process.execPath;
  return searchPath(env).flatMap(folder => names.map(name => realPath(join(folder, name)))).find(path => path !== undefined && !suppliedByPlugin(root, path));
}

function ownCompiler(): string | undefined {
  try { return createRequire(import.meta.url).resolve("typescript/lib/tsc.js"); } catch { return undefined; }
}

export function findTypeCompiler(root: string, env: NodeJS.ProcessEnv = process.env, own: string | undefined = ownCompiler()): TypeCompiler | undefined {
  const plugin = realPath(root) ?? resolve(root);
  const installed = searchPath(env).flatMap(folder => {
    const command = realPath(join(folder, "tsc"));
    return [...(command ? [join(dirname(command), "../lib/tsc.js"), ...(basename(command) === "tsc.js" ? [command] : [])] : []), join(folder, "node_modules/typescript/lib/tsc.js")];
  });
  const ownPath = own ? realPath(own) : undefined;
  const script = ownPath && !contains(plugin, ownPath) ? ownPath
    : installed.map(realPath).find(path => path !== undefined && !suppliedByPlugin(plugin, path));
  const runner = script ? javascriptRunner(plugin, env) : undefined;
  return script && runner ? { runner, script } : undefined;
}

export function parseTypeErrors(output: string, cwd: string, root: string): readonly TypeFinding[] {
  return output.split(/\r?\n/).flatMap(line => {
    const match = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(line);
    if (!match || UNRESOLVED.has(match[4]!)) return [];
    const file = resolve(cwd, match[1]!), inside = relative(root, file);
    if (!contains(root, file) || inside.split(sep).includes("node_modules")) return [];
    return [{ file: inside.replaceAll("\\", "/"), line: Number(match[2]), column: Number(match[3]), code: match[4]!, message: match[5]!.replace(/\p{Cc}+/gu, " ").slice(0, 500) }];
  }).slice(0, MAX_FINDINGS);
}

export function typecheckModules(root: string, files: readonly string[], options: { readonly compiler?: TypeCompiler | null; readonly env?: NodeJS.ProcessEnv } = {}): TypecheckOutcome {
  const plugin = realPath(root), env = options.env ?? process.env;
  const compiler = options.compiler === undefined ? findTypeCompiler(root, env) : options.compiler;
  if (!compiler || !plugin || !existsSync(compiler.script)) return { status: "unavailable", findings: [] };
  const work = realpathSync(mkdtempSync(join(tmpdir(), "talos-typecheck-")));
  try {
    writeFileSync(join(work, "mod-environment.d.ts"), MOD_TYPE_DECLARATIONS);
    writeFileSync(join(work, "tsconfig.json"), JSON.stringify({
      compilerOptions: { noEmit: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", lib: ["ES2023", "ESNext.Disposable"], types: [], strict: false, skipLibCheck: true,
        allowJs: true, checkJs: false, allowImportingTsExtensions: true, resolveJsonModule: true, moduleDetection: "force", jsx: "preserve" },
      files: ["./mod-environment.d.ts", ...files.map(file => join(plugin, relative(root, file)))],
    }));
    const keep = Object.fromEntries(["PATH", "Path", "SystemRoot", "TEMP", "TMP", "TMPDIR"].flatMap(name => env[name] ? [[name, env[name]!]] : []));
    const run = spawnSync(compiler.runner, [compiler.script, "-p", join(work, "tsconfig.json"), "--pretty", "false"],
      { cwd: work, env: keep, encoding: "utf8", timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    if (run.error || run.status === null || run.status !== 0 && !/error TS\d+:/.test(run.stdout)) return { status: "failed", findings: [] };
    if (/^error TS\d+:/m.test(run.stdout)) return { status: "failed", findings: [] };
    return { status: "checked", findings: parseTypeErrors(run.stdout, work, plugin) };
  } finally { rmSync(work, { recursive: true, force: true }); }
}
