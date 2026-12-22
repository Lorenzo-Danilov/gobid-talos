import { test } from "node:test";
import assert from "node:assert/strict";
import { attachmentColor } from "../src/tui/attachment-color.js";
import { createAttachmentHighlighter } from "../src/tui/attachment-highlight.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme, renderUserMessage } from "../src/tui/branding.js";
import { buildConfig } from "../src/core/config.js";
import { BUILTIN_THEMES, GOBIDGROUP_LIME, tokenAnsi } from "../src/tui/theme.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { PromptQueue } from "../src/tui/prompt-queue.js";
import { queuePreview } from "../src/tui/queue-screen.js";

const config = buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: "1" } });

test("attachment highlighting: native and bracketed references keep their exact text", () => {
  const input = "vedi img #1 e txt #2, [Image #3] e [Text #4]; no img senza numero o atxt #8";
  const painted: string[] = [];
  const output = createAttachmentHighlighter(input, text => { painted.push(text); return `\x1b[36m${text}\x1b[0m`; })(input);
  assert.equal(plainText(output), input);
  assert.deepEqual(painted, ["img #1", "txt #2", "[Image #3]", "[Text #4]"]);
  assert.equal(createAttachmentHighlighter(input, undefined)(input), input);
});

test("chat attachments: wrapping, chat background and surrounding text survive inline color", () => {
  const source = "vedi img #1 e poi txt #2\nconfronta [Image #123456789] e [Text #123456789] dopo";
  for (const spec of BUILTIN_THEMES) for (const width of [16, 32, 64, 100]) {
    const theme = makeTheme(config.ui, spec);
    const colored = renderUserMessage(source, theme, width);
    const plain = renderUserMessage(source, { ...theme, attachmentRef: undefined }, width);
    assert.equal(plainText(colored), plainText(plain));
    assert.ok(colored.includes(tokenAnsi(spec, "attachmentRef")));
    assert.ok(colored.split("\n").every(line => terminalWidth(line) < width));
    if (width === 100) assert.ok(colored.includes(attachmentColor("img #1", spec.mode) + "img #1\x1b[0m"
      + theme.composerText!("probe").split("probe")[0] + " e poi "));
  }
});

test("composer attachments: color changes neither cursor positions, wrapped rows nor the submitted input", async () => {
  const theme = makeTheme(config.ui, GOBIDGROUP_LIME);
  const text = "Prima img #1 poi [Image #123456789] e txt #2, fine";
  const sent: string[] = [];
  for (const width of [24, 48, 80]) {
    const make = (color: boolean) => {
      const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
        composerStyle: theme.composerText ?? theme.chatText, attachmentStyle: color ? theme.attachmentRef : undefined,
        onSubmit: async line => { sent.push(line); }, onQuit: () => {} });
      const probe = input as unknown as { active: boolean; buffer: string; cursor: number; cols(): number; render(): void;
        feed(text: string): void; layout(): { lines: string[]; cursorRow: number; cursorCol: number } };
      probe.active = true; probe.buffer = text; probe.cols = () => width; probe.render = () => {};
      return probe;
    };
    const colored = make(true), plain = make(false);
    for (let cursor = 0; cursor <= text.length; cursor++) {
      colored.cursor = plain.cursor = cursor;
      const actual = colored.layout(), expected = plain.layout();
      assert.equal(actual.cursorRow, expected.cursorRow);
      assert.equal(actual.cursorCol, expected.cursorCol);
      assert.deepEqual(actual.lines.map(plainText), expected.lines.map(plainText));
      assert.equal(colored.buffer, text);
    }
    colored.feed("\r");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(sent.at(-1), text);
  }
});

test("pending preview: indented text follows the actual delivery mode, with no terminal controls", () => {
  const queue = new PromptQueue();
  queue.add("prima dopo la risposta");
  const during = queue.add("seconda durante\ncon img #1\x1b[2J", "during-turn");
  const lines = queuePreview(queue, 100);
  assert.match(plainText(lines[0]!), /•  Messaggi in coda · 2$/);
  assert.match(plainText(lines[1]!), /^ │  1  seconda durante con img #1 +al prossimo passo$/);
  assert.equal(plainText(lines.at(-1)!), " └  Shift+← modifica ultimo · Tab / Alt+Q gestisci", "shortcuts align with the queued text");
  queue.paused = true;
  assert.match(queuePreview(queue, 100, undefined, true).join(" "), /pausa.*Invio riprende/);
  assert.equal(plainText(queuePreview(queue, 100, undefined, true).at(-1)!), " └  Invio riprende · Shift+← modifica ultimo · Tab / Alt+Q gestisci");
  queue.sendNow(during.id);
  assert.match(plainText(queuePreview(queue, 100)[1]!), /appena possibile$/);
  assert.doesNotMatch(queuePreview(queue, 100)[0]!, /pausa/);
  for (const width of [16, 24, 48, 80, 120]) {
    const rows = queuePreview(queue, width);
    assert.ok(rows.length >= 4);
    assert.ok(rows.every(row => terminalWidth(row) < width));
  }
});


test("image references have distinct stable colors, including fragments wrapped across lines", () => {
  assert.notEqual(attachmentColor("[Image #1]"), attachmentColor("[Image #2]"));
  assert.equal(attachmentColor("[Image #1]"), attachmentColor("img #1"));
  assert.equal(attachmentColor("txt #1"), undefined);
  const source = "[Image #123456789]";
  const highlight = createAttachmentHighlighter(source, (text, reference) => `${attachmentColor(reference!)}${text}\x1b[0m`);
  for (let offset = 0; offset < source.length; offset += 4) {
    assert.ok(highlight(source.slice(offset, offset + 4), offset).startsWith(attachmentColor(source)!));
  }
});
