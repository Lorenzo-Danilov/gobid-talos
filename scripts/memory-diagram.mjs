import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const MEMORY_TEXT = {
  en: {
    title: "How Talos remembers",
    subtitle: "The model reads a small window every turn. Everything else waits on disk and comes back only when needed.",
    meter: "The two numbers in the footer",
    activeLabel: "active", activeNote: "read by the model every turn, the part you pay for",
    archiveLabel: "archive", archiveNote: "kept on disk, free until recalled, can exceed the window",
    windowLabel: "model window",
    window: "Model window", windowNote: "sent every turn",
    disk: "On disk", diskNote: "~/.talos/projects/<project>/",
    pinned: ["Always loaded", "prompt, AGENTS.md, MEMORY.md index, goal, plan"], pinnedLabel: "pinned",
    active: [
      ["Recent turns", "messages, answers, latest tool results"],
      ["Summaries and references", "compacted history, ids of archived outputs"],
      ["Recalled memories", "full memory files, only when relevant"],
      ["Code context", "code map results and wiki notes"],
      ["Tool calls", "commands name secrets, never see them"],
    ],
    index: ["*.talosmem", "searchable graph over sessions and code map"],
    stores: [
      ["sessions/", "every turn as a tree: /rewind, resume"],
      ["tool outputs", "old large outputs, full text by id"],
      ["memory/", "one .md per fact, listed in MEMORY.md"],
      ["code-wiki/", "files, symbols, imports, wiki notes"],
      ["vault/", "secrets, AES-256-GCM, owner-only key"],
    ],
    out: ["compaction", "archive", "memory_save", "build \u00b7 note", "names only"],
    back: ["recall", "output_page", "memory_read", "code_map", "env vars"],
    save: "saved to disk", load: "brought back",
    footer: "Secret values never enter the context: commands receive them as environment variables and any echo is masked.",
  },
  it: {
    title: "Come ricorda Talos",
    subtitle: "Il modello legge una finestra piccola a ogni turno. Il resto aspetta su disco e torna solo quando serve.",
    meter: "I due numeri del footer",
    activeLabel: "attivo", activeNote: "letto dal modello a ogni turno, la parte che paghi",
    archiveLabel: "archivio", archiveNote: "su disco, gratis finch\u00e9 non serve, pu\u00f2 superare la finestra",
    windowLabel: "finestra del modello",
    window: "Finestra del modello", windowNote: "inviata a ogni turno",
    disk: "Su disco", diskNote: "~/.talos/projects/<progetto>/",
    pinned: ["Sempre caricato", "prompt, AGENTS.md, indice MEMORY.md, obiettivo"], pinnedLabel: "fisso",
    active: [
      ["Turni recenti", "messaggi, risposte, ultimi risultati"],
      ["Riassunti e riferimenti", "cronologia compattata, id degli output"],
      ["Memorie richiamate", "file di memoria interi, solo se servono"],
      ["Contesto del codice", "risultati della code map e note wiki"],
      ["Chiamate agli strumenti", "i comandi nominano i segreti, non li vedono"],
    ],
    index: ["*.talosmem", "grafo di ricerca su sessioni e code map"],
    stores: [
      ["sessions/", "ogni turno in un albero: /rewind, ripresa"],
      ["output strumenti", "output vecchi e grandi, testo intero per id"],
      ["memory/", "un .md per fatto, elencato in MEMORY.md"],
      ["code-wiki/", "file, simboli, import, note wiki"],
      ["vault/", "segreti, AES-256-GCM, chiave solo tua"],
    ],
    out: ["compattazione", "archiviazione", "memory_save", "build \u00b7 note", "solo nomi"],
    back: ["recall", "output_page", "memory_read", "code_map", "variabili env"],
    save: "salvato su disco", load: "riportato",
    footer: "I valori segreti non entrano mai nel contesto: i comandi li ricevono come variabili d'ambiente e ogni eco viene mascherato.",
  },
  es: {
    title: "C\u00f3mo recuerda Talos",
    subtitle: "El modelo lee una ventana peque\u00f1a en cada turno. El resto espera en disco y vuelve solo cuando hace falta.",
    meter: "Los dos n\u00fameros del pie",
    activeLabel: "activos", activeNote: "lo lee el modelo en cada turno, la parte que pagas",
    archiveLabel: "archivo", archiveNote: "en disco, gratis hasta que se usa, puede superar la ventana",
    windowLabel: "ventana del modelo",
    window: "Ventana del modelo", windowNote: "se env\u00eda en cada turno",
    disk: "En disco", diskNote: "~/.talos/projects/<proyecto>/",
    pinned: ["Siempre cargado", "prompt, AGENTS.md, \u00edndice MEMORY.md, objetivo"], pinnedLabel: "fijo",
    active: [
      ["Turnos recientes", "mensajes, respuestas, \u00faltimos resultados"],
      ["Res\u00famenes y referencias", "historial compactado, ids de salidas"],
      ["Memorias recuperadas", "archivos de memoria, solo si hacen falta"],
      ["Contexto del c\u00f3digo", "resultados del code map y notas wiki"],
      ["Llamadas a herramientas", "nombran los secretos, no los ven"],
    ],
    index: ["*.talosmem", "grafo de b\u00fasqueda sobre sesiones y code map"],
    stores: [
      ["sessions/", "cada turno en un \u00e1rbol: /rewind, reanudar"],
      ["salidas", "salidas viejas y grandes, texto por id"],
      ["memory/", "un .md por dato, listado en MEMORY.md"],
      ["code-wiki/", "archivos, s\u00edmbolos, imports, notas"],
      ["vault/", "secretos, AES-256-GCM, clave solo tuya"],
    ],
    out: ["compactaci\u00f3n", "archivado", "memory_save", "build \u00b7 note", "solo nombres"],
    back: ["recall", "output_page", "memory_read", "code_map", "variables env"],
    save: "guardado en disco", load: "recuperado",
    footer: "Los valores secretos nunca entran en el contexto: los comandos los reciben como variables de entorno y cualquier eco se enmascara.",
  },
  de: {
    title: "Wie Talos sich erinnert",
    subtitle: "Das Modell liest jede Runde ein kleines Fenster. Der Rest wartet auf der Platte und kommt nur bei Bedarf zur\u00fcck.",
    meter: "Die zwei Zahlen in der Fu\u00dfzeile",
    activeLabel: "aktiv", activeNote: "liest das Modell jede Runde, der Teil, den du bezahlst",
    archiveLabel: "Archiv", archiveNote: "auf der Platte, kostenlos bis zum Abruf, darf gr\u00f6\u00dfer sein",
    windowLabel: "Modellfenster",
    window: "Modellfenster", windowNote: "jede Runde gesendet",
    disk: "Auf der Platte", diskNote: "~/.talos/projects/<projekt>/",
    pinned: ["Immer geladen", "Prompt, AGENTS.md, MEMORY.md-Index, Ziel, Plan"], pinnedLabel: "fest",
    active: [
      ["Letzte Runden", "Nachrichten, Antworten, letzte Ergebnisse"],
      ["Zusammenfassungen", "kompakter Verlauf, IDs der Ausgaben"],
      ["Abgerufene Erinnerungen", "ganze Dateien, nur bei Bedarf"],
      ["Code-Kontext", "Code-Map-Treffer und Wiki-Notizen"],
      ["Werkzeugaufrufe", "nennen Geheimnisse, sehen sie nie"],
    ],
    index: ["*.talosmem", "Suchgraph \u00fcber Sitzungen und Code-Map"],
    stores: [
      ["sessions/", "jede Runde als Baum: /rewind, Fortsetzen"],
      ["Ausgaben", "alte gro\u00dfe Ausgaben, Volltext per ID"],
      ["memory/", "eine .md pro Fakt, gelistet in MEMORY.md"],
      ["code-wiki/", "Dateien, Symbole, Imports, Notizen"],
      ["vault/", "Geheimnisse, AES-256-GCM, eigener Schl\u00fcssel"],
    ],
    out: ["Kompaktierung", "Auslagerung", "memory_save", "build \u00b7 note", "nur Namen"],
    back: ["recall", "output_page", "memory_read", "code_map", "Env-Variablen"],
    save: "gespeichert", load: "zur\u00fcckgeholt",
    footer: "Geheime Werte kommen nie in den Kontext: Befehle erhalten sie als Umgebungsvariablen, und jedes Echo wird maskiert.",
  },
};

