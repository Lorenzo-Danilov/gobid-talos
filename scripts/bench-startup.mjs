import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const option = (name, fallback) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : fallback; };
const roots = (option("--roots", ".") ?? ".").split(",").map(root => resolve(root));
const runs = Number(option("--runs", "15"));
const python = spawnSync("python3", ["-c", "import pty"]).status === 0 ? "python3" : null;

function isolatedEnv(extra = {}) {
  const home = mkdtempSync(join(tmpdir(), "talos-bench-home-"));
  return { home, env: { ...process.env, HOME: home, USERPROFILE: home, TALOS_CONFIG_DIR: join(home, ".talos"), TALOS_NO_LOGIN: "1",
    TALOS_NO_ONBOARDING: "1", TALOS_MODELS_DEV: "0", TALOS_WORKSPACE_SESSIONS: "0", NO_COLOR: "1", ...extra } };
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = q => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return { median: Number(at(0.5).toFixed(1)), p90: Number(at(0.9).toFixed(1)), min: Number(sorted[0].toFixed(1)) };
}

function timeCommand(root, argv, extra) {
  const { home, env } = isolatedEnv(extra);
  try {
    const start = performance.now();
    const result = spawnSync(process.execPath, [join(root, "dist", "index.js"), ...argv], { env, cwd: home, encoding: "utf8", timeout: 30_000 });
    const elapsed = performance.now() - start;
    if (result.status !== 0) throw new Error(`${argv.join(" ")} exit ${result.status}: ${result.stderr.slice(0, 300)}`);
    return elapsed;
  } finally { rmSync(home, { recursive: true, force: true }); }
}

const PTY_DRIVER = `
import os, pty, select, sys, time
argv = sys.argv[1:]
start = time.monotonic()
pid, fd = pty.fork()
if pid == 0:
    os.execvp(argv[0], argv)
seen = b""
deadline = start + 30
ready = None
while time.monotonic() < deadline:
    r, _, _ = select.select([fd], [], [], 0.05)
    if fd in r:
        try:
            chunk = os.read(fd, 65536)
        except OSError:
            break
        if not chunk:
            break
        seen += chunk
        if ready is None and (b"\\xe2\\x80\\xba" in seen or b"> " in seen) and len(seen) > 400:
            ready = time.monotonic() - start
            break
os.kill(pid, 9)
os.waitpid(pid, 0)
print("%.1f" % ((ready if ready is not None else -1) * 1000))
`;

function timeTui(root, extra) {
  if (!python) return null;
  const { home, env } = isolatedEnv({ TERM: "xterm-256color", COLUMNS: "120", LINES: "40", ...extra });
  try {
    const result = spawnSync(python, ["-c", PTY_DRIVER, process.execPath, join(root, "dist", "index.js")], { env, cwd: home, encoding: "utf8", timeout: 40_000 });
    const value = Number(result.stdout.trim());
    return Number.isFinite(value) && value > 0 ? value : null;
  } finally { rmSync(home, { recursive: true, force: true }); }
}

const scenarios = [
  { name: "version", run: root => timeCommand(root, ["--version"]) },
  { name: "help", run: root => timeCommand(root, ["--help"]) },
  { name: "tui-first-frame", run: root => timeTui(root, {}) },
  { name: "tui-first-frame-updates-disabled", run: root => timeTui(root, { TALOS_DISABLE_AUTOUPDATE: "1", TALOS_NO_UPDATE_CHECK: "1" }) },
];

const results = [];
for (const scenario of scenarios) {
  const samples = Object.fromEntries(roots.map(root => [root, []]));
  for (let i = 0; i < runs + 2; i++) {
    for (const root of i % 2 ? [...roots].reverse() : roots) {
      const value = scenario.run(root);
      if (i >= 2 && value !== null) samples[root].push(value);
    }
  }
  results.push({ scenario: scenario.name, ...Object.fromEntries(roots.map(root => [root, samples[root].length ? stats(samples[root]) : "n/a"])) });
}
console.log(JSON.stringify({ runtime: process.version, runs, roots, results }, null, 2));
