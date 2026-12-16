import { describe, expect, test } from "bun:test";
import { promptImages, PROMPT_IMAGES_MAX } from "../src/rpc/server.js";

describe("immagini nel prompt RPC", () => {
  test("accetta solo immagini valide con tipo supportato", () => {
    expect(promptImages([
      { data: "aGVsbG8=", mime: "image/png", filename: "a.png" },
      { data: "", mime: "image/png" },
      { data: "eA==", mime: "application/pdf" },
      { data: "eA==", mime: "image/jpeg" },
      null,
    ])).toEqual([
      { type: "image", data: "aGVsbG8=", mime: "image/png", filename: "a.png" },
      { type: "image", data: "eA==", mime: "image/jpeg" },
    ]);
    expect(promptImages("x")).toEqual([]);
  });

  test("limita il numero di immagini", () => {
    const many = Array.from({ length: PROMPT_IMAGES_MAX + 5 }, () => ({ data: "eA==", mime: "image/webp" }));
    expect(promptImages(many)).toHaveLength(PROMPT_IMAGES_MAX);
  });
});
