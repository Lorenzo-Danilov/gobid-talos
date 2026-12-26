import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { notificationPlatform, notificationSpawn } from "../src/notifications/platform.js";
import { POPUP_SOURCE_HASH, POPUP_THEMES, WINDOWS_NOTIFICATION_SCRIPT, popupTheme } from "../src/notifications/windows-popup.js";
import { WINDOWS_POPUP_SOURCE } from "../src/notifications/windows-popup-source.js";
import { WSL_POWERSHELL_LAUNCHER } from "../src/tools/computer-wsl.js";
import { readNotificationSettings, saveNotificationSettings } from "../src/notifications/settings.js";
import { DesktopNotifier, NOTIFICATION_BURST, desktopNotificationsExtension, noticeText, type NotificationSpawner } from "../src/notifications/desktop.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { notificationModal, runNotificationCommand } from "../src/tui/notification-command.js";
import { plainText } from "../src/tui/terminal-text.js";
import { setLanguage } from "../src/tui/i18n.js";

const notice = { title: "Talos ha finito", body: "Fatto 'tutto' \"bene\" <ok> & $(rm -rf ~)", subtitle: "Talos · progetto", sound: true };

function configEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return { TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "talos-notify-")), PATH: "", ...extra };
}

function decodeWindowsArgs(args: readonly string[]): string {
  const encoded = args[args.indexOf("-EncodedCommand") + 1]!;
  return Buffer.from(encoded, "base64").toString("utf16le");
}

function recordingSpawner(): { spawner: NotificationSpawner; calls: { command: string; args: readonly string[]; input?: string }[] } {
  const calls: { command: string; args: readonly string[]; input?: string }[] = [];
  return { calls, spawner: (command, args, input) => { calls.push({ command, args, ...(input !== undefined ? { input } : {}) }); return { on: () => undefined, unref: () => undefined }; } };
}

test("riconosce Windows, macOS, Linux e WSL", () => {
  assert.equal(notificationPlatform({ platform: "win32", env: {} }), "windows");
  assert.equal(notificationPlatform({ platform: "darwin", env: {} }), "macos");
  assert.equal(notificationPlatform({ platform: "linux", env: {} }), "linux");
  assert.equal(notificationPlatform({ platform: "linux", env: { WSL_DISTRO_NAME: "Ubuntu" } }), "wsl");
  assert.equal(notificationPlatform({ platform: "aix", env: {} }), "unsupported");
});

test("su WSL usa powershell.exe di Windows: riquadro Talos via stdin, testo fuori dalla riga di comando", () => {
  const spec = notificationSpawn({ ...notice, folder: "progetto", theme: "gobidgroup-acqua" }, { platform: "linux", env: { WSL_DISTRO_NAME: "Ubuntu" },
    windowsPowerShell: () => "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe", hasCommand: () => true });
  assert.equal(spec?.backend, "windows-popup");
  assert.equal(spec?.command, "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe");
  assert.ok(spec!.args.includes("-STA"));
  assert.equal(decodeWindowsArgs(spec!.args), WSL_POWERSHELL_LAUNCHER);
  assert.ok(!spec!.args.join(" ").includes(notice.body), "il testo non deve finire nella riga di comando");
  const { script, input } = JSON.parse(spec!.input!) as { script: string; input: string };
  assert.equal(script, WINDOWS_NOTIFICATION_SCRIPT);
  const payload = JSON.parse(input);
  assert.equal(payload.title, notice.title);
  assert.equal(payload.body, notice.body);
  assert.equal(payload.folder, "progetto");
  assert.equal(payload.style, "talos");
  assert.equal(payload.theme.theme, POPUP_THEMES["gobidgroup-acqua"]);
  assert.equal(payload.source, WINDOWS_POPUP_SOURCE);
  assert.equal(payload.hash, POPUP_SOURCE_HASH);
  assert.match(script, /TalosNotifica\.Riquadro/);
  assert.match(script, /ToastNotificationManager/);
  assert.match(script, /NotifyIcon/);
  assert.doesNotMatch(WINDOWS_POPUP_SOURCE, /\/\/|\/\*/);
});

