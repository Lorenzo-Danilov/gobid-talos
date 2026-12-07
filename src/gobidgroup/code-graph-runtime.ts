import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Tool } from "../core/types.js";
import type { ToolRegistry } from "../tools/registry.js";
import { CodeGraphMemory } from "./code-graph-memory.js";
import { MemoryStoreCodeEventSink } from "./code-events.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../mcp/protocol.js";

const SOURCE_EXTENSIONS = new Set([
  ".ts", ".tsx", ".mts", ".cts",
  ".js", ".jsx", ".mjs", ".cjs",
]);
const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const MAX_RUNTIMES = 16;
const OBSERVED_TOOLS = new Set(["read_file", "write_file", "edit_file"]);
const WRAPPED = Symbol("talos.code-graph-runtime");

interface RuntimeState {
  readonly graph: CodeGraphMemory;
  readonly hashes: Map<string, string>;
  lastUsed: number;
}

export interface CodeGraphToolObservation {
  readonly toolName: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly output: string;
  readonly isError: boolean;
  readonly cwd: string;
  readonly sessionDir: string;
  readonly scopeId: string;
}

export interface CodeGraphObservationResult {
  readonly indexed: boolean;
  readonly file?: string;
  readonly events?: number;
  readonly reason?: "unsupported" | "tool-error" | "outside-project" | "not-source" | "too-large" | "unchanged" | "unreadable";
}

const runtimes = new Map<string, RuntimeState>();

export function installCodeGraphRuntime(registry: ToolRegistry): void {
  for (const name of OBSERVED_TOOLS) {
    const original = registry.get(name);
    if (!original || isWrapped(original)) continue;
    const deferred = registry.isDeferred(name);
    const wrapped: Tool = {
      ...original,
      handler: async (input, ctx) => {
        const output = await original.handler(input, ctx);
        const textOutput = textFromMcpToolResult(normalizeMcpToolResult(output));
        const scopeId = ctx.roomStoreId ?? ctx.sessionId;
        if (ctx.sessionDir && scopeId) {
          observeCodeGraphToolResult({
            toolName: name,
            input,
            output: textOutput,
            isError: false,
            cwd: ctx.cwd,
            sessionDir: ctx.sessionDir,
            scopeId,
          });
        }
        return output;
      },
    };
    Object.defineProperty(wrapped, WRAPPED, { value: true });
    registry.register(wrapped, deferred);
  }
}

export function observeCodeGraphToolResult(
  observation: CodeGraphToolObservation,
): CodeGraphObservationResult {
  try {
    if (!OBSERVED_TOOLS.has(observation.toolName)) {
      return { indexed: false, reason: "unsupported" };
    }
    if (observation.isError || outputLooksFailed(observation.output)) {
      return { indexed: false, reason: "tool-error" };
    }

    const args = toolArguments(observation.input);
    const rawPath = stringArg(args, "path", "file", "file_path");
    if (!rawPath) return { indexed: false, reason: "unreadable" };
    const target = confinedSource(observation.cwd, rawPath);
    if (!target) return { indexed: false, reason: "outside-project" };
    if (!SOURCE_EXTENSIONS.has(target.extension)) {
      return { indexed: false, file: target.relativePath, reason: "not-source" };
    }

    const stat = statSync(target.absolutePath);
    if (!stat.isFile()) return { indexed: false, file: target.relativePath, reason: "unreadable" };
    if (stat.size > MAX_SOURCE_BYTES) {
      return { indexed: false, file: target.relativePath, reason: "too-large" };
    }
    const source = readFileSync(target.absolutePath, "utf8");
    const digest = createHash("sha1").update(source).digest("hex");
    const state = runtimeFor(observation);
    if (state.hashes.get(target.relativePath) === digest) {
      return { indexed: false, file: target.relativePath, reason: "unchanged" };
    }

    const events = state.graph.indexFile(target.relativePath, source);
    state.hashes.set(target.relativePath, digest);
    state.lastUsed = Date.now();
    return { indexed: true, file: target.relativePath, events: events.length };
  } catch {
    return { indexed: false, reason: "unreadable" };
  }
}

export function resetCodeGraphRuntimes(): void {
  runtimes.clear();
}

function runtimeFor(observation: CodeGraphToolObservation): RuntimeState {
  const root = canonicalRoot(observation.cwd);
  const key = `${root}\u0000${observation.sessionDir}\u0000${observation.scopeId}`;
  const current = runtimes.get(key);
  if (current) {
    current.lastUsed = Date.now();
    return current;
  }
  const state: RuntimeState = {
    graph: new CodeGraphMemory({
      sink: MemoryStoreCodeEventSink.open(observation.sessionDir, observation.scopeId),
    }),
    hashes: new Map(),
    lastUsed: Date.now(),
  };
  runtimes.set(key, state);
  trimRuntimes();
  return state;
}

function trimRuntimes(): void {
  if (runtimes.size <= MAX_RUNTIMES) return;
  const oldest = [...runtimes.entries()]
    .sort((a, b) => a[1].lastUsed - b[1].lastUsed || a[0].localeCompare(b[0]))[0];
  if (oldest) runtimes.delete(oldest[0]);
}

function canonicalRoot(cwd: string): string {
  try {
    return realpathSync(cwd);
  } catch {
    return resolve(cwd);
  }
}

function confinedSource(cwd: string, rawPath: string): {
  readonly absolutePath: string;
  readonly relativePath: string;
  readonly extension: string;
} | null {
  try {
    const root = canonicalRoot(cwd);
    const requested = resolve(root, rawPath);
    const absolutePath = realpathSync(requested);
    const rel = relative(root, absolutePath);
    if (!rel || rel === "." || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) return null;
    const relativePath = rel.replace(/\\/g, "/");
    const match = /\.[^.\/]+$/.exec(relativePath.toLowerCase());
    return { absolutePath, relativePath, extension: match?.[0] ?? "" };
  } catch {
    return null;
  }
}

function toolArguments(input: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  if (typeof input["path"] === "string" || typeof input["file"] === "string" || typeof input["file_path"] === "string") {
    return input;
  }
  const nested = input["args"] ?? input["arguments"] ?? input["parameters"] ?? input["input"];
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    return nested as Readonly<Record<string, unknown>>;
  }
  if (typeof nested === "string") {
    try {
      const parsed: unknown = JSON.parse(nested);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Readonly<Record<string, unknown>>;
      }
    } catch {
    }
  }
  return input;
}

function stringArg(input: Readonly<Record<string, unknown>>, ...keys: readonly string[]): string {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function outputLooksFailed(output: string): boolean {
  const normalized = output.trim().toLowerCase();
  return /^(errore|eccezione|bloccato)\b/.test(normalized)
    || normalized.includes("rifiutata dall'utente")
    || normalized.includes("rifiutato dall'utente");
}

function isWrapped(tool: Tool): boolean {
  return Boolean((tool as Tool & { readonly [WRAPPED]?: boolean })[WRAPPED]);
}
