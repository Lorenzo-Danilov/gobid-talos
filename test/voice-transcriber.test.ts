import { test } from "node:test";
import assert from "node:assert/strict";
import { SPEECH_PRESETS } from "../src/core/user-guide.js";
import { cleanTranscript, openChunkedTranscriber, openRealtimeTranscriber, DEDICATED_SPEECH_KEY_ENV, DEDICATED_SPEECH_URL_ENV, dedicatedSpeechKey, openTranscriber, realtimeEvents, realtimeUrl, speechApiKey, SpeechSegmenter, transcribeSegment, wavFile, type RealtimeSocket } from "../src/voice/transcriber.js";

const realtime = SPEECH_PRESETS[0]!.speech;
const groq = SPEECH_PRESETS.find(preset => preset.id === "groq-whisper")!.speech;

function tone(ms: number, amplitude: number, rate = 16000): Buffer {
  const samples = Math.round(rate * ms / 1000), out = Buffer.alloc(samples * 2);
  for (let index = 0; index < samples; index++) out.writeInt16LE(Math.round(Math.sin(index / 5) * amplitude), index * 2);
  return out;
}

test("realtime events stream partial text and emit the completed utterance", () => {
  const seen: string[] = [];
  const receive = realtimeEvents({ partial: text => seen.push(`p:${text}`), final: text => seen.push(`f:${text}`), error: text => seen.push(`e:${text}`) });
  receive(JSON.stringify({ type: "conversation.item.input_audio_transcription.delta", item_id: "a", delta: "apri " }));
  receive(JSON.stringify({ type: "conversation.item.input_audio_transcription.delta", item_id: "a", delta: "chrome" }));
  receive(JSON.stringify({ type: "conversation.item.input_audio_transcription.completed", item_id: "a", transcript: " apri Chrome " }));
  receive(JSON.stringify({ type: "error", error: { message: "bad key" } }));
  receive("not json");
  assert.deepEqual(seen, ["p:apri ", "p:apri chrome", "f:apri Chrome", "e:bad key"]);
  assert.equal(realtimeUrl("https://api.openai.com/v1"), "wss://api.openai.com/v1/realtime?intent=transcription");
});

test("openTranscriber connects the realtime socket with auth, session update and base64 audio", async () => {
  const sent: string[] = [];
  let connected: { url: string; headers: Readonly<Record<string, string>> } | undefined;
  const socket = (): RealtimeSocket => ({
    connect: async (url, headers) => { connected = { url, headers }; },
    send: text => { sent.push(text); },
    close: () => { sent.push("closed"); },
  });
  const handlers = { partial: () => {}, final: () => {}, error: () => {} };
  await assert.rejects(openTranscriber(realtime, {}, handlers, new AbortController().signal, { socket }), /OPENAI_API_KEY/);
  const transcriber = await openTranscriber({ ...realtime, language: "it" }, { OPENAI_API_KEY: "test-key" }, handlers, new AbortController().signal, { socket });
  assert.equal(transcriber.rate, 24000);
  assert.equal(connected?.headers["Authorization"], "Bearer test-key");
  assert.equal(connected?.headers["OpenAI-Beta"], undefined);
  const update = JSON.parse(sent[0]!);
  assert.equal(update.type, "session.update");
  assert.equal(update.session.type, "transcription");
  assert.deepEqual(update.session.audio.input, { format: { type: "audio/pcm", rate: 24000 },
    transcription: { model: "gpt-live-transcribe", languages: ["it"] }, turn_detection: null });
  transcriber.push(tone(400, 30, 24000));
  assert.equal(sent.length, 1);
  transcriber.push(tone(600, 8000, 24000));
  const appended = sent.slice(1).map(text => JSON.parse(text));
  assert.ok(appended.length > 20 && appended.every(event => event.type === "input_audio_buffer.append"));
  transcriber.push(tone(800, 30, 24000));
  const types = sent.slice(1).map(text => JSON.parse(text).type);
  assert.equal(types.filter(type => type === "input_audio_buffer.commit").length, 1);
  assert.equal(types.at(-1), "input_audio_buffer.commit");
  const count = sent.length;
  transcriber.push(tone(400, 30, 24000));
  assert.equal(sent.length, count);
  transcriber.push(tone(60, 8000, 24000));
  transcriber.push(tone(800, 30, 24000));
  assert.equal(JSON.parse(sent.at(-1)!).type, "input_audio_buffer.clear");
  transcriber.close();
  transcriber.push(tone(600, 8000, 24000));
  assert.equal(sent.at(-1), "closed");
  const legacy = await openTranscriber({ ...realtime, model: "gpt-realtime-whisper", language: "it" }, { OPENAI_API_KEY: "k" }, handlers, new AbortController().signal, { socket });
  legacy.close();
  assert.deepEqual(JSON.parse(sent.filter(text => text.includes("session.update")).at(-1)!).session.audio.input.transcription, { model: "gpt-realtime-whisper", language: "it" });
});

test("segmenter cuts an utterance after the silence and ignores short clicks", () => {
  const segmenter = new SpeechSegmenter({ rate: 16000, silenceMs: 300 });
  assert.deepEqual(segmenter.push(tone(500, 30)), []);
  assert.deepEqual(segmenter.push(tone(40, 8000)), []);
  assert.deepEqual(segmenter.push(tone(400, 30)), []);
  assert.equal(segmenter.speaking, false);
  assert.deepEqual(segmenter.push(tone(600, 8000)), []);
  assert.equal(segmenter.speaking, true);
  const [segment] = segmenter.push(tone(400, 30));
  assert.ok(segment && segment.length >= tone(600, 8000).length);
  assert.equal(segmenter.speaking, false);
});

