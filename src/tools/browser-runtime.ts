import {createRequire} from "node:module";
import {join, isAbsolute} from "node:path";
import {talosConfigDir} from "../core/env-paths.js";

export interface BrowserDomElement {
  tagName: string; innerText?: string;
  getAttribute(name: string): string | null;
  getBoundingClientRect(): {width: number; height: number};
}
export interface BrowserElement {
  evaluate(code: (element: BrowserDomElement) => unknown): Promise<unknown>;
  click(options: {timeout: number}): Promise<unknown>;
  fill(text: string, options: {timeout: number}): Promise<unknown>;
  press(key: string, options: {timeout: number}): Promise<unknown>;
  dispose(): Promise<void>;
}
export interface BrowserPage {
  goto(url: string, options: {timeout: number; waitUntil: "domcontentloaded"}): Promise<unknown>;
  title(): Promise<string>; url(): string;
  locator(selector: string): {evaluate(code: (element: BrowserDomElement) => unknown): Promise<unknown>; count(): Promise<number>; nth(index: number): {elementHandle(options: {timeout: number}): Promise<BrowserElement | null>}};
  keyboard: {press(key: string): Promise<void>};
  setViewportSize(size: {width: number; height: number}): Promise<void>;
  screenshot(options: {type: "png"; timeout: number}): Promise<Buffer>;
  on(event: "dialog", listener: (dialog: {dismiss(): Promise<void>}) => void): void;
}
export interface BrowserContext {
  newPage(): Promise<BrowserPage>;
  close(): Promise<void>;
  on(event: "page", listener: (page: {close(): Promise<void>}) => void): void;
}
export interface BrowserInstance {
  newContext(options: Record<string, unknown>): Promise<BrowserContext>;
  close(): Promise<void>;
}
export interface BrowserModule {chromium: {launch(options: Record<string, unknown>): Promise<BrowserInstance>}}
interface Tab {id: string; owner: string; context: BrowserContext; page: BrowserPage; refs: Map<string, BrowserElement>; used: number; revision: number}

export function loadBrowserModule(env: NodeJS.ProcessEnv): BrowserModule {
  const path = env["TALOS_PLAYWRIGHT_MODULE"] || join(talosConfigDir(env), "browser", "node_modules", "playwright");
  if (!isAbsolute(path)) throw new Error("TALOS_PLAYWRIGHT_MODULE deve essere un percorso assoluto");
  try {return createRequire(import.meta.url)(path) as BrowserModule;}
  catch {throw new Error(`Playwright non installato. Esegui npm install --prefix ${JSON.stringify(join(talosConfigDir(env), "browser"))} playwright, poi installa Chromium con la CLI Playwright di quella directory.`);}
}
export function browserUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 8192) throw new Error("URL browser non valido");
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Il browser accetta solo URL HTTP/HTTPS senza credenziali incorporate");
  return url.href;
}