export const TALOSMEM_TEXT = {
  en: {
    title: "Inside a .talosmem file",
    subtitle: "The searchable graph behind recall and code map search: one file per session scope and one per code map.",
    fileTitle: "On disk: one keyframe plus small deltas",
    parts: ["header", "keyframe: the whole graph, compact", "delta: one change", "next change"],
    file: [
      "Append-only: each change is a small delta with a CRC32, synced to disk at once.",
      "When the deltas reach about 25% of the graph, a fresh keyframe is written atomically.",
      "On open, a damaged tail is cut away, so the last good state always loads.",
    ],
    graphTitle: "In memory: topics, items and links",
    topics: ["auth", "deploy", "readme"],
    kinds: ["decision", "note", "task", "event", "file"],
    link: "link", mention: "mention",
    whatTitle: "What goes in",
    what: ["decisions, notes, tasks, session events", "files, symbols and wiki notes of code maps", "similar items form topics of up to 64"],
    whereTitle: "Where and how big",
    where: ["sessions/<scope>/memoria-*.talosmem", "code-wiki/maps/<map>.talosmem", "64 MB per file, about 90 MB of RAM", "unused items expire with retention"],
    recallTitle: "Recall: from a question to the right items",
    steps: [
      ["Words", "split the question and add synonyms"],
      ["Topics", "pick the best topics and rare words"],
      ["Items", "rank the items inside those topics"],
      ["Links", "follow graph links to neighbours"],
    ],
    result: "results, widened if too few",
  },
  it: {
    title: "Dentro un file .talosmem",
    subtitle: "Il grafo di ricerca dietro recall e la ricerca nella code map: un file per ambito di sessione e uno per code map.",
    fileTitle: "Su disco: un keyframe pi\u00f9 piccoli delta",
    parts: ["header", "keyframe: tutto il grafo, compatto", "delta: una modifica", "prossima modifica"],
    file: [
      "Solo in aggiunta: ogni modifica \u00e8 un piccolo delta con CRC32, scritto subito su disco.",
      "Quando i delta arrivano a circa il 25% del grafo, si riscrive un keyframe in modo atomico.",
      "All'apertura una coda rovinata viene tagliata: si carica sempre l'ultimo stato buono.",
    ],
    graphTitle: "In memoria: argomenti, elementi e collegamenti",
    topics: ["auth", "deploy", "readme"],
    kinds: ["decisione", "nota", "attivit\u00e0", "evento", "file"],
    link: "collegamento", mention: "menzione",
    whatTitle: "Cosa ci entra",
    what: ["decisioni, note, attivit\u00e0, eventi", "file, simboli e note wiki delle code map", "elementi simili in argomenti fino a 64"],
    whereTitle: "Dove e quanto pesa",
    where: ["sessions/<ambito>/memoria-*.talosmem", "code-wiki/maps/<mappa>.talosmem", "64 MB per file, circa 90 MB di RAM", "ci\u00f2 che non si usa scade"],
    recallTitle: "Recall: da una domanda agli elementi giusti",
    steps: [
      ["Parole", "divide la domanda e aggiunge sinonimi"],
      ["Argomenti", "sceglie i migliori e le parole rare"],
      ["Elementi", "ordina gli elementi di quegli argomenti"],
      ["Collegamenti", "segue gli archi verso i vicini"],
    ],
    result: "risultati, allargati se pochi",
  },
  es: {
    title: "Dentro de un archivo .talosmem",
    subtitle: "El grafo de b\u00fasqueda detr\u00e1s de recall y del code map: un archivo por \u00e1mbito de sesi\u00f3n y uno por code map.",
    fileTitle: "En disco: un keyframe m\u00e1s peque\u00f1os deltas",
    parts: ["cabecera", "keyframe: todo el grafo, compacto", "delta: un cambio", "pr\u00f3ximo cambio"],
    file: [
      "Solo se a\u00f1ade: cada cambio es un delta peque\u00f1o con CRC32, escrito al momento en disco.",
      "Cuando los deltas llegan a un 25% del grafo, se reescribe un keyframe de forma at\u00f3mica.",
      "Al abrir, una cola da\u00f1ada se corta: siempre se carga el \u00faltimo estado bueno.",
    ],
    graphTitle: "En memoria: temas, elementos y enlaces",
    topics: ["auth", "deploy", "readme"],
    kinds: ["decisi\u00f3n", "nota", "tarea", "evento", "archivo"],
    link: "enlace", mention: "menci\u00f3n",
    whatTitle: "Qu\u00e9 entra",
    what: ["decisiones, notas, tareas, eventos", "archivos, s\u00edmbolos y notas del code map", "lo parecido forma temas de hasta 64"],
    whereTitle: "D\u00f3nde y cu\u00e1nto ocupa",
    where: ["sessions/<\u00e1mbito>/memoria-*.talosmem", "code-wiki/maps/<mapa>.talosmem", "64 MB por archivo, unos 90 MB de RAM", "lo que no se usa caduca"],
    recallTitle: "Recall: de una pregunta a los elementos correctos",
    steps: [
      ["Palabras", "divide la pregunta y a\u00f1ade sin\u00f3nimos"],
      ["Temas", "elige los mejores y las palabras raras"],
      ["Elementos", "ordena los elementos de esos temas"],
      ["Enlaces", "sigue los enlaces hacia vecinos"],
    ],
    result: "resultados, ampliados si son pocos",
  },
  de: {
    title: "Im Inneren einer .talosmem-Datei",
    subtitle: "Der Suchgraph hinter recall und der Code-Map-Suche: eine Datei pro Sitzungsbereich und eine pro Code-Map.",
    fileTitle: "Auf der Platte: ein Keyframe plus kleine Deltas",
    parts: ["Header", "Keyframe: der ganze Graph, kompakt", "Delta: eine \u00c4nderung", "n\u00e4chste \u00c4nderung"],
    file: [
      "Nur anh\u00e4ngen: jede \u00c4nderung ist ein kleines Delta mit CRC32, sofort auf die Platte geschrieben.",
      "Erreichen die Deltas etwa 25% des Graphen, wird ein neuer Keyframe atomar geschrieben.",
      "Beim \u00d6ffnen wird ein besch\u00e4digtes Ende abgeschnitten: der letzte gute Stand l\u00e4dt immer.",
    ],
    graphTitle: "Im Speicher: Themen, Eintr\u00e4ge und Verbindungen",
    topics: ["auth", "deploy", "readme"],
    kinds: ["Entscheidung", "Notiz", "Aufgabe", "Ereignis", "Datei"],
    link: "Verbindung", mention: "Erw\u00e4hnung",
    whatTitle: "Was hineinkommt",
    what: ["Entscheidungen, Notizen, Aufgaben", "Dateien, Symbole, Notizen der Code-Maps", "\u00c4hnliches bildet Themen bis 64"],
    whereTitle: "Wo und wie gro\u00df",
    where: ["sessions/<bereich>/memoria-*.talosmem", "code-wiki/maps/<map>.talosmem", "64 MB pro Datei, etwa 90 MB RAM", "Ungenutztes verf\u00e4llt"],
    recallTitle: "Recall: von der Frage zu den richtigen Eintr\u00e4gen",
    steps: [
      ["W\u00f6rter", "Frage zerlegen, Synonyme dazu"],
      ["Themen", "beste Themen und seltene W\u00f6rter"],
      ["Eintr\u00e4ge", "Eintr\u00e4ge dieser Themen ordnen"],
      ["Verbindungen", "Kanten zu Nachbarn folgen"],
    ],
    result: "Ergebnisse, erweitert wenn zu wenige",
  },
};

