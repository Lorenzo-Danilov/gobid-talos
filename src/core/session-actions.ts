import { currentCall } from "./former-names.js";
import { closeSync, fstatSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { redactSecrets } from "./secrets.js";
import { isRecord } from "./values.js";

export interface SessionAction {
  readonly ref: string;
  readonly session: string;
  readonly at: number;
  readonly tool: string;
  readonly via?: string;
  readonly input: unknown;
  readonly output: string;
  readonly isError: boolean;
  readonly pending: boolean;
}

export interface SessionActionQuery {
  readonly tool?: string;
  readonly search?: string;
  readonly searchOutput?: boolean;
  readonly session?: string;
  readonly errorsOnly?: boolean;
  readonly limit?: number;
  readonly maxSessions?: number;
}

export interface SessionActionList {
  readonly actions: readonly SessionAction[];
  readonly scannedSessions: number;
  readonly totalSessions: number;
  readonly truncated: boolean;
}

export interface ToolActionStats {
  readonly tool: string;
  readonly calls: number;
  readonly errors: number;
  readonly pending: number;
}

const SIDECAR = /\.(memory\.events|rooms|decisions|contracts|test-failures|kingdom\.bus)\.jsonl$/;
const CALL = Buffer.from('"tool_call"');
const RESULT = Buffer.from('"tool_result"');
const CHUNK = 4 << 20;
const MAX_OUTPUT = 20000;
const NEEDLES: readonly Buffer[] = [CALL, RESULT];

interface RawCall { readonly id: string; readonly name: string; readonly input: unknown; readonly at: number }
interface RawResult { readonly callId: string; readonly output: string; readonly isError: boolean; readonly at: number }

const NOT_FOUND = Number.POSITIVE_INFINITY;

class NeedleCursor {
  private next: number;

  constructor(private readonly data: Buffer, private readonly needle: Buffer) {
    this.next = this.find(0);
  }

  within(start: number, end: number): boolean {
    if (this.next < start) this.next = this.find(start);
    return this.next < end;
  }

  private find(from: number): number {
    const at = this.data.indexOf(this.needle, from);
    return at < 0 ? NOT_FOUND : at;
  }
}

function scanRange(fd: number, from: number, to: number, needles: readonly Buffer[], visit: (line: string, bytes: number) => void): number {
  const buffer = Buffer.allocUnsafe(CHUNK);
  let carry = Buffer.alloc(0);
  let position = from;
  while (position < to) {
    const read = readSync(fd, buffer, 0, Math.min(CHUNK, to - position), position);
    if (read <= 0) break;
    position += read;
    const data = carry.length ? Buffer.concat([carry, buffer.subarray(0, read)]) : buffer.subarray(0, read);
    const cursors = needles.map((needle) => new NeedleCursor(data, needle));
    let start = 0;
    for (let end = data.indexOf(0x0a, start); end >= 0; end = data.indexOf(0x0a, start)) {
      if (cursors.some((cursor) => cursor.within(start, end))) visit(data.toString("utf8", start, end), end - start);
      start = end + 1;
    }
    carry = Buffer.from(data.subarray(start));
  }
  return position - carry.length;
}

function readTail(fd: number, from: number, to: number, needles: readonly Buffer[]): string | undefined {
  if (to <= from) return undefined;
  const tail = Buffer.allocUnsafe(to - from);
  const data = tail.subarray(0, readSync(fd, tail, 0, tail.length, from));
  return data.length && needles.some((needle) => data.includes(needle)) ? data.toString("utf8") : undefined;
}

function readGuard(fd: number, offset: number): Buffer {
  const length = Math.min(GUARD_BYTES, offset);
  const guard = Buffer.alloc(length);
  readSync(fd, guard, 0, length, offset - length);
  return guard;
}

function partsOf(line: string): { calls: RawCall[]; results: RawResult[] } {
  const calls: RawCall[] = [], results: RawResult[] = [];
  let node: unknown;
  try { node = JSON.parse(line); } catch { return { calls, results }; }
  if (!isRecord(node) || !isRecord(node["message"])) return { calls, results };
  const at = typeof node["ts"] === "number" ? node["ts"] : 0;
  const content = node["message"]["content"];
  if (!Array.isArray(content)) return { calls, results };
  for (const part of content) {
    if (!isRecord(part)) continue;
    if (part["type"] === "tool_call" && typeof part["id"] === "string" && typeof part["name"] === "string") {
      const { name, input } = currentCall({ name: part["name"], input: part["input"] });
      calls.push({ id: part["id"], name, input: input ?? {}, at });
    } else if (part["type"] === "tool_result" && typeof part["callId"] === "string") {
      results.push({ callId: part["callId"], output: typeof part["output"] === "string" ? part["output"] : "", isError: part["isError"] === true, at });
    }
  }
  return { calls, results };
}

export function unwrapToolCall(name: string, input: unknown): { readonly tool: string; readonly via?: string; readonly input: unknown } {
  if (name !== "execute" || !isRecord(input)) return { tool: name, input };
  if (input["mode"] === "call" && typeof input["tool"] === "string") return { tool: input["tool"], via: "execute", input: input["args"] ?? {} };
  if (input["mode"] === "program") return { tool: "program", via: "execute", input: { code: input["code"] ?? "", ...(input["data"] !== undefined ? { data: input["data"] } : {}) } };
  return { tool: name, input };
}

function sessionFiles(sessionDir: string): { id: string; file: string; mtimeMs: number }[] {
  let names: string[];
  try { names = readdirSync(sessionDir); } catch { return []; }
  const out: { id: string; file: string; mtimeMs: number }[] = [];
  for (const name of names) {
    if (!name.endsWith(".jsonl") || name.startsWith(".") || SIDECAR.test(name)) continue;
    const file = join(sessionDir, name);
    try {
      const stat = statSync(file);
      if (stat.isFile()) out.push({ id: name.slice(0, -".jsonl".length), file, mtimeMs: stat.mtimeMs });
    } catch { }
  }
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs || a.id.localeCompare(b.id));
}

