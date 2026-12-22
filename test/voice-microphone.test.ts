import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";
import { microphoneSpec, openMicrophone, WINDOWS_MICROPHONE_SCRIPT, type SpawnLike } from "../src/voice/microphone.js";

const none = () => undefined;

test("microphone picks the recorder for each platform and honours a custom command", () => {
  const custom = microphoneSpec({ rate: 24000, env: {}, platform: "linux", custom: "rec -r {rate} -", find: none });
  assert.deepEqual(custom, { label: "rec -r 24000 -", command: "/bin/sh", args: ["-c", "rec -r 24000 -"] });
  const pulse = microphoneSpec({ rate: 16000, env: {}, platform: "linux", find: name => name === "parecord" ? "/usr/bin/parecord" : undefined });
  assert.equal("command" in pulse && pulse.command, "/usr/bin/parecord");
  assert.ok("args" in pulse && pulse.args.includes("--rate=16000"));
  const alsa = microphoneSpec({ rate: 16000, env: {}, platform: "linux", find: name => name === "arecord" ? "/usr/bin/arecord" : undefined });
  assert.equal("label" in alsa && alsa.label, "ALSA arecord");
  const mac = microphoneSpec({ rate: 16000, env: {}, platform: "darwin", find: name => name === "ffmpeg" ? "/opt/ffmpeg" : undefined });
  assert.ok("args" in mac && mac.args.includes("avfoundation"));
  assert.match((microphoneSpec({ rate: 16000, env: {}, platform: "linux", find: none }) as { error: string }).error, /parecord/);
  const windows = microphoneSpec({ rate: 16000, env: {}, platform: "win32", find: name => name === "powershell.exe" ? "C:/ps.exe" : undefined });
  assert.ok("args" in windows);
  const script = Buffer.from(windows.args.at(-1)!, "base64").toString("utf16le");
  assert.match(script, /Run\(16000\)/);
  assert.match(WINDOWS_MICROPHONE_SCRIPT, /waveInOpen/);
});

test("openMicrophone streams stdout chunks, reports failures and stops the recorder", async () => {
  const calls: { command: string; args: readonly string[] }[] = [];
  let killed = 0;
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => { killed += 1; return true; } });
  const spawn: SpawnLike = (command, args) => { calls.push({ command, args }); return child as unknown as ChildProcess; };
  const chunks: number[] = [];
  const ends: (string | undefined)[] = [];
  const mic = openMicrophone({ label: "fake", command: "rec", args: ["-"] }, { audio: chunk => chunks.push(chunk.length), end: error => ends.push(error) }, {}, spawn);
  child.stdout.write(Buffer.alloc(320));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(chunks, [320]);
  child.stderr.write("device busy");
  await new Promise(resolve => setImmediate(resolve));
  child.emit("close", 1);
  assert.deepEqual(ends, ["device busy"]);
  mic.stop(); mic.stop();
  assert.equal(killed, 1);
  assert.deepEqual(calls, [{ command: "rec", args: ["-"] }]);
});