const STYLE = [
  "<style>",
  "svg{--canvas:#ffffff;--subtle:#f6f8fa;--border:#d0d7de;--muted-border:#d8dee4;--fg:#1f2328;--muted:#59636e;",
  "--accent:#0969da;--accent-subtle:#ddf4ff;--accent-border:#54aeff;--success:#1a7f37;--attention:#9a6700;--attention-subtle:#fff8c5;",
  "--attention-border:#d4a72c;--done:#8250df;--danger:#d1242f;--danger-subtle:#ffebe9;--danger-border:#ff8182;--neutral:#818b98;--track:#eaeef2}",
  "@media (prefers-color-scheme:dark){svg{--canvas:#0d1117;--subtle:#151b23;--border:#3d444d;--muted-border:#2f353d;--fg:#f0f6fc;--muted:#9198a1;",
  "--accent:#4493f8;--accent-subtle:#388bfd1a;--accent-border:#1f6feb;--success:#3fb950;--attention:#d29922;--attention-subtle:#bb800926;",
  "--attention-border:#9e6a03;--done:#ab7df8;--danger:#f85149;--danger-subtle:#f851491a;--danger-border:#da3633;--neutral:#656c76;--track:#262c36}}",
  "text{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif;fill:var(--fg)}",
  ".mono{font-family:ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,monospace}",
  ".canvas{fill:var(--canvas)}.box{fill:var(--canvas);stroke:var(--border)}.head{fill:var(--subtle)}.sep{stroke:var(--muted-border)}.rule{stroke:var(--border)}",
  ".fg{fill:var(--fg)}.muted{fill:var(--muted)}.accent{fill:var(--accent)}.success{fill:var(--success)}.attention{fill:var(--attention)}.done{fill:var(--done)}",
  ".danger{fill:var(--danger)}.neutral{fill:var(--neutral)}.track{fill:var(--track)}",
  ".label{fill:var(--canvas);stroke:var(--border)}.label-accent{fill:var(--accent-subtle);stroke:var(--accent-border)}",
  ".label-attention{fill:var(--attention-subtle);stroke:var(--attention-border)}.flash{fill:var(--danger-subtle);stroke:var(--danger-border)}",
  ".pinned{fill:var(--attention-subtle)}.line{stroke:var(--neutral)}.line-accent{stroke:var(--accent)}.topic{fill:var(--subtle);stroke:var(--border)}",
  ".dot-ring{stroke:var(--canvas)}",
  "</style>",
].join("\n");

