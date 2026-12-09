import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const option = (name, fallback) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : fallback; };
const root = resolve(option("--root", "."));
const resultsPath = resolve(root, option("--results", "bench/results.json"));
const check = args.includes("--check");
const START = "<!-- talos-bench:start -->";
const END = "<!-- talos-bench:end -->";
const HARNESSES = [["talos", "Talos"], ["claude", "Claude Code"], ["opencode", "OpenCode"], ["jcode", "jcode"]];

const TEXT = {
  "README.md": { locale: "en-US", turns: "turns", realistic: "requests of realistic length (about 60 words)", anchor: "### Contributing", title: "### Benchmarks", tokens: "Tokens and prompt cache", startup: "Startup and memory",
    harness: "Harness", version: "Version", input: "Input tokens", effective: "Effective tokens", hit: "Read from cache", breaks: "Cache breaks",
    frame: "First frame", typed: "First typed input", memory: "Memory (PSS)", pending: "not measured yet", noEcho: "typed text not shown during startup", claimed: "claimed by jcode.sh, not measured here",
    scenario: (r) => `Same scenario for every harness: ${r.turns} turns with one shell call each, mock Anthropic API, model ${r.model}, median of ${r.runs} runs.`,
    pricing: "Effective tokens = uncached + 1.25 x cache writes (2 x with 1 h TTL) + 0.1 x cache reads, the Anthropic price ratios. Tokens are estimated as UTF-8 bytes / 4, identical for all harnesses.",
    startupNote: "Interactive launches in a 120x40 pseudo-terminal: first frame is the first visible character, first typed input is when typed text is drawn by the app.",
    reproduce: "Reproduce", machine: "Machine", measured: "Measured" },
  "README.it.md": { locale: "it-IT", turns: "turni", realistic: "richieste di lunghezza realistica (circa 60 parole)", anchor: "### Contribuire", title: "### Benchmark", tokens: "Token e cache del prompt", startup: "Avvio e memoria",
    harness: "Harness", version: "Versione", input: "Token in ingresso", effective: "Token effettivi", hit: "Letti dalla cache", breaks: "Rotture della cache",
    frame: "Primo frame", typed: "Primo input digitato", memory: "Memoria (PSS)", pending: "non ancora misurato", noEcho: "il testo digitato all'avvio non compare", claimed: "dichiarato da jcode.sh, non misurato qui",
    scenario: (r) => `Stesso scenario per ogni harness: ${r.turns} turni con una chiamata alla shell ciascuno, API Anthropic simulata, modello ${r.model}, mediana di ${r.runs} esecuzioni.`,
    pricing: "Token effettivi = non in cache + 1,25 x scritture in cache (2 x con TTL di 1 h) + 0,1 x letture dalla cache, i rapporti di prezzo di Anthropic. I token sono stimati come byte UTF-8 / 4, uguale per tutti gli harness.",
    startupNote: "Avvii interattivi in uno pseudo-terminale 120x40: il primo frame e' il primo carattere visibile, il primo input e' quando il testo digitato viene disegnato dall'app.",
    reproduce: "Riprodurre", machine: "Macchina", measured: "Misurato il" },
  "README.es.md": { locale: "es-ES", turns: "turnos", realistic: "peticiones de longitud realista (unas 60 palabras)", anchor: "### Contribuir", title: "### Benchmarks", tokens: "Tokens y cache del prompt", startup: "Arranque y memoria",
    harness: "Harness", version: "Version", input: "Tokens de entrada", effective: "Tokens efectivos", hit: "Leidos de la cache", breaks: "Roturas de cache",
    frame: "Primer frame", typed: "Primera entrada", memory: "Memoria (PSS)", pending: "aun no medido", noEcho: "el texto escrito al arrancar no aparece", claimed: "declarado por jcode.sh, no medido aqui",
    scenario: (r) => `Mismo escenario para cada harness: ${r.turns} turnos con una llamada a la shell cada uno, API de Anthropic simulada, modelo ${r.model}, mediana de ${r.runs} ejecuciones.`,
    pricing: "Tokens efectivos = sin cache + 1,25 x escrituras en cache (2 x con TTL de 1 h) + 0,1 x lecturas de cache, las proporciones de precio de Anthropic. Los tokens se estiman como bytes UTF-8 / 4, igual para todos.",
    startupNote: "Arranques interactivos en un pseudoterminal de 120x40: el primer frame es el primer caracter visible, la primera entrada es cuando la app dibuja el texto escrito.",
    reproduce: "Reproducir", machine: "Maquina", measured: "Medido el" },
  "README.de.md": { locale: "de-DE", turns: "Runden", realistic: "Anfragen realistischer Laenge (etwa 60 Woerter)", anchor: "### Mitwirken", title: "### Benchmarks", tokens: "Tokens und Prompt-Cache", startup: "Start und Speicher",
    harness: "Harness", version: "Version", input: "Eingabe-Tokens", effective: "Effektive Tokens", hit: "Aus dem Cache", breaks: "Cache-Brueche",
    frame: "Erster Frame", typed: "Erste Eingabe", memory: "Speicher (PSS)", pending: "noch nicht gemessen", noEcho: "beim Start getippter Text erscheint nicht", claimed: "laut jcode.sh, hier nicht gemessen",
    scenario: (r) => `Gleiches Szenario fuer jedes Harness: ${r.turns} Runden mit je einem Shell-Aufruf, simulierte Anthropic-API, Modell ${r.model}, Median aus ${r.runs} Laeufen.`,
    pricing: "Effektive Tokens = ungecacht + 1,25 x Cache-Schreibvorgaenge (2 x bei 1 h TTL) + 0,1 x Cache-Lesevorgaenge, die Preisverhaeltnisse von Anthropic. Tokens werden als UTF-8-Bytes / 4 geschaetzt, gleich fuer alle.",
    startupNote: "Interaktive Starts in einem 120x40-Pseudoterminal: erster Frame ist das erste sichtbare Zeichen, erste Eingabe ist der Moment, in dem die App getippten Text zeichnet.",
    reproduce: "Reproduzieren", machine: "Rechner", measured: "Gemessen am" },
};

