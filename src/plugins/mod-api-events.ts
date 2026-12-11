type Data = Record<string, unknown>;
interface Shape { encode(args: readonly unknown[]): Data; decode(input: Data): unknown[] }
const direct: Shape = { encode: args => args[0] as Data ?? {}, decode: input => [input] };
const empty: Shape = { encode: () => ({}), decode: () => [] };
const path: Shape = { encode: args => ({ path: typeof args[0] === "string" ? args[0] : (args[0] as Data)?.path }), decode: input => [input.path] };
const shapes: Readonly<Record<string, Shape>> = {
  "fs.read": { encode: args => ({ ...path.encode(args), as: (args[1] as Data)?.as ?? "text" }), decode: input => [input.path, { as: input.as }] },
  "fs.write": { encode: args => ({ path: typeof args[0] === "string" ? args[0] : (args[0] as Data)?.path, text: typeof args[0] === "string" ? args[1] : (args[0] as Data)?.content }), decode: input => [input.path, input.text] },
  "fs.list": { encode: args => ({ path: args[0] ?? "." }), decode: input => [input.path] },
  "fs.exists": path,
  "fs.stat": { encode: args => ({ ...path.encode(args), resolve: (args[1] as Data)?.resolve ?? false }), decode: input => [input.path, { resolve: input.resolve }] },
  "fs.ancestors": direct, "ui.blit": direct,
  "model.complete": direct, "model.fork": direct,
  "model.classify": { encode: args => ({ text: args[0], labels: args[1], options: args[2] ?? {} }), decode: input => [input.text, input.labels, input.options] },
  "http.fetch": { encode: args => ({ url: typeof args[0] === "string" ? args[0] : (args[0] as Data)?.url, init: args[1] ?? {} }), decode: input => [input.url, input.init] },
  "process.run": { encode: args => ({ argv: args[0], init: args[1] ?? {} }), decode: input => [input.argv, input.init] },
  "mcp.connect": { encode: args => ({ server: args[0] }), decode: input => [input.server] },
  "mcp.call": { encode: args => typeof args[0] === "string" ? { server: args[0], tool: args[1], args: args[2] ?? {} }
    : { server: (args[0] as Data)?.server, tool: (args[0] as Data)?.tool, args: (args[0] as Data)?.input ?? {} }, decode: input => [input.server, input.tool, input.args] },
  "tool.list": empty, "agent.list": empty, "agent.register":direct,
  "store.get": { encode: args => ({ key: args[0] }), decode: input => [input.key] },
  "store.set": { encode: args => ({ key: args[0], value: args[1] }), decode: input => [input.key, input.value] },
  "store.delete": { encode: args => ({ key: args[0] }), decode: input => [input.key] },
  "store.keys": empty,
  "session.cwd": empty, "session.id": empty, "session.messages": empty, "session.version": empty,
  "session.root": empty, "session.model": empty, "session.turns": empty, "session.surfaces": empty, "session.surface": empty, "session.repo": empty, "session.usage": direct,
  "session.authorize": empty,
  "settings.read": direct, "config.list": empty, "command.list": empty, "prompt.read": empty,
  "env.get": { encode: args => ({ name: args[0] }), decode: input => [input.name] },
  "env.set": { encode: args => ({ name: args[0], value: args[1] }), decode: input => [input.name, input.value] },
};
export const MOD_API_EVENTS = Object.keys(shapes);
export const MOD_NATIVE_EVENTS = ["vcs.detect","vcs.diff","vcs.isolate","vcs.list","vcs.status","vcs.release","session.send","session.receive","session.compact","session.load","session.state","session.stop","session.measure","session.attach","session.detach","telemetry.log","telemetry.mark","plugin.register","turn.step","tool.offer","tool.judge","tool.run","attribution.text","agent.report","prompt.change","prompt.mention","prompt.autocomplete","ui.key","ui.pointer","ui.tip","ui.fault","ui.offer","agent.spawn","agent.offer","config.describe", "config.set", "command.describe", "tool.describe", "tool.check", "session.append", "skill.prompt", "prompt.section", "prompt.context", "prompt.compose", "prompt.attachment", "prompt.edit"];

export function withModApiEvents(api: Data, invoke: (event: string, input: Data, core: (value: Data) => Promise<unknown>) => Promise<unknown>): Data {
  const namespaces = new Map<string, unknown>();
  return new Proxy(api, { get(target, namespace) {
    if (typeof namespace !== "string" || !Object.hasOwn(target, namespace)) return Reflect.get(target, namespace);
    const value = target[namespace];
    if (!value || typeof value !== "object") return value;
    if (!namespaces.has(namespace)) namespaces.set(namespace, new Proxy(value as Data, { get(methods, method) {
      const original = Reflect.get(methods, method), event = namespace + "." + String(method), shape = shapes[event];
      if (!shape || typeof original !== "function") return original;
      return (...args: unknown[]) => {
        const input = shape.encode(args);
        return invoke(event, input, async final => {
          if(event==='ui.blit'&&(final.requestId!==input.requestId||final.key!==input.key||final.columns!==input.columns||final.rows!==input.rows||Object.hasOwn(final,'cells')!==Object.hasOwn(input,'cells')||Object.hasOwn(final,'source')!==Object.hasOwn(input,'source')))throw new Error('Indirizzo e tipo di ui.blit sono immutabili');
          if (event.startsWith("env.") && final.name !== input.name) throw new Error("Il nome della variabile ambiente è immutabile");
          return (original as (...args: unknown[]) => unknown)(...shape.decode(final));
        });
      };
    } }));
    return namespaces.get(namespace);
  } });
}