const escape = value => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const KIND_CLASS = ["attention", "success", "accent", "done", "neutral"];

function text(x, y, value, { size = 14, weight = 400, cls = "fg", anchor = "start", mono = false } = {}) {
  const classes = [cls, mono ? "mono" : ""].filter(Boolean).join(" ");
  return `<text x="${x}" y="${y}" font-size="${size}"${weight !== 400 ? ` font-weight="${weight}"` : ""} class="${classes}"${anchor !== "start" ? ` text-anchor="${anchor}"` : ""}>${escape(value)}</text>`;
}

const textWidth = (value, size, mono) => value.length * size * (mono ? 0.61 : 0.55);

function label(x, y, value, { kind = "", anchor = "start", mono = false } = {}) {
  const width = Math.round(textWidth(value, 12, mono) + 16);
  const left = anchor === "middle" ? x - width / 2 : x;
  const cls = kind ? `label-${kind}` : "label";
  const color = kind === "accent" ? "accent" : kind === "attention" ? "attention" : "muted";
  return [
    `<rect x="${left}" y="${y - 10}" width="${width}" height="20" rx="10" class="canvas"/>`,
    `<rect x="${left}" y="${y - 10}" width="${width}" height="20" rx="10" class="${cls}"/>`,
    text(left + width / 2, y + 4, value, { size: 12, weight: 500, cls: color, anchor: "middle", mono }),
  ].join("\n");
}