interface Pair {
  readonly call: RawCall;
  readonly result: RawResult;
  action?: SessionAction;
}

interface ScanState {
  readonly pending: Map<string, RawCall>;
  readonly pairs: Pair[];
}

interface CachedScan extends ScanState {
  readonly ino: number;
  readonly dev: number;
  readonly size: number;
  readonly mtimeMs: number;
  readonly ctimeMs: number;
  readonly offset: number;
  readonly guard: Buffer;
  readonly weight: number;
}

const CACHE_BUDGET_BYTES = 48 * 1024 * 1024;
const GUARD_BYTES = 64;
const scans = new Map<string, CachedScan>();
let cachedWeight = 0;

export function clearSessionActionCache(): void {
  scans.clear();
  cachedWeight = 0;
}

export function sessionActionCacheBytes(): number {
  return cachedWeight;
}

function applyLine(state: ScanState, line: string): void {
  const { calls, results } = partsOf(line);
  for (const call of calls) state.pending.set(call.id, call);
  for (const result of results) {
    const call = state.pending.get(result.callId);
    if (!call) continue;
    state.pending.delete(result.callId);
    state.pairs.push({ call, result });
  }
}

function forgetScan(file: string): void {
  const old = scans.get(file);
  if (!old) return;
  cachedWeight -= old.weight;
  scans.delete(file);
}

function rememberScan(file: string, entry: CachedScan): void {
  forgetScan(file);
  if (entry.weight > CACHE_BUDGET_BYTES) return;
  while (cachedWeight + entry.weight > CACHE_BUDGET_BYTES) {
    let oldest: [string, CachedScan] | undefined;
    for (const item of scans) if (!oldest || item[1].mtimeMs < oldest[1].mtimeMs) oldest = item;
    if (!oldest || oldest[1].mtimeMs > entry.mtimeMs) return;
    forgetScan(oldest[0]);
  }
  scans.set(file, entry);
  cachedWeight += entry.weight;
}

function scanSession(file: string): ScanState {
  const fd = openSync(file, "r");
  try {
    const info = fstatSync(fd);
    const hit = scans.get(file);
    const sameFile = !!hit && hit.ino === info.ino && hit.dev === info.dev;
    let base: CachedScan | undefined;
    if (sameFile && hit.size === info.size && hit.mtimeMs === info.mtimeMs && hit.ctimeMs === info.ctimeMs) base = hit;
    else if (sameFile && info.size >= hit.offset && readGuard(fd, hit.offset).equals(hit.guard)) {
      const state: ScanState = { pending: new Map(hit.pending), pairs: [...hit.pairs] };
      let weight = hit.weight;
      const offset = scanRange(fd, hit.offset, info.size, NEEDLES, (line, bytes) => { weight += bytes; applyLine(state, line); });
      base = { ...state, ino: info.ino, dev: info.dev, size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, offset, guard: readGuard(fd, offset), weight };
      rememberScan(file, base);
    } else {
      const state: ScanState = { pending: new Map(), pairs: [] };
      let weight = 0;
      const offset = scanRange(fd, 0, info.size, NEEDLES, (line, bytes) => { weight += bytes; applyLine(state, line); });
      base = { ...state, ino: info.ino, dev: info.dev, size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, offset, guard: readGuard(fd, offset), weight };
      rememberScan(file, base);
    }
    const tail = readTail(fd, base.offset, info.size, NEEDLES);
    if (tail === undefined) return base;
    const state: ScanState = { pending: new Map(base.pending), pairs: [...base.pairs] };
    applyLine(state, tail);
    return state;
  } finally {
    closeSync(fd);
  }
}

