import { createServer, type Socket } from "node:net";
import { quoteForShell } from "../core/text.js";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { nativeRuntime } from "../distribution/native-runtime.js";

export interface McpInteraction {
  elicitationHook?: (event: "Elicitation" | "ElicitationResult", data: Record<string, unknown>, signal: AbortSignal) => Promise<readonly import("../extensions/types.js").EventOutcome[]>;
  prompt(label: string, secret: boolean, signal: AbortSignal): Promise<string | null>;
  notice?(message: string): void;
  readonly owner?: string;
  readonly sampling?: (params: Readonly<Record<string, unknown>>, signal: AbortSignal) => Promise<import("./sampling.js").SamplingResult>;
}
export interface AskpassBridge { readonly env: NodeJS.ProcessEnv; close(): void; busy(): boolean; lastActivity(): number }
const visiblePrompt = (prompt: string) => /^\s*username\b|\(yes\/no/i.test(prompt);
export async function sshAskpass(ui: McpInteraction, signal?: AbortSignal): Promise<AskpassBridge> {
  if (process.platform === "win32") throw new Error("Su Windows usa ssh-agent e il comando ssh-add dal pannello MCP per autenticare la chiave");
  const directory = mkdtempSync(join(tmpdir(), "talos-ssh-")); chmodSync(directory, 0o700);
  const socketPath = join(directory, "askpass.sock");
  const token = randomBytes(32).toString("hex"), sockets = new Set<Socket>(), abort = new AbortController();
  const bound = AbortSignal.any([abort.signal, ...(signal ? [signal] : [])]);
  let queue: Promise<void> = Promise.resolve(), closed = false, pending = 0, activity = Date.now();
  const server = createServer(socket => {
    sockets.add(socket); socket.setTimeout(180000, () => socket.destroy()); socket.on("error", () => {}); socket.on("close", () => sockets.delete(socket));
    let data = "", handled = false;
    socket.on("data", chunk => {
      if (handled) return;
      data += chunk.toString(); if (data.length > 8192) { socket.destroy(); return; }
      if (!data.includes("\n")) return; handled = true;
      try {
        const request = JSON.parse(data.slice(0, data.indexOf("\n"))) as { token?: string; prompt?: string; confirm?: boolean };
        if (request.token !== token || typeof request.prompt !== "string") { socket.destroy(); return; }
        pending++; activity = Date.now();
        queue = queue.then(async () => {
          if (socket.destroyed || bound.aborted) return;
          const response = await ui.prompt(request.prompt!.slice(0, 2000), !request.confirm && !visiblePrompt(request.prompt!), bound);
          if (response === null || /[\r\n\0]/.test(response)) socket.end(JSON.stringify({ canceled: true }));
          else socket.end(JSON.stringify({ response }));
        }).catch(() => { socket.end(JSON.stringify({ canceled: true })); }).finally(() => { pending--; activity = Date.now(); });
      } catch { socket.destroy(); }
    });
  });
  const close = () => { if (closed) return; closed = true; abort.abort(); for (const socket of sockets) socket.destroy(); server.close(); try { rmSync(directory, { recursive: true, force: true }); } catch {} };
  try {
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(socketPath, () => { server.removeListener("error", reject); resolve(); }); });
    server.unref();
    chmodSync(socketPath, 0o600);
    const helper = join(directory, "askpass.cjs"), executable = join(directory, "askpass");
    writeFileSync(helper, `const net = require('node:net');
const c=net.connect(process.env.TALOS_SSH_SOCKET);
let data=''; const timeout=setTimeout(()=>{c.destroy();process.exit(1)},180000);
c.on('connect',()=>c.write(JSON.stringify({token:process.env.TALOS_SSH_TOKEN,prompt:process.argv.slice(2).join(' '),confirm:process.env.SSH_ASKPASS_PROMPT==='confirm'})+'\\n'));
c.on('data',chunk=>{data+=chunk;if(data.length>65536){c.destroy();process.exit(1)}});
c.on('end',()=>{clearTimeout(timeout);try{const r=JSON.parse(data);if(r.canceled)process.exit(1);process.stdout.write(r.response+'\\n')}catch{process.exit(1)}});
c.on('error',()=>{clearTimeout(timeout);process.exit(1)});
`, { mode: 0o600 });
    {
      const runner = process.versions["bun"] ? `${quoteForShell(process.execPath)} run` : quoteForShell(process.execPath);
      writeFileSync(executable, `#!/bin/sh\n${nativeRuntime() ? "export BUN_BE_BUN=1\n" : ""}exec ${runner} ${quoteForShell(helper)} "$@"\n`, { mode: 0o700 });
    }
    signal?.addEventListener("abort", close, { once: true });
    server.on("error", close);
    return { env: { SSH_ASKPASS: executable, SSH_ASKPASS_REQUIRE: "force", GIT_ASKPASS: executable, DISPLAY: process.env["DISPLAY"] || ":0", TALOS_SSH_SOCKET: socketPath, TALOS_SSH_TOKEN: token },
      busy: () => pending > 0, lastActivity: () => activity,
      close: () => { signal?.removeEventListener("abort", close); close(); } };
  } catch (error) { close(); throw error; }
}
