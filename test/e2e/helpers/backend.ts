import { spawn, type ChildProcess } from "node:child_process";

export interface BackendHandle {
  baseUrl: string;
  wsUrl: string;
  port: number;
  stop: () => Promise<void>;
}

export interface StartBackendOptions {
  port?: number;
  jwtSecret?: string;
  model?: string;
  cors?: string;
  cmd?: string;
  args?: string[];
  cwd?: string;
  readyTimeoutMs?: number;
}

function pickPort(): number {
  return 8787 + Math.floor(Math.random() * 1000);
}

async function waitHealth(baseUrl: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`backend non pronto entro ${timeoutMs}ms: ${String(lastErr)}`);
}

export async function startBackend(opts: StartBackendOptions = {}): Promise<BackendHandle> {
  const port = opts.port ?? pickPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  const cmd = opts.cmd ?? "bun";
  const args = opts.args ?? ["run", "backend"];

  const child: ChildProcess = spawn(cmd, args, {
    cwd: opts.cwd ?? process.cwd(),
    env: {
      ...process.env,
      TALOS_BACKEND_PORT: String(port),
      PORT: String(port),
      TALOS_BACKEND_JWT_SECRET: opts.jwtSecret ?? "e2e-test-secret",
      TALOS_BACKEND_MODEL: opts.model ?? process.env.TALOS_BACKEND_MODEL ?? "mock",
      TALOS_BACKEND_CORS: opts.cors ?? "*",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const logs: string[] = [];
  child.stdout?.on("data", (d) => logs.push(String(d)));
  child.stderr?.on("data", (d) => logs.push(String(d)));

  const stop = async () => {
    if (child.exitCode === null && !child.killed) {
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          child.kill("SIGKILL");
          resolve();
        }, 2000);
        child.once("exit", () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
  };

  try {
    await waitHealth(baseUrl, opts.readyTimeoutMs ?? 15000);
  } catch (err) {
    await stop();
    throw new Error(`${String(err)}\n--- backend logs ---\n${logs.join("")}`);
  }

  return { baseUrl, wsUrl, port, stop };
}
