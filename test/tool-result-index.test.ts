import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyToolResultDemotion,
  isDemoted,
  planToolResultDemotion,
  toolIndexPolicy,
  DEFAULT_TOOL_INDEX,
} from "../src/core/tool-result-index.js";
import { ToolOutputStore } from "../src/core/tool-result-store.js";
import type { Message } from "../src/core/types.js";
import { estimateTokens } from "../src/core/token-estimate.js";

function history(sizes: readonly number[], options?: { errorAt?: number }): Message[] {
  const out: Message[] = [{ role: "user", content: [{ type: "text", text: "vai" }] }];
  sizes.forEach((tokens, index) => {
    const id = `c${index}`;
    out.push({
      role: "assistant",
      content: [{ type: "tool_call", id, name: "read_file", input: { path: `src/f${index}.ts` } }],
    });
    out.push({
      role: "tool",
      content: [{
        type: "tool_result",
        callId: id,
        output: `riga uno del file ${index}\n${"x".repeat(Math.max(0, tokens * 4 - 24))}`,
        isError: options?.errorAt === index,
      }],
    });
  });
  return out;
}

const allArchived = (callId: string): string => `tr${callId.replace("c", "")}`;

test("indice: dopo una retrocessione il prefisso resta stabile fino alla prossima soglia", () => {
  const project = (messages: Message[]) => applyToolResultDemotion(messages,
    planToolResultDemotion({ messages, policy: DEFAULT_TOOL_INDEX, archivedId: allArchived }));
  const first = project(history(new Array(9).fill(5000)));
  assert.ok(JSON.stringify(first).includes("risultato archiviato"));
  for (const count of [10, 11, 12, 13]) {
    const next = project(history(new Array(count).fill(5000)));
    assert.deepEqual(next.slice(0, first.length), first,
      "aggiungere un risultato non deve riscrivere il prefisso gia' inviato");
  }
  const nextBatch = project(history(new Array(14).fill(5000)));
  assert.ok(nextBatch.flatMap(m => m.content).filter(p => p.type === "tool_result" && isDemoted(p.output)).length > 5);
});

test("indice: sotto la soglia non si tocca niente", () => {
  const messages = history([2000, 2000, 2000]);
  const plan = planToolResultDemotion({
    messages,
    policy: DEFAULT_TOOL_INDEX,
    archivedId: allArchived,
  });
  assert.equal(plan.refs.length, 0);
  assert.ok(plan.verbatimTokens > 5900);
  assert.equal(applyToolResultDemotion(messages, plan), messages, "stessa lista, nessuna copia inutile");
});

test("indice: sopra la soglia retrocede i piu vecchi e si ferma al tetto", () => {
  const messages = history(new Array(10).fill(5000));
  const plan = planToolResultDemotion({
    messages,
    policy: DEFAULT_TOOL_INDEX,
    archivedId: allArchived,
  });
  assert.ok(plan.refs.length > 0, "sopra soglia si interviene");
  const kept = plan.verbatimTokens - plan.freedTokens;
  assert.equal(plan.refs.length, 5);
  assert.equal(kept, 5 * 5000 - 5, "il batch successivo accumula token senza riscrivere i precedenti");
  assert.ok(kept <= plan.verbatimTokens / 2, `da ${plan.verbatimTokens} a ${kept} token verbatim`);
  const demotedIds = new Set(plan.refs.map((ref) => ref.callId));
  for (const recent of ["c9", "c8", "c7", "c6"]) {
    assert.equal(demotedIds.has(recent), false, `${recent} e' lavoro recente`);
  }
  assert.equal(demotedIds.has("c0"), true, "il piu' vecchio esce per primo");
});

test("indice: senza archivio non si retrocede nulla (mai perdere contenuto)", () => {
  const messages = history(new Array(10).fill(5000));
  const plan = planToolResultDemotion({
    messages,
    policy: DEFAULT_TOOL_INDEX,
    archivedId: () => null,
  });
  assert.equal(plan.refs.length, 0);
});

test("indice: errori e risultati piccoli restano verbatim", () => {
  const messages = history([5000, 5000, 5000, 5000, 5000, 5000, 20, 5000], { errorAt: 0 });
  const plan = planToolResultDemotion({
    messages,
    policy: DEFAULT_TOOL_INDEX,
    archivedId: allArchived,
  });
  const ids = new Set(plan.refs.map((ref) => ref.callId));
  assert.equal(ids.has("c0"), false, "un errore serve al recupero e costa poco");
  assert.equal(ids.has("c6"), false, "sotto la soglia minima il riferimento costa quanto il testo");
});

