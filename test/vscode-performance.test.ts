import { describe, expect, test } from "bun:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { EventBatcher } = require("../editors/vscode/src/event-batcher.js");
const { renderMarkdown, stableBoundary } = require("../editors/vscode/media/markdown.js");

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

describe("EventBatcher", () => {
  test("fonde i delta di testo dello stesso turno in un solo messaggio per frame", async () => {
    const posted: Array<Record<string, unknown>> = [];
    const batcher = new EventBatcher((message: Record<string, unknown>) => posted.push(message), 0);
    for (let i = 0; i < 100; i += 1) batcher.push("t1", { type: "text", delta: "ab" });
    batcher.push("t1", { type: "tool_call", call: { id: "c" } });
    batcher.push("t1", { type: "text", delta: "z" });
    expect(posted).toHaveLength(0);
    await tick();
    expect(posted).toHaveLength(1);
    const items = posted[0]!.items as Array<{ event: { type: string; delta?: string } }>;
    expect(items.map((item) => item.event.type)).toEqual(["text", "tool_call", "text"]);
    expect(items[0]!.event.delta).toHaveLength(200);
  });

  test("un evento singolo resta un messaggio event e flush rispetta l'ordine", () => {
    const posted: Array<Record<string, unknown>> = [];
    const batcher = new EventBatcher((message: Record<string, unknown>) => posted.push(message), 1000);
    batcher.push("t1", { type: "done" });
    batcher.flush();
    expect(posted).toEqual([{ type: "event", id: "t1", event: { type: "done" } }]);
    batcher.flush();
    expect(posted).toHaveLength(1);
    batcher.push("t1", { type: "text", delta: "x" });
    batcher.dispose();
  });
});

describe("riga di lavoro della webview", () => {
  const source = () => require("node:fs").readFileSync(require.resolve("../editors/vscode/media/chat.js"), "utf8") as string;
  const css = () => require("node:fs").readFileSync(require.resolve("../editors/vscode/media/chat.css"), "utf8") as string;

  test("niente forma animata ne' puntino blu accanto agli strumenti", () => {
    for (const removed of ["think-dot", "live-dot"]) {
      expect(source()).not.toContain(removed);
      expect(css()).not.toContain(removed);
    }
  });

  test("la riga non viene riattaccata a ogni aggiornamento e il testo cambia solo se diverso", () => {
    const code = source();
    expect(code.match(/appendChild\(thinkingRow\)/g)?.length).toBe(1);
    expect(code).toContain("turn.container.lastChild === thinkingRow");
    expect(code).toContain("if (node && node.textContent !== text) node.textContent = text;");
    expect(code).toContain("const ACTIVITY_TICK_MS = 1000;");
    const progress = code.slice(code.indexOf("function applyProgress"), code.indexOf("function advisorLine"));
    expect(progress).not.toContain("renderActivity()");
  });
});

describe("menu della webview", () => {
  test("si aprono per menu e non per posizione nella lista", () => {
    const source = require("node:fs").readFileSync(require.resolve("../editors/vscode/media/chat.js"), "utf8") as string;
    expect(source).not.toMatch(/menus\[\d+\]/);
    for (const menu of ["historyMenu", "modelMenu", "permMenu"]) expect(source).toContain(`openMenu(menuEntry(${menu}))`);
  });
});

describe("stableBoundary", () => {
  test("congela solo dopo una riga vuota fuori dai blocchi di codice", () => {
    const text = "uno\n\ndue\n\n```\na\n\nb\n```\n\ntre";
    const boundary = stableBoundary(text, 0);
    expect(text.slice(boundary)).toBe("tre");
    expect(stableBoundary("```\na\n\nb", 0)).toBe(0);
    expect(stableBoundary("- a\n\n  segue", 0)).toBe(0);
    expect(stableBoundary("fine\n\n", 0)).toBe(0);
  });

  test("il render incrementale produce lo stesso HTML del render completo", () => {
    let full = "";
    for (let i = 0; i < 20; i += 1) full += i % 4 === 3 ? "```ts\nconst a = 1;\n\nconst b = 2;\n```\n\n" : `Paragrafo **${i}** con \`x\`.\n\n| a | b |\n| - | - |\n| ${i} | y |\n\n- uno\n- due\n\n`;
    full += "coda finale";
    let frozen = 0;
    let html = "";
    for (let end = 7; end <= full.length + 7; end += 7) {
      const text = full.slice(0, Math.min(end, full.length));
      const boundary = stableBoundary(text, frozen);
      if (boundary > frozen) {
        html += renderMarkdown(text.slice(frozen, boundary));
        frozen = boundary;
      }
    }
    html += renderMarkdown(full.slice(frozen));
    const normalize = (value: string) => value.replace(/>\s+</g, "><").trim();
    expect(normalize(html)).toBe(normalize(renderMarkdown(full)));
  });
});