const EXTRA = {
  "README.md": { summaryTitle: "At a glance", summaryTokens: "Effective tokens vs Talos", summaryNote: (n) => `Effective tokens are the geometric mean over the ${n} token scenarios below, relative to Talos (1.00x); lower is better. Best value in bold. Details and caveats in the sections below.`, native: "native", startupCaveat: "Talos's first frame is a placeholder drawn before the app is loaded; keys typed meanwhile are shown and handed to the TUI. Time until the full TUI is ready is not measured yet.",
    memoryTitle: "Memory per session", firstSession: "First session", extraSession: "Each extra session", processes: "Processes",
    memoryNote: (m) => `Sum of the PSS of every process the sessions start, 1 to ${m.sessions} sessions, median of ${m.rounds}. For jcode only the client is counted (its server does not start here), so it is not comparable: jcode.sh claims about 10.4 MB per extra session.`,
    clientOnly: "client only, not comparable",
    mermaidTitle: "Mermaid rendering", diagram: "Diagram", talosSvg: "Talos SVG", talosTerminal: "Talos terminal", mmdrLibrary: "mmdr library (claimed)", mmdrCli: "mmdr binary",
    mermaidNote: (m) => `Milliseconds per render inside the same process, mean of ${m.iterations} (${m.runtime}). mmdr library values are its published Criterion numbers; the mmdr binary includes process startup. Talos covers 4 diagram types, mmdr 23.`,
    unsupported: "not supported",
    searchTitle: "Code search for agents", operation: "Operation", warm: "Talos warm", cold: "Talos cold", agentgrep: "agentgrep (process)", rg: "rg (process)",
    searchNote: (s) => `Repository of ${s.files} files, mean of ${s.runs}, ${s.runtime}. Talos runs inside the agent process after the background vocabulary build; agentgrep and rg are external processes, so their time includes process startup.` },
  "README.it.md": { summaryTitle: "In sintesi", summaryTokens: "Token effettivi rispetto a Talos", summaryNote: (n) => `I token effettivi sono la media geometrica dei ${n} scenari qui sotto, rispetto a Talos (1,00x); piu' basso e' meglio. In grassetto il valore migliore. Dettagli e avvertenze nelle sezioni seguenti.`, native: "nativo", startupCaveat: "Il primo frame di Talos e' un segnaposto disegnato prima di caricare l'app; i tasti digitati intanto vengono mostrati e passati alla TUI. Il tempo alla TUI completa non e' ancora misurato.",
    memoryTitle: "Memoria per sessione", firstSession: "Prima sessione", extraSession: "Ogni sessione in piu'", processes: "Processi",
    memoryNote: (m) => `PSS sommato di tutti i processi avviati dalle sessioni, da 1 a ${m.sessions} sessioni, mediana di ${m.rounds}. Per jcode conta solo il client (il suo server qui non parte), quindi non e' confrontabile: jcode.sh dichiara circa 10,4 MB per sessione in piu'.`,
    clientOnly: "solo client, non confrontabile",
    mermaidTitle: "Rendering Mermaid", diagram: "Diagramma", talosSvg: "Talos SVG", talosTerminal: "Talos terminale", mmdrLibrary: "mmdr libreria (dichiarato)", mmdrCli: "mmdr binario",
    mermaidNote: (m) => `Millisecondi per render nello stesso processo, media di ${m.iterations} (${m.runtime}). I valori della libreria mmdr sono quelli Criterion pubblicati; il binario mmdr include l'avvio del processo. Talos copre 4 tipi di diagramma, mmdr 23.`,
    unsupported: "non supportato",
    searchTitle: "Ricerca nel codice per agenti", operation: "Operazione", warm: "Talos a caldo", cold: "Talos a freddo", agentgrep: "agentgrep (processo)", rg: "rg (processo)",
    searchNote: (s) => `Repository di ${s.files} file, media di ${s.runs}, ${s.runtime}. Talos gira dentro il processo dell'agente dopo la costruzione dei vocabolari in background; agentgrep e rg sono processi esterni, quindi il loro tempo include l'avvio del processo.` },
  "README.es.md": { summaryTitle: "En resumen", summaryTokens: "Tokens efectivos frente a Talos", summaryNote: (n) => `Los tokens efectivos son la media geometrica de los ${n} escenarios de abajo, relativa a Talos (1,00x); menos es mejor. En negrita el mejor valor. Detalles y advertencias en las secciones siguientes.`, native: "nativo", startupCaveat: "El primer frame de Talos es un marcador dibujado antes de cargar la app; las teclas escritas mientras tanto se muestran y se pasan a la TUI. El tiempo hasta la TUI completa aun no se mide.",
    memoryTitle: "Memoria por sesion", firstSession: "Primera sesion", extraSession: "Cada sesion extra", processes: "Procesos",
    memoryNote: (m) => `Suma del PSS de todos los procesos que inician las sesiones, de 1 a ${m.sessions} sesiones, mediana de ${m.rounds}. En jcode solo se cuenta el cliente (su servidor no arranca aqui), asi que no es comparable: jcode.sh declara unos 10,4 MB por sesion extra.`,
    clientOnly: "solo cliente, no comparable",
    mermaidTitle: "Renderizado Mermaid", diagram: "Diagrama", talosSvg: "Talos SVG", talosTerminal: "Talos terminal", mmdrLibrary: "mmdr libreria (declarado)", mmdrCli: "mmdr binario",
    mermaidNote: (m) => `Milisegundos por render dentro del mismo proceso, media de ${m.iterations} (${m.runtime}). Los valores de la libreria mmdr son sus cifras Criterion publicadas; el binario mmdr incluye el arranque del proceso. Talos cubre 4 tipos de diagrama, mmdr 23.`,
    unsupported: "no soportado",
    searchTitle: "Busqueda de codigo para agentes", operation: "Operacion", warm: "Talos en caliente", cold: "Talos en frio", agentgrep: "agentgrep (proceso)", rg: "rg (proceso)",
    searchNote: (s) => `Repositorio de ${s.files} archivos, media de ${s.runs}, ${s.runtime}. Talos se ejecuta dentro del proceso del agente tras construir los vocabularios en segundo plano; agentgrep y rg son procesos externos, asi que su tiempo incluye el arranque.` },
  "README.de.md": { summaryTitle: "Auf einen Blick", summaryTokens: "Effektive Tokens relativ zu Talos", summaryNote: (n) => `Effektive Tokens sind das geometrische Mittel der ${n} Szenarien unten, relativ zu Talos (1,00x); weniger ist besser. Bester Wert fett. Details und Einschraenkungen in den folgenden Abschnitten.`, native: "nativ", startupCaveat: "Der erste Frame von Talos ist ein Platzhalter, der vor dem Laden der App gezeichnet wird; inzwischen getippte Tasten werden angezeigt und an die TUI weitergegeben. Die Zeit bis zur vollstaendigen TUI ist noch nicht gemessen.",
    memoryTitle: "Speicher pro Sitzung", firstSession: "Erste Sitzung", extraSession: "Jede weitere Sitzung", processes: "Prozesse",
    memoryNote: (m) => `Summe des PSS aller von den Sitzungen gestarteten Prozesse, 1 bis ${m.sessions} Sitzungen, Median aus ${m.rounds}. Bei jcode zaehlt nur der Client (sein Server startet hier nicht), daher nicht vergleichbar: jcode.sh nennt etwa 10,4 MB pro weiterer Sitzung.`,
    clientOnly: "nur Client, nicht vergleichbar",
    mermaidTitle: "Mermaid-Rendering", diagram: "Diagramm", talosSvg: "Talos SVG", talosTerminal: "Talos Terminal", mmdrLibrary: "mmdr Bibliothek (angegeben)", mmdrCli: "mmdr Binary",
    mermaidNote: (m) => `Millisekunden pro Rendering im selben Prozess, Mittel aus ${m.iterations} (${m.runtime}). Die Werte der mmdr-Bibliothek sind ihre veroeffentlichten Criterion-Zahlen; das mmdr-Binary enthaelt den Prozessstart. Talos deckt 4 Diagrammtypen ab, mmdr 23.`,
    unsupported: "nicht unterstuetzt",
    searchTitle: "Codesuche fuer Agenten", operation: "Operation", warm: "Talos warm", cold: "Talos kalt", agentgrep: "agentgrep (Prozess)", rg: "rg (Prozess)",
    searchNote: (s) => `Repository mit ${s.files} Dateien, Mittel aus ${s.runs}, ${s.runtime}. Talos laeuft im Agentenprozess nach dem Aufbau der Vokabulare im Hintergrund; agentgrep und rg sind externe Prozesse, ihre Zeit enthaelt also den Prozessstart.` },
};

