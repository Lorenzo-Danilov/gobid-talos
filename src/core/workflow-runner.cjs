const vm = require('node:vm');
const readline = require('node:readline');
const lines = readline.createInterface({ input: process.stdin });
let sequence = 0; const waiting = new Map();
const send = value => process.stdout.write(JSON.stringify(value) + '\n');
const request = (type, data) => new Promise((resolve, reject) => { const id = ++sequence; waiting.set(id, { resolve, reject }); send({ id, type, data }); });
lines.on('line', async line => {
  try {
    const value = JSON.parse(line);
    if (value.type !== 'start') { const pending = waiting.get(value.id); waiting.delete(value.id); if (pending) value.error ? pending.reject(new Error(value.error)) : pending.resolve(value.result); return; }
    const context = vm.createContext({ __request: request, __args: value.args }, { codeGeneration: { strings: false, wasm: false } });
    vm.runInContext(`
      const bridge = __request; delete globalThis.__request;
      const args = __args; delete globalThis.__args;
      Math.random = () => { throw new Error('Pass randomness through args'); };
      const RealDate = Date;
      Date = class extends RealDate { constructor(...a) { if (!a.length) throw new Error('Pass timestamps through args'); super(...a); } static now() { throw new Error('Pass timestamps through args'); } };
      const agent = (prompt, options = {}) => bridge('agent', { prompt, options });
      const phase = title => bridge('phase', { title });
      const log = message => bridge('log', { message });
      async function parallel(tasks) { if (!Array.isArray(tasks) || tasks.length > 4096) throw new Error('Too many parallel tasks'); return Promise.all(tasks.map(task => Promise.resolve().then(() => typeof task === 'function' ? task() : task).catch(() => null))); }
      async function pipeline(items, callback) { if (!Array.isArray(items) || items.length > 4096) throw new Error('Too many pipeline items'); return parallel(items.map((item, index) => () => callback(item, index))); }
    `, context, { timeout: 1000 });
    const result = await vm.runInContext(`(async () => { ${value.body}\n})()`, context, { timeout: 1000 });
    send({ type: 'done', result: result ?? null });
  } catch (error) { send({ type: 'failed', error: String(error.message || error) }); }
});
