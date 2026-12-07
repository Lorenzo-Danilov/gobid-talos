import { terminalWidth, fitLine, wrapText } from "../src/tui/terminal-text.js";
import { NativeScrollback } from "../src/tui/native-scrollback.js";
import { cpus } from "node:os";

const sample = '  tool result: {"name":"application","status":"running","id":12345}';
function measure(name: string, iterations: number, run: () => void) {
  for (let i = 0; i < 100; i++) run();
  const results = [];
  for (let n = 0; n < 5; n++) {
    const cpu = process.cpuUsage();
    const start = performance.now();
    for (let i = 0; i < iterations; i++) run();
    const usage = process.cpuUsage(cpu);
    results.push({ wallMs: performance.now() - start, cpuMs: (usage.user + usage.system) / 1000 });
  }
  results.sort((a, b) => a.wallMs - b.wallMs);
  return { name, iterations, median: results[2] };
}
const log = Array.from({ length: 20000 }, (_, i) => ({ id: i + 1, text: sample }));
const renderer = new NativeScrollback();
const input = { lines: ["> ", "working"], cursorRow: 0, cursorCol: 3 };
renderer.render(log, input, 100, 40);
console.log(JSON.stringify({ runtime: process.version, cpu: cpus()[0]?.model, measurements: [
  measure("ascii-width-fit-wrap", 10000, () => { terminalWidth(sample); fitLine(sample, 45); wrapText(sample, 40); }),
  measure("unchanged-scrollback-20k", 2000, () => { renderer.render(log, input, 100, 40); }),
], memory: process.memoryUsage() }, null, 2));
