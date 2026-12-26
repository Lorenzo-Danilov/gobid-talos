import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DesktopNotifier } from "../src/notifications/desktop.js";
import { readNotificationSettings } from "../src/notifications/settings.js";
import { detectTerminalProtocol, terminalNotification } from "../src/notifications/terminal.js";
import { runNotificationCommand } from "../src/tui/notification-command.js";

const env = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "talos-term-")), PATH: "", TALOS_NOTIFICATIONS: "1", ...extra });
const notice = { title: "Finito", body: "Tutto a posto", sound: true };

test("riconosce il protocollo dal terminale", () => {
  assert.equal(detectTerminalProtocol({ TERM: "xterm-kitty" }), "osc99");
  assert.equal(detectTerminalProtocol({ TERM_PROGRAM: "ghostty" }), "osc777");
  assert.equal(detectTerminalProtocol({ TERM_PROGRAM: "WezTerm" }), "osc777");
  assert.equal(detectTerminalProtocol({ TERM: "foot-extra" }), "osc777");
  assert.equal(detectTerminalProtocol({ LC_TERMINAL: "iTerm2" }), "osc9");
  assert.equal(detectTerminalProtocol({ TERM_PROGRAM: "vscode", TERM: "xterm-256color" }), undefined);
  assert.equal(detectTerminalProtocol({ TERM_PROGRAM: "ghostty", STY: "1.pts" }), undefined);
  assert.equal(detectTerminalProtocol({ TERM_PROGRAM: "tmux", TERM: "tmux-256color", TMUX: "/tmp/x" }), undefined);
});

test("compone le tre sequenze senza caratteri di controllo dal testo", () => {
  assert.equal(terminalNotification("osc777", notice, "a", {}), "\x1b]777;notify;Finito;Tutto a posto\x1b\\");
  assert.equal(terminalNotification("osc9", notice, "a", {}), "\x1b]9;Finito: Tutto a posto\x1b\\");
  assert.ok(terminalNotification("osc9", { ...notice, title: "4;1;50", body: "" }, "a", {}).startsWith("\x1b]9;Talos: 4;"));
  const kitty = terminalNotification("osc99", { ...notice, sound: false }, "t-1", {});
  assert.match(kitty, /^\x1b\]99;i=t-1:[^;]*:d=0:p=title;RmluaXRv\x1b\\\x1b\]99;i=t-1:[^;]*:d=1:p=body;[A-Za-z0-9+/=]+\x1b\\$/);
  assert.ok(kitty.includes("s=" + Buffer.from("silent").toString("base64")));
  const hostile = { title: "a;b\x07\x1b]52;c;eA==\x07", body: "x\x1b\\\x9c\ny\x00z", sound: true };
  for (const protocol of ["osc777", "osc9"] as const) {
    const inner = terminalNotification(protocol, hostile, "a", {}).slice(2, -2);
    assert.doesNotMatch(inner, /[\x00-\x1f\x7f-\x9f]/);
    assert.ok(!inner.includes("]52"));
  }
  assert.equal(terminalNotification("osc777", hostile, "a", {}).split(";").length, 4);
});

test("dentro tmux la sequenza passa con gli ESC raddoppiati", () => {
  assert.equal(terminalNotification("osc9", notice, "a", { TMUX: "/tmp/x" }), "\x1bPtmux;\x1b\x1b]9;Finito: Tutto a posto\x1b\x1b\\\x1b\\");
});

test("in automatico usa il terminale via SSH e il desktop in locale", () => {
  const sent: string[] = [], spawned: string[] = [];
  const make = (extra: NodeJS.ProcessEnv, hasCommand = true) => new DesktopNotifier({ env: env({ TERM_PROGRAM: "ghostty", ...extra }), terminal: text => { sent.push(text); },
    probe: { platform: "linux", env: {}, hasCommand: () => hasCommand }, spawner: command => { spawned.push(command); return { on: () => undefined, unref: () => undefined }; } });
  assert.deepEqual(make({ SSH_CONNECTION: "1" }).send(notice), { sent: true, backend: "osc777" });
  assert.equal(sent.length, 1); assert.equal(spawned.length, 0);
  assert.equal(make({}).backend(), "linux-notify-send");
  make({}).send(notice); assert.equal(spawned.length, 1);
  assert.equal(make({}, false).backend(), "osc777");
  assert.equal(make({ TALOS_NOTIFICATION_METHOD: "osc9" }).backend(), "osc9");
  assert.equal(make({ SSH_TTY: "x", TALOS_NOTIFICATION_METHOD: "desktop" }).backend(), "linux-notify-send");
});

test("/notification method salva la scelta e la variabile vince", () => {
  const values = env(), messages: string[] = [];
  const host = { env: values, notifier: new DesktopNotifier({ env: values, terminal: () => {} }), notify: (text: string) => { messages.push(text); } };
  runNotificationCommand("method osc99", host);
  assert.equal(readNotificationSettings(values).method, "osc99");
  assert.match(messages[0]!, /OSC 99/);
  runNotificationCommand("method boh", host);
  assert.equal(readNotificationSettings(values).method, "osc99");
  assert.equal(readNotificationSettings({ ...values, TALOS_NOTIFICATION_METHOD: "osc9" }).method, "osc9");
});
