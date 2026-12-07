import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { createSandboxFifoChannel } from "../src/core/sandbox-network-fifo.js";

test("FIFO relay transfers backpressured frames in both directions and closes without live timers", async t => {
  if (process.platform !== "linux") { t.skip("Linux namespace bridge"); return; }
  const root = fs.mkdtempSync(join(tmpdir(), "sandbox-fifo-")), first = join(root, "first"), second = join(root, "second");
  execFileSync("/usr/bin/mkfifo", ["-m", "600", first, second]);
  const received: number[] = [], replies: number[] = [], failures: unknown[] = [];
  let b: ReturnType<typeof createSandboxFifoChannel>;
  const a = createSandboxFifoChannel(fs, first, second, message => { replies.push(message.id); }, error => failures.push(error));
  b = createSandboxFifoChannel(fs, second, first, async message => { received.push(message.id); await b.send({ id: message.id, type: "end" }); }, error => failures.push(error));
  const timeout = setTimeout(() => { a.close(); b.close(); }, 5000);
  try {
    await Promise.all(Array.from({ length: 40 }, (_, index) => a.send({ id: index + 1, type: "data", data: Buffer.alloc(32768, index).toString("base64") })));
    const until = Date.now() + 3000; while (replies.length < 40 && Date.now() < until) await new Promise(done => setTimeout(done, 5));
    assert.deepEqual(received, Array.from({ length: 40 }, (_, index) => index + 1)); assert.deepEqual(replies, received); assert.deepEqual(failures, []);
  } finally { clearTimeout(timeout); a.close(); b.close(); }
  await assert.rejects(a.send({ id: 1, type: "close" }), /closed/);
});
