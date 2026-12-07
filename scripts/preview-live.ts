import type { AgentEvent } from "../src/core/types.js";
import { makeSink } from "../src/tui/repl.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { ReviewStore } from "../src/tui/review-store.js";

export function previewLive(theme: TuiTheme, width: number): string[] {
  const lines: string[] = [];
  const folds: Array<{ start: number; end: number; summary: string }> = [];
  const review = new ReviewStore();
  review.begin("Verifica leggibilità durante l'esecuzione");
  const ctl = {
    review,
    write: (text: string) => lines.push(...text.replace(/\n+$/, "").split("\n")),
    logLength: () => lines.length,
    setLogLine: (index: number, text: string) => { lines[index] = text; },
    getLogLine: (index: number) => lines[index],
    fold: (start: number, end: number, summary: string) => {
      folds.push({ start, end, summary }); return folds.length - 1;
    },
    updateFold: (id: number, end: number, summary: string) => { folds[id] = { ...folds[id]!, end, summary }; },
    updateFoldSummary: (id: number, summary: string) => { folds[id] = { ...folds[id]!, summary }; },
    closeFold: (id: number, summary: string) => { folds[id] = { ...folds[id]!, end: lines.length, summary }; },
    setStatus: () => {}, setTokens: () => {}, setRoomStatus: () => {},
  } as unknown as Parameters<typeof makeSink>[4];
  const sink = makeSink(theme, () => width, process.cwd(), {}, ctl);
  const send = (event: AgentEvent) => { review.record(event); sink(event); };
  const operation = (id: string, command: string, output: string, isError = false) => {
    send({ type: "tool_call", call: { type: "tool_call", id, name: "bash",
      input: { command } } });
    send({ type: "tool_result", result: { type: "tool_result", callId: id, output, isError } });
  };
  send({ type: "text", delta: "Controllo il layout della chat e la gestione dei comandi." });
  for (const [id, name, input] of [
    ["plan", "gobidgroup_plan", { title: "Aggiornare la chat", tasks: ["Leggere il layout", "Verificare il risultato"] }],
    ["note", "gobidgroup_note", { task: "T01", text: "Mantieni i comandi visibili e le attività interne compatte." }],
    ["status", "gobidgroup_status", {}],
  ] as const) {
    send({ type: "tool_call", call: { type: "tool_call", id, name, input } });
    send({ type: "tool_result", result: { type: "tool_result", callId: id, output: "Aggiornamento registrato", isError: false } });
  }
  operation("read", "Get-Content src/tui/repl.ts -Encoding UTF8 | Select-Object -First 100\nrg -n 'tool_call|tool_result' src/tui",
    ["import { makeTheme } from './branding.js';", "import { BottomInput } from './bottom-input.js';", ...Array.from({ length: 100 }, (_, i) => `export const esempio${i} = ${i};`)].join("\n"));
  operation("script", "@'\nimport fs from 'node:fs';\nconst rows = fs.readFileSync('package.json', 'utf8');\nconsole.log(JSON.parse(rows).name);\n'@ | node --input-type=module", "gobidgroup-talos");
  operation("error", "bun test test/layout.test.ts", "Errore: fixture non trovata\n  test/layout.test.ts:42\n  Atteso: file di esempio\n  Ricevuto: undefined", true);
  send({ type: "user_message", text: "Mantieni i dati esistenti.", at: Date.now() });
  operation("check", "bun test test/live-output-layout.test.ts", "18 pass\n0 fail\nControlli completati");
  send({ type: "text", delta: "L'errore resta visibile. Ctrl+R apre i risultati completi." });
  send({ type: "done" });
  return lines.flatMap((line, index) => {
    const fold = folds.find(row => index >= row.start && index < row.end);
    return fold ? index === fold.start ? [fold.summary] : [] : [line];
  });
}
