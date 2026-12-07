import type { Socket } from "node:net";
import type { SandboxRelayMessage } from "./sandbox-network-fifo.js";

export function createSandboxSocketRelay(send: (message: SandboxRelayMessage) => Promise<void>, open?: () => Socket) {
  const sockets = new Map<number, Socket>(); let closed = false, sequence = 0;
  const attach = (id: number, socket: Socket) => {
    if (closed || sockets.size >= 64 || sockets.has(id)) { socket.destroy(); throw new Error("Sandbox relay connection budget exceeded"); }
    sockets.set(id, socket); socket.setTimeout(30000, () => socket.destroy());
    socket.on("data", async (bytes: Buffer) => {
      socket.pause();
      try { for (let offset = 0; offset < bytes.length; offset += 32768) await send({ id, type: "data", data: bytes.subarray(offset, offset + 32768).toString("base64") }); if (!socket.destroyed) socket.resume(); }
      catch { socket.destroy(); }
    });
    socket.on("end", () => { if (!closed) void send({ id, type: "end" }).catch(() => socket.destroy()); });
    socket.on("error", () => socket.destroy());
    socket.on("close", () => { sockets.delete(id); if (!closed) void send({ id, type: "close" }).catch(() => {}); });
  };
  return {
    accept(socket: Socket): void {
      if (sequence >= 2147483647) { socket.destroy(); throw new Error("Sandbox relay identifiers exhausted"); }
      const id = ++sequence; socket.pause();
      void send({ id, type: "open" }).then(() => { attach(id, socket); socket.resume(); }).catch(() => socket.destroy());
    },
    async receive(message: SandboxRelayMessage): Promise<void> {
      if (closed) return;
      if (message.type === "open") { if (!open) throw new Error("Unexpected sandbox relay open"); attach(message.id, open()); return; }
      const socket = sockets.get(message.id); if (!socket || socket.destroyed) return;
      if (message.type === "close") socket.destroy();
      else if (message.type === "end") socket.end();
      else if (message.type === "data") await new Promise<void>((done, fail) => socket.write(Buffer.from(message.data!, "base64"), error => error ? fail(error) : done()));
    },
    close(): void { if (closed) return; closed = true; for (const socket of sockets.values()) socket.destroy(); sockets.clear(); },
  };
}