test("OpenAI presets use gpt-live-transcribe for streaming and gpt-transcribe for sentences", () => {
  assert.equal(realtime.model, "gpt-live-transcribe");
  assert.equal(SPEECH_PRESETS.find(preset => preset.id === "openai-transcribe")!.speech.model, "gpt-transcribe");
});

test("chunked transcription posts a WAV to the OpenAI-compatible endpoint in order", async () => {
  const wav = wavFile(Buffer.alloc(320), 16000);
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(24), 16000);
  const requests: { url: string; form: FormData; auth: string | undefined }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    requests.push({ url, form: init.body as FormData, auth: (init.headers as Record<string, string>)["Authorization"] });
    return new Response(JSON.stringify({ text: ` frase ${requests.length} ` }), { status: 200 });
  }) as unknown as typeof fetch;
  assert.equal(await transcribeSegment(groq, "k", Buffer.alloc(320), 16000, new AbortController().signal, fetchImpl), "frase 1");
  assert.equal(requests[0]!.url, "https://api.groq.com/openai/v1/audio/transcriptions");
  assert.equal(requests[0]!.form.get("model"), "whisper-large-v3-turbo");
  assert.equal(requests[0]!.auth, "Bearer k");
  const finals: string[] = [];
  const transcriber = await openTranscriber(groq, { GROQ_API_KEY: "k" }, { partial: () => {}, final: text => finals.push(text), error: text => finals.push(`e:${text}`) },
    new AbortController().signal, { fetchImpl });
  assert.equal(transcriber.rate, 16000);
  for (const chunk of [tone(300, 30), tone(800, 8000), tone(900, 30), tone(800, 8000), tone(900, 30)]) transcriber.push(chunk);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(finals, ["frase 2", "frase 3"]);
  const failing = (async () => new Response("nope", { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(transcribeSegment(groq, "k", Buffer.alloc(2), 16000, new AbortController().signal, failing), /HTTP 401/);
});

test("a dedicated transcription key wins over the shared one, only for its own endpoint", () => {
  const env = { OPENAI_API_KEY: "shared", [DEDICATED_SPEECH_KEY_ENV]: "voice-only", [DEDICATED_SPEECH_URL_ENV]: `${realtime.baseUrl}/` };
  assert.equal(speechApiKey(realtime, env), "voice-only");
  assert.equal(dedicatedSpeechKey(groq, env), undefined);
  assert.equal(speechApiKey(groq, { ...env, GROQ_API_KEY: "groq" }), "groq");
  assert.equal(speechApiKey(groq, env), undefined);
  assert.equal(speechApiKey(realtime, { [DEDICATED_SPEECH_KEY_ENV]: "voice-only" }), "voice-only");
  assert.equal(speechApiKey(realtime, { OPENAI_API_KEY: "shared" }), "shared");
});

test("manual transcribers commit only what was said between begin and end", async () => {
  const sent: Record<string, unknown>[] = [];
  const handlers = { partial: () => {}, final: () => {}, error: () => {} };
  const socket = () => ({ connect: async () => {}, send: (text: string) => sent.push(JSON.parse(text)), close: () => {} });
  const live = await openRealtimeTranscriber(SPEECH_PRESETS[0]!.speech, "k", handlers, new AbortController().signal, { socket }, { manual: true });
  live.push(Buffer.alloc(48000));
  assert.equal(sent.filter(event => event["type"] === "input_audio_buffer.append").length, 0);
  live.begin!(); live.push(Buffer.alloc(48000)); live.end!();
  assert.deepEqual(sent.slice(-2).map(event => event["type"]), ["input_audio_buffer.append", "input_audio_buffer.commit"]);
  live.begin!(); live.push(Buffer.alloc(100)); live.end!();
  assert.equal(sent.at(-1)!["type"], "input_audio_buffer.clear");
  let posts = 0;
  const fetchImpl = (async () => { posts++; return new Response(JSON.stringify({ text: "ciao" })); }) as unknown as typeof fetch;
  const finals: string[] = [];
  const chunked = openChunkedTranscriber(SPEECH_PRESETS[1]!.speech, "k", { ...handlers, final: text => finals.push(text) }, new AbortController().signal, { fetchImpl }, { manual: true });
  chunked.push(Buffer.alloc(32000));
  chunked.begin!(); chunked.push(Buffer.alloc(32000)); chunked.end!();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(posts, 1);
  assert.deepEqual(finals, ["ciao"]);
});

test("transcripts keep the expected script and drop known phantom phrases", () => {
  assert.equal(cleanTranscript("Hello البطارية", "it"), "");
  assert.equal(cleanTranscript("어 어려운 거", "it"), "");
  assert.equal(cleanTranscript("Thank you.", "en"), "");
  assert.equal(cleanTranscript("ਏkro", "it"), "");
  assert.equal(cleanTranscript("Hello ਏ world", "en"), "Hello world");
  assert.equal(cleanTranscript("Apri Chrome", "it"), "Apri Chrome");
  assert.equal(cleanTranscript("Città più già", "it"), "Città più già");
  assert.equal(cleanTranscript("Apri Chrome, poi Claude .", "it"), "Apri Chrome, poi Claude.");
  assert.equal(cleanTranscript("你好世界", "zh"), "你好世界");
  assert.equal(cleanTranscript("你好", undefined), "你好");
});
