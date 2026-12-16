import { test } from "node:test";
import assert from "node:assert/strict";
import { AgentSessions } from "../src/tui/agent-sessions.js";
import { AgentSessionsScreen } from "../src/tui/agent-sessions-screen.js";
import { makeTheme, renderUserMessage } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { PromptViewport } from "../src/tui/prompt-viewport.js";
import { plainText } from "../src/tui/terminal-text.js";
import type { TalosUiConfig } from "../src/core/config.js";

test("a parallel chat keeps the current prompt pinned on top like the main chat while the answer scrolls", () => {
  const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
  const store = new AgentSessions();
  store.openChat("chat:a", "Analisi RAM");
  const answer = Array.from({ length: 60 }, (_, index) => `  riga di risposta ${index}`);
  store.conversations.configure((buffer, width) => (event => {
    if (event.type !== "turn_start") return;
    buffer.write(renderUserMessage("metti che puo leggere le memorie", theme, width));
    buffer.write(answer.join("\n") + "\n");
  }));
  store.record({ type: "turn_start", turn: 1 }, Date.now(), "chat:a");
  const view = new AgentSessionsScreen(store);
  assert.ok(view.open("chat:a"));
  const rows = view.conversation(100, 12).map(row => plainText(row));
  const all = store.conversations.lines("chat:a", 100)!;
  const main = new PromptViewport().view(all.map((text, id) => ({ id, text })), 12, 0).entries.map(entry => plainText(entry?.text ?? ""));
  assert.match(rows[0]!, /› metti che puo leggere le memorie/);
  assert.deepEqual(rows, main);
  assert.equal(rows.at(-1), "  riga di risposta 59");
});
