import { describe, expect, test } from "bun:test";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const root = join(import.meta.dir, "..", "editors", "vscode");
const { readEnvironment, parseBranch, repoName, machineLabel, shortPath } = require(join(root, "src/environment.js"));
const { renderChatHtml } = require(join(root, "src/webview-html.js"));
const { CATALOG } = require(join(root, "src/i18n.js"));
const side = require(join(root, "media/environment.js"));
const gallery = require(join(root, "media/gallery.js"));
const { ChatSession, computerUseFor } = require(join(root, "src/chat-session.js"));

function fakeSession(computerUse?: string) {
  const requests: Array<[string, Record<string, unknown>]> = [];
  const posted: Array<Record<string, unknown>> = [];
  let listener: (id: string | null, event: Record<string, unknown>) => void = () => {};
  const client = {
    running: true,
    start() {},
    stop() {},
    request(type: string, payload: Record<string, unknown>) { requests.push([type, payload]); return `r${requests.length}`; },
    onEvent(callback: typeof listener) { listener = callback; return { dispose() {} }; },
    onExit() { return { dispose() {} }; },
  };
  const session = new ChatSession({ createClient: () => client, post: (message: Record<string, unknown>) => posted.push(message), batchDelayMs: 0, computerUse });
  return { session, requests, posted, emit: (event: Record<string, unknown>) => listener(null, event) };
}

describe("ambiente: parsing", () => {
  test("ramo, upstream e ahead/behind dallo status porcelain v2", () => {
    const status = ["# branch.oid 0123", "# branch.head develop", "# branch.upstream origin/develop", "# branch.ab +2 -1", "1 .M N... 100644 100644 100644 aaa bbb a.ts"].join("\n");
    expect(parseBranch(status)).toEqual({ branch: "develop", upstream: "origin/develop", ahead: 2, behind: 1 });
    expect(parseBranch("# branch.head (detached)")).toEqual({ branch: null, upstream: null, ahead: 0, behind: 0 });
  });

  test("nome della repo dal remote, macchina e percorso breve", () => {
    expect(repoName("git@github-gobid:Gobid-Group/gobid-talos.git")).toBe("Gobid-Group/gobid-talos");
    expect(repoName("https://github.com/a/b")).toBe("a/b");
    for (const local of ["", "/tmp/x/remote.git", "C:\\repo\\a.git"]) expect(repoName(local)).toBeNull();
    expect(machineLabel({ WSL_DISTRO_NAME: "Ubuntu" }, "pc")).toBe("pc \u00b7 WSL Ubuntu");
    expect(machineLabel({}, "pc")).toBe("pc");
    expect(shortPath("/home/u/progetti", "/home/u")).toBe(join("~", "progetti"));
    expect(shortPath("/home/u", "/home/u")).toBe("~");
    expect(shortPath("/srv/x", "/home/u")).toBe("/srv/x");
  });
});

describe("ambiente: lettura reale", () => {
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString();

  test("repo con un commit non pubblicato", async () => {
    const base = mkdtempSync(join(tmpdir(), "talos-env-"));
    const remote = join(base, "remote.git");
    const work = join(base, "lavoro");
    git(base, "init", "-q", "--bare", "-b", "main", remote);
    git(base, "clone", "-q", remote, work);
    for (const [key, value] of [["user.name", "Test"], ["user.email", "t@example.com"], ["commit.gpgsign", "false"]]) git(work, "config", key, value);
    writeFileSync(join(work, "a.txt"), "uno\n");
    git(work, "add", "a.txt");
    git(work, "commit", "-q", "-m", "primo");
    git(work, "push", "-q", "-u", "origin", "main");
    writeFileSync(join(work, "a.txt"), "due\n");
    git(work, "commit", "-q", "-am", "secondo");
    const environment = await readEnvironment(work, { hostname: "pc", env: {}, home: "" });
    expect(environment).toMatchObject({ machine: "pc", cwd: work, folder: "lavoro", parent: base });
    expect(environment.repo).toMatchObject({ name: "lavoro", branch: "main", upstream: "origin/main", ahead: 1, behind: 0 });
  });

  test("cartella senza repo e senza cartella", async () => {
    const plain = mkdtempSync(join(tmpdir(), "talos-env-plain-"));
    expect((await readEnvironment(plain, { hostname: "pc", env: {}, run: async () => { throw new Error("not a git repository"); } })).repo).toBeNull();
    expect(await readEnvironment(null, { hostname: "pc", env: {}, home: "" })).toEqual({ machine: "pc", cwd: null, folder: "", parent: "", repo: null });
  });
});

