import { lstatSync, readdirSync, readSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";

export function countFilesDeep(dir: string): number {
  let files = 0;
  const walk = (path: string): void => {
    for (const name of readdirSync(path)) {
      const child = join(path, name), stat = lstatSync(child);
      if (stat.isDirectory() && !stat.isSymbolicLink()) walk(child);
      else files++;
    }
  };
  try { walk(dir); } catch { }
  return files;
}

export function readAt(fd: number, buffer: Buffer, position: number): number {
  let read = 0;
  while (read < buffer.length) {
    const count = readSync(fd, buffer, read, buffer.length - read, position + read);
    if (count <= 0) break;
    read += count;
  }
  return read;
}

export function unlinkQuiet(path: string): void {
  try { unlinkSync(path); } catch { }
}

export function isDirectory(path: string): boolean {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

export function isRealDir(path: string): boolean {
  try {
    const stat = lstatSync(path);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}
