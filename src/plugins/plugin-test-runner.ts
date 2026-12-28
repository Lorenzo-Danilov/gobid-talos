import { errorText } from "../core/values.js";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { ExtensionHost } from "../extensions/loader.js";
import { ToolRegistry } from "../tools/registry.js";
import { copyPluginDirectory } from "./files.js";
import { inspectPlugin, type PluginDescriptor } from "./manifest.js";
import type { ModTier } from "./mod-engine.js";
import { installModModuleLoader } from "./mod-module-loader.js";
import { matchesMod } from "./mod-matcher.js";
import { loadPluginMods } from "./mods.js";
import { beginCollect, endCollect, type KitHandler, type KitInlinePlugin, type KitTest } from "./plugin-test-kit.js";
import { mountPluginUi } from "./plugin-test-mount.js";

type Data = Record<string, unknown>;
export interface PluginTestResult { readonly file: string; readonly name: string; readonly ok: boolean; readonly error?: string; readonly ms: number }
const TEST_FILE = /\.test\.(?:ts|tsx|mts|js|jsx|mjs)$/;
const INLINE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function pluginTestFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 8) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path, depth + 1);
      else if (entry.isFile() && TEST_FILE.test(entry.name)) found.push(path);
    }
  };
  walk(root, 0);
  return found.sort();
}

function kitShim(root: string): void {
  const shim = join(root, "node_modules/claude-code"); mkdirSync(shim, { recursive: true, mode: 0o700 });
  const local = (name: string) => JSON.stringify(new URL(import.meta.url.endsWith(".ts") ? `./${name}.ts` : `./${name}.js`, import.meta.url).href);
  writeFileSync(join(shim, "package.json"), JSON.stringify({ name: "claude-code", type: "module",
    exports: { ".": "./index.js", "./testing": "./testing.js", "./jsx-runtime": "./jsx-runtime.js", "./jsx-dev-runtime": "./jsx-runtime.js" } }), { mode: 0o600 });
  writeFileSync(join(shim, "index.js"), `export { atom, derive, read, update, memberOf } from ${local("mod-state-helpers")};`, { mode: 0o600 });
  writeFileSync(join(shim, "testing.js"), `export { test, describe, expect, tier, mock } from ${local("plugin-test-kit")};`, { mode: 0o600 });
  writeFileSync(join(shim, "jsx-runtime.js"), `export { jsx, jsxs, jsxDEV, Fragment } from ${local("mod-ui-tree")};`, { mode: 0o600 });
}

