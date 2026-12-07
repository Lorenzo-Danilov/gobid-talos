import { readFileSync } from "node:fs";

export function processIdentity(pid: number): string | undefined {
  if (!Number.isInteger(pid) || pid < 1) return;
  try {
    if (process.platform === "linux") {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8"), fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return fields[0] === "Z" ? undefined : fields[19];
    }
    process.kill(pid, 0); return "live";
  } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM" ? "live" : undefined; }
}