test("indice: il riferimento dice cosa era, quanto pesava e come si recupera", () => {
  const messages = history(new Array(10).fill(5000));
  const withImage: Message[] = messages.map((message) => (
    message.content[0]?.type === "tool_result" && message.content[0].callId === "c0"
      ? {
        ...message,
        content: [{
          ...message.content[0],
          media: [{ type: "image" as const, data: "AAAA", mime: "image/png" }],
        }],
      }
      : message
  ));
  const plan = planToolResultDemotion({
    messages: withImage,
    policy: DEFAULT_TOOL_INDEX,
    archivedId: allArchived,
  });
  const projected = applyToolResultDemotion(withImage, plan);
  const first = projected
    .flatMap((message) => message.content)
    .find((part) => part.type === "tool_result" && part.callId === "c0");
  assert.ok(first && first.type === "tool_result");
  const text = (first as { output: string }).output;
  assert.match(text, /risultato archiviato/);
  assert.match(text, /read_file/);
  assert.match(text, /riga uno del file 0/, "le prime righe restano come promemoria");
  assert.match(text, /output_page id="tr0" page=1/, "la sintassi esatta, o il modello la inventa");
  assert.match(text, /1 immagine non piu' allegate|1 immagine/);
  assert.equal("media" in (first as object), false, "l'immagine vecchia non viaggia piu'");
  const original = withImage
    .flatMap((message) => message.content)
    .find((part) => part.type === "tool_result" && part.callId === "c0");
  assert.equal(isDemoted((original as { output: string }).output), false);
  const before = estimateTokens(JSON.stringify(withImage));
  const after = estimateTokens(JSON.stringify(projected));
  assert.ok(after < before * 0.55, `da ${before} a ${after} token`);
});

test("indice: applicare due volte non ri-retrocede (il marcatore e riconosciuto)", () => {
  const messages = history(new Array(10).fill(5000));
  const first = planToolResultDemotion({ messages, policy: DEFAULT_TOOL_INDEX, archivedId: allArchived });
  const once = applyToolResultDemotion(messages, first);
  const second = planToolResultDemotion({ messages: once, policy: DEFAULT_TOOL_INDEX, archivedId: allArchived });
  assert.equal(second.refs.length, 0, "cio' che e' gia' riferimento non si conta piu'");
});

test("policy: il tetto non puo superare la soglia, altrimenti sarebbe un no-op", () => {
  const policy = toolIndexPolicy({
    TALOS_TOOL_INDEX_TRIGGER: "10000",
    TALOS_TOOL_INDEX_KEEP: "50000",
  } as NodeJS.ProcessEnv);
  assert.equal(policy.triggerTokens, 10000);
  assert.ok(policy.keepTokens < policy.triggerTokens);
  assert.equal(toolIndexPolicy({ TALOS_TOOL_INDEX: "off" } as NodeJS.ProcessEnv).enabled, false);
});

test("archivio: idempotente per callId, persistente e leggibile per id", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-trstore-"));
  const store = ToolOutputStore.open(dir, "s-1");
  const first = store.put("call-abc", "read_file", "contenuto integrale");
  const again = store.put("call-abc", "read_file", "altro");
  assert.ok(first);
  assert.equal(again?.id, first?.id, "lo stesso callId non genera un secondo id");
  assert.equal(store.text(first!.id), "contenuto integrale");
  assert.equal(store.byCallId("call-abc")?.id, first?.id);
  assert.equal(store.text("tr999"), null);
  assert.equal(store.text("pg1"), null, "gli id di paginazione non appartengono a questo archivio");

  const reopened = ToolOutputStore.open(dir, "s-1");
  assert.equal(reopened.text(first!.id), "contenuto integrale");
  assert.equal(reopened.entry(first!.id)?.name, "read_file");
  assert.equal(ToolOutputStore.open(dir, "s-2").text(first!.id), null);
  assert.ok(readdirSync(join(dir, "s-1", "tool-outputs")).includes("index.json"));
});


