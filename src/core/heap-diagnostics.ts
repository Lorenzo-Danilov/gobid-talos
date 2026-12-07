import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { talosConfigDir } from "./env-paths.js";

export interface HeapDiagnostics {
  readonly label: string;
  readonly at: string;
  readonly pid: number;
  readonly uptimeSeconds: number;
  readonly memory: NodeJS.MemoryUsage;
  readonly cpu: NodeJS.CpuUsage;
  readonly jsc?: {
    readonly heapSize: number;
    readonly heapCapacity: number;
    readonly extraMemorySize: number;
    readonly objectCount: number;
    readonly protectedObjectCount: number;
    readonly globalObjectCount: number;
    readonly protectedGlobalObjectCount: number;
    readonly topObjectTypes: readonly [string, number][];
    readonly topProtectedObjectTypes: readonly [string, number][];
    readonly objectTypeCounts: Readonly<Record<string, number>>;
    readonly protectedObjectTypeCounts: Readonly<Record<string, number>>;
  };
  readonly activeResources: Readonly<Record<string, number>>;
  readonly processListeners: Readonly<Record<string, number>>;
}

interface JscModule {
  heapStats(): {
    heapSize: number; heapCapacity: number; extraMemorySize: number; objectCount: number;
    protectedObjectCount: number; globalObjectCount: number; protectedGlobalObjectCount: number;
    objectTypeCounts: Record<string, number>; protectedObjectTypeCounts: Record<string, number>;
  };
}

const top = (counts: Readonly<Record<string, number>>, n = 25): [string, number][] =>
  Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, n);

async function loadJsc(): Promise<JscModule | undefined> {
  try { return await import("bun:jsc") as unknown as JscModule; } catch { return undefined; }
}

function tally(values: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const value of values) out[value] = (out[value] ?? 0) + 1;
  return out;
}

export async function captureHeapDiagnostics(label = "manual", options: { gc?: boolean } = {}): Promise<HeapDiagnostics> {
  const bun = (globalThis as { Bun?: { gc?(sync: boolean): void } }).Bun;
  if (options.gc) bun?.gc?.(true);
  const jsc = await loadJsc();
  const stats = jsc?.heapStats();
  const proc = process as NodeJS.Process & { getActiveResourcesInfo?: () => string[] };
  return {
    label, at: new Date().toISOString(), pid: process.pid, uptimeSeconds: Math.round(process.uptime()),
    memory: process.memoryUsage(), cpu: process.cpuUsage(),
    ...(stats ? { jsc: {
      heapSize: stats.heapSize, heapCapacity: stats.heapCapacity, extraMemorySize: stats.extraMemorySize,
      objectCount: stats.objectCount, protectedObjectCount: stats.protectedObjectCount,
      globalObjectCount: stats.globalObjectCount, protectedGlobalObjectCount: stats.protectedGlobalObjectCount,
      topObjectTypes: top(stats.objectTypeCounts), topProtectedObjectTypes: top(stats.protectedObjectTypeCounts),
      objectTypeCounts: stats.objectTypeCounts, protectedObjectTypeCounts: stats.protectedObjectTypeCounts,
    } } : {}),
    activeResources: tally(proc.getActiveResourcesInfo?.() ?? []),
    processListeners: Object.fromEntries(process.eventNames().map(name => [String(name), process.listenerCount(name)])),
  };
}

export function heapDiagnosticsDirectory(env: NodeJS.ProcessEnv = process.env): string {
  return join(talosConfigDir(env), "logs", "heap");
}

let installed = false;

export function installHeapDiagnostics(env: NodeJS.ProcessEnv = process.env): void {
  const mode = (env["TALOS_HEAP_DIAG"] ?? "").trim().toLowerCase();
  if (installed || !mode || mode === "0" || mode === "false" || process.platform === "win32") return;
  installed = true;
  let busy = false;
  process.on("SIGUSR2", () => {
    if (busy) return;
    busy = true;
    void (async () => {
      try {
        const directory = heapDiagnosticsDirectory(env);
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const base = join(directory, `heap-${process.pid}-${stamp}`);
        const report = await captureHeapDiagnostics("sigusr2", { gc: true });
        writeFileSync(`${base}.json`, JSON.stringify(report, null, 2), { mode: 0o600 });
        const bun = (globalThis as { Bun?: { generateHeapSnapshot?: (format: "v8") => string } }).Bun;
        if (mode === "snapshot" && bun?.generateHeapSnapshot) writeFileSync(`${base}.heapsnapshot`, bun.generateHeapSnapshot("v8"), { mode: 0o600 });
        process.stderr.write(`talos: heap diagnostics -> ${base}.json\n`);
      } catch (error) {
        process.stderr.write(`talos: heap diagnostics failed: ${(error as Error).message}\n`);
      } finally { busy = false; }
    })();
  });
}
