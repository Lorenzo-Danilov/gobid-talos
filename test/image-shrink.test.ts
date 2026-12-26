import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dimensioni, MAX_BYTES } from "../src/core/image-limits.js";
import { imageTooLarge, shrinkImage, shrinkPromptImages } from "../src/core/image-shrink.js";
import { encodePng, shrinkPng } from "../src/core/png-shrink.js";
import type { ToolContext, ToolHandlerOutput } from "../src/core/types.js";
import { builtinTools } from "../src/tools/builtin.js";
import { decodeModPng } from "../src/tui/mod-png.js";

const signal = new AbortController().signal;
const ctx = { cwd: tmpdir(), env: { ...process.env, TALOS_NO_GLOBAL_CONFIG: "1" }, signal, confirm: async () => true } as ToolContext;
const never = async () => assert.fail("non serve un programma esterno");
const paint = (width: number, height: number, channels: 3 | 4, color: (x: number, y: number) => readonly number[]) =>
  encodePng(width, height, Buffer.from(Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => color(x, y))).flat(2)), channels);

test("a PNG is averaged down with its colours and transparency", async () => {
  const half = await paint(40, 20, 3, x => x < 20 ? [200, 0, 0] : [0, 0, 100]);
  const small = decodeModPng((await shrinkPng(half, { width: 4, height: 2 }, signal))!);
  assert.deepEqual([small.width, small.height, [...small.rgba.subarray(0, 4)], [...small.rgba.subarray(12, 16)]], [4, 2, [200, 0, 0, 255], [0, 0, 100, 255]]);
  const mixed = decodeModPng((await shrinkPng(await paint(4, 4, 4, x => x % 2 ? [10, 20, 30, 0] : [10, 20, 30, 255]), { width: 2, height: 2 }, signal))!);
  assert.deepEqual([...mixed.rgba.subarray(0, 4)], [10, 20, 30, 128]);
});

test("damaged or unusual PNGs are left to the caller", async () => {
  const png = await paint(8, 8, 3, () => [1, 2, 3]), deep = Buffer.from(png);
  deep[24] = 16;
  assert.equal(await shrinkPng(deep, { width: 2, height: 2 }, signal), undefined);
  assert.equal(await shrinkPng(png.subarray(0, 60), { width: 2, height: 2 }, signal), undefined);
  assert.equal(await shrinkPng(png, { width: 20, height: 2 }, signal), undefined);
  await assert.rejects(shrinkPng(png, { width: 2, height: 2 }, AbortSignal.abort()));
});

test("too wide and too heavy images fit the model limits without other programs", async () => {
  const wide = await encodePng(9000, 30, Buffer.alloc(9000 * 30 * 3, 90), 3), noise = await encodePng(1600, 1300, randomBytes(1600 * 1300 * 3), 3);
  assert.equal(imageTooLarge(wide), true); assert.ok(noise.length > MAX_BYTES);
  const slim = (await shrinkImage(wide, ctx, never))!, size = dimensioni(slim.bytes)!;
  assert.equal(size.larghezza, 1568); assert.equal(size.altezza, 5); assert.match(slim.note, /da 9000×30 a 1568×5/);
  assert.ok((await shrinkImage(noise, ctx, never))!.bytes.length <= MAX_BYTES);
});

test("other formats use a program when there is one, animated images are never touched", async () => {
  const jpeg = Buffer.from("ffd8ffc0001108271023280301220002110103110100ffd9", "hex"), calls: string[] = [];
  assert.equal(dimensioni(jpeg)!.altezza, 10_000);
  const run = async (command: string, args: readonly string[]) => { calls.push(command); assert.ok(args.join(" ").includes("1411")); return command === "magick" ? Buffer.from("ffd8ffc0001108062005840301220002110103110100ffd9", "hex") : undefined; };
  const out = (await shrinkImage(jpeg, ctx, run))!;
  assert.equal(out.mime, "image/jpeg"); assert.deepEqual(calls, ["ffmpeg", "magick"]);
  assert.equal(await shrinkImage(jpeg, ctx, async () => undefined), undefined);
  const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.from([0x40, 0x9c, 0x10, 0]), Buffer.alloc(20)]);
  assert.equal(imageTooLarge(gif), true); assert.equal(await shrinkImage(gif, ctx, never), undefined);
});

test("read_file and prompts deliver the smaller image and say so", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "image-shrink-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const wide = await encodePng(8200, 20, Buffer.alloc(8200 * 20 * 3, 40), 3); writeFileSync(join(cwd, "a.png"), wide);
  const read = await builtinTools.find(tool => tool.name === "read_file")!.handler({ path: "a.png" }, { ...ctx, cwd }) as ToolHandlerOutput;
  assert.match(read.output!, /ridotta da 8200×20 a 1568×4/); assert.equal(dimensioni(Buffer.from(read.media![0]!.data, "base64"))!.larghezza, 1568);
  const notes: string[] = [], small = { type: "image" as const, mime: "image/png", data: (await paint(2, 2, 3, () => [1, 1, 1])).toString("base64") }, text = { type: "text" as const, text: "guarda" };
  const parts = await shrinkPromptImages([text, { type: "image", mime: "image/png", data: wide.toString("base64"), source: "[Image #1]" }, small], ctx, note => notes.push(note));
  assert.equal(parts[0], text); assert.equal(parts[2], small); assert.match(notes.join(), /^\[Image #1\] ridotta/); assert.equal(parts.length, 3);
});

test("the real program shrinks a photo when it is installed", { skip: spawnSync("ffmpeg", ["-version"]).status !== 0 }, async () => {
  const photo = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=9000x600", "-frames:v", "1", "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1"], { maxBuffer: 1e8 }).stdout;
  assert.equal(dimensioni(photo)!.larghezza, 9000);
  const out = (await shrinkImage(photo, ctx))!;
  assert.equal(out.mime, "image/jpeg"); assert.equal(dimensioni(out.bytes)!.larghezza, 1568);
});