test("runTurn: archivia gli output e retrocede quando la massa supera la soglia", async () => {
  const { runTurn } = await import("../src/core/agent.js");
  const { buildConfig } = await import("../src/core/config.js");
  const { Session } = await import("../src/core/session.js");
  const { ToolRegistry } = await import("../src/tools/registry.js");
  type Ev = import("../src/core/types.js").AgentEvent;
  type CompleteInput = import("../src/core/types.js").CompleteInput;

  const env = {
    HOME: mkdtempSync(join(tmpdir(), "talos-tri-home-")),
    TALOS_NO_GLOBAL_CONFIG: "1",
    TALOS_CTX_LEARN: "0",
    TALOS_ROOM_COMPACT: "never",
    TALOS_TOOL_INDEX_TRIGGER: "2000",
    TALOS_TOOL_INDEX_KEEP: "600",
    TALOS_TOOL_INDEX_KEEP_RECENT: "1",
  } as NodeJS.ProcessEnv;
  const cwd = mkdtempSync(join(tmpdir(), "talos-tri-"));
  const config = buildConfig({ cwd, env });
  const session = Session.create(config.sessionDir, "tri");

  const sent: CompleteInput[] = [];
  let calls = 0;
  const provider = {
    id: "fake",
    models: [],
    async complete(input: CompleteInput) {
      sent.push(input);
      calls += 1;
      if (calls <= 3) {
        return {
          text: "",
          toolCalls: [{ type: "tool_call" as const, id: `c${calls}`, name: "big_read", input: { n: calls } }],
          stopReason: "tool_use" as const,
        };
      }
      return { text: "fatto", toolCalls: [], stopReason: "end" as const };
    },
  };
  const tools = new ToolRegistry();
  tools.register({
    name: "big_read",
    description: "produce un output voluminoso",
    inputSchema: { type: "object" },
    handler: async () => `prima riga del blocco\n${"y".repeat(8_000)}`,
  });

  const events: Ev[] = [];
  await runTurn(
    { provider, tools, session, config, env, confirm: async () => true },
    "leggi tre file grossi",
    (event) => events.push(event),
    new AbortController().signal,
  );

  const store = ToolOutputStore.open(config.sessionDir, session.id);
  assert.ok(store.byCallId("c1"), "il primo output e' archiviato");
  assert.match(String(store.text(store.byCallId("c1")!.id)), /prima riga del blocco/);

  const last = sent[sent.length - 1];
  const outputs = last!.messages
    .flatMap((message) => message.content)
    .filter((part) => part.type === "tool_result")
    .map((part) => (part as { output: string }).output);
  assert.ok(outputs.some((output) => isDemoted(output)), "il piu' vecchio e' un riferimento");
  assert.ok(outputs.some((output) => /y{100}/.test(output)), "il piu' recente resta verbatim");
  assert.ok(outputs.some((output) => /output_page id="tr\d+"/.test(output)));

  const stored = session.history()
    .flatMap((message) => message.content)
    .filter((part) => part.type === "tool_result")
    .map((part) => (part as { output: string }).output);
  assert.equal(stored.some((output) => isDemoted(output)), false);

  const ledgers = events.filter((event) => event.type === "context_window");
  const withDemotion = ledgers
    .map((event) => (event as Extract<Ev, { type: "context_window" }>).ledger)
    .filter((ledger) => ledger.demoted);
  assert.ok(withDemotion.length > 0, "il pannello deve poterlo dire");
  assert.ok(withDemotion[0]!.demoted!.freedTokens > 1_000);
});


function screenshotHistory(count: number, kb: number): Message[] {
  const out: Message[] = [{ role: "user", content: [{ type: "text", text: "apri spotify" }] }];
  for (let index = 0; index < count; index += 1) {
    const id = `s${index}`;
    out.push({
      role: "assistant",
      content: [{ type: "tool_call", id, name: "computer_snapshot", input: { include_image: true } }],
    });
    out.push({
      role: "tool",
      content: [{
        type: "tool_result",
        callId: id,
        output: "Schermata acquisita",
        isError: false,
        media: [{ type: "image", data: "A".repeat(kb * 1024), mime: "image/png" }],
      }],
    });
  }
  return out;
}

