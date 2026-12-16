import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FILE_DIFF_MAX_BYTES, fileDiff, simulateEdit, snapshotFile, unifiedPatch } from "../src/acp/file-diff.js";

const lines = (n: number) => Array.from({ length: n }, (_, i) => `riga ${i + 1}\n`).join("");

describe("diff dei file per ACP", () => {
  test("gli hunk portano i numeri di riga veri e 3 righe di contesto", () => {
    const before = lines(20);
    const after = before.replace("riga 10\n", "riga dieci\n");
    expect(unifiedPatch(before, after)).toBe("@@ -7,7 +7,7 @@\n riga 7\n riga 8\n riga 9\n-riga 10\n+riga dieci\n riga 11\n riga 12\n riga 13\n");
  });

  test("modifiche lontane diventano hunk separati, vicine uno solo", () => {
    const before = lines(40);
    const far = before.replace("riga 2\n", "X\n").replace("riga 30\n", "Y\n");
    expect(unifiedPatch(before, far)!.match(/^@@/gm)).toHaveLength(2);
    const near = before.replace("riga 2\n", "X\n").replace("riga 8\n", "Y\n");
    expect(unifiedPatch(before, near)!.match(/^@@/gm)).toHaveLength(1);
  });

  test("file nuovo, file svuotato e newline finale mancante", () => {
    expect(unifiedPatch("", "a\nb\n")).toBe("@@ -0,0 +1,2 @@\n+a\n+b\n");
    expect(unifiedPatch("a\n", "")).toBe("@@ -1,1 +0,0 @@\n-a\n");
    expect(unifiedPatch("a\nb", "a\nb\n")).toBe("@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+b\n");
    expect(unifiedPatch("uguale\n", "uguale\n")).toBe("");
  });

  test("inserimenti e cancellazioni in mezzo restano allineati", () => {
    const patch = unifiedPatch("a\nb\nc\nd\n", "a\nx\nb\nd\n")!;
    expect(patch).toBe("@@ -1,4 +1,4 @@\n a\n+x\n b\n-c\n d\n");
  });

  test("simulateEdit applica old_string, edits multipli e write_file", () => {
    expect(simulateEdit("edit_file", { old_string: "b", new_string: "B" }, "a\nb\nc\n")).toBe("a\nB\nc\n");
    expect(simulateEdit("edit_file", { edits: [{ old_string: "a", new_string: "A" }, { old_string: "c", new_string: "C" }] }, "a\nb\nc\n")).toBe("A\nb\nC\n");
    expect(simulateEdit("edit_file", { old_string: "x", new_string: "y" }, "x x")).toBeUndefined();
    expect(simulateEdit("edit_file", { old_string: "z", new_string: "y" }, "abc")).toBeUndefined();
    expect(simulateEdit("edit_file", { old_string: "a", new_string: "b" }, null)).toBeUndefined();
    expect(simulateEdit("write_file", { content: "nuovo" }, "vecchio")).toBe("nuovo");
    expect(simulateEdit("write_file", { content: "+", append: true }, "v")).toBe("v+");
  });

  test("fileDiff distingue add e modify e omette oldText per i file nuovi", () => {
    expect(fileDiff("/r/a.ts", null, "x\n")).toEqual({ type: "diff", path: "/r/a.ts", newText: "x\n", operation: "add", patch: { format: "git_patch", text: "@@ -0,0 +1,1 @@\n+x\n" } });
    expect(fileDiff("/r/a.ts", "x\n", "y\n")!.operation).toBe("modify");
    expect(fileDiff("/r/a.ts", "x\n", "x\n")).toBeNull();
  });

  test("snapshotFile: inesistente, binario e troppo grande", () => {
    const dir = mkdtempSync(join(tmpdir(), "talos-diff-"));
    expect(snapshotFile(join(dir, "manca.txt"))).toBeNull();
    writeFileSync(join(dir, "ok.txt"), "ciao\n");
    expect(snapshotFile(join(dir, "ok.txt"))).toBe("ciao\n");
    writeFileSync(join(dir, "bin"), Buffer.from([1, 0, 2]));
    expect(snapshotFile(join(dir, "bin"))).toBeUndefined();
    writeFileSync(join(dir, "big"), "x".repeat(FILE_DIFF_MAX_BYTES + 1));
    expect(snapshotFile(join(dir, "big"))).toBeUndefined();
    expect(snapshotFile(dir)).toBeUndefined();
  });

  test("diff troppo grandi rinunciano al patch senza bloccare", () => {
    const before = Array.from({ length: 3000 }, (_, i) => `a${i}\n`).join("");
    const after = Array.from({ length: 3000 }, (_, i) => `b${i}\n`).join("");
    const started = Date.now();
    expect(unifiedPatch(before, after)).toBeNull();
    expect(Date.now() - started).toBeLessThan(3000);
  });
});
