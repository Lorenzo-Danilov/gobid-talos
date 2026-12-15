import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "talos-notifiche-unit-"));
const data = join(root, "notifiche");
const talos = join(root, "talos");
process.env.TALOS_NOTIFICHE_DIR = data;
process.env.TALOS_NOTIFICHE_TALOS_DIR = talos;
process.env.TALOS_NOTIFICA_MUTO = "1";
mkdirSync(join(talos, "projects", "p1", "sessions"), { recursive: true });
mkdirSync(data, { recursive: true });
writeFileSync(join(talos, "config.json"), JSON.stringify({ ui: { theme: "gobidgroup-acqua" }, permMode: "default" }));
const SESSION = "s-prova123-abcd";
writeFileSync(join(talos, "projects", "p1", "sessions", `${SESSION}.jsonl`),
  '{"type":"meta","name":"Vecchio nome"}\n{"type":"x"}\n{"type":"meta","name":"Nome scheda","ts":1}\n');

const plugin = "../plugins/talos-notifiche/src";
const { default: extension } = await import(`${plugin}/extension.ts`);
const { esegui, nomeAnimazione } = await import(`${plugin}/comando.ts`);
const { ANIMAZIONI, cambiaImpostazioni, leggiImpostazioni } = await import(`${plugin}/impostazioni.ts`);
const { CATALOGO, tr } = await import(`${plugin}/lingua.ts`);
const { datiRiquadro, nomeSessione, sessioneCorta, corto } = await import(`${plugin}/riquadro.ts`);
const { SUONI, sintetizzaMarimba, suonoAttuale } = await import(`${plugin}/suoni.ts`);
const { TEMI, coloriRiquadro } = await import(`${plugin}/temi.ts`);

type Option = { label: string; value: unknown };
function context(answers: (string | null)[], seen: Option[][] = []) {
  return {
    cwd: "C:\\Users\\prova\\progetto",
    hasUI: true,
    ui: {
      select: async (_title: string, options: Option[]) => {
        seen.push(options);
        const wanted = answers.shift();
        if (wanted === undefined || wanted === null) return null;
        return options.find((o) => o.label.includes(wanted))?.value ?? null;
      },
      notify() {},
    },
  };
}
const reset = (values: Record<string, unknown> = {}): void => {
  writeFileSync(join(data, "impostazioni.json"), JSON.stringify({ attive: false, suono: true, secondi: 8, ...values }));
};
const onWindows = { skip: process.platform !== "win32" };

test("the plugin registers lifecycle, tool_call and /notifiche", () => {
  const events: string[] = []; let command = ""; let mode: unknown;
  extension({ on: (name: string) => { events.push(name); }, registerCommand: (name: string, options: { mode?: unknown }) => { command = name; mode = options.mode; } });
  assert.deepEqual(events.sort(), ["lifecycle", "tool_call"]);
  assert.equal(command, "notifiche");
  assert.equal(mode, "local");
});

test("with an interface the command writes only to the chat and sends nothing to the model", onWindows, async () => {
  reset();
  let handler: ((args: string, ctx: unknown) => Promise<unknown>) | undefined;
  extension({ on() {}, registerCommand: (_name: string, options: { handler: typeof handler }) => { handler = options.handler; } });
  const shown: string[] = [];
  const ui = { ...context([null]).ui, notify: (text: string) => { shown.push(text); } };
  assert.equal(await handler!("", { cwd: root, hasUI: true, ui }), undefined);
  assert.match(shown[0] ?? "", /^Notifiche spente/);
  assert.match(String(await handler!("stato", { cwd: root, hasUI: false, ui: {} })), /^Notifiche: spente/);
});

test("settings ignore broken files and values out of range", () => {
  writeFileSync(join(data, "impostazioni.json"), "{rotto");
  assert.equal(leggiImpostazioni().attive, true);
  writeFileSync(join(data, "impostazioni.json"), JSON.stringify({ secondi: "2; calc", entrata: "$(calc)", uscita: { a: 1 }, suonoId: 5, attive: "si" }));
  const settings = leggiImpostazioni();
  assert.equal(settings.secondi, 8);
  assert.equal(settings.entrata, "destra");
  assert.equal(settings.uscita, "destra");
  assert.equal(settings.suonoId, undefined);
  assert.equal(settings.attive, true);
});

test("an old suonoNome still selects the sound", () => {
  reset({ suonoNome: "Marimba bassa" });
  assert.equal(suonoAttuale(leggiImpostazioni())?.id, "m2-marimba-bassa");
  reset({ suonoId: "g1-goccia", suonoNome: "Marimba bassa" });
  assert.equal(suonoAttuale(leggiImpostazioni())?.id, "g1-goccia");
});

test("session names come only from the Talos project folder", () => {
  writeFileSync(join(root, "fuori.jsonl"), '{"type":"meta","name":"RUBATO"}\n');
  assert.equal(nomeSessione(SESSION), "Nome scheda");
  for (const id of ["../../fuori", "..\\..\\fuori", "C:/x", "s-a/../../fuori", "", undefined]) assert.equal(nomeSessione(id), "");
  assert.equal(sessioneCorta("s-mxoz35zx-0265"), "mxoz35zx");
  assert.equal(corto("a  b\n c"), "a b c");
  assert.equal(corto("x".repeat(500)).length, 180);
});

