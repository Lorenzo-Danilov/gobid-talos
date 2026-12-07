import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { SegmentRender } from "./status-line.js";


export interface StatusExt {
  readonly render?: SegmentRender;
  readonly custom?: Readonly<Record<string, SegmentRender>>;
  readonly path?: string;
}

export function statusLineFiles(cwd: string, projectTrusted: boolean): string[] {
  const names = ["status-line.js", "status-line.mjs", "status-line.cjs", "status-line.ts"];
  const out: string[] = [];
  if (projectTrusted) for (const n of names) out.push(join(cwd, ".talos", n));
  for (const n of names) out.push(join(homedir(), ".talos", n));
  return out;
}

export async function loadStatusExt(cwd: string, projectTrusted: boolean): Promise<StatusExt> {
  const file = statusLineFiles(cwd, projectTrusted).find((p) => existsSync(p));
  if (!file) return {};
  try {
    const url = pathToFileURL(resolve(file)).href + `?t=${Date.now()}`;
    const mod = (await import(url)) as {
      default?: SegmentRender;
      segments?: Record<string, SegmentRender>;
    };
    const render = typeof mod.default === "function" ? mod.default : undefined;
    const custom = mod.segments && typeof mod.segments === "object" ? mod.segments : undefined;
    return { render, custom, path: file };
  } catch (err) {
    process.stderr.write(`[status-line] errore caricando ${file}: ${(err as Error).message}\n`);
    return { path: file };
  }
}
