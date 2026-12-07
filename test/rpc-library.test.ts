import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chatImages, imagesOfResult, libraryOf, LIBRARY_PREVIEW_CHARS } from "../src/rpc/library.js";
import { historyEntries, HISTORY_MAX_IMAGES } from "../src/rpc/history.js";
import type { Message } from "../src/core/types.js";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

function scratchpad(): string {
  const dir = mkdtempSync(join(tmpdir(), "talos-library-"));
  writeFileSync(join(dir, "analisi.py"), "print('ciao')\n");
  writeFileSync(join(dir, "note.md"), "# Note\n");
  writeFileSync(join(dir, "grafico.png"), PNG);
  writeFileSync(join(dir, "dati.bin"), Buffer.from([1, 0, 2, 0]));
  writeFileSync(join(dir, "lungo.txt"), "x".repeat(LIBRARY_PREVIEW_CHARS + 10));
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "sub", "run.sh"), "echo ok\n");
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(dir, "note.md"), old, old);
  return dir;
}

const image = (data: string, mime = "image/png") => ({ type: "image" as const, mime, data });

function conversation(): Message[] {
  return [
    { role: "user", content: [{ type: "text", text: "guarda" }, { ...image("VVNFUg=="), filename: "schermo.png" }] },
    { role: "assistant", content: [{ type: "tool_call", id: "c1", name: "browser_screenshot", input: {} }] },
    { role: "tool", content: [{ type: "tool_result", callId: "c1", output: "ok", isError: false, media: [image("U0hPVA==")],
      content: [{ type: "text", text: "ok" }, { type: "image", data: "U0hPVA==", mimeType: "image/png" }, { type: "image", data: "TUNQ", mimeType: "image/jpeg" }] }] },
    { role: "assistant", content: [{ type: "text", text: "fatto" }] },
  ];
}

describe("libreria della sessione", () => {
  test("elenca script, testi e immagini dello scratchpad con anteprima", () => {
    const dir = scratchpad();
    const library = libraryOf(dir, []);
    const byName = new Map(library.items.map((item) => [item.name, item]));
    expect(library.scratchpad).toBe(dir);
    expect(byName.get("analisi.py")).toMatchObject({ kind: "script", language: "python", preview: "print('ciao')\n", source: "scratchpad" });
    expect(byName.get("sub/run.sh")).toMatchObject({ kind: "script", language: "bash" });
    expect(byName.get("note.md")).toMatchObject({ kind: "text", language: "markdown" });
    expect(byName.get("grafico.png")).toMatchObject({ kind: "image", mime: "image/png", data: PNG.toString("base64") });
    expect(byName.get("dati.bin")).toMatchObject({ kind: "file" });
    expect(byName.get("dati.bin")!.preview).toBeUndefined();
    expect(byName.get("lungo.txt")!.preview!.length).toBe(LIBRARY_PREVIEW_CHARS);
    expect(byName.get("lungo.txt")!.truncated).toBe(true);
    expect(library.items.at(-1)!.name).toBe("note.md");
  });

  test("senza scratchpad restano solo le immagini della chat, dalla piu' recente", () => {
    const library = libraryOf(null, conversation());
    expect(library.items.map((item) => [item.name, item.tool ?? null, item.mime])).toEqual([
      ["browser_screenshot-3.jpg", "browser_screenshot", "image/jpeg"],
      ["browser_screenshot-2.png", "browser_screenshot", "image/png"],
      ["schermo.png", null, "image/png"],
    ]);
    expect(new Set(library.items.map((item) => item.id)).size).toBe(3);
  });

  test("le immagini di un risultato non si duplicano fra media e content", () => {
    const result = conversation()[2]!.content[0]!;
    if (result.type !== "tool_result") throw new Error("atteso tool_result");
    expect(imagesOfResult(result).map((entry) => entry.data)).toEqual(["U0hPVA==", "TUNQ"]);
    expect(imagesOfResult({ content: [{ type: "image", data: "QQ==", mimeType: "application/pdf" }] })).toEqual([]);
    expect(chatImages([])).toEqual([]);
  });
});

describe("cronologia con immagini", () => {
  test("i risultati e i messaggi utente portano le loro immagini", () => {
    const entries = historyEntries(conversation());
    expect(entries[0]).toEqual({ kind: "user", text: "guarda", images: [{ mime: "image/png", data: "VVNFUg==", name: "schermo.png" }] });
    const result = entries.find((entry) => entry.kind === "tool_result");
    expect(result && "images" in result ? result.images?.map((entry) => entry.mime) : null).toEqual(["image/png", "image/jpeg"]);
  });

  test("tiene solo le immagini piu' recenti", () => {
    const many: Message[] = Array.from({ length: HISTORY_MAX_IMAGES + 5 }, (_, index) => ({ role: "user", content: [{ type: "text", text: `m${index}` }, image(`SU1H${index}`)] }));
    const entries = historyEntries(many);
    const withImages = entries.filter((entry) => entry.kind === "user" && entry.images);
    expect(withImages.length).toBe(HISTORY_MAX_IMAGES);
    expect(entries[0]).toEqual({ kind: "user", text: "m0" });
    expect(entries.at(-1)).toMatchObject({ kind: "user", text: `m${HISTORY_MAX_IMAGES + 4}` });
  });
});