const JCODE_CLAIMED = { firstFrameMs: 14.0, firstInputMs: 48.7, pssMb: 10.4, version: "0.92.14" };
let locale = "en-US";
const number = (value, digits = 0) => value === undefined || value === null ? undefined : Number(value).toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: "always" });
const median = (value) => typeof value === "number" ? value : value?.median;
const mean = (value) => typeof value === "number" ? value : value?.mean;
const talosVariant = (name, t) => ({ native: `Talos (${t.native})`, thin: "Talos (--thin)", "bun-dist": "Talos (Bun)", "node-dist": "Talos (Node)", "talos-bun": "Talos (Bun)", "talos-node": "Talos (Node)" })[name];
const ms = (value, digits) => value === undefined || value === null ? "-" : `${number(value, digits)} ms`;

function tokenRatio(store, id) {
  const ratios = Object.values(store.tokens?.scenarios ?? {}).flatMap(report => {
    const base = report.results.find(row => row.harness === "talos"), row = report.results.find(item => item.harness === id);
    return base?.valid && row?.valid ? [row.effectiveTokens / base.effectiveTokens] : [];
  });
  return ratios.length ? Math.exp(ratios.reduce((sum, value) => sum + Math.log(value), 0) / ratios.length) : undefined;
}

function summaryTable(store, t) {
  const scenarios = Object.keys(store.tokens?.scenarios ?? {}).length;
  if (!scenarios && !store.startup) return [];
  const memoryRow = id => store.memory?.report?.find(row => (row.target === "native" ? "talos" : row.target) === id);
  const rows = HARNESSES.map(([id, label]) => {
    const ratio = tokenRatio(store, id);
    const frame = median(store.startup?.harnesses?.[id]?.firstFrameMs);
    const memory = memoryRow(id);
    const extra = memory?.extraPerSessionMb ?? undefined;
    const memoryCell = extra === undefined || extra === null ? "-" : `${number(extra, 1)} MB${id === "jcode" ? ` _(${t.clientOnly})_` : ""}`;
    return { label, ratio, frame, memoryCell };
  });
  const best = (key) => Math.min(...rows.map(row => row[key]).filter(value => value !== undefined));
  const mark = (value, key, text) => value !== undefined && value === best(key) ? `**${text}**` : text;
  return [`#### ${t.summaryTitle}`, "", t.summaryNote(scenarios), "",
    `| ${t.harness} | ${t.summaryTokens} | ${t.frame} | ${t.extraSession} |`, "|---|---:|---:|---:|",
    ...rows.map(row => `| ${row.label} | ${row.ratio === undefined ? "-" : mark(row.ratio, "ratio", `${number(row.ratio, 2)}x`)} | ${row.frame === undefined ? "-" : mark(row.frame, "frame", `${number(row.frame, 1)} ms`)} | ${row.memoryCell} |`), ""];
}