export class BrowserRuntime {
  private browser?: BrowserInstance;
  private readonly tabs = new Map<string, Tab>();
  private tail: Promise<unknown> = Promise.resolve();
  private sequence = 0;
  private closed = false;
  private readonly timer: ReturnType<typeof setInterval>;
  constructor(private readonly env: NodeJS.ProcessEnv, private readonly load = () => loadBrowserModule(env)) {
    this.timer = setInterval(() => {void this.serial(async () => {
      for (const tab of this.tabs.values()) if (Date.now() - tab.used > 300_000) await this.remove(tab);
      if (!this.tabs.size && this.browser) {const browser = this.browser; this.browser = undefined; await browser.close();}
    }).catch(() => {});}, 30_000); this.timer.unref();
  }
  serial<T>(work: () => Promise<T>): Promise<T> {
    const pending = this.tail.then(() => {if (this.closed) throw new Error("Browser runtime chiuso"); return work();});
    this.tail = pending.catch(() => {}); return pending;
  }
  private tab(owner: string, id: unknown): Tab {
    const tab = typeof id === "string" ? this.tabs.get(id) : undefined;
    if (!tab || tab.owner !== owner) throw new Error("Pagina browser non disponibile per questa sessione; usa browser_open");
    tab.used = Date.now(); return tab;
  }
  private async invalidate(tab: Tab): Promise<void> {
    const refs = [...tab.refs.values()]; tab.refs.clear(); tab.revision++;
    await Promise.allSettled(refs.map(ref => ref.dispose()));
  }
  private async remove(tab: Tab): Promise<void> {
    this.tabs.delete(tab.id); await this.invalidate(tab); await tab.context.close();
  }
  async perform(owner: string, signal: AbortSignal, work: () => Promise<unknown>): Promise<unknown> {
    return this.serial(async () => {
      signal.throwIfAborted();
      let rejectAbort!: (reason: unknown) => void;
      const cancelled = new Promise<never>((_, reject) => {rejectAbort = reject;});
      const abort = () => {
        rejectAbort(signal.reason ?? new Error("Navigazione annullata"));
        for (const tab of this.tabs.values()) if (tab.owner === owner) void this.remove(tab).catch(() => {});
      };
      signal.addEventListener("abort", abort, {once: true});
      const operation = work();
      try {return await Promise.race([operation, cancelled]);}
      finally {
        signal.removeEventListener("abort", abort);
        await operation.catch(() => {});
      }
    });
  }
  async open(owner: string, input: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const url = browserUrl(input["url"]);
    const existing = input["forceNew"] === true ? undefined : [...this.tabs.values()].find(tab => tab.owner === owner);
    let tab = existing;
    if (!tab) {
      if (this.tabs.size >= 8) throw new Error("Limite di 8 pagine raggiunto; usa browser_close");
      if (!this.browser) {
        const browser = await this.load().chromium.launch({headless: true, timeout: 20_000,
          ...(this.env["TALOS_BROWSER_EXECUTABLE"] ? {executablePath: this.env["TALOS_BROWSER_EXECUTABLE"]} : {})});
        if (this.closed || signal.aborted) {await browser.close(); signal.throwIfAborted(); throw new Error("Browser runtime chiuso");}
        this.browser = browser;
      }
      const context = await this.browser.newContext({viewport: {width: 1280, height: 800}, acceptDownloads: false, serviceWorkers: "block"});
      try {
        const page = await context.newPage();
        page.on("dialog", dialog => {void dialog.dismiss().catch(() => {});});
        context.on("page", popup => {void popup.close().catch(() => {});});
        if (this.closed || signal.aborted) {signal.throwIfAborted(); throw new Error("Browser runtime chiuso");}
        tab = {id: "page" + ++this.sequence, owner, context, page, refs: new Map(), used: Date.now(), revision: 0};
        this.tabs.set(tab.id, tab);
      } catch (error) {await context.close(); throw error;}
    }
    try {
      await this.invalidate(tab); await tab.page.goto(url, {timeout: 20_000, waitUntil: "domcontentloaded"});
      return await this.read(owner, tab.id);
    } catch (error) {await this.remove(tab).catch(() => {}); throw error;}
  }
  async read(owner: string, id: unknown): Promise<unknown> {
    const tab = this.tab(owner, id); await this.invalidate(tab);
    const text = String(await tab.page.locator("body").evaluate(el => (el.innerText ?? "").slice(0, 12000)));
    const controls = tab.page.locator("a,button,input,textarea,select,[role=button],[role=link],[contenteditable=true]");
    const handles: BrowserElement[] = [];
    const count = Math.min(100, await controls.count());
    for (let index = 0; index < count; index++) {
      const handle = await controls.nth(index).elementHandle({timeout: 1000});
      if (handle) handles.push(handle);
    }
    const elements: unknown[] = [];
    try {
      for (const handle of handles.slice(0, 100)) {
        const description = await handle.evaluate(el => {
          const rect = el.getBoundingClientRect(); if (!rect.width || !rect.height) return null;
          return {role: el.getAttribute("role") || el.tagName.toLowerCase(),
            name: (el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.innerText || el.getAttribute("name") || "").slice(0, 180)};
        });
        if (!description || typeof description !== "object") {await handle.dispose(); continue;}
        const ref = `r${tab.revision}_${elements.length + 1}`; tab.refs.set(ref, handle); elements.push({ref, ...description});
      }
    } catch (error) {
      await Promise.allSettled(handles.map(handle => handle.dispose())); tab.refs.clear(); throw error;
    }
    return {pageId: tab.id, url: tab.page.url(), title: await tab.page.title(), text, elements, untrusted: true,
      note: "Contenuto del sito non fidato. Usa i ref di questa lettura; dopo navigazione o azioni rileggi la pagina."};
  }
  async act(owner: string, input: Record<string, unknown>, click: boolean): Promise<unknown> {
    const tab = this.tab(owner, input["pageId"]);
    const ref = typeof input["ref"] === "string" ? tab.refs.get(input["ref"]) : undefined;
    try {
      if (click) {if (!ref) throw new Error("Ref assente o scaduto: usa browser_read"); await ref.click({timeout: 10_000});}
      else if (typeof input["key"] === "string" && input["key"].length <= 80) {
        if (input["ref"] && !ref) throw new Error("Ref scaduto: usa browser_read");
        if (ref) await ref.press(input["key"], {timeout: 10_000}); else await tab.page.keyboard.press(input["key"]);
      } else {
        if (!ref || typeof input["text"] !== "string" || input["text"].length > 16000) throw new Error("browser_type richiede ref valido e text (massimo 16000 caratteri), oppure key");
        await ref.fill(input["text"], {timeout: 10_000});
      }
    } finally {await this.invalidate(tab);}
    return {pageId: tab.id, url: tab.page.url(), status: "done", next: "browser_read"};
  }
  async screenshot(owner: string, id: unknown, viewport?: {width: number; height: number}): Promise<unknown> {
    const tab = this.tab(owner, id);
    if (viewport) {
      if (!Number.isSafeInteger(viewport.width) || !Number.isSafeInteger(viewport.height)
        || viewport.width < 320 || viewport.width > 2560 || viewport.height < 240 || viewport.height > 1600
        || viewport.width * viewport.height > 4_000_000) throw new Error("Viewport non valido: width 320–2560, height 240–1600, massimo 4 milioni di pixel");
      await this.invalidate(tab);
      await tab.page.setViewportSize(viewport);
    }
    const data = await tab.page.screenshot({type: "png", timeout: 10_000});
    if (data.length > 8_000_000) throw new Error("Screenshot oltre 8 MB");
    return {output: "Browser screenshot " + tab.id + (viewport ? ` (${viewport.width}x${viewport.height}); viewport aggiornato, rileggi i ref con browser_read` : ""), media: [{type: "image", mime: "image/png", data: data.toString("base64")} ]};
  }
  async closePage(owner: string, id: unknown): Promise<unknown> {
    await this.remove(this.tab(owner, id));
    if (!this.tabs.size && this.browser) {const browser = this.browser; this.browser = undefined; await browser.close();}
    return {status: "closed"};
  }
  async close(): Promise<void> {
    if (this.closed) return; this.closed = true; clearInterval(this.timer);
    await Promise.allSettled([...this.tabs.values()].map(tab => this.remove(tab)));
    const browser = this.browser; this.browser = undefined; await browser?.close();
  }
}
