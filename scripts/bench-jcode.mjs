import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { release, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const option = (name, fallback) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : fallback; };
const runs = Number(option("--runs", "10"));
const warmup = Number(option("--warmup", "2"));
const root = resolve(option("--root", "."));
const only = option("--only", "");
const warm = args.includes("--warm");
const jcode = { firstFrame: 14.0, firstInput: 48.7, extraPssMb: 10.4 };

const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const native = option("--native", join(root, "output", "native", `v${version}`, `${process.platform}-${process.arch}`, "talos"));
const targets = [
  { name: "node-dist", argv: [process.execPath, join(root, "dist", "index.js")] },
  { name: "bun-dist", argv: ["bun", join(root, "dist", "index.js")] },
  ...(existsSync(native) ? [{ name: "native", argv: [native] }] : []),
  ...(option("--jcode") ? [{ name: "jcode", argv: [resolve(option("--jcode"))] }] : []),
  ...args.flatMap((arg, index) => arg === "--cmd" && args[index + 1]?.includes("=")
    ? [{ name: args[index + 1].split("=")[0], argv: args[index + 1].slice(args[index + 1].indexOf("=") + 1).split(" ").filter(Boolean) }] : []),
].filter(target => !only || only.split(",").includes(target.name));

const DRIVER = String.raw`
import os, pty, select, sys, time, termios, re
marker = b"zqxjv"
argv = sys.argv[1:]
start = time.monotonic()
pid, fd = pty.fork()
if pid == 0:
    attrs = termios.tcgetattr(0)
    attrs[3] &= ~(termios.ECHO | termios.ICANON)
    termios.tcsetattr(0, termios.TCSANOW, attrs)
    os.execvp(argv[0], argv)
attrs = termios.tcgetattr(fd)
attrs[3] &= ~(termios.ECHO | termios.ICANON)
termios.tcsetattr(fd, termios.TCSANOW, attrs)
os.write(fd, marker)
seen = b""
frame = None
inp = None
pss = -1
deadline = start + 8
strip = re.compile(rb"\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[@-_]")
while time.monotonic() < deadline:
    r, _, _ = select.select([fd], [], [], 0.002)
    if fd in r:
        try:
            chunk = os.read(fd, 262144)
        except OSError:
            break
        if not chunk:
            break
        now = time.monotonic()
        seen += chunk
        visible = strip.sub(b"", seen)
        if frame is None and re.search(rb"[!-~]", visible):
            frame = now - start
        if inp is None and marker in visible:
            inp = now - start
            time.sleep(0.3)
            try:
                for line in open("/proc/%d/smaps_rollup" % pid):
                    if line.startswith("Pss:"):
                        pss = int(line.split()[1])
            except Exception:
                pass
            break
os.kill(pid, 9)
os.waitpid(pid, 0)
print("%.3f %.3f %d" % ((frame or -1) * 1000, (inp or -1) * 1000, pss))
`;

const warmHomes = new Map();
function homeFor(target) {
  if (!warm) return mkdtempSync(join(tmpdir(), "talos-jbench-"));
  if (!warmHomes.has(target.name)) warmHomes.set(target.name, mkdtempSync(join(tmpdir(), "talos-jbench-warm-")));
  return warmHomes.get(target.name);
}

function launch(target) {
  const home = homeFor(target);
  const env = { ...process.env, HOME: home, USERPROFILE: home, TALOS_CONFIG_DIR: join(home, ".talos"), TALOS_NO_LOGIN: "1",
    TALOS_NO_ONBOARDING: "1", TALOS_MODELS_DEV: "0", TALOS_WORKSPACE_SESSIONS: "0", TALOS_NO_UPDATE_CHECK: "1",
    TALOS_DISABLE_AUTOUPDATE: "1", TERM: "xterm-256color", COLUMNS: "120", LINES: "40" };
  try {
    const result = spawnSync("python3", ["-c", DRIVER, ...target.argv], { env, cwd: home, encoding: "utf8", timeout: 30_000 });
    const [frame, input, pss] = result.stdout.trim().split(/\s+/).map(Number);
    return { frame: frame > 0 ? frame : null, input: input > 0 ? input : null, pss: pss > 0 ? pss / 1024 : null };
  } finally { if (!warm) rmSync(home, { recursive: true, force: true }); }
}

function stats(values) {
  const sorted = values.filter(value => value !== null).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return { mean: Number(mean.toFixed(3)), median: Number(median.toFixed(3)), min: Number(sorted[0].toFixed(3)), max: Number(sorted.at(-1).toFixed(3)), n: sorted.length };
}

const report = [];
for (const target of targets) {
  const samples = [];
  for (let i = 0; i < warmup + runs; i++) {
    const sample = launch(target);
    if (i >= warmup) samples.push(sample);
  }
  const frame = stats(samples.map(sample => sample.frame));
  const input = stats(samples.map(sample => sample.input));
  const pss = stats(samples.map(sample => sample.pss));
  report.push({ target: target.name, firstFrameMs: frame, firstInputMs: input, pssMb: pss,
    beatsJcode: { firstFrame: Boolean(frame && frame.mean < jcode.firstFrame), firstInput: Boolean(input && input.mean < jcode.firstInput) } });
}
for (const home of warmHomes.values()) rmSync(home, { recursive: true, force: true });

function versionOf(target) {
  const result = spawnSync(target.argv[0], [...target.argv.slice(1), "--version"], { encoding: "utf8", timeout: 10_000 });
  return /\d+\.\d+\.\d+/.exec(`${result.stdout ?? ""} ${result.stderr ?? ""}`)?.[0] ?? "-";
}

const savePath = option("--save-results");
if (savePath) {
  const talosTarget = option("--talos-target", existsSync(native) ? "native" : "node-dist");
  const harnessOf = name => name === talosTarget ? "talos" : ["jcode", "claude", "opencode"].includes(name) ? name : null;
  const harnesses = {};
  for (const row of report) {
    const id = harnessOf(row.target);
    if (!id) continue;
    const target = targets.find(item => item.name === row.target);
    const version = id === "talos" ? `${versionOf(target)} (${row.target})` : versionOf(target);
    harnesses[id] = { version, runs, ...(row.firstFrameMs ? { firstFrameMs: row.firstFrameMs } : {}),
      ...(row.firstInputMs ? { firstInputMs: row.firstInputMs } : {}), ...(row.pssMb ? { pssMb: row.pssMb } : {}) };
  }
  const store = existsSync(savePath) ? JSON.parse(readFileSync(savePath, "utf8")) : {};
  const cpu = readFileSync("/proc/cpuinfo", "utf8").match(/model name\s*:\s*(.+)/)?.[1] ?? "unknown";
  const next = { ...store, startup: { measuredAt: new Date().toISOString(), warm, machine: { cpu, os: `${process.platform} ${release()}`, node: process.version }, harnesses } };
  writeFileSync(savePath, JSON.stringify(next, null, 2) + "\n");
}
console.log(JSON.stringify({ runtime: process.version, runs, warm, jcode, report }, null, 2));