function memoryTable(store, t) {
  const memory = store.memory;
  if (!memory?.report?.length) return [];
  const rows = memory.report.map(row => {
    const label = talosVariant(row.target, t) ?? HARNESSES.find(([id]) => id === row.target)?.[1] ?? row.target;
    const note = row.target === "jcode" ? ` _(${t.clientOnly})_` : "";
    return `| ${label}${note} | ${number(row.firstSessionMb, 1)} MB | ${row.extraPerSessionMb === null ? "-" : `${number(row.extraPerSessionMb, 1)} MB`} | ${row.totals?.[0]?.processes ?? "-"} |`;
  });
  return [`#### ${t.memoryTitle}`, "", t.memoryNote(memory), "", `| ${t.harness} | ${t.firstSession} | ${t.extraSession} | ${t.processes} |`, "|---|---:|---:|---:|", ...rows, ""];
}

function mermaidTable(store, t) {
  const mermaid = store.mermaid;
  if (!mermaid?.rows?.length) return [];
  const rows = mermaid.rows.map(row => row.supported === false
    ? `| ${row.case} | _${t.unsupported}_ | - | - | - |`
    : `| ${row.case} | ${ms(mean(row.svgMs), 3)} | ${ms(mean(row.terminalMs), 3)} | ${ms(row.mmdrLibraryMs, 2)} | ${row.mmdrCliMs?.error ? "-" : ms(mean(row.mmdrCliMs), 1)} |`);
  return [`#### ${t.mermaidTitle}`, "", t.mermaidNote(mermaid), "", `| ${t.diagram} | ${t.talosSvg} | ${t.talosTerminal} | ${t.mmdrLibrary} | ${t.mmdrCli} |`, "|---|---:|---:|---:|---:|", ...rows, ""];
}

