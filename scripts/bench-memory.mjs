import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const option = (name, fallback) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : fallback; };
const root = resolve(option("--root", "."));
const sessions = Number(option("--sessions", "3"));
const settle = Number(option("--settle", "4"));
const rounds = Number(option("--rounds", "3"));
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const native = option("--native", join(root, "output", "native", `v${version}`, `${process.platform}-${process.arch}`, "talos"));
const targets = [
  { name: "node-dist", argv: [process.execPath, join(root, "dist", "index.js")] },
  { name: "bun-dist", argv: ["bun", join(root, "dist", "index.js")] },
  ...(existsSync(native) ? [{ name: "native", argv: [native] }] : []),
  ...args.flatMap((arg, index) => arg === "--cmd" && args[index + 1]?.includes("=")
    ? [{ name: args[index + 1].split("=")[0], argv: args[index + 1].slice(args[index + 1].indexOf("=") + 1).split(" ").filter(Boolean) }] : []),
].filter(target => !option("--only") || option("--only").split(",").includes(target.name));

const DRIVER = String.raw`
import os, pty, select, sys, time, signal
count = int(sys.argv[1]); settle = float(sys.argv[2]); argv = sys.argv[3:]
me = os.getpid()
def pids():
    return {int(p) for p in os.listdir("/proc") if p.isdigit()}
def parent(pid):
    try:
        return int(open("/proc/%d/stat" % pid).read().rsplit(")", 1)[1].split()[1])
    except Exception:
        return -1
def pss(pid):
    try:
        for line in open("/proc/%d/smaps_rollup" % pid):
            if line.startswith("Pss:"):
                return int(line.split()[1])
    except Exception:
        return 0
    return 0
before = pids()
children = []
for _ in range(count):
    pid, fd = pty.fork()
    if pid == 0:
        os.execvp(argv[0], argv)
    children.append((pid, fd))
end = time.monotonic() + settle
while time.monotonic() < end:
    fds = [fd for _, fd in children]
    ready, _, _ = select.select(fds, [], [], 0.05)
    for fd in ready:
        try:
            os.read(fd, 262144)
        except OSError:
            pass
home = os.environ.get("HOME", "")
launched = {pid for pid, _ in children}
fresh = pids() - before - {me}
mine = set()
for pid in fresh:
    walk, depth = pid, 0
    while walk > 1 and depth < 64:
        if walk in launched:
            mine.add(pid); break
        walk, depth = parent(walk), depth + 1
    if pid not in mine:
        try:
            environ = open("/proc/%d/environ" % pid, "rb").read()
            if home and ("HOME=" + home).encode() in environ:
                mine.add(pid)
        except Exception:
            pass
total = sum(pss(pid) for pid in mine)
print("%d %d" % (total, len(mine)))
for pid in mine:
    try:
        os.kill(pid, signal.SIGKILL)
    except Exception:
        pass
for pid, _ in children:
    try:
        os.waitpid(pid, 0)
    except Exception:
        pass
`;

function measure(target, count, home) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, TALOS_CONFIG_DIR: join(home, ".talos"), TALOS_NO_LOGIN: "1", TALOS_NO_ONBOARDING: "1",
    TALOS_MODELS_DEV: "0", TALOS_WORKSPACE_SESSIONS: "0", TALOS_NO_UPDATE_CHECK: "1", TALOS_DISABLE_AUTOUPDATE: "1", TERM: "xterm-256color", COLUMNS: "120", LINES: "40" };
  const work = join(home, "work");
  mkdirSync(work, { recursive: true });
  const result = spawnSync("python3", ["-c", DRIVER, String(count), String(settle), ...target.argv], { env, cwd: work, encoding: "utf8", timeout: (settle + 30) * 1000 });
  const [kb, processes] = result.stdout.trim().split(/\s+/).map(Number);
  return { mb: kb / 1024, processes };
}

const median = values => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]; };
const report = [];
for (const target of targets) {
  const home = mkdtempSync(join(tmpdir(), "talos-membench-"));
  try {
    measure(target, 1, home);
    const totals = [];
    for (let count = 1; count <= sessions; count++) {
      const samples = Array.from({ length: rounds }, () => measure(target, count, home));
      totals.push({ sessions: count, totalMb: Number(median(samples.map(sample => sample.mb)).toFixed(1)), processes: median(samples.map(sample => sample.processes)) });
    }
    const extra = totals.length > 1 ? Number(((totals.at(-1).totalMb - totals[0].totalMb) / (totals.length - 1)).toFixed(1)) : null;
    report.push({ target: target.name, firstSessionMb: totals[0].totalMb, extraPerSessionMb: extra, totals });
  } finally { rmSync(home, { recursive: true, force: true }); }
}
console.log(JSON.stringify({ sessions, settleSeconds: settle, rounds, metric: "sum of PSS of every process the sessions start, servers included", report }, null, 2));