function box(x, y, w, h, title, { counter, note, noteMono = false } = {}) {
  const out = [
    `<rect x="${x + 0.5}" y="${y + 0.5}" width="${w - 1}" height="${h - 1}" rx="6" class="box"/>`,
    `<path d="M${x + 1} ${y + 40} V${y + 7} Q${x + 1} ${y + 1} ${x + 7} ${y + 1} H${x + w - 7} Q${x + w - 1} ${y + 1} ${x + w - 1} ${y + 7} V${y + 40} Z" class="head"/>`,
    `<line x1="${x}" y1="${y + 40.5}" x2="${x + w}" y2="${y + 40.5}" class="rule"/>`,
  ];
  let titleX = x + 16;
  if (counter !== undefined) {
    out.push(`<circle cx="${x + 26}" cy="${y + 20}" r="10" class="track"/>`, text(x + 26, y + 24, String(counter), { size: 12, weight: 600, anchor: "middle" }));
    titleX = x + 44;
  }
  out.push(text(titleX, y + 25, title, { size: 14, weight: 600 }));
  if (note) out.push(text(x + w - 16, y + 25, note, { size: 12, cls: "muted", anchor: "end", mono: noteMono }));
  return out.join("\n");
}

function folder(x, y, cls) {
  return `<path d="M${x} ${y + 2.5} q0 -1.5 1.5 -1.5 h4 l1.5 2 h7.5 q1.5 0 1.5 1.5 v8 q0 1.5 -1.5 1.5 h-13 q-1.5 0 -1.5 -1.5 z" class="${cls}"/>`;
}

function page(width, height, title, subtitle) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(title)}">`,
    STYLE,
    "<defs>",
    '<marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" class="neutral"/></marker>',
    '<marker id="arrow-accent" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" class="accent"/></marker>',
    "</defs>",
    `<rect width="${width}" height="${height}" rx="6" class="canvas"/>`,
    text(0, 26, title, { size: 22, weight: 600 }),
    text(0, 50, subtitle, { size: 14, cls: "muted" }),
    `<line x1="0" y1="66.5" x2="${width}" y2="66.5" class="sep"/>`,
  ];
}