test("temi del riquadro: auto segue Windows, tema sconosciuto usa lo scuro", () => {
  assert.equal(popupTheme(undefined).theme, "auto");
  assert.equal(popupTheme("auto").theme, "auto");
  assert.equal(popupTheme("gobidgroup-rose").theme, POPUP_THEMES["gobidgroup-rose"]);
  assert.equal(popupTheme("sconosciuto").theme, POPUP_THEMES["gobidgroup-dark"]);
});

test("su WSL senza interop ripiega su notify-send, altrimenti nessun backend", () => {
  const env = { WSL_DISTRO_NAME: "Ubuntu" };
  assert.equal(notificationSpawn(notice, { platform: "linux", env, windowsPowerShell: () => undefined, hasCommand: () => true })?.backend, "linux-notify-send");
  assert.equal(notificationSpawn(notice, { platform: "linux", env, windowsPowerShell: () => undefined, hasCommand: () => false }), undefined);
});

test("su Windows nativo usa PowerShell di sistema", () => {
  const spec = notificationSpawn({ ...notice, sound: false, style: "system" }, { platform: "win32", env: { SystemRoot: "C:\\Windows" } });
  assert.equal(spec?.backend, "windows-toast");
  assert.match(spec!.command, /WindowsPowerShell.v1\.0.powershell\.exe$/);
  assert.equal(JSON.parse(JSON.parse(spec!.input!).input).style, "system");
  assert.match(WINDOWS_NOTIFICATION_SCRIPT, /SecurityElement\]::Escape/);
});

test("su macOS passa titolo e testo come argomenti di osascript, non dentro lo script", () => {
  const spec = notificationSpawn(notice, { platform: "darwin", env: {} });
  assert.equal(spec?.command, "osascript");
  assert.deepEqual(spec!.args.slice(-4), [notice.title, notice.body, notice.subtitle, "1"]);
  const script = spec!.args.filter((_, index, all) => all[index - 1] === "-e").join("\n");
  assert.ok(!script.includes(notice.body));
});

test("su Linux usa notify-send con separatore prima del testo", () => {
  const spec = notificationSpawn({ ...notice, sound: false }, { platform: "linux", env: {}, hasCommand: command => command === "notify-send" });
  assert.equal(spec?.command, "notify-send");
  assert.deepEqual(spec!.args.slice(-3), ["--", notice.title, `${notice.body}\n${notice.subtitle}`]);
  assert.ok(!spec!.args.some(arg => arg.includes("sound-name")));
  assert.equal(notificationSpawn(notice, { platform: "linux", env: {}, hasCommand: () => false }), undefined);
});

test("impostazioni: accese di default, salvate in config.json e forzabili da TALOS_NOTIFICATIONS", () => {
  const env = configEnv();
  assert.deepEqual(readNotificationSettings(env), { enabled: true, sound: true, style: "talos", forcedByEnv: false, method: "auto", methodForced: false });
  assert.ok(saveNotificationSettings(env, { enabled: false }));
  assert.equal(readNotificationSettings(env).enabled, false);
  assert.ok(saveNotificationSettings(env, { enabled: true }));
  assert.ok(saveNotificationSettings(env, { sound: false }));
  assert.ok(saveNotificationSettings(env, { style: "system" }));
  assert.deepEqual(JSON.parse(readFileSync(join(env["TALOS_CONFIG_DIR"]!, "config.json"), "utf8")).notifications, { enabled: true, sound: false, style: "system" });
  assert.deepEqual(readNotificationSettings(env), { enabled: true, sound: false, style: "system", forcedByEnv: false, method: "auto", methodForced: false });
  assert.equal(readNotificationSettings({ ...env, TALOS_NOTIFICATIONS: "off" }).enabled, false);
  assert.equal(readNotificationSettings({ ...env, TALOS_NOTIFICATIONS: "off" }).forcedByEnv, true);
});

