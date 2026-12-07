import { Worker } from "node:worker_threads";
export function evalRegex(pattern: unknown, flags: string, text: string, count = false): Promise<number> {
  if (typeof pattern !== "string" || pattern.length > 1000 || /[^gimsuy]/.test(flags) || text.length > 2 * 1024 * 1024) return Promise.reject(new Error("Regex eval o input oltre i limiti"));
  return new Promise((resolve, reject) => {
    const worker = new Worker(`const { parentPort, workerData: d } = require('node:worker_threads'); try { const r = new RegExp(d.pattern, d.flags); parentPort.postMessage({ value: d.count ? Array.from(d.text.matchAll(new RegExp(r.source, [...new Set(r.flags + 'g')].join('')))).length : Number(r.test(d.text)) }); } catch(e) { parentPort.postMessage({ error: e.message }); }`, { eval: true, workerData: { pattern, flags, text, count }, resourceLimits: { maxOldGenerationSizeMb: 32 } });
    let settled = false;
    const finish = (error?: Error, value?: number) => { if (settled) return; settled = true; clearTimeout(timer); void worker.terminate(); error ? reject(error) : resolve(value!); };
    const timer = setTimeout(() => finish(new Error("Timeout regex eval")), 1000);
    worker.once("message", (message: { error?: string; value?: number }) => finish(message.error ? new Error(message.error) : undefined, message.value));
    worker.once("error", finish); worker.once("exit", code => { if (!settled) finish(new Error("Worker regex terminato: " + code)); });
  });
}
