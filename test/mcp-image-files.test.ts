import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveMcpImages, mcpImageNote, mcpImageFilesEnabled } from "../src/core/mcp-image-files.js";

const png = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");

test("le immagini MCP vengono salvate su file con il percorso nella nota", () => {
  const baseDir = mkdtempSync(join(tmpdir(), "mcp-img-"));
  const paths = saveMcpImages([
    { type: "text", text: "ciao" },
    { type: "image", data: png, mimeType: "image/png" },
    { type: "image", data: png, mimeType: "application/x-strano" },
  ], { toolName: "mcp__srv__shot", callId: "call/1", sessionId: "s-1", baseDir });
  assert.equal(paths.length, 1);
  assert.match(paths[0]!, /mcp__srv__shot-call-1-1\.png$/);
  assert.equal(readFileSync(paths[0]!).toString("hex"), "89504e470d0a1a0a");
  if (process.platform !== "win32") assert.equal(statSync(paths[0]!).mode & 0o777, 0o600);
  assert.match(mcpImageNote(paths), /immagine salvata anche su file: .*\.png\]$/);
  assert.equal(mcpImageNote([]), "");
});

test("senza immagini non scrive nulla e la variabile spegne la funzione", () => {
  assert.deepEqual(saveMcpImages([{ type: "text", text: "x" }], { toolName: "t", callId: "c" }), []);
  assert.equal(mcpImageFilesEnabled({ TALOS_MCP_IMAGE_FILES: "0" }), false);
  assert.equal(mcpImageFilesEnabled({}), true);
});
