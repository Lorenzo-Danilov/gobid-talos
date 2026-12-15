import { test } from "node:test";
import assert from "node:assert/strict";
import { imageMimeOf } from "../src/core/image-mime.js";
import { toAnthropicMessages } from "../src/providers/anthropic.js";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]).toString("base64");
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString("base64");

test("il tipo dell'immagine viene dai byte, non dall'etichetta", () => {
  assert.equal(imageMimeOf(JPEG, "image/png"), "image/jpeg");
  assert.equal(imageMimeOf(PNG, "image/jpeg"), "image/png");
  assert.equal(imageMimeOf("bm90IGFuIGltYWdl", "image/png"), "image/png");
});

test("un JPEG etichettato png arriva ad Anthropic come image/jpeg", () => {
  const [message] = toAnthropicMessages({ model: "m", system: "", maxTokens: 10, tools: [],
    messages: [{ role: "user", content: [{ type: "image", mime: "image/png", data: JPEG }] }] } as never) as Array<{ content: Array<{ type: string; source?: { media_type: string } }> }>;
  const image = message!.content.find(block => block.type === "image");
  assert.equal(image?.source?.media_type, "image/jpeg");
});