test("immagini: restano le piu recenti, le vecchie lasciano la finestra a scatti", async () => {
  const { planMediaEviction, applyMediaEviction, DEFAULT_MEDIA_BUDGET } =
    await import("../src/core/tool-result-index.js");
  const messages = screenshotHistory(18, 680);
  const plan = planMediaEviction({ messages, policy: DEFAULT_MEDIA_BUDGET });
  assert.equal(plan.totalImages, 18);
  assert.equal(plan.images, 15, "dopo l'ultimo sgombero ne restano due, piu' quella arrivata dopo");
  assert.ok(plan.bytes > 9 * 1024 * 1024, `liberati ${Math.round(plan.bytes / 1048576)} MB`);

  const projected = applyMediaEviction(messages, plan);
  const carriers = projected
    .flatMap((message) => message.content)
    .filter((part) => part.type === "tool_result" && (part as { media?: unknown[] }).media?.length);
  assert.equal(carriers.length, 3, "solo gli ultimi risultati portano ancora un'immagine");
  const stripped = projected
    .flatMap((message) => message.content)
    .find((part) => part.type === "tool_result" && part.callId === "s0") as { output: string };
  assert.match(stripped.output, /Schermata acquisita/, "il testo del risultato resta");
  assert.match(stripped.output, /non piu' allegata/);
  assert.match(stripped.output, /Riacquisisci/, "il modello deve sapere come rivederla");

  const before = JSON.stringify(messages).length;
  const after = JSON.stringify(projected).length;
  assert.ok(after < before / 5, `da ${Math.round(before / 1048576)} MB a ${Math.round(after / 1048576)} MB`);
});

test("immagini: sotto il budget non si tocca niente, e lo switch spegne tutto", async () => {
  const { planMediaEviction, applyMediaEviction, mediaBudgetPolicy, DEFAULT_MEDIA_BUDGET } =
    await import("../src/core/tool-result-index.js");
  const small = screenshotHistory(2, 10);
  const plan = planMediaEviction({ messages: small, policy: DEFAULT_MEDIA_BUDGET });
  assert.equal(plan.images, 0);
  assert.equal(applyMediaEviction(small, plan), small);

  const off = mediaBudgetPolicy({ TALOS_MEDIA_BUDGET: "off" } as NodeJS.ProcessEnv);
  assert.equal(planMediaEviction({ messages: screenshotHistory(18, 10), policy: off }).images, 0);
  assert.equal(mediaBudgetPolicy({ TALOS_MEDIA_KEEP: "5" } as NodeJS.ProcessEnv).keepImages, 5);
});

test("immagini: una nuova schermata non riscrive la cronologia gia' inviata", async () => {
  const { planMediaEviction, applyMediaEviction, DEFAULT_MEDIA_BUDGET } =
    await import("../src/core/tool-result-index.js");
  const project = (count: number) => {
    const messages = screenshotHistory(count, 1);
    return applyMediaEviction(messages, planMediaEviction({ messages, policy: DEFAULT_MEDIA_BUDGET })).map(m => JSON.stringify(m));
  };
  let rewrites = 0;
  for (let count = 2; count <= 40; count++) {
    const before = project(count - 1);
    const after = project(count);
    if (before.some((message, index) => message !== after[index])) rewrites += 1;
  }
  assert.equal(rewrites, 7, "uno sgombero ogni cinque schermate, non uno per schermata");
  assert.deepEqual(project(23), project(23));
  const kept = (count: number) => project(count).filter(m => m.includes('"media"')).length;
  for (let count = 1; count <= 40; count++) assert.ok(kept(count) <= 6, `${count} schermate: ${kept(count)} allegate`);
});

test("immagini: le allegate dall'utente non si toccano", async () => {
  const { planMediaEviction } = await import("../src/core/tool-result-index.js");
  const messages: Message[] = [
    ...screenshotHistory(6, 100),
    { role: "user", content: [{ type: "image", data: "B".repeat(100 * 1024), mime: "image/png" }] },
  ];
  const plan = planMediaEviction({ messages, policy: { enabled: true, keepImages: 1 } });
  assert.equal(plan.totalImages, 6);
  assert.equal(plan.images, 5);
});

test("sessione: una sola copia dei byte, non tre", async () => {
  const { slimMessageForSession } = await import("../src/core/tool-result-index.js");
  const png = "Z".repeat(680 * 1024);
  const message: Message = {
    role: "tool",
    content: [{
      type: "tool_result",
      callId: "c1",
      output: "{\"ok\":true}",
      isError: false,
      media: [{ type: "image", data: png, mime: "image/png" }],
      content: [
        { type: "text", text: "{\"ok\":true}" },
        { type: "image", data: png, mimeType: "image/png" },
      ],
      structuredContent: { ok: true, snapshotId: "s1" },
      _meta: { "gobidgroup/computer-use": { image: { type: "image", mimeType: "image/png", data: png } } },
    }],
  };
  const before = JSON.stringify(message).length;
  const slim = slimMessageForSession(message);
  const after = JSON.stringify(slim).length;
  const part = slim.content[0] as {
    media?: readonly { data: string }[];
    content?: readonly { type: string }[];
    _meta?: Record<string, unknown>;
    structuredContent?: unknown;
    output: string;
  };
  assert.equal(part.media?.[0]?.data.length, png.length);
  assert.equal(part.content?.some((block) => block.type === "image"), false);
  assert.equal(part.content?.some((block) => block.type === "text"), true);
  assert.ok(part.structuredContent, "i metadati leggeri restano");
  assert.match(JSON.stringify(part._meta), /blob rimosso dalla cronologia/);
  assert.ok(after < before / 2.5, `da ${Math.round(before / 1024)} KB a ${Math.round(after / 1024)} KB`);

  const light: Message = {
    role: "tool",
    content: [{ type: "tool_result", callId: "c2", output: "ok", isError: false }],
  };
  assert.equal(slimMessageForSession(light), light);
  const userText: Message = { role: "user", content: [{ type: "text", text: "ciao" }] };
  assert.equal(slimMessageForSession(userText), userText);
});
