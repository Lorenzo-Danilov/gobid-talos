import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hookPromptAttachments } from "../src/hooks/prompt-attachments.js";
import type { ContentPart } from "../src/core/types.js";

const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");

test("hook-prompt-attachments: immagini salvate con file_path, documenti senza, testo escluso", () => {
  const directory = mkdtempSync(join(tmpdir(), "hook-attachments-"));
  const parts: ContentPart[] = [
    { type: "text", text: "guarda" },
    { type: "image", data: png, mime: "image/png", source: "[Image #1]" },
    { type: "attachment", kind: "document", mime: "application/pdf", data: "JVBERi0=" },
    { type: "attachment", kind: "audio", mime: "audio/wav", data: "UklGRg==" },
  ];
  const attachments = hookPromptAttachments(parts, directory);
  assert.equal(attachments.length, 2);
  assert.equal(attachments[0]!.type, "image");
  assert.equal(attachments[0]!.media_type, "image/png");
  assert.ok(attachments[0]!.file_path?.startsWith(join(directory, "prompt-images")));
  assert.ok(attachments[0]!.file_path?.endsWith(".png"));
  assert.equal(readFileSync(attachments[0]!.file_path!).toString("base64"), png);
  assert.deepEqual(attachments[1], { type: "document", media_type: "application/pdf" });
  assert.equal(hookPromptAttachments(parts, directory)[0]!.file_path, attachments[0]!.file_path);
});

test("hook-prompt-attachments: senza cartella l'immagine resta senza file_path e niente allegati per il solo testo", () => {
  const attachments = hookPromptAttachments([{ type: "image", data: png, mime: "image/png" }], null);
  assert.deepEqual(attachments, [{ type: "image", media_type: "image/png" }]);
  assert.deepEqual(hookPromptAttachments([{ type: "text", text: "ciao" }], tmpdir()), []);
  assert.equal(existsSync(join(tmpdir(), "prompt-images-mai")), false);
});
