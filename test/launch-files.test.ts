import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { parseCliArgs } from "../src/core/cli-args.js";
import { launchDraft, launchFiles, withLaunchFiles } from "../src/tui/launch-files.js";

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkM+Q8DwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function project() {
  const root = mkdtempSync(join(tmpdir(), "talos-files-")), cwd = join(root, "repo"), config = join(root, "config"), other = join(root, "other");
  for (const folder of [cwd, config, other]) mkdirSync(folder);
  writeFileSync(join(cwd, "my notes.md"), "first\nsecond\n"); writeFileSync(join(cwd, "denied.ts"), "reserved"); writeFileSync(join(cwd, ".env"), "KEY=long-fake-value");
  writeFileSync(join(cwd, "photo.png"), Buffer.from(PIXEL, "base64")); writeFileSync(join(cwd, "data.bin"), "a\0b"); writeFileSync(join(other, "far.md"), "far");
  writeFileSync(join(config, "permissions.json"), JSON.stringify({ permissions: { deny: ["Read(denied.ts)"] } }));
  const harness = await bootstrap({ cwd, env: { HOME: root, TALOS_CONFIG_DIR: config } });
  return { root, cwd, other, harness };
}

test("--file attaches text and images and leaves the @ of the request alone", async () => {
  const { cwd, harness } = await project();
  try {
    const { files } = launchFiles(["my notes.md", "photo.png", "my notes.md"], cwd, harness);
    assert.deepEqual(files, ["my notes.md", "photo.png"]);
    const { input, skipped } = await withLaunchFiles("read @denied.ts", files, harness, new AbortController().signal);
    assert.ok(Array.isArray(input));
    assert.deepEqual(input.map(part => part.type), ["text", "image"]);
    assert.equal(input[0].text, 'read @denied.ts\n\n<file path="my notes.md">\n1\tfirst\n2\tsecond\n3\t\n</file>');
    assert.deepEqual(skipped, []);
  } finally { await harness.dispose(); }
});

test("--file never attaches secrets, denied or binary files and names them", async () => {
  const { cwd, harness } = await project();
  try {
    const { files } = launchFiles([".env", "denied.ts", "data.bin"], cwd, harness);
    const result = await withLaunchFiles("hello", files, harness, new AbortController().signal);
    assert.deepEqual(result, { input: "hello", skipped: [".env", "denied.ts", "data.bin"] });
  } finally { await harness.dispose(); }
});

test("missing files and files outside the project are refused before starting", async () => {
  const { cwd, other, harness } = await project();
  try {
    if (process.platform !== "win32") symlinkSync(join(other, "far.md"), join(cwd, "link.md"));
    for (const file of ["missing.md", ".", join(other, "far.md"), ...(process.platform === "win32" ? [] : ["link.md"])]) assert.ok(launchFiles([file], cwd, harness).problem, file);
    assert.ok(launchFiles(Array.from({ length: 11 }, () => "my notes.md"), cwd, harness).problem);
    assert.equal(launchFiles([join(other, "far.md")], cwd, { config: harness.config, fsRoots: [other] }).problem, undefined);
  } finally { await harness.dispose(); }
});

test("in the chat the files are ready in the message box", () => {
  assert.deepEqual(parseCliArgs(["--file", "a.ts", "--file", "b c.ts"]).files, ["a.ts", "b c.ts"]);
  assert.equal(launchDraft(["a.ts", "b c.ts"]), '@"a.ts" @"b c.ts" ');
  assert.throws(() => parseCliArgs(["--rpc", "--file", "a.ts"]));
});
