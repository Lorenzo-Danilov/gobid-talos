import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createHash, randomBytes } from "node:crypto";
import type { Duplex } from "node:stream";
import { ReceiveBuffer } from "../core/receive-buffer.js";

export class McpWebSocket {
  private socket?: Duplex;
  private readonly incoming = new ReceiveBuffer();
  private fragments: Buffer[] = [];
  private fragmentBytes = 0;
  private closed = false;
  constructor(private readonly receive: (text: string) => void, private readonly disconnected: () => void) {}
  async connect(url: string, headers: Readonly<Record<string, string>>, signal: AbortSignal, waitMs = 10_000): Promise<void> {
    const target = new URL(url), key = randomBytes(16).toString("base64"), secure = target.protocol === "wss:";
    if (!["ws:", "wss:"].includes(target.protocol) || target.username || target.password) throw new Error("URL WebSocket MCP non valido");
    await new Promise<void>((resolve, reject) => {
      const request = (secure ? httpsRequest : httpRequest)({ protocol: secure ? "https:" : "http:", hostname: target.hostname,
        port: target.port || (secure ? 443 : 80), path: target.pathname + target.search, method: "GET", signal,
        headers: { ...headers, Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": "13" } });
      const timer = setTimeout(() => { request.destroy(); reject(new Error("Connessione WebSocket MCP scaduta")); }, waitMs);
      request.once("error", error => { clearTimeout(timer); reject(error); });
      request.once("response", response => { clearTimeout(timer); response.destroy(); reject(new Error(`WebSocket MCP HTTP ${response.statusCode}`)); });
      request.once("upgrade", (response, socket, head) => {
        clearTimeout(timer);
        const expected = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
        if (response.statusCode !== 101 || response.headers["sec-websocket-accept"] !== expected) { socket.destroy(); reject(new Error("Handshake WebSocket MCP non valido")); return; }
        this.socket = socket; socket.on("data", chunk => this.consume(chunk));
        socket.on("error", () => this.close()); socket.on("close", () => { this.close(); this.disconnected(); });
        const abort = () => this.close(); signal.addEventListener("abort", abort, { once: true }); socket.once("close", () => signal.removeEventListener("abort", abort));
        if (head.length) this.consume(head); resolve();
      });
      request.end();
    });
  }
  private frame(opcode: number, payload: Buffer): Buffer {
    if (payload.length > 8 * 1024 * 1024) throw new Error("Frame WebSocket MCP troppo grande");
    const extra = payload.length < 126 ? 0 : payload.length < 65536 ? 2 : 8, header = Buffer.alloc(2 + extra + 4), mask = randomBytes(4);
    header[0] = 0x80 | opcode; header[1] = 0x80 | (extra === 0 ? payload.length : extra === 2 ? 126 : 127);
    if (extra === 2) header.writeUInt16BE(payload.length, 2); if (extra === 8) header.writeBigUInt64BE(BigInt(payload.length), 2);
    mask.copy(header, 2 + extra); const data = Buffer.from(payload);
    for (let index = 0; index < data.length; index++) data[index] = data[index]! ^ mask[index % 4]!;
    return Buffer.concat([header, data]);
  }
  send(text: string): void { if (this.closed || !this.socket?.writable) throw new Error("WebSocket MCP disconnesso"); this.socket.write(this.frame(1, Buffer.from(text))); }
  private consume(chunk: Buffer): void {
    let buffer = this.incoming.add(chunk);
    if (this.incoming.size > 8 * 1024 * 1024 + 14) { this.close(); return; }
    while (buffer && buffer.length >= 2) {
      const first = buffer[0]!, second = buffer[1]!, opcode = first & 15, fin = !!(first & 0x80);
      if (first & 0x70 || second & 0x80) { this.close(); return; }
      let length = second & 127, offset = 2;
      if (length === 126) { if (buffer.length < 4) return; length = buffer.readUInt16BE(2); offset = 4; }
      if (length === 127) { if (buffer.length < 10) return; const size = buffer.readBigUInt64BE(2); if (size > 8n * 1024n * 1024n) { this.close(); return; } length = Number(size); offset = 10; }
      if (opcode >= 8 && (!fin || length > 125) || length > 8 * 1024 * 1024) { this.close(); return; }
      if (buffer.length < offset + length) { this.incoming.keep(buffer, offset + length); return; }
      const payload: Buffer = buffer.subarray(offset, offset + length); buffer = buffer.subarray(offset + length); this.incoming.keep(buffer, 0);
      if (opcode === 8) { this.close(); return; }
      if (opcode === 9) { this.socket?.write(this.frame(10, payload)); continue; }
      if (opcode === 10) continue;
      if (opcode !== 0 && opcode !== 1 || opcode === 0 && !this.fragments.length || opcode === 1 && this.fragments.length) { this.close(); return; }
      this.fragments.push(payload); this.fragmentBytes += payload.length;
      if (this.fragmentBytes > 8 * 1024 * 1024) { this.close(); return; }
      if (fin) {
        const bytes = Buffer.concat(this.fragments, this.fragmentBytes); this.fragments = []; this.fragmentBytes = 0;
        try { const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); this.receive(text); } catch { this.close(); return; }
      }
    }
  }
  close(): void {
    if (this.closed) return; this.closed = true;
    if (this.socket?.writable) this.socket.end(this.frame(8, Buffer.from([3, 232])));
    const socket = this.socket; if (socket) setTimeout(() => socket.destroy(), 1000).unref();
  }
}