test("il notifier rispetta l'impostazione, il suono e il limite di frequenza", () => {
  const env = configEnv(), { spawner, calls } = recordingSpawner();
  let now = 1_000;
  const notifier = new DesktopNotifier({ env, spawner, now: () => now, probe: { platform: "darwin" } });
  saveNotificationSettings(env, { enabled: false });
  assert.deepEqual(notifier.send({ title: "a", body: "b" }), { sent: false, reason: "disabled" });
  assert.equal(notifier.send({ title: "a", body: "b" }, { force: true }).sent, true);
  saveNotificationSettings(env, { enabled: true, sound: false });
  for (let index = 1; index < NOTIFICATION_BURST; index++) assert.equal(notifier.send({ title: "a", body: "b" }).sent, true);
  assert.deepEqual(notifier.send({ title: "a", body: "b" }), { sent: false, reason: "throttled" });
  now += 10_001;
  assert.equal(notifier.send({ title: "a", body: "b" }).sent, true);
  assert.equal(calls.length, NOTIFICATION_BURST + 1);
  assert.equal(calls.at(-1)!.args.at(-1), "0");
  const unsupported = new DesktopNotifier({ env, spawner, probe: { platform: "linux", hasCommand: () => false } });
  assert.deepEqual(unsupported.send({ title: "a", body: "b" }), { sent: false, reason: "unsupported" });
});

test("noticeText pulisce markdown, sequenze di controllo e taglia i testi lunghi", () => {
  assert.equal(noticeText("**Fatto**:\n`npm test` passa"), "Fatto : npm test passa");
  assert.equal(noticeText("\u001b[31mrosso\u001b[0m"), "rosso");
  assert.equal(noticeText("x".repeat(500)).length, 180);
  assert.equal(noticeText(undefined), "");
});

test("l'estensione avvisa all'avvio di una chat, a fine turno, sui permessi e sulle domande, non per i compagni di team", async () => {
  const env = configEnv(), { spawner, calls } = recordingSpawner();
  saveNotificationSettings(env, { enabled: true });
  let permMode = "normal", clock = 0;
  const notifier = new DesktopNotifier({ env, spawner, now: () => (clock += 5_000), probe: { platform: "darwin" } });
  const host = new ExtensionHost(new ToolRegistry(), "/tmp/progetto");
  await host.setBundle("talos-desktop-notifications", desktopNotificationsExtension({ notifier, cwd: () => "/tmp/progetto", permMode: () => permMode,
    labels: { finished: () => "Finito", finishedBody: () => "Turno completato", permission: () => "Permesso", question: () => "Domanda",
      started: () => "Nuova chat", startedBody: folder => `Avviata in ${folder}` } }));
  await host.emit("session_start", { reason: "startup" });
  await host.emit("session_start", { reason: "new" });
  await host.emit("session_start", { reason: "resume" });
  const shown = () => calls.map(call => call.args.slice(-4, -1));
  await host.emit("lifecycle", { event: "Stop", data: { session_id: "s", last_assistant_message: "**Tutto** pronto" } });
  await host.emit("lifecycle", { event: "Stop", data: { session_id: "s", last_assistant_message: "" } });
  await host.emit("lifecycle", { event: "Stop", data: { session_id: "s", teammate_name: "worker", last_assistant_message: "ignorato" } });
  await host.emit("lifecycle", { event: "PermissionRequest", data: { action: "bash", detail: "npm test" } });
  permMode = "bypassPermissions";
  await host.emit("lifecycle", { event: "PermissionRequest", data: { action: "bash", detail: "ignorato" } });
  await host.emit("tool_call", { toolName: "ask_user", input: { question: "Quale piattaforma?" } });
  await host.emit("tool_call", { toolName: "read_file", input: { path: "a" } });
  assert.deepEqual(shown(), [
    ["Nuova chat", "Avviata in progetto", "Talos · progetto"],
    ["Nuova chat", "Avviata in progetto", "Talos · progetto"],
    ["Finito", "Tutto pronto", "Talos · progetto"],
    ["Finito", "Turno completato", "Talos · progetto"],
    ["Permesso", "bash: npm test", "Talos · progetto"],
    ["Domanda", "Quale piattaforma?", "Talos · progetto"],
  ]);
});