function inlinePluginFolder(base: string, plugin: KitInlinePlugin): string {
  if (!plugin || typeof plugin.name !== "string" || !INLINE_NAME.test(plugin.name) || typeof plugin.register !== "function") throw new Error("Plugin inline non valido: serve { name, register }");
  const root = join(base, "inline-" + plugin.name);
  mkdirSync(join(root, ".claude-plugin"), { recursive: true }); mkdirSync(join(root, "hooks"), { recursive: true });
  writeFileSync(join(root, ".claude-plugin/plugin.json"), JSON.stringify({ name: plugin.name }));
  writeFileSync(join(root, "hooks/hooks.json"), JSON.stringify({ modules: ["./register.mjs"] }));
  const source = plugin.register.toString().trim();
  const method = /^(?:async\s+)?register\s*\(/.test(source);
  writeFileSync(join(root, "hooks/register.mjs"), method ? `export const register = ({ ${source} }).register;\n` : `export const register = (${source});\n`);
  return root;
}

function pluginOptions(plugin: PluginDescriptor, given: Readonly<Record<string, unknown>> | undefined): Record<string, string> {
  const options: Record<string, string> = {};
  for (const [key, raw] of Object.entries(plugin.userConfig)) {
    const field = raw && typeof raw === "object" ? raw as Data : {};
    const value = given && Object.hasOwn(given, key) ? given[key] : field.default;
    if (value !== undefined) options[key] = typeof value === "string" ? value : JSON.stringify(value);
    if (field.required === true && !options[key]) throw new Error("Opzione obbligatoria mancante: " + key);
  }
  return options;
}

async function runOne(root: string, test: KitTest, tier: ModTier, scratch: string): Promise<void> {
  const work = mkdtempSync(join(scratch, "run-")), life = new AbortController();
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, work), registry = tools.middleware;
  const notices: string[] = [];
  host.bind({ mode: "print", ui: { confirm: async () => false, input: async () => null, select: async () => null, notify: text => notices.push(text), setStatus() {}, setWidget() {} } });
  const pending: Array<{ event: string; matcher: Data; handler: KitHandler }> = [];
  let loading: Promise<void> | undefined;
  const plugin = inspectPlugin(root);
  const load = () => loading ??= (async () => {
    const data = join(work, "data"); mkdirSync(data, { recursive: true });
    await host.setBundle(plugin.name, api => loadPluginMods(plugin, api, pluginOptions(plugin, test.options.options), data, () => ({ session_id: "plugin-test" }), life.signal, undefined, tier));
    for (const inline of test.options.plugins ?? []) {
      const folder = inlinePluginFolder(work, inline), descriptor = inspectPlugin(folder);
      const inlineTier = (inline.tier ?? "user") as ModTier;
      await host.setBundle(descriptor.name, api => loadPluginMods(descriptor, api, {}, join(work, "data-" + descriptor.name), () => ({ session_id: "plugin-test" }), life.signal, undefined, inlineTier));
    }
    for (const { event, matcher, handler } of pending) {
      registry.register(event, async (input, next) => handler(engine, input, next as unknown as (e: Data) => Promise<unknown>),
        { plugin: "plugin-test", tier: "builtin", signal: life.signal, when: input => matchesMod(matcher, input) });
    }
  })();
  const on = (event: string, matcher: Data | KitHandler, handler?: KitHandler) => {
    if (loading) throw new Error("on() va chiamato prima della prima chiamata su $");
    const callback = typeof matcher === "function" ? matcher : handler;
    if (typeof event !== "string" || typeof callback !== "function") throw new Error("on(event, [matcher], handler)");
    pending.push({ event, matcher: typeof matcher === "function" ? {} : matcher, handler: callback });
    return { catch() { throw new Error("catch non supportato sugli hook del test"); } };
  };
  const bottom = async (event: string, value: Data) => {
    if (event === "session.append") return {};
    if (event === "ui.invalidate") return undefined;
    throw new Error("Nessun hook ha risposto a " + event);
  };
  const call = async (event: string, input: unknown) => {
    await load();
    return registry.dispatch(event, (input ?? {}) as Data, value => bottom(event, value), { signal: life.signal });
  };
  const ui = {
    mount: async (target: Data) => { await load(); return mountPluginUi(registry, life.signal, target); },
  };
  const engine: unknown = new Proxy({}, { get(_target, noun) {
    if (typeof noun !== "string" || noun === "then") return undefined;
    if (noun === "classic") throw new Error("Non supportato da Talos: $.classic nei test delle mod");
    return new Proxy({}, { get(_inner, verb) {
      if (typeof verb !== "string" || verb === "then") return undefined;
      if (noun === "ui" && verb === "mount") return ui.mount;
      if (noun === "ui" && ["press", "input", "select"].includes(verb)) return async () => { throw new Error("Usa il disegno di $.ui.mount per " + verb); };
      return (input?: unknown) => call(noun + "." + verb, input);
    } });
  } });
  const limit = test.options.timeoutMs ?? 5000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([Promise.resolve().then(() => test.body(engine, on)),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Test oltre " + limit + " ms")), limit); })]);
  } finally {
    if (timer) clearTimeout(timer);
    life.abort();
    for (const name of [plugin.name, ...(test.options.plugins ?? []).map(entry => entry.name)]) await host.setBundle(name, null).catch(() => {});
  }
}

export async function runPluginTests(root: string, options: { readonly filter?: string; readonly report?: (result: PluginTestResult) => void } = {}): Promise<readonly PluginTestResult[]> {
  inspectPlugin(root);
  const files = pluginTestFiles(root);
  const scratch = mkdtempSync(join(tmpdir(), "talos-plugin-test-")), copy = join(scratch, "plugin");
  const results: PluginTestResult[] = [];
  mkdirSync(copy);
  copyPluginDirectory(root, copy, [], false);
  kitShim(copy);
  const release = installModModuleLoader(copy);
  try {
    for (const file of files) {
      const name = relative(root, file).replaceAll("\\", "/");
      let collected: ReturnType<typeof endCollect>;
      beginCollect();
      try { await import(pathToFileURL(join(copy, name)).href); collected = endCollect(); }
      catch (error) {
        try { endCollect(); } catch {}
        const result = { file: name, name: "(caricamento)", ok: false, error: (error as Error).message, ms: 0 };
        results.push(result); options.report?.(result); continue;
      }
      for (const test of collected.tests) {
        if (options.filter && !test.name.includes(options.filter)) continue;
        const started = Date.now();
        let result: PluginTestResult;
        try { await runOne(root, test, collected.tier as ModTier, scratch); result = { file: name, name: test.name, ok: true, ms: Date.now() - started }; }
        catch (error) { result = { file: name, name: test.name, ok: false, error: errorText(error), ms: Date.now() - started }; }
        results.push(result); options.report?.(result);
      }
    }
  } finally {
    release();
    rmSync(scratch, { recursive: true, force: true });
  }
  return results;
}