function searchTables(store, t) {
  const reports = [store.search].flat().filter(report => report?.talos);
  if (!reports.length) return [];
  return [`#### ${t.searchTitle}`, "", ...reports.flatMap(report => {
    const rows = ["grep", "find", "outline"].map(op => `| ${op} | ${ms(mean(report.talos[op]?.warmMs), 2)} | ${ms(report.talos[op]?.coldMs, 1)} | ${ms(mean(report.agentgrepProcessMs?.[op]), 1)} | ${op === "grep" ? ms(mean(report.rgProcessMs), 1) : "-"} |`);
    return [t.searchNote(report), "", `| ${t.operation} | ${t.warm} | ${t.cold} | ${t.agentgrep} | ${t.rg} |`, "|---|---:|---:|---:|---:|", ...rows, ""];
  })];
}

function tokenTables(store, t) {
  const scenarios = Object.values(store.tokens?.scenarios ?? {}).sort((a, b) => Number(Boolean(a.realistic)) - Number(Boolean(b.realistic)) || a.turns - b.turns);
  if (!scenarios.length) return [`_${t.pending}_`];
  return scenarios.flatMap(report => {
    const rows = HARNESSES.filter(([id]) => id !== "jcode").map(([id, label]) => {
      const row = report.results.find(result => result.harness === id);
      if (!row?.valid) return `| ${label} | ${report.versions?.[id] ?? "-"} | - | - | - | - |`;
      const breaks = row.cacheBreakRuns ?? (row.cacheBreaks?.length ? 1 : 0);
      return `| ${label} | ${report.versions?.[id] ?? "-"} | ${number(row.inputTokens)} | **${number(row.effectiveTokens)}** | ${number(row.cacheHitRatio * 100, 1)}% | ${breaks} |`;
    });
    return [`**${report.turns} ${t.turns}${report.realistic ? ` · ${t.realistic}` : ""}**`, "", t.scenario(report), "",
      `| ${t.harness} | ${t.version} | ${t.input} | ${t.effective} | ${t.hit} | ${t.breaks} |`, "|---|---|---:|---:|---:|---:|", ...rows, ""];
  });
}

