import * as fs from "node:fs";

export interface SandboxRelayMessage { id: number; type: "open" | "data" | "end" | "close"; data?: string }
export function createSandboxFifoChannel(io: typeof fs, incoming: string, outgoing: string,
  receive: (message: SandboxRelayMessage) => Promise<void> | void, fault: (error: unknown) => void) {
  const reader = io.openSync(incoming, io.constants.O_RDWR | io.constants.O_NONBLOCK);
  let writer: number;
  try { writer = io.openSync(outgoing, io.constants.O_RDWR | io.constants.O_NONBLOCK); }
  catch (error) { io.closeSync(reader); throw error; }
  const queue: { bytes: Buffer; offset: number; done(): void; fail(error: unknown): void }[] = [];
  let stopped = false, pendingBytes = 0, buffer = "", processing = false;
  let timer: ReturnType<typeof setTimeout> | undefined, delay = 5, active = false;
  const chunk = Buffer.allocUnsafe(65536);
  const close = (error: unknown = new Error("Sandbox relay closed")) => {
    if (stopped) return; stopped = true; clearTimeout(timer);
    try { io.closeSync(reader); } catch {} try { io.closeSync(writer); } catch {}
    for (const item of queue.splice(0)) item.fail(error); pendingBytes = 0;
  };
  const fail = (error: unknown) => { if (stopped) return; close(error); fault(error); };
  const send = (message: SandboxRelayMessage): Promise<void> => {
    if (stopped) return Promise.reject(new Error("Sandbox relay closed"));
    const bytes = Buffer.from(JSON.stringify(message) + "\n");
    if (bytes.length > 128000 || pendingBytes + bytes.length > 8 * 1024 * 1024) { const error = new Error("Sandbox relay budget exceeded"); fail(error); return Promise.reject(error); }
    pendingBytes += bytes.length;
    return new Promise((done, reject) => { queue.push({ bytes, offset: 0, done, fail: reject }); flush(); wake(); });
  };
  const flush = () => {
    if (stopped) return;
    try {
      while (queue.length) {
        const item = queue[0]!; let written: number;
        try { written = io.writeSync(writer, item.bytes, item.offset, item.bytes.length - item.offset); }
        catch (error) { if ((error as NodeJS.ErrnoException).code === "EAGAIN") return; throw error; }
        if (!written) return;
        item.offset += written; pendingBytes -= written;
        if (item.offset === item.bytes.length) { queue.shift(); item.done(); }
      }
    } catch (error) { fail(error); }
  };
  const read = async () => {
    if (stopped || processing) return; processing = true;
    try {
      for (let count = 0; count < 32; count++) {
        let length: number;
        try { length = io.readSync(reader, chunk, 0, chunk.length, null); }
        catch (error) { if ((error as NodeJS.ErrnoException).code === "EAGAIN") break; throw error; }
        if (!length) break;
        active = true;
        buffer += chunk.toString("utf8", 0, length);
        if (buffer.length > 2 * 1024 * 1024) throw new Error("Sandbox relay input budget exceeded");
      }
      let newline: number, start = 0;
      while (!stopped && (newline = buffer.indexOf("\n", start)) >= 0) {
        if (newline - start > 128000) throw new Error("Sandbox relay frame too large");
        const line = buffer.slice(start, newline); start = newline + 1;
        const message = JSON.parse(line) as SandboxRelayMessage;
        if (!message || !Number.isInteger(message.id) || message.id < 1 || message.id > 2147483647 || !["open", "data", "end", "close"].includes(message.type)
          || message.type === "data" && (typeof message.data !== "string" || message.data.length > 45000 || message.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(message.data))) throw new Error("Invalid sandbox relay frame");
        await receive(message);
      }
      buffer = buffer.slice(start);
      if (buffer.length > 128000) throw new Error("Sandbox relay incomplete frame too large");
    } catch (error) { fail(error); }
    finally { processing = false; }
  };
  const schedule = () => { if (stopped) return; timer = setTimeout(tick, delay); timer.unref(); };
  const tick = () => {
    flush(); void read();
    delay = active || queue.length ? 5 : Math.min(delay * 2, 40); active = false;
    schedule();
  };
  const wake = () => { if (stopped || delay === 5) return; clearTimeout(timer); delay = 5; schedule(); };
  schedule();
  return { send, close };
}
