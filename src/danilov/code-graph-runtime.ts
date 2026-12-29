import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Tool } from "../core/types.js";
import type { ToolRegistry } from "../tools/registry.js";
import { CodeGraphMemory } from "./code-graph-memory.js";
import { MemoryStoreCodeEventSink } from "./code-events.js";
import { createDeferredQueue } from "./code-graph-queue.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../mcp/protocol.js";

const SOURCE_EXTENSIONS = new Set([
  ".ts", ".tsx", ".mts", ".cts",
  ".js", ".jsx", ".mjs", ".cjs",
]);
const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const MAX_RUNTIMES = 16;
const MAX_EVENTS_PER_INDEX = 1024;
const MAX_PENDING_OBSERVATIONS = 64;
const OBSERVED_TOOLS = new Set(["read_file", "write_file", "edit_file"]);
const WRAPPED = Symbol("talos.code-graph-runtime");

interface RuntimeState {
  readonly graph: CodeGraphMemory;
  readonly sink: MemoryStoreCodeEventSink;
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

type ObservationRejection = NonNullable<CodeGraphObservationResult["reason"]>;

const runtimes = new Map<string, RuntimeState>();
const pendingObservations = createDeferredQueue<CodeGraphToolObservation>(
  (observation) => {
    observeCodeGraphToolResult(observation);
  },
  { limit: MAX_PENDING_OBSERVATIONS },
);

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
          scheduleCodeGraphObservation({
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

export function scheduleCodeGraphObservation(observation: CodeGraphToolObservation): boolean {
  try {
    if (rejectionOf(observation)) return false;
    const path = observedPath(observation);
    pendingObservations.push(
      `${observation.cwd}\u0000${observation.sessionDir}\u0000${observation.scopeId}\u0000${path}`,
      { ...observation, input: { path }, output: "" },
    );
    return true;
  } catch {
    return false;
  }
}

export function flushCodeGraphObservations(): void {
  pendingObservations.flush();
}

export function pendingCodeGraphObservations(): number {
  return pendingObservations.size();
}

export function observeCodeGraphToolResult(
  observation: CodeGraphToolObservation,
): CodeGraphObservationResult {
  try {
    const rejection = rejectionOf(observation);
    if (rejection) return { indexed: false, reason: rejection };
    const target = confinedSource(observation.cwd, observedPath(observation));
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
    const known = state.hashes.get(target.relativePath) ?? state.sink.digestOf(target.relativePath);
    if (known === digest) {
      state.hashes.set(target.relativePath, digest);
      state.lastUsed = Date.now();
      return { indexed: false, file: target.relativePath, reason: "unchanged" };
    }

    const events = state.graph.indexFile(target.relativePath, source, { digest });
    state.hashes.set(target.relativePath, digest);
    state.lastUsed = Date.now();
    return { indexed: true, file: target.relativePath, events: events.length };
  } catch {
    return { indexed: false, reason: "unreadable" };
  }
}

export function resetCodeGraphRuntimes(): void {
  pendingObservations.clear();
  runtimes.clear();
}

function rejectionOf(observation: CodeGraphToolObservation): ObservationRejection | null {
  if (!OBSERVED_TOOLS.has(observation.toolName)) return "unsupported";
  if (observation.isError || outputLooksFailed(observation.output)) return "tool-error";
  return observedPath(observation) ? null : "unreadable";
}

function observedPath(observation: CodeGraphToolObservation): string {
  return stringArg(toolArguments(observation.input), "path", "file", "file_path");
}

function runtimeFor(observation: CodeGraphToolObservation): RuntimeState {
  const root = canonicalRoot(observation.cwd);
  const key = `${root}\u0000${observation.sessionDir}\u0000${observation.scopeId}`;
  const current = runtimes.get(key);
  if (current) {
    current.lastUsed = Date.now();
    return current;
  }
  const sink = MemoryStoreCodeEventSink.open(observation.sessionDir, observation.scopeId);
  const state: RuntimeState = {
    graph: new CodeGraphMemory({ sink, maxEventsPerIndex: MAX_EVENTS_PER_INDEX }),
    sink,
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