export function renderMemoryDiagram(t) {
  const width = 960, height = 696;
  const parts = page(width, height, t.title, t.subtitle);
  parts.push(box(0, 86, width, 124, t.meter));
  const barX = 600, barW = 330;
  const meterRow = (y, name, note, kind) => parts.push(label(16, y, name, { kind }), text(16 + textWidth(name, 12, false) + 30, y + 5, note, { size: 13, cls: "muted" }));
  meterRow(146, t.activeLabel, t.activeNote, "accent");
  meterRow(184, t.archiveLabel, t.archiveNote, "");
  parts.push(
    text(barX, 128, t.windowLabel, { size: 11, cls: "muted" }),
    `<rect x="${barX}" y="141" width="220" height="10" rx="5" class="track"/>`,
    `<rect x="${barX}" y="141" width="96" height="10" rx="5" class="accent"/>`,
    `<rect x="${barX}" y="179" width="${barW}" height="10" rx="5" class="neutral" opacity="0.55"/>`,
    `<line x1="${barX + 220.5}" y1="134" x2="${barX + 220.5}" y2="196" class="line" stroke-dasharray="3 3"/>`,
  );
  const top = 232, colW = 372, rowH = 56, rows = 6, boxH = 40 + rows * rowH;
  const left = 0, right = width - colW;
  parts.push(box(left, top, colW, boxH, t.window, { note: t.windowNote }), box(right, top, colW, boxH, t.disk, { note: t.diskNote, noteMono: true }));
  const rowY = index => top + 40 + index * rowH;
  parts.push(`<rect x="${left + 1}" y="${rowY(0) + 1}" width="${colW - 2}" height="${rowH - 1}" class="pinned"/>`);
  const leftRows = [t.pinned, ...t.active], rightRows = [t.index, ...t.stores];
  const storeClass = ["accent", "attention", "neutral", "success", "done", "danger"];
  for (let index = 0; index < rows; index++) {
    const y = rowY(index);
    if (index) parts.push(`<line x1="${left}" y1="${y + 0.5}" x2="${left + colW}" y2="${y + 0.5}" class="sep"/>`, `<line x1="${right}" y1="${y + 0.5}" x2="${right + colW}" y2="${y + 0.5}" class="sep"/>`);
    const [name, detail] = leftRows[index];
    parts.push(text(left + 16, y + 24, name, { size: 14, weight: 600 }), text(left + 16, y + 43, detail, { size: 12, cls: "muted" }));
    if (index === 0) parts.push(label(left + colW - 16 - (textWidth(t.pinnedLabel, 12, false) + 16), y + 20, t.pinnedLabel, { kind: "attention" }));
    const [store, info] = rightRows[index];
    const isFolder = store.endsWith("/");
    parts.push(
      isFolder ? folder(right + 16, y + 12, storeClass[index]) : `<rect x="${right + 17}" y="${y + 12}" width="14" height="16" rx="2" class="${storeClass[index]}"/>`,
      text(right + 42, y + 25, store, { size: 14, weight: 600, mono: index !== 2 }),
      text(right + 42, y + 43, info, { size: 12, cls: "muted" }),
    );
  }
  const from = left + colW + 10, to = right - 10, middle = (from + to) / 2;
  for (let index = 1; index < rows; index++) {
    const y = rowY(index) + rowH / 2;
    parts.push(
      `<path d="M${from} ${y - 9} H${to}" class="line" stroke-width="1.5" fill="none" marker-end="url(#arrow)"/>`,
      `<path d="M${to} ${y + 9} H${from}" class="line-accent" stroke-width="1.5" fill="none" marker-end="url(#arrow-accent)"/>`,
      label(middle, y - 9, t.out[index - 1], { anchor: "middle" }),
      label(middle, y + 9, t.back[index - 1], { kind: "accent", anchor: "middle", mono: true }),
    );
  }
  const legendY = rowY(0) + rowH / 2;
  parts.push(
    `<path d="M${from + 4} ${legendY - 9} h18" class="line" stroke-width="1.5" marker-end="url(#arrow)"/>`, text(from + 30, legendY - 5, t.save, { size: 12, cls: "muted" }),
    `<path d="M${from + 22} ${legendY + 13} h-18" class="line-accent" stroke-width="1.5" marker-end="url(#arrow-accent)"/>`, text(from + 30, legendY + 17, t.load, { size: 12, cls: "accent" }),
  );
  const flashY = top + boxH + 20;
  parts.push(
    `<rect x="0.5" y="${flashY + 0.5}" width="${width - 1}" height="45" rx="6" class="flash"/>`,
    `<circle cx="22" cy="${flashY + 23}" r="7" fill="none" class="line" style="stroke:var(--danger)" stroke-width="1.5"/>`,
    `<rect x="21.2" y="${flashY + 18}" width="1.6" height="6" class="danger"/>`,
    `<circle cx="22" cy="${flashY + 27}" r="1" class="danger"/>`,
    text(40, flashY + 28, t.footer, { size: 13 }),
    "</svg>",
  );
  return parts.join("\n") + "\n";
}