function buildAction(id: string, call: RawCall, result: RawResult | undefined): SessionAction {
  const unwrapped = unwrapToolCall(call.name, call.input);
  return {
    ref: `${id}#${call.id}`, session: id, at: result?.at || call.at, tool: unwrapped.tool,
    ...(unwrapped.via ? { via: unwrapped.via } : {}), input: unwrapped.input,
    output: result ? redactSecrets(result.output.slice(0, MAX_OUTPUT)) : "", isError: result?.isError ?? false, pending: !result,
  };
}

function actionsOf(id: string, state: ScanState, keep: (action: SessionAction) => boolean): SessionAction[] {
  const out: SessionAction[] = [];
  for (const pair of state.pairs) {
    pair.action ??= buildAction(id, pair.call, pair.result);
    if (keep(pair.action)) out.push(pair.action);
  }
  for (const call of state.pending.values()) {
    const action = buildAction(id, call, undefined);
    if (keep(action)) out.push(action);
  }
  return out;
}

function sessionActions(id: string, file: string, keep: (action: SessionAction) => boolean): SessionAction[] {
  return actionsOf(id, scanSession(file), keep);
}

function scanForCall(file: string, callId: string): ScanState {
  const needles = [Buffer.from(JSON.stringify(callId))];
  const state: ScanState = { pending: new Map(), pairs: [] };
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    const visit = (line: string) => { if (line.includes('"tool_call"') || line.includes('"tool_result"')) applyLine(state, line); };
    const offset = scanRange(fd, 0, size, needles, visit);
    const tail = readTail(fd, offset, size, needles);
    if (tail !== undefined) visit(tail);
  } finally {
    closeSync(fd);
  }
  return state;
}

function matcher(query: SessionActionQuery): (action: SessionAction) => boolean {
  const tool = query.tool?.trim().toLowerCase();
  const search = query.search?.trim().toLowerCase();
  return (action) => {
    if (tool && action.tool.toLowerCase() !== tool && action.via?.toLowerCase() !== tool) return false;
    if (query.errorsOnly && !action.isError) return false;
    if (!search) return true;
    const haystack = `${action.tool} ${JSON.stringify(action.input) ?? ""}${query.searchOutput ? ` ${action.output}` : ""}`.toLowerCase();
    return haystack.includes(search);
  };
}

function selectFiles(sessionDir: string, query: SessionActionQuery) {
  const all = sessionFiles(sessionDir);
  const chosen = query.session ? all.filter((entry) => entry.id === query.session || entry.id.startsWith(query.session!)) : all;
  const max = Math.max(1, Math.min(500, Math.floor(query.maxSessions ?? 20)));
  return { all, chosen: chosen.slice(0, max), truncated: chosen.length > max };
}

export function findSessionActions(sessionDir: string, query: SessionActionQuery = {}): SessionActionList {
  const limit = Math.max(1, Math.min(200, Math.floor(query.limit ?? 20)));
  const { all, chosen, truncated } = selectFiles(sessionDir, query);
  const keep = matcher(query);
  const actions: SessionAction[] = [];
  let scanned = 0;
  for (const entry of chosen) {
    if (actions.length >= limit) break;
    scanned++;
    try {
      const found = sessionActions(entry.id, entry.file, keep).sort((a, b) => b.at - a.at);
      for (const action of found) {
        if (actions.length >= limit) break;
        actions.push(action);
      }
    } catch { }
  }
  return { actions, scannedSessions: scanned, totalSessions: all.length, truncated: truncated || scanned < chosen.length };
}

export function sessionActionStats(sessionDir: string, query: SessionActionQuery = {}): { readonly tools: readonly ToolActionStats[]; readonly scannedSessions: number; readonly totalSessions: number } {
  const { all, chosen } = selectFiles(sessionDir, query);
  const keep = matcher(query);
  const stats = new Map<string, { calls: number; errors: number; pending: number }>();
  for (const entry of chosen) {
    try {
      for (const action of sessionActions(entry.id, entry.file, keep)) {
        const row = stats.get(action.tool) ?? { calls: 0, errors: 0, pending: 0 };
        stats.set(action.tool, { calls: row.calls + 1, errors: row.errors + (action.isError ? 1 : 0), pending: row.pending + (action.pending ? 1 : 0) });
      }
    } catch { }
  }
  const tools = [...stats.entries()].map(([tool, row]) => ({ tool, ...row }))
    .sort((a, b) => b.errors - a.errors || b.calls - a.calls || a.tool.localeCompare(b.tool));
  return { tools, scannedSessions: chosen.length, totalSessions: all.length };
}

export function readSessionAction(sessionDir: string, ref: string): SessionAction | undefined {
  const hash = ref.indexOf("#");
  if (hash <= 0) return undefined;
  const session = ref.slice(0, hash), callId = ref.slice(hash + 1);
  const entry = sessionFiles(sessionDir).find((candidate) => candidate.id === session);
  if (!entry) return undefined;
  const keep = (action: SessionAction) => action.ref === `${session}#${callId}`;
  const cached = scans.get(entry.file);
  return (cached ? sessionActions(entry.id, entry.file, keep) : actionsOf(entry.id, scanForCall(entry.file, callId), keep))[0];
}
