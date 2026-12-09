import { BottomInput } from "../src/tui/bottom-input.js";
import { makeSink } from "../src/tui/repl.js";
import { ReviewStore } from "../src/tui/review-store.js";
import type { AgentEvent } from "../src/core/types.js";
import type { TuiTheme } from "../src/tui/branding.js";

const groups = Number(process.argv[2] ?? "150");
const renders = Number(process.argv[3] ?? "60");
const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

function session() {
  const review = new ReviewStore(); review.begin("bench");
  const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {} });
  const p = input as unknown as { active: boolean; alternateScreen: boolean; cols(): number; rows(): number; render(): void;
    paint(rows: readonly string[], width: number, height: number): void; paintedRows: readonly string[] };
  p.active = true; p.alternateScreen = true; p.cols = () => 120; p.rows = () => 40;
  p.paint = rows => { p.paintedRows = rows; };
  if (process.env.BENCH_COALESCE !== "0") (input as unknown as { renderCoalescer?: { enabled: boolean } }).renderCoalescer && ((input as unknown as { renderCoalescer: { enabled: boolean } }).renderCoalescer.enabled = true);
  const sink = makeSink(theme, () => p.cols(), process.cwd(), {}, input);
  const send = (event: AgentEvent) => { review.record(event); sink(event); };
  return { input, p, send };
}

const page = "x".repeat(4000);
function feed(send: (event: AgentEvent) => void, index: number): void {
  const url = `https://example${index}.org/docs/page-${index}`;
  const prompt = `Pagina: ${url}\n\n<pagina>\n${page}\n</pagina>\n\nRichiesta: domanda ${index}`;
  const calls: AgentEvent[] = [
    { type: "tool_call", call: { type: "tool_call", id: `f${index}`, name: "web_fetch", input: { url, prompt: "domanda" } } },
    { type: "tool_call", call: { type: "tool_call", id: `m${index}a`, name: "model_complete", input: { prompt, model: "haiku" } } },
    { type: "tool_call", call: { type: "tool_call", id: `m${index}b`, name: "model_complete", input: { prompt, model: "haiku" } } },
    { type: "tool_call", call: { type: "tool_call", id: `b${index}`, name: "bash", input: { command: `echo ${index}` } } },
  ];
  for (const event of calls) send(event);
  const answer = JSON.stringify({ isAnswered: true, text: "riga\n".repeat(40), model: "claude-code/claude-haiku-5-5", usage: { input_tokens: 1000, output_tokens: 80 } });
  send({ type: "tool_result", result: { type: "tool_result", callId: `m${index}a`, output: answer } });
  send({ type: "tool_result", result: { type: "tool_result", callId: `m${index}b`, output: answer } });
  send({ type: "tool_result", result: { type: "tool_result", callId: `f${index}`, output: "risposta\n".repeat(20) } });
  send({ type: "tool_result", result: { type: "tool_result", callId: `b${index}`, output: "ok" } });
  send({ type: "text", delta: `Testo intermedio ${index}\n` } as AgentEvent);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.floor(sorted.length / 2)]!.toFixed(3));
}

const feedSamples: number[] = [], renderSamples: number[] = [], firstRender: number[] = [];
for (let round = 0; round < 5; round++) {
  const s = session();
  const start = performance.now();
  for (let index = 0; index < groups; index++) feed(s.send, index);
  s.input.setStatus(null);
  feedSamples.push(performance.now() - start);
  const first = performance.now();
  (s.p as unknown as { render(force?: boolean): void }).render(true);
  firstRender.push(performance.now() - first);
  const times: number[] = [];
  for (let i = 0; i < renders; i++) {
    const t = performance.now();
    (s.input as unknown as { touchLog(): void }).touchLog?.();
    (s.p as unknown as { render(force?: boolean): void }).render(true);
    times.push(performance.now() - t);
  }
  renderSamples.push(median(times));
  s.p.active = false;
}
console.log(JSON.stringify({ groups, events: groups * 9, feedMs: median(feedSamples), firstRenderMs: median(firstRender),
  rerenderMs: median(renderSamples), heapMb: Math.round(process.memoryUsage().heapUsed / 1e6) }));
process.exit(0);