test("/notification on, off, sound, test, status e uso errato", () => {
  setLanguage("it");
  const env = configEnv(), { spawner, calls } = recordingSpawner(), messages: { text: string; error: boolean }[] = [];
  const host = { env, notifier: new DesktopNotifier({ env, spawner, probe: { platform: "linux", env: { WSL_DISTRO_NAME: "Ubuntu" }, windowsPowerShell: () => "/mnt/c/ps.exe" } }),
    notify: (text: string, error = false) => { messages.push({ text, error }); } };
  runNotificationCommand("on", host);
  assert.equal(readNotificationSettings(env).enabled, true);
  assert.equal(calls.length, 1);
  assert.match(messages.at(-1)!.text, /Notifiche desktop attive · suono attivo · riquadro Talos · WSL → Windows/);
  assert.equal(calls[0]!.args.includes("-STA"), true);
  assert.match(calls[0]!.input!, /TalosNotifica/);
  runNotificationCommand("style system", host);
  assert.equal(readNotificationSettings(env).style, "system");
  assert.match(messages.at(-1)!.text, /notifica di sistema/);
  runNotificationCommand("sound off", host);
  assert.equal(readNotificationSettings(env).sound, false);
  assert.match(messages.at(-1)!.text, /senza suono/);
  runNotificationCommand("off", host);
  assert.equal(readNotificationSettings(env).enabled, false);
  runNotificationCommand("test", host);
  assert.equal(calls.length, 2);
  assert.match(messages.at(-1)!.text, /Notifica di prova inviata · WSL → Windows/);
  runNotificationCommand("", host);
  assert.match(messages.at(-1)!.text, /Notifiche desktop spente.*\/notification on/);
  runNotificationCommand("forse", host);
  assert.equal(messages.at(-1)!.error, true);
  const missing = { ...host, notifier: new DesktopNotifier({ env, spawner, probe: { platform: "linux", env: {}, hasCommand: () => false } }) };
  runNotificationCommand("on", missing);
  assert.equal(messages.at(-1)!.error, true);
  assert.match(messages.at(-1)!.text, /notify-send/);
});

test("la finestra di /notification cambia le impostazioni da tastiera e mouse e resta aperta", () => {
  setLanguage("it");
  const env = configEnv(), { spawner, calls } = recordingSpawner(), messages: string[] = [];
  let closed = 0;
  const host = { env, notifier: new DesktopNotifier({ env, spawner, probe: { platform: "darwin" } }), notify: (text: string) => { messages.push(text); } };
  saveNotificationSettings(env, { enabled: false });
  const screen = notificationModal(host, () => { closed++; });
  const text = () => screen.render(90, 40).map(row => plainText(row));
  assert.ok(text().some(line => line.includes("✓ Spente")));
  screen.key("", { name: "up" } as never);
  assert.equal(screen.key("", { name: "return" } as never), undefined);
  assert.equal(readNotificationSettings(env).enabled, true);
  assert.ok(text().some(line => line.includes("✓ Accese")));
  const rows = text(), muted = rows.findIndex(line => line.includes("Muto"));
  screen.pointer(rows[muted]!.indexOf("Muto") + 1, muted + 1, true);
  assert.equal(readNotificationSettings(env).sound, false);
  assert.equal(closed, 0);
  assert.equal(screen.key("t", { name: "t" } as never), "close");
  assert.equal(calls.length, 2);
  assert.match(messages.at(-1)!, /Notifica di prova inviata/);
  assert.equal(screen.key("", { name: "escape" } as never), "close");
});