const NODES = [
  [0, 92, 384, 0], [0, 140, 350, 1], [0, 128, 420, 2], [0, 178, 398, 0], [0, 168, 452, 4],
  [1, 300, 360, 2], [1, 352, 392, 3], [1, 312, 430, 0], [1, 268, 412, 1],
  [2, 468, 380, 1], [2, 512, 418, 4], [2, 462, 438, 3],
];
const EDGES = [[0, 1, 1], [0, 2, 1], [1, 3, 1], [3, 4, 0], [2, 3, 1], [5, 6, 1], [5, 7, 1], [7, 8, 0], [5, 8, 1], [9, 10, 1], [10, 11, 1], [3, 8, 0], [6, 9, 0]];
const TOPICS = [[138, 400, 74], [310, 396, 64], [486, 410, 58]];

export function renderTalosmemDiagram(t) {
  const width = 960, height = 846;
  const parts = page(width, height, t.title, t.subtitle);
  parts.push(box(0, 86, width, 214, t.fileTitle, { counter: 1 }));
  const barY = 150, barX = 16, barW = width - 32;
  const shares = [0.07, 0.52, 0.05, 0.05, 0.05, 0.05, 0.05, 0.16];
  const classes = ["neutral", "attention", "accent", "accent", "accent", "accent", "accent", "track"];
  parts.push(`<rect x="${barX}" y="${barY}" width="${barW}" height="10" rx="5" class="track"/>`);
  let at = barX;
  shares.forEach((share, index) => {
    const w = barW * share;
    if (index < shares.length - 1) parts.push(`<rect x="${at.toFixed(1)}" y="${barY}" width="${(w - 2).toFixed(1)}" height="10" rx="${index === 0 ? 5 : 1}" class="${classes[index]}"/>`);
    at += w;
  });
  parts.push(`<rect x="${(barX + barW * 0.84).toFixed(1)}" y="${barY}" width="${(barW * 0.16).toFixed(1)}" height="10" rx="5" fill="none" class="line" stroke-dasharray="3 3"/>`);
  let legendX = barX;
  [["neutral", t.parts[0]], ["attention", t.parts[1]], ["accent", t.parts[2]], ["track", t.parts[3]]].forEach(([cls, name]) => {
    parts.push(cls === "track" ? `<circle cx="${legendX + 4}" cy="${barY + 30}" r="3.5" fill="none" class="line" stroke-dasharray="2 1.5"/>` : `<circle cx="${legendX + 4}" cy="${barY + 30}" r="4" class="${cls}"/>`, text(legendX + 14, barY + 34, name, { size: 12, cls: "muted" }));
    legendX += 14 + textWidth(name, 12, false) + 26;
  });
  t.file.forEach((line, index) => {
    const y = 226 + index * 22;
    parts.push(`<circle cx="21" cy="${y - 4}" r="2.5" class="muted"/>`, text(32, y, line, { size: 13 }));
  });
  const graphTop = 320, dy = 52;
  parts.push(box(0, graphTop, width, 300, t.graphTitle, { counter: 2 }));
  TOPICS.forEach(([cx, cy, r], index) => parts.push(
    `<circle cx="${cx}" cy="${cy + dy}" r="${r}" class="topic" stroke-dasharray="4 3"/>`,
    label(cx, cy + dy - r, `K${index} \u00b7 ${t.topics[index]}`, { kind: "attention", anchor: "middle", mono: true }),
  ));
  for (const [a, b, strong] of EDGES) {
    const [, x1, y1] = NODES[a], [, x2, y2] = NODES[b];
    parts.push(`<line x1="${x1}" y1="${y1 + dy}" x2="${x2}" y2="${y2 + dy}" class="line" stroke-width="${strong ? 1.6 : 1.2}"${strong ? "" : ' stroke-dasharray="3 3"'}/>`);
  }
  for (const [, cx, cy, kind] of NODES) parts.push(`<circle cx="${cx}" cy="${cy + dy}" r="7" class="${KIND_CLASS[kind]} dot-ring" stroke-width="2"/>`);
  let kindX = 16;
  t.kinds.forEach((name, index) => {
    parts.push(`<circle cx="${kindX + 4}" cy="${graphTop + 268}" r="4" class="${KIND_CLASS[index]}"/>`, text(kindX + 14, graphTop + 272, name, { size: 12, cls: "muted" }));
    kindX += 14 + textWidth(name, 12, false) + 22;
  });
  parts.push(
    `<line x1="${kindX + 6}" y1="${graphTop + 268}" x2="${kindX + 30}" y2="${graphTop + 268}" class="line" stroke-width="1.6"/>`,
    text(kindX + 36, graphTop + 272, t.link, { size: 12, cls: "muted" }),
    `<line x1="${kindX + 52 + textWidth(t.link, 12, false)}" y1="${graphTop + 268}" x2="${kindX + 76 + textWidth(t.link, 12, false)}" y2="${graphTop + 268}" class="line" stroke-width="1.2" stroke-dasharray="3 3"/>`,
    text(kindX + 82 + textWidth(t.link, 12, false), graphTop + 272, t.mention, { size: 12, cls: "muted" }),
  );
  const side = 610;
  parts.push(`<line x1="${side - 20.5}" y1="${graphTop + 56}" x2="${side - 20.5}" y2="${graphTop + 244}" class="sep"/>`);
  const list = (y, title, lines, monoCount) => {
    parts.push(text(side, y, title, { size: 14, weight: 600 }));
    lines.forEach((line, index) => parts.push(`<circle cx="${side + 3}" cy="${y + 22 + index * 21}" r="2.5" class="muted"/>`, text(side + 14, y + 26 + index * 21, line, { size: 12.5, cls: index < monoCount ? "fg" : "muted", mono: index < monoCount })));
  };
  list(graphTop + 74, t.whatTitle, t.what, 0);
  list(graphTop + 164, t.whereTitle, t.where, 2);
  const recallTop = 640;
  parts.push(box(0, recallTop, width, 206, t.recallTitle, { counter: 3 }));
  const stepW = 210, gap = 26, stepY = recallTop + 60, stepH = 84;
  t.steps.forEach(([name, detail], index) => {
    const sx = 16 + index * (stepW + gap);
    parts.push(
      `<rect x="${sx + 0.5}" y="${stepY + 0.5}" width="${stepW - 1}" height="${stepH - 1}" rx="6" class="box"/>`,
      `<circle cx="${sx + 22}" cy="${stepY + 24}" r="11" class="accent"/>`,
      `<text x="${sx + 22}" y="${stepY + 28}" font-size="12" font-weight="600" text-anchor="middle" style="fill:var(--canvas)">${index + 1}</text>`,
      text(sx + 42, stepY + 29, name, { size: 14, weight: 600 }),
      ...wrap(detail, 30).slice(0, 2).map((line, row) => text(sx + 14, stepY + 56 + row * 17, line, { size: 12, cls: "muted" })),
    );
    if (index < t.steps.length - 1) parts.push(`<path d="M${sx + stepW + 3} ${stepY + stepH / 2} H${sx + stepW + gap - 3}" class="line-accent" stroke-width="1.5" fill="none" marker-end="url(#arrow-accent)"/>`);
  });
  const lastX = 16 + 3 * (stepW + gap) + stepW / 2;
  parts.push(
    `<path d="M${lastX} ${stepY + stepH + 3} V${stepY + stepH + 20}" class="line-accent" stroke-width="1.5" fill="none" marker-end="url(#arrow-accent)"/>`,
    label(lastX, stepY + stepH + 34, t.result, { kind: "accent", anchor: "middle" }),
    "</svg>",
  );
  return parts.join("\n") + "\n";
}

function wrap(value, max) {
  const lines = [];
  for (const word of value.split(" ")) {
    const last = lines[lines.length - 1];
    if (last !== undefined && `${last} ${word}`.length <= max) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

export const memoryDiagramPath = lang => join(root, "assets", "memory", `memory.${lang}.svg`);
export const talosmemDiagramPath = lang => join(root, "assets", "memory", `talosmem.${lang}.svg`);

export function diagramFiles() {
  return Object.keys(MEMORY_TEXT).flatMap(lang => [
    [memoryDiagramPath(lang), renderMemoryDiagram(MEMORY_TEXT[lang])],
    [talosmemDiagramPath(lang), renderTalosmemDiagram(TALOSMEM_TEXT[lang])],
  ]);
}

function main() {
  const check = process.argv.includes("--check");
  const stale = [];
  for (const [path, svg] of diagramFiles()) {
    let current = "";
    try { current = readFileSync(path, "utf8"); } catch { }
    if (current === svg) continue;
    if (check) { stale.push(path); continue; }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, svg);
  }
  if (check && stale.length) { console.error(`memory diagrams out of date: ${stale.join(", ")}`); process.exit(1); }
  console.log(check ? "memory diagrams up to date" : "memory diagrams written");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