describe("ambiente: webview", () => {
  test("la chat ha la colonna Ambiente a destra con il suo pulsante e lo script", () => {
    const html = renderChatHtml({ cspSource: "vscode-resource:", language: "it", strings: CATALOG.it, environmentUri: "env.js", scriptUri: "chat.js" });
    expect(html).toContain('<aside id="env-side" class="env-side tv-scroll" aria-label="Ambiente" hidden></aside>');
    expect(html).toContain('id="env-toggle"');
    expect(html.indexOf("env.js")).toBeLessThan(html.indexOf("chat.js"));
    expect(html.indexOf('<div class="chat-column">')).toBeLessThan(html.indexOf("env-side"));
  });

  test("note del ramo come Gobid AI", () => {
    const strings = CATALOG.it;
    expect(side.branchNote({ upstream: null }, strings)).toEqual({ text: "senza remoto", tone: "idle" });
    expect(side.branchNote({ upstream: "origin/main", ahead: 3, behind: 0 }, strings)).toEqual({ text: "3 da pubblicare", tone: "warn" });
    expect(side.branchNote({ upstream: "origin/main", ahead: 0, behind: 2 }, strings)).toEqual({ text: "2 indietro", tone: "warn" });
    expect(side.branchNote({ upstream: "origin/main", ahead: 0, behind: 0 }, strings)).toEqual({ text: "allineato a origin/main", tone: "ok" });
    expect(side.format("{n} e {x}", { n: 1 })).toBe("1 e {x}");
  });

  test("carica galleria e pannello prima della chat", () => {
    const html = renderChatHtml({ cspSource: "x", language: "it", strings: CATALOG.it, galleryUri: "g.js", environmentUri: "env.js", scriptUri: "chat.js" });
    expect(html.indexOf("g.js")).toBeLessThan(html.indexOf("env.js"));
    expect(html).toContain("img-src x data:");
  });

  test("galleria: dimensioni, file visualizzabili e data URL", () => {
    expect(gallery.sizeLabel(512)).toBe("512 B");
    expect(gallery.sizeLabel(2048)).toBe("2.0 KB");
    expect(gallery.sizeLabel(3 * 1024 * 1024)).toBe("3.0 MB");
    expect(gallery.viewable({ kind: "image", data: "QQ==", mime: "image/png" })).toBe(true);
    expect(gallery.viewable({ kind: "script", preview: "echo" })).toBe(true);
    expect(gallery.viewable({ kind: "file" })).toBe(false);
    expect(gallery.dataUrl({ mime: "image/png", data: "QQ==" })).toBe("data:image/png;base64,QQ==");
    expect(gallery.format(CATALOG.it.galleryCounter, { n: 2, total: 5 })).toBe("2 di 5");
  });

  test("libreria: immagini separate dai file e firma che cambia con i contenuti", () => {
    const library = { scratchpad: "/s", omitted: 0, items: [{ id: "a", kind: "image", data: "QQ==", size: 1 }, { id: "b", kind: "script", preview: "x", size: 2 }, { id: "c", kind: "file", size: 3 }] };
    const split = side.splitLibrary(library);
    expect(split.images.map((item: { id: string }) => item.id)).toEqual(["a"]);
    expect(split.files.map((item: { id: string }) => item.id)).toEqual(["b", "c"]);
    expect(side.libraryStamp(library)).not.toBe(side.libraryStamp({ ...library, items: library.items.slice(1) }));
    expect(side.libraryStamp(null)).toBe("none");
  });
});

describe("chat: libreria e computer use", () => {
  test("configura computer use all'avvio e lo cambia per la chat", () => {
    expect(computerUseFor("always")).toBe("always");
    expect(computerUseFor("boh")).toBe("ask");
    const { session, requests, posted } = fakeSession("always");
    session.connect();
    expect(requests[0]).toEqual(["configure", { permMode: "normal", computerUse: "always" }]);
    session.handleMessage({ type: "computerUse", value: "ask" });
    expect(requests.at(-1)).toEqual(["configure", { computerUse: "ask" }]);
    expect(posted.at(-1)).toEqual({ type: "computerUse", value: "ask" });
    session.handleMessage({ type: "computerUse", value: "forse" });
    expect(requests.at(-1)).toEqual(["configure", { computerUse: "ask" }]);
  });

  test("inoltra la libreria e apre solo i percorsi che ha ricevuto", () => {
    const { session, requests, posted, emit } = fakeSession();
    session.handleMessage({ type: "library" });
    expect(requests.at(-1)).toEqual(["library", {}]);
    emit({ type: "library", scratchpad: "/tmp/s", omitted: 2, items: [{ id: "file:a.py", kind: "script", path: "/tmp/s/a.py" }, { id: "chat:1", kind: "image", data: "QQ==" }] });
    expect(posted.at(-1)).toMatchObject({ type: "library", library: { scratchpad: "/tmp/s", omitted: 2 } });
    expect(session.ownsLibraryPath("/tmp/s/a.py")).toBe(true);
    expect(session.ownsLibraryPath("/etc/passwd")).toBe(false);
    expect(session.scratchpad).toBe("/tmp/s");
    emit({ type: "configured", permMode: "bypassPermissions", computerUse: "always" });
    expect(posted.slice(-2)).toEqual([{ type: "permissions", mode: "bypassPermissions" }, { type: "computerUse", value: "always" }]);
  });

  test("il pannello non ha piu' le schede Modifiche e Cronologia", () => {
    const source = require("node:fs").readFileSync(join(root, "media/environment.js"), "utf8") as string;
    for (const removed of ["env-tabs", "envChanges", "envHistory", "openChange"]) expect(source).not.toContain(removed);
    expect(CATALOG.it.envChanges).toBeUndefined();
  });
});
