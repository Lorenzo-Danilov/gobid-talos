import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_USER_GUIDE } from "../src/core/user-guide.js";
import { DiveSession, type DiveStatus } from "../src/voice/dive-session.js";
import type { TranscriptHandlers } from "../src/voice/transcriber.js";
import type { MicrophoneHandlers } from "../src/voice/microphone.js";
import { decisionKeyRow, diveFusionReady, diveRows, diveStatusLabel, diveSubmitter, showDivePanel } from "../src/tui/dive-panel.js";
import { DEDICATED_SPEECH_KEY_ENV } from "../src/voice/transcriber.js";
import { DIVE_DECISION_KEY_ENV, parseUserGuide, userGuideFromEnv, userGuideSettings } from "../src/core/user-guide.js";
import type { Harness } from "../src/core/bootstrap.js";
import type { selectOption } from "../src/tui/selector.js";
import { renderCommandPanel } from "../src/tui/command-panel.js";
import type { TuiTheme } from "../src/tui/branding.js";
import type { InputControl } from "../src/tui/repl.js";
import { setLanguage, getLanguage } from "../src/tui/i18n.js";

function harness(submitResults: boolean[] = []) {
  const statuses: DiveStatus[] = [], submitted: string[] = [], pushed: number[] = [];
  let speech: TranscriptHandlers | undefined, mic: MicrophoneHandlers | undefined, micStops = 0, sttCloses = 0, rate = 0;
  const session = new DiveSession({
    guide: () => ({ ...DEFAULT_USER_GUIDE, enabled: true, microphone: "rec {rate}" }),
    env: () => ({ OPENAI_API_KEY: "k" }),
    submit: text => { submitted.push(text); return submitResults.length ? submitResults.shift()! : true; },
    status: status => statuses.push(status),
    retryMs: 5,
    transcriber: async (_speech, _env, handlers) => { speech = handlers; return { rate: 24000, push: pcm => pushed.push(pcm.length), close: () => { sttCloses += 1; } }; },
    spec: options => { rate = options.rate; return { label: `mic ${options.custom}`, command: "rec", args: [] }; },
    microphone: (_spec, handlers) => { mic = handlers; return { label: "mic", stop: () => { micStops += 1; } }; },
  });
  return { session, statuses, submitted, pushed, speech: () => speech!, mic: () => mic!, counts: () => ({ micStops, sttCloses, rate }) };
}

test("dive session streams microphone audio to the transcriber and sends finals to Talos", async () => {
  const h = harness();
  assert.equal(await h.session.start(), undefined);
  assert.equal(h.session.state, "listening");
  assert.equal(h.counts().rate, 24000);
  h.mic().audio(Buffer.alloc(480));
  assert.deepEqual(h.pushed, [480]);
  h.speech().partial("apri");
  h.speech().final("apri il browser");
  assert.deepEqual(h.submitted, ["apri il browser"]);
  assert.deepEqual(h.statuses.map(status => status.kind), ["listening", "partial", "sent"]);
  h.session.stop();
  assert.equal(h.session.state, "idle");
  assert.deepEqual(h.counts(), { micStops: 1, sttCloses: 1, rate: 24000 });
  h.speech().final("late");
  assert.deepEqual(h.submitted, ["apri il browser"]);
});

test("dive session keeps utterances in order while Talos cannot accept them and stops on errors", async () => {
  const h = harness([false, false, true, true]);
  await h.session.start();
  h.speech().final("uno");
  h.speech().final("due");
  assert.equal(h.session.queued, 2);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.deepEqual(h.submitted, ["uno", "uno", "uno", "due"]);
  assert.equal(h.session.queued, 0);
  h.mic().end("device busy");
  assert.equal(h.session.state, "idle");
  assert.deepEqual(h.statuses.at(-1), { kind: "error", message: "device busy" });
});

test("dive session reports a transcriber that cannot start", async () => {
  const statuses: DiveStatus[] = [];
  const session = new DiveSession({ guide: () => DEFAULT_USER_GUIDE, env: () => ({}), submit: () => true, status: status => statuses.push(status),
    transcriber: async () => { throw new Error("manca la chiave OPENAI_API_KEY"); } });
  assert.match((await session.start())!, /OPENAI_API_KEY/);
  assert.equal(session.state, "idle");
  assert.equal(statuses[0]?.kind, "error");
});