function startupTable(store, t) {
  const harnesses = store.startup?.harnesses ?? {};
  const cell = (value, suffix, digits, measured) => value !== undefined ? `${number(value, digits)} ${suffix}` : measured ? `_${t.noEcho}_` : `_${t.pending}_`;
  const variants = Object.keys(harnesses).filter(id => talosVariant(id, t));
  const order = HARNESSES.flatMap(entry => entry[0] === "talos" ? [entry, ...variants.map(id => [id, talosVariant(id, t)])] : [entry]);
  const rows = order.map(([id, label]) => {
    const measured = harnesses[id];
    if (!measured && id === "jcode") return `| jcode | ${JCODE_CLAIMED.version} | ${number(JCODE_CLAIMED.firstFrameMs, 1)} ms | ${number(JCODE_CLAIMED.firstInputMs, 1)} ms | ${number(JCODE_CLAIMED.pssMb, 1)} MB | _${t.claimed}_ |`;
    return `| ${label} | ${measured?.version ?? "-"} | ${cell(median(measured?.firstFrameMs), "ms", 1, false)} | ${cell(median(measured?.firstInputMs), "ms", 1, Boolean(measured))} | ${cell(median(measured?.pssMb), "MB", 1, Boolean(measured))} | ${measured?.runs ? `n=${measured.runs}` : ""} |`;
  });
  return [t.startupNote, "", `| ${t.harness} | ${t.version} | ${t.frame} | ${t.typed} | ${t.memory} | |`, "|---|---|---:|---:|---:|---|", ...rows, "", t.startupCaveat];
}

function section(store, t) {
  const tokenReport = Object.values(store.tokens?.scenarios ?? {})[0];
  const machine = store.startup?.machine ?? tokenReport?.machine;
  const dates = [tokenReport?.measuredAt, store.startup?.measuredAt].filter(Boolean).map(date => date.slice(0, 10));
  return [START, t.title, "", ...summaryTable(store, t), `#### ${t.tokens}`, "", ...tokenTables(store, t), t.pricing, "", `#### ${t.startup}`, "", ...startupTable(store, t), "",
    ...memoryTable(store, t), ...mermaidTable(store, t), ...searchTables(store, t),
    ...(machine ? [`${t.machine}: ${machine.cpu}, ${machine.os}${dates.length ? ` · ${t.measured} ${[...new Set(dates)].join(", ")}` : ""}`, ""] : []),
    `${t.reproduce}:`, "", "```sh", "node scripts/bench-tokens.mjs --runs 5 --turns 3 --save-results bench/results.json",
    "node scripts/bench-tokens.mjs --runs 3 --turns 8 --save-results bench/results.json",
    "node scripts/bench-tokens.mjs --runs 2 --turns 16 --save-results bench/results.json",
    "node scripts/bench-tokens.mjs --runs 2 --turns 8 --realistic --save-results bench/results.json",
    "node scripts/bench-tokens.mjs --runs 2 --turns 16 --realistic --save-results bench/results.json",
    "node scripts/bench-jcode.mjs --runs 10 --warm --jcode <bin> --cmd claude=<bin> --cmd opencode=<bin> --save-results bench/results.json",
    "node scripts/bench-memory.mjs --sessions 3 --rounds 3 --settle 4",
    "node scripts/bench-mermaid.mjs --fixtures <mmdr>/benches/fixtures --mmdr <bin>",
    "bun scripts/bench-code-search.mjs --runs 20 --agentgrep <bin>",
    "node scripts/bench-readme.mjs", "```", END].join("\n");
}

const FULL_TEXT = Object.fromEntries(Object.entries(TEXT).map(([file, text]) => [file, { ...text, ...EXTRA[file] }]));

export function renderReadme(text, store, t) {
  locale = t.locale ?? "en-US";
  const block = section(store, t);
  const start = text.indexOf(START), end = text.indexOf(END);
  if (start >= 0 && end > start) return text.slice(0, start) + block + text.slice(end + END.length);
  const anchor = text.indexOf(t.anchor);
  if (anchor < 0) throw new Error(`anchor ${t.anchor} not found`);
  return text.slice(0, anchor) + block + "\n\n" + text.slice(anchor);
}

export const README_TEXT = FULL_TEXT;
export const BENCH_MARKERS = { start: START, end: END };

function main() {
  const store = existsSync(resultsPath) ? JSON.parse(readFileSync(resultsPath, "utf8")) : {};
  const stale = [];
  for (const [file, t] of Object.entries(FULL_TEXT)) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    const before = readFileSync(path, "utf8");
    const after = renderReadme(before, store, t);
    if (after === before) continue;
    if (check) stale.push(file); else writeFileSync(path, after);
  }
  if (check && stale.length) { console.error(`README benchmark section out of date: ${stale.join(", ")}`); process.exit(1); }
  console.log(check ? "README benchmark sections up to date" : `README benchmark sections written from ${resultsPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
