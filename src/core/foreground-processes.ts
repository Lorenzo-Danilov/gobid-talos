import { readdirSync, readFileSync, readlinkSync } from "node:fs";

export interface SurvivingProcess { readonly pid: number; readonly name: string }

interface ProcessInfo extends SurvivingProcess {
  readonly parent: number;
  readonly group: number;
  readonly started: number;
  readonly zombie: boolean;
}

const SHELLS: ReadonlySet<string> = new Set(["bash", "sh", "dash", "zsh", "ksh"]);
const SIGINT_BIT = 2n;
const ESCALATION_MS = 500;

export function stopForegroundProcesses(shellPid: number): readonly SurvivingProcess[] | undefined {
  if (process.platform !== "linux") return undefined;
  const group = groupMembers(shellPid), shell = group.find(item => item.pid === shellPid);
  if (!shell || !SHELLS.has(shell.name) || ignoresInterrupt(shellPid)) return undefined;
  const stopped = foregroundOf(shell, group), survivors = group.filter(item => !item.zombie && !stopped.includes(item));
  if (!survivors.length) return undefined;
  for (const item of stopped) signal(item, "SIGTERM");
  setTimeout(() => stopRemaining(shellPid, survivors), ESCALATION_MS).unref();
  return survivors.map(({ pid, name }) => ({ pid, name }));
}

function stopRemaining(shellPid: number, survivors: readonly ProcessInfo[]): void {
  const group = groupMembers(shellPid);
  const kept = group.filter(item => survivors.some(known => same(known, item)));
  const spared = kept.flatMap(item => [item, ...descendants(item, group)]);
  for (const item of group) if (!spared.includes(item)) signal(item, "SIGKILL");
}

function foregroundOf(shell: ProcessInfo, group: readonly ProcessInfo[]): readonly ProcessInfo[] {
  const children = childrenOf(shell, group).filter(item => !item.zombie);
  const latest = children.at(-1);
  if (!latest) return [shell];
  if (ignoresInterrupt(latest.pid)) return [shell, ...descendants(shell, group)];
  let first = children.length - 1;
  while (first > 0 && feeds(children[first - 1]!, children[first]!)) first -= 1;
  return [shell, ...children.slice(first).flatMap(child =>
    SHELLS.has(child.name) ? foregroundOf(child, group) : programTree(child, group))];
}

function programTree(program: ProcessInfo, group: readonly ProcessInfo[]): readonly ProcessInfo[] {
  const interruptible = !ignoresInterrupt(program.pid);
  const own = childrenOf(program, group).filter(child => !(interruptible && ignoresInterrupt(child.pid)));
  return [program, ...own.flatMap(child => programTree(child, group))];
}

function childrenOf(parent: ProcessInfo, group: readonly ProcessInfo[]): readonly ProcessInfo[] {
  return group.filter(item => item.parent === parent.pid).sort((a, b) => a.started - b.started || a.pid - b.pid);
}

function descendants(parent: ProcessInfo, group: readonly ProcessInfo[]): readonly ProcessInfo[] {
  return childrenOf(parent, group).flatMap(child => [child, ...descendants(child, group)]);
}

function feeds(writer: ProcessInfo, reader: ProcessInfo): boolean {
  const input = descriptor(reader.pid, 0);
  return input !== undefined && input.startsWith("pipe:") && [1, 2].some(fd => descriptor(writer.pid, fd) === input);
}

function descriptor(pid: number, fd: number): string | undefined {
  try { return readlinkSync(`/proc/${pid}/fd/${fd}`); } catch { return undefined; }
}

function ignoresInterrupt(pid: number): boolean {
  try {
    const mask = /^SigIgn:\s*([0-9a-f]+)$/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1];
    return mask !== undefined && (BigInt("0x" + mask) & SIGINT_BIT) !== 0n;
  } catch { return false; }
}

function groupMembers(group: number): readonly ProcessInfo[] {
  let entries: readonly string[];
  try { entries = readdirSync("/proc"); } catch { return []; }
  return entries.filter(entry => /^\d+$/.test(entry)).flatMap(entry => {
    const info = processInfo(Number(entry));
    return info?.group === group ? [info] : [];
  });
}

function processInfo(pid: number): ProcessInfo | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8"), close = stat.lastIndexOf(")");
    const fields = stat.slice(close + 2).split(" ");
    return { pid, name: stat.slice(stat.indexOf("(") + 1, close), zombie: fields[0] === "Z" || fields[0] === "X",
      parent: Number(fields[1]), group: Number(fields[2]), started: Number(fields[19]) };
  } catch { return undefined; }
}

function same(a: ProcessInfo, b: ProcessInfo): boolean {
  return a.pid === b.pid && a.started === b.started;
}

function signal(target: ProcessInfo, name: NodeJS.Signals): void {
  const current = processInfo(target.pid);
  if (!current || !same(current, target)) return;
  try { process.kill(target.pid, name); } catch { }
}