test("gobid-dive panel waits for open panels and labels voice states in every language", () => {
  const sent: string[] = [];
  const ctl = { panelOpen: true, waitingForUser: false, submitExternal: (text: string) => { sent.push(text); return true; } } as unknown as InputControl;
  assert.equal(diveSubmitter(ctl)("ciao"), false);
  (ctl as unknown as { panelOpen: boolean }).panelOpen = false;
  assert.equal(diveSubmitter(ctl)("ciao"), true);
  assert.deepEqual(sent, ["ciao"]);
  const original = getLanguage();
  try {
    for (const [language, word] of [["it", "ascolto"], ["en", "listening"], ["es", "escucha"], ["de", "hört"]] as const) {
      setLanguage(language);
      assert.match(diveStatusLabel({ kind: "listening", device: "mic" }).label!, new RegExp(word));
    }
    assert.equal(diveStatusLabel({ kind: "error", message: "x" }).state, "failed");
  } finally { setLanguage(original); }
});

test("gobid-dive panel lists settings like the vault and saves the chosen transcription", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-dive-panel-"));
  try {
    const harness = { env: { TALOS_CONFIG_DIR: dir, PATH: "" }, config: { userGuide: DEFAULT_USER_GUIDE } } as unknown as Harness;
    const ctl = { submitExternal: () => true, setRoomStatus: () => {}, refresh: () => {} } as unknown as InputControl;
    const titles: string[] = [];
    const answers = ["speech", "groq-whisper", "mode"];
    const choose = (async (opts: { title: string; options: readonly { value: unknown; label: string }[] }) => {
      titles.push(opts.title);
      const next = answers.shift();
      return next === undefined ? null : opts.options.find(option => option.value === next) ?? null;
    }) as unknown as typeof selectOption;
    const session = new DiveSession({ guide: () => DEFAULT_USER_GUIDE, env: () => ({}), submit: () => true, status: () => {} });
    const rows = diveRows(harness, session);
    assert.deepEqual(rows.map(row => row.value), ["listen", "talk", "mode", "speech", "key", "language", "decision", "decisionKey", "microphone", "help"]);
    assert.equal(rows[0]!.tone, "action");
    assert.equal(rows.find(row => row.value === "speech")!.tone, undefined);
    assert.equal(rows.find(row => row.value === "key")!.tone, "error");
    await showDivePanel({ harness, ctl, theme: {} as TuiTheme, signal: new AbortController().signal, terminalColumns: () => 100 }, choose);
    assert.equal(titles[0], "Gobid Dive");
    assert.equal(harness.config.userGuide?.speech.model, "whisper-large-v3-turbo");
    assert.equal(harness.config.userGuide?.enabled, true);
    const saved = JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
    assert.equal(saved["user-guide"].speech.baseUrl, "https://api.groq.com/openai/v1");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Settings lists the Voice row that opens /dive", () => {
  const repl = readFileSync("src/tui/repl.ts", "utf8");
  assert.match(repl, /key: "dive", label: tr\("Voce", "Voice"\)/);
  assert.match(repl, /case "dive": \{/);
});

test("gobid-dive panel saves and removes a key used only for transcription", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-dive-key-"));
  try {
    const env: NodeJS.ProcessEnv = { TALOS_CONFIG_DIR: dir, PATH: "" };
    const harness = { env, config: { userGuide: DEFAULT_USER_GUIDE } } as unknown as Harness;
    const prompts: { secret?: boolean }[] = [];
    const ctl = { submitExternal: () => true, setRoomStatus: () => {}, refresh: () => {},
      promptInput: async (_label: string, opts: { secret?: boolean }) => { prompts.push(opts); return " sk-voice-only "; } } as unknown as InputControl;
    const session = new DiveSession({ guide: () => DEFAULT_USER_GUIDE, env: () => ({}), submit: () => true, status: () => {} });
    assert.equal(diveRows(harness, session).find(row => row.value === "key")!.tone, "error");
    const answers = ["key", "set"];
    const choose = (async (opts: { options: readonly { value: unknown }[] }) => {
      const next = answers.shift();
      return next === undefined ? null : opts.options.find(option => option.value === next) ?? null;
    }) as unknown as typeof selectOption;
    await showDivePanel({ harness, ctl, theme: {} as TuiTheme, signal: new AbortController().signal, terminalColumns: () => 100 }, choose);
    assert.equal(prompts[0]?.secret, true);
    assert.equal(env[DEDICATED_SPEECH_KEY_ENV], "sk-voice-only");
    assert.equal(env["OPENAI_API_KEY"], undefined);
    const saved = JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
    assert.deepEqual(saved.providers["dive-transcription"], { apiKey: "sk-voice-only", baseUrl: DEFAULT_USER_GUIDE.speech.baseUrl });
    const row = diveRows(harness, session).find(item => item.value === "key")!;
    assert.equal(row.tone, undefined);
    assert.equal(diveRows(harness, session).find(item => item.value === "speech")!.tone, undefined);
    answers.push("key", "remove");
    await showDivePanel({ harness, ctl, theme: {} as TuiTheme, signal: new AbortController().signal, terminalColumns: () => 100 }, choose);
    assert.equal(env[DEDICATED_SPEECH_KEY_ENV], undefined);
    assert.equal(JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).providers, undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("gobid-dive panel saves a key used only by the decision model and Fusion becomes ready", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-dive-decision-"));
  try {
    const env: NodeJS.ProcessEnv = { TALOS_CONFIG_DIR: dir, PATH: "" };
    const harness = { env, config: { userGuide: DEFAULT_USER_GUIDE } } as unknown as Harness;
    const ctl = { submitExternal: () => true, setRoomStatus: () => {}, refresh: () => {},
      promptInput: async () => "sk-or-decision" } as unknown as InputControl;
    const session = new DiveSession({ guide: () => DEFAULT_USER_GUIDE, env: () => ({}), submit: () => true, status: () => {} });
    assert.equal(diveRows(harness, session).find(row => row.value === "decisionKey")!.tone, undefined);
    assert.equal(diveFusionReady(harness, DEFAULT_USER_GUIDE), false);
    const answers = ["decisionKey", "set"];
    const choose = (async (opts: { options: readonly { value: unknown }[] }) => {
      const next = answers.shift();
      return next === undefined ? null : opts.options.find(option => option.value === next) ?? null;
    }) as unknown as typeof selectOption;
    await showDivePanel({ harness, ctl, theme: {} as TuiTheme, signal: new AbortController().signal, terminalColumns: () => 100 }, choose);
    assert.equal(env[DIVE_DECISION_KEY_ENV], "sk-or-decision");
    assert.equal(env["OPENROUTER_API_KEY"], undefined);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).providers["dive-decision"], { apiKey: "sk-or-decision" });
    assert.notEqual(diveRows(harness, session).find(row => row.value === "decisionKey")!.detail, decisionKeyRow({ env: { PATH: "" } } as unknown as Harness, DEFAULT_USER_GUIDE).detail);
    assert.equal(diveFusionReady(harness, DEFAULT_USER_GUIDE), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("with openai/gpt-6-luna the Dive decision rows point to OpenAI", () => {
  const guide = { ...DEFAULT_USER_GUIDE, decisionModel: "openai/gpt-6-luna" };
  const ready = { env: { OPENAI_API_KEY: "sk-openai", PATH: "" }, config: { userGuide: guide } } as unknown as Harness;
  assert.match(decisionKeyRow(ready, guide).detail, /OpenAI/);
  assert.equal(diveFusionReady(ready, guide), true);
  const missing = { env: { OPENROUTER_API_KEY: "sk-or", PATH: "" }, config: { userGuide: guide } } as unknown as Harness;
  assert.notEqual(decisionKeyRow(missing, guide).detail, decisionKeyRow(ready, guide).detail);
  assert.equal(diveFusionReady(missing, guide), false);
  const dedicated = { env: { [DIVE_DECISION_KEY_ENV]: "sk-dive", PATH: "" }, config: { userGuide: guide } } as unknown as Harness;
  assert.equal(diveFusionReady(dedicated, guide), true);
});

test("the Dive panel groups its rows, explains each one in the side pane and keeps red only for what blocks listening", () => {
  const original = getLanguage();
  setLanguage("en");
  try {
    const harness = { env: { PATH: "" }, config: { userGuide: DEFAULT_USER_GUIDE } } as unknown as Harness;
    const session = new DiveSession({ guide: () => DEFAULT_USER_GUIDE, env: () => ({}), submit: () => true, status: () => {} });
    const rows = diveRows(harness, session);
    assert.deepEqual([...new Set(rows.map(row => row.group))], ["Listening", "Transcription", "Decisions", "Device", "Help"]);
    assert.deepEqual(rows.filter(row => row.tone === "error").map(row => row.value), ["key"]);
    assert.match(rows[0]!.detail, /Enter/);
    assert.ok(rows.filter(row => row.value !== "listen" && row.value !== "help").every(row => row.note && row.note !== row.detail));
    const pane = renderCommandPanel({ title: "Gobid Dive", options: rows, index: rows.findIndex(row => row.value === "key"), pageSize: 20,
      columns: 140, rows: 30, theme: {} as TuiTheme, commandList: true }).join("\n").replace(/\x1b\[[0-9;]*m/g, "");
    assert.match(pane, /TRANSCRIPTION/);
    assert.match(pane, /used only to turn speech into text/);
  } finally { setLanguage(original); }
});

test("Start listening without a transcription key opens the key editor first", async () => {
  const original = getLanguage();
  setLanguage("en");
  const dir = mkdtempSync(join(tmpdir(), "talos-dive-start-"));
  try {
    const env: NodeJS.ProcessEnv = { TALOS_CONFIG_DIR: dir, PATH: "" };
    const harness = { env, config: { userGuide: DEFAULT_USER_GUIDE } } as unknown as Harness;
    const titles: string[] = [];
    const ctl = { submitExternal: () => true, setRoomStatus: () => {}, refresh: () => {}, promptInput: async () => null } as unknown as InputControl;
    const answers = ["listen", "set"];
    const choose = (async (opts: { title: string; options: readonly { value: unknown }[] }) => {
      titles.push(opts.title);
      const next = answers.shift();
      return next === undefined ? null : opts.options.find(option => option.value === next) ?? null;
    }) as unknown as typeof selectOption;
    await showDivePanel({ harness, ctl, theme: {} as TuiTheme, signal: new AbortController().signal, terminalColumns: () => 100 }, choose);
    assert.match(titles[1]!, /Transcription key/);
    assert.equal(env[DEDICATED_SPEECH_KEY_ENV], undefined);
  } finally { setLanguage(original); rmSync(dir, { recursive: true, force: true }); }
});

test("push to talk sends audio only between two presses, with preroll, and drops phantom or foreign-script transcripts", async () => {
  const statuses: DiveStatus[] = [], submitted: string[] = [], pushed: number[] = [], calls: string[] = [];
  let speech: TranscriptHandlers | undefined, mic: MicrophoneHandlers | undefined, seenLanguage: string | undefined, manual: boolean | undefined;
  const session = new DiveSession({
    guide: () => ({ ...DEFAULT_USER_GUIDE, enabled: true, pushToTalk: true, microphone: "rec" }),
    env: () => ({ OPENAI_API_KEY: "k" }),
    language: () => "it",
    submit: text => { submitted.push(text); return true; },
    status: status => statuses.push(status),
    transcriber: async (config, _env, handlers, _signal, _deps, mode) => {
      speech = handlers; seenLanguage = config.language; manual = mode?.manual;
      return { rate: 1000, push: pcm => pushed.push(pcm.length), begin: () => calls.push("begin"), end: () => calls.push("end"), close: () => {} };
    },
    spec: () => ({ label: "mic", command: "rec", args: [] }),
    microphone: (_spec, handlers) => { mic = handlers; return { label: "mic", stop: () => {} }; },
  });
  await session.talk();
  assert.equal(manual, true);
  assert.equal(seenLanguage, "it");
  assert.equal(session.talking, true);
  assert.deepEqual(calls, ["begin"]);
  await session.talk();
  assert.deepEqual(calls, ["begin", "end"]);
  assert.equal(session.talking, false);
  for (const size of [200, 200, 200, 200]) mic!.audio(Buffer.alloc(size));
  assert.deepEqual(pushed, []);
  await session.talk();
  assert.deepEqual(pushed, [200, 200, 200]);
  mic!.audio(Buffer.alloc(50));
  assert.deepEqual(pushed, [200, 200, 200, 50]);
  await session.talk();
  speech!.final("No, no, no อาพริครม");
  speech!.final("谢谢");
  speech!.final("Grazie per la visione.");
  speech!.final("Apri Grok");
  assert.deepEqual(submitted, ["No, no, no", "Apri Grok"]);
  assert.ok(statuses.some(status => status.kind === "listening" && status.pushToTalk));
  assert.ok(statuses.some(status => status.kind === "talking"));
  assert.equal(diveStatusLabel({ kind: "talking" }).state, "running");
  session.stop();
});

test("push to talk is a saved Dive setting with a panel row", () => {
  const parsed = parseUserGuide({ enabled: true, pushToTalk: true })!;
  assert.equal(parsed.pushToTalk, true);
  assert.equal(parseUserGuide(userGuideSettings(parsed))!.pushToTalk, true);
  assert.equal(parseUserGuide({ enabled: true })!.pushToTalk, undefined);
  assert.equal(userGuideFromEnv({ TALOS_USER_GUIDE_PUSH_TO_TALK: "1" }, undefined)!.pushToTalk, true);
  const h = { config: { userGuide: parsed }, env: {} } as unknown as Harness;
  const session = new DiveSession({ guide: () => parsed, env: () => ({}), submit: () => true, status: () => {} });
  const row = diveRows(h, session).find(item => item.value === "talk")!;
  assert.match(row.detail ?? "", /Ctrl\+Space/);
});
