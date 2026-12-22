import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { liveMessage } from "../src/live/live-conversation.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test("un'immagine incollata arriva al client come file sulla macchina, non come byte", () => {
  const [message] = liveMessage({ role: "user", content: [{ type: "text", text: "guarda" }, { type: "image", mime: "image/png", data: PNG, filename: "shot.png" }] });
  assert.equal(message?.text, "guarda");
  const image = message?.images?.[0];
  assert.equal(image?.name, "shot.png");
  assert.ok(image && existsSync(image.path));
  assert.equal(readFileSync(image!.path).toString("base64"), PNG);
  assert.equal(JSON.stringify(message).includes(PNG), false);
  const [again] = liveMessage({ role: "user", content: [{ type: "image", mime: "image/png", data: PNG }] });
  assert.equal(again?.text, "");
  assert.equal(again?.images?.[0]?.path, image!.path);
});