test("box data carry folder, session, theme and animations", () => {
  reset({ entrata: "basso", uscita: "basso" });
  const box = datiRiquadro({ titolo: "T", corpo: "", cwd: "C:\\Users\\prova\\progetto", sessionId: SESSION });
  assert.equal(box.cartella, "progetto");
  assert.equal(box.sessione, "prova123");
  assert.equal(box.muto, true);
  assert.equal(box.entrata, "basso");
  assert.equal(box.tema, TEMI["gobidgroup-acqua"]);
  assert.equal(coloriRiquadro("tema-inventato").tema, TEMI["gobidgroup-dark"]);
  assert.equal(coloriRiquadro("auto").tema, "auto");
});

test("synthetic marimba is a valid WAV file", () => {
  const wav = sintetizzaMarimba(SUONI.find((s: { marimba?: unknown }) => s.marimba)!.marimba!);
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(40), wav.length - 44);
});

test("menu: one animation sets both entry and exit", onWindows, async () => {
  reset({ entrata: "basso", uscita: "destra" });
  const seen: Option[][] = [];
  const summary = await esegui("", context(["Animazione:", "Dissolvenza", null, "Chiudi"], seen) as never);
  assert.equal(seen[0]?.[3]?.label, "Animazione: mista");
  assert.ok(seen.every((options) => options.every((o) => typeof o.label === "string")));
  const settings = leggiImpostazioni();
  assert.equal(settings.entrata, "dissolvenza");
  assert.equal(settings.uscita, "dissolvenza");
  assert.match(summary, /animazione dissolvenza/);
});

test("menu: Esc closes at once and durations come from the list", onWindows, async () => {
  reset();
  assert.match(await esegui("", context([null]) as never), /^Notifiche spente/);
  await esegui("", context(["Durata:", "12 s", "Chiudi"]) as never);
  assert.equal(leggiImpostazioni().secondi, 12);
});

test("menu: a host that returns the label still works", onWindows, async () => {
  reset();
  const ctx = context([]);
  const wanted = ["Notifiche:", "Chiudi"];
  ctx.ui.select = async (_title: string, options: Option[]) => {
    const prefix = wanted.shift();
    return options.find((o) => prefix !== undefined && o.label.startsWith(prefix))?.label ?? null;
  };
  await esegui("", ctx as never);
  assert.equal(leggiImpostazioni().attive, true);
});

test("menu: a select that throws does not break the settings", onWindows, async () => {
  reset();
  const ctx = context([]);
  ctx.ui.select = async () => { throw new Error("host"); };
  await assert.rejects(esegui("", ctx as never));
  assert.equal(leggiImpostazioni().secondi, 8);
});

test("text commands accept valid values and refuse the others", onWindows, async () => {
  reset();
  const ctx = { cwd: root, hasUI: false, ui: {} } as never;
  for (const value of ["1", "61", "abc", "8.5", "1e3", "-5", ""]) await esegui(`durata ${value}`, ctx);
  assert.equal(leggiImpostazioni().secondi, 8);
  assert.match(await esegui("suono forse", ctx), /^Usa:/);
  assert.match(await esegui("animazione $(calc)", ctx), /^Usa:/);
  assert.equal(await esegui("animazione nessuna", ctx), "Animazione: Nessuna.");
  assert.match(await esegui("boh", ctx), /^Opzione sconosciuta: boh/);
  assert.match(await esegui("prova", ctx), /spente/);
  assert.match(await esegui("", ctx), /^Notifiche: spente/);
  assert.equal(typeof await esegui("x".repeat(5000), ctx), "string");
});

test("the interface follows the Talos language", onWindows, async () => {
  reset();
  const ctx = { cwd: root, hasUI: false, ui: {} } as never;
  for (const [language, expected] of [["en", "Animation: Fade."], ["es", "Animación: Fundido."], ["de", "Animation: Überblenden."], ["it", "Animazione: Dissolvenza."]]) {
    writeFileSync(join(talos, "onboarding.json"), JSON.stringify({ lingua: language }));
    assert.equal(await esegui("animazione dissolvenza", ctx), expected);
  }
  writeFileSync(join(talos, "onboarding.json"), "{rotto");
  assert.equal(tr("si", "yes"), "si");
});

test("every English text has the Spanish and German translation", () => {
  const folder = join(import.meta.dirname, "..", "plugins", "talos-notifiche", "src");
  const missing: string[] = [];
  let found = 0;
  for (const file of readdirSync(folder)) {
    const source = readFileSync(join(folder, file), "utf8");
    for (const match of source.matchAll(/\btr\(\s*("(?:[^"\\]|\\.)*"),\s*("(?:[^"\\]|\\.)*")/g)) {
      const english = JSON.parse(match[2]!) as string;
      found++;
      if (!CATALOGO.get(english)) missing.push(english);
    }
  }
  for (const s of SUONI) for (const english of [s.nomeEn, s.infoEn]) if (!CATALOGO.get(english)) missing.push(english);
  assert.deepEqual(missing, []);
  assert.ok(found > 40, `tr found: ${found}`);
  assert.equal(new Set(ANIMAZIONI.map((id: string) => nomeAnimazione(id))).size, 4);
});

test("the plugin sources have no comments", () => {
  const base = join(import.meta.dirname, "..", "plugins", "talos-notifiche");
  const files = [...readdirSync(join(base, "src")).map((f) => join("src", f)), "extension.mjs", join("scripts", "riquadro.cs")];
  for (const file of files) assert.doesNotMatch(readFileSync(join(base, file), "utf8"), /^\s*\/\/|\/\*/m, file);
  assert.doesNotMatch(readFileSync(join(base, "scripts", "popup.ps1"), "utf8"), /^\s*#/m);
});
