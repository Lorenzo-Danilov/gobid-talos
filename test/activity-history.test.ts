import { ActivityLifecycle } from "../src/tui/activity-lifecycle.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../src/core/session.js";
import { saveActivityArchive, readActivityArchive, activityArchiveLink } from "../src/tui/activity-history.js";
import { resumeReplay } from "../src/tui/session-replay.js";
import { ActivityScreen, activityRows, type ActivityGroup } from "../src/tui/activity-screen.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { renderActivityCard } from "../src/tui/activity-card.js";
const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

test("activity links persist at the correct turn while model history remains untouched", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-activity-history-"));
  const session = Session.create(root);
  session.append({ role: "user", content: [{ type: "text", text: "first goal" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "first answer" }] });
  const groups = [{ slug: "first", title: "First list", tasks: [{ id: "T1", title: "Original task", status: "completed" }] }];
  const snapshot = saveActivityArchive(session, groups)!;
  groups[0]!.tasks[0]!.title = "A different task later";
  session.append({ role: "user", content: [{ type: "text", text: "second goal" }] });
  const restored = Session.load(root, session.id);
  assert.equal(restored.history().length, 3);
  const link = activityArchiveLink(snapshot);
  const href = /\]\(([^)]+)\)/.exec(link)![1]!;
  const archived = readActivityArchive(root, href);
  assert.equal(archived.groups[0]?.tasks[0]?.title, "Original task");
  const replay = resumeReplay(restored, theme, 120);
  assert.ok(plainText(replay).indexOf("Activities") > plainText(replay).indexOf("first answer") || plainText(replay).includes("Attività"));
  assert.ok(replay.indexOf(href) < replay.indexOf("second goal"));
  assert.doesNotMatch(restored.history().map(m => JSON.stringify(m)).join(""), /talos-activities:/);
  assert.throws(() => readActivityArchive(root, "talos-activities:../evil"));
});
test("multiple lists remain separate and expand independently with stable group keys", () => {
  const groups: readonly ActivityGroup[] = [
    { slug: "one", title: "Goal one", tasks: [{ id: "T1", title: "ONE-TASK", status: "running" }] },
    { slug: "two", title: "Goal two", after: "one", tasks: [{ id: "T1", title: "TWO-TASK", status: "pending" }] },
  ];
  const summary = plainText(activityRows(groups, 70, theme).join("\n"));
  assert.match(summary, /Goal one/); assert.match(summary, /Goal two/); assert.match(summary, /0\/1/); assert.doesNotMatch(summary, /…|Fase|Phase/);
  const screen = new ActivityScreen(() => groups, () => theme, "group:one");
  let view = plainText(screen.render(100, 50).join("\n"));
  assert.ok(view.split("ONE-TASK").length > summary.split("ONE-TASK").length);
  screen.key("", { name: "end" });
  const shifted = new ActivityScreen(() => [...groups].reverse(), () => theme, "one:T1");
  view = plainText(shifted.render(100, 50).join("\n"));
  assert.match(view, /ONE-TASK/);
});
test("compact task cards have no checkbox frame and preserve narrow layout and hover", () => {
  const task = { id: "T1", title: "A task with a longer title", status: "completed" };
  for (const width of [24, 40, 100]) {
    const rows = renderActivityCard(task, width, { key: "one:T1", index: 0 });
    assert.ok(rows.length <= 3);
    assert.ok(rows.every(row => terminalWidth(row) <= width));
    assert.doesNotMatch(plainText(rows.join("\n")), /╭|╰|☐|☑/);
    assert.match(plainText(rows.join("\n")), /✓/);
  }
  assert.match(renderActivityCard(task, 40, { key: "one:T1", index: 0, hovered: true }).join(""), /48;2;255;255;255/);
});

test("activity sidebar survives turn completion and hides exactly when the next turn begins", () => {
  const state = new ActivityLifecycle();
  const old = [{ slug: "old", title: "Old goal", tasks: [{ id: "T1", title: "Old task", status: "completed" }] }];
  const active = [{ slug: "new", title: "New goal", tasks: [{ id: "T1", title: "New task", status: "running" }] }];
  state.begin(old); state.observe(old);
  assert.equal(state.visible, false, "unchanged old plans never reappear just because a new question was sent");
  state.observe(active); assert.equal(state.visible, true);
  assert.equal(state.finish(active), true);
  state.observe(old); assert.equal(state.visible, true, "idle updates do not dismiss or reactivate plans");
  state.begin(active); assert.equal(state.visible, false, "the next user turn clears the previous sidebar immediately");
  assert.equal(state.finish(active), false, "an unrelated turn does not archive the old plan again");
});
