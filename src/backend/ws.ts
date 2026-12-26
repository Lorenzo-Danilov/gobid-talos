import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { ReceiveBuffer } from "../core/receive-buffer.js";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

type Listener<T> = (arg: T) => void;

export class WsConnection {
  private readonly incoming = new ReceiveBuffer();
  private closed = false;
  private readonly onMessageCbs: Listener<string>[] = [];
  private readonly onCloseCbs: Listener<void>[] = [];

  constructor(private readonly socket: Duplex) {
    socket.on("data", (chunk: Buffer) => this.ingest(chunk));
    socket.on("close", () => this.fireClose());
    socket.on("error", () => this.fireClose());
  }

  onMessage(cb: Listener<string>): void { this.onMessageCbs.push(cb); }
  onClose(cb: Listener<void>): void { this.onCloseCbs.push(cb); }

  send(text: string): void {
    if (this.closed) return;
    this.socket.write(encodeFrame(0x1, Buffer.from(text, "utf8")));
  }

  close(code = 1000): void {
    if (this.closed) return;
    this.closed = true;
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(code, 0);
    try { this.socket.write(encodeFrame(0x8, payload)); } catch { }
    this.socket.end();
  }

  private fireClose(): void {
    if (this.closed) return;
    this.closed = true;
    for (const cb of this.onCloseCbs) cb();
  }

  private ingest(chunk: Buffer): void {
    let buffer = this.incoming.add(chunk);
    while (buffer) {
      const frame = decodeFrame(buffer);
      if (typeof frame === "number") { this.incoming.keep(buffer, frame); break; }
      buffer = frame.rest;
      this.incoming.keep(buffer, 0);
      if (frame.opcode === 0x8) { this.close(); return; }
      if (frame.opcode === 0x9) {
        this.socket.write(encodeFrame(0xa, frame.payload));
        continue;
      }
      if (frame.opcode === 0xa) continue;
      if (frame.opcode === 0x1 || frame.opcode === 0x0) {
        const text = frame.payload.toString("utf8");
        for (const cb of this.onMessageCbs) cb(text);
      }
    }
  }
}

export function acceptUpgrade(req: IncomingMessage, socket: Duplex): WsConnection | null {
  const key = req.headers["sec-websocket-key"];
  const upgrade = (req.headers["upgrade"] ?? "").toString().toLowerCase();
  if (upgrade !== "websocket" || typeof key !== "string") {
    socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    return null;
  }
  const accept = createHash("sha1").update(key + GUID).digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
      "Upgrade: websocket\r\n" +
      "Connection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  return new WsConnection(socket);
}


function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

interface DecodedFrame {
  readonly opcode: number;
  readonly payload: Buffer;
  readonly rest: Buffer;
}

function decodeFrame(buf: Buffer): DecodedFrame | number {
  if (buf.length < 2) return 2;
  const opcode = buf[0]! & 0x0f;
  const masked = (buf[1]! & 0x80) !== 0;
  let len = buf[1]! & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buf.length < offset + 2) return offset + 2;
    len = buf.readUInt16BE(offset);
    offset += 2;
  } else if (len === 127) {
    if (buf.length < offset + 8) return offset + 8;
    len = Number(buf.readBigUInt64BE(offset));
    offset += 8;
  }
  let mask: Buffer | null = null;
  if (masked) {
    if (buf.length < offset + 4) return offset + 4;
    mask = buf.subarray(offset, offset + 4);
    offset += 4;
  }
  if (buf.length < offset + len) return offset + len;
  const raw = buf.subarray(offset, offset + len);
  const payload = Buffer.from(raw);
  if (mask) for (let i = 0; i < payload.length; i += 1) payload[i] = payload[i]! ^ mask[i % 4]!;
  return { opcode, payload, rest: buf.subarray(offset + len) };
}
