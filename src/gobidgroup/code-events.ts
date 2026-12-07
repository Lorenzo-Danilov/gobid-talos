import {
  type CodeEvent,
  type CodeEventType,
  codeActionLabel,
} from "./code-graph-types.js";
import {
  MemoryStore,
  type MemoryEvent,
  type MemoryEventInput,
  type MemoryLink,
} from "./memory-store.js";

export interface CodeEventSink {
  emit(event: CodeEvent): void;
}


function escapeValue(value: string): string {
  return value.replace(/\s+/g, " ").trim().replace(/"/g, "'");
}

function terms(...values: (string | undefined)[]): string[] {
  const out = new Set<string>();
  const add = (raw: string) => {
    const t = raw.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
    if (t.length >= 2) out.add(t);
  };
  for (const v of values) {
    if (!v) continue;
    for (const whole of v.toLowerCase().match(/[a-z0-9_./#-]{2,}/g) ?? []) {
      add(whole);
      for (const part of whole.split(/[-._/#]+/)) add(part);
    }
  }
  return [...out].filter((t) => t.length >= 2);
}

function layoutTerms(type: CodeEventType): string[] {
  const base = ["code", "graph"];
  if (type === "code.test.failed") return [...base, "test", "fail", "error"];
  if (type === "code.test.passed") return [...base, "test", "passed"];
  if (type === "code.api.changed" || type === "code.contract.changed") return [...base, "api", "contract"];
  return base;
}

function subjectOf(event: CodeEvent): string {
  if (event.symbol) return event.symbol.id;
  if (event.testFile) return event.testFile;
  if (event.import) return `${event.file} -> ${event.import.module}`;
  return event.file;
}

function summaryOf(event: CodeEvent): string {
  const action = codeActionLabel(event.type);
  switch (event.type) {
    case "code.symbol.changed":
      return `${event.change ?? "modified"} ${event.symbol?.kind ?? "symbol"} ${event.symbol?.name ?? ""}`.trim();
    case "code.contract.changed":
      return `contratto ${event.symbol?.name ?? ""}: ${event.symbol?.signature ?? ""}`.trim();
    case "code.api.changed": {
      const add = event.apiAdded?.length ? `+${event.apiAdded.join(",")}` : "";
      const rem = event.apiRemoved?.length ? `-${event.apiRemoved.join(",")}` : "";
      return `api ${event.file}: ${[add, rem].filter(Boolean).join(" ")}`.trim();
    }
    case "code.import.added":
      return `import ${event.import?.module ?? ""} in ${event.file}`;
    case "code.test.failed":
      return `test fallito ${event.testFile ?? event.file}: ${event.message ?? ""}`.trim();
    case "code.test.passed":
      return `test passato ${event.testFile ?? event.file}`;
    case "code.file.touched":
      return `${action} ${event.file}`;
  }
}

export function codeEventToMemoryInput(event: CodeEvent): MemoryEventInput {
  const action = codeActionLabel(event.type);
  const subject = subjectOf(event);
  const summary = summaryOf(event);

  const indexTerms = [
    ...terms(event.file, event.symbol?.name, event.symbol?.kind),
    ...terms(event.import?.module, event.testFile, event.area),
    ...terms(event.apiAdded?.join(" "), event.apiRemoved?.join(" ")),
    ...terms(event.type.replace("code.", "")),
    ...layoutTerms(event.type),
    action,
  ];
  const uniqTerms = [...new Set(indexTerms)].filter(Boolean).slice(0, 28);

  const def: string[] = [
    `@evento[${event.type}]: file=${event.file}, action=${action}, at=${event.at}`,
  ];
  if (event.symbol) {
    def.push(
      `@simbolo[${event.symbol.id}]: kind=${event.symbol.kind}, exported=${event.symbol.exported}, line=${event.symbol.line}`,
    );
    if (event.symbol.signature) def.push(`@firma[${event.symbol.name}]: "${escapeValue(event.symbol.signature)}"`);
  }
  if (event.change) def.push(`@cambiamento[${event.file}]: ${event.change}`);
  if (event.previousSignature) def.push(`@firma_precedente: "${escapeValue(event.previousSignature)}"`);
  if (event.import) {
    def.push(
      `@import[${event.file}]: module=${event.import.module}, external=${event.import.external}, names=[${event.import.names.join(",")}]`,
    );
  }
  if (event.apiAdded?.length) def.push(`@api_aggiunta: [${event.apiAdded.join(",")}]`);
  if (event.apiRemoved?.length) def.push(`@api_rimossa: [${event.apiRemoved.join(",")}]`);
  if (event.testFile) def.push(`@test[${event.testFile}]: covers=[${(event.covers ?? []).join(",")}]`);
  if (event.message) def.push(`@messaggio: "${escapeValue(event.message).slice(0, 600)}"`);
  if (event.area) def.push(`@area[${event.area}]: feature_area`);
  if (event.note) def.push(`@nota: "${escapeValue(event.note).slice(0, 400)}"`);

  const links: MemoryLink[] = [];
  if (event.import && !event.import.external) {
    links.push({ rel: "imports", target: event.import.module, domain: "code" });
  }
  if (event.symbol) {
    links.push({ rel: "defines", target: event.symbol.id, domain: "code" });
  }
  for (const c of event.covers ?? []) {
    links.push({ rel: "covers", target: c, domain: "code" });
  }

  const rel = `@R: ${event.file} -> ${event.type} -> ${subject}  [ ${action} ]`;
  const body = `INDICE
${uniqTerms.map((t, i) => `${i + 1} = ${t}`).join("\n")}

DEFINIZIONI
${def.join("\n")}

RELAZIONI
${rel}

OUTPUT: ${summary}; richiamabile via recall.`;

  const confidence =
    event.type === "code.test.failed" || event.type === "code.contract.changed" || event.type === "code.api.changed"
      ? "high"
      : "medium";

  return {
    type: event.type,
    domain: "code",
    subject: escapeValue(subject).slice(0, 160),
    summary: escapeValue(summary).slice(0, 200),
    body,
    terms: uniqTerms,
    links,
    payload: {
      confidence,
      area: event.area ?? "",
      change: event.change ?? "",
      file: event.file,
      ...(event.symbol ? { symbol: event.symbol.id, signature: event.symbol.signature, exported: event.symbol.exported } : {}),
      ...(event.import ? { import: event.import.module } : {}),
      ...(event.testFile ? { testFile: event.testFile } : {}),
    },
    createdAt: event.at,
  };
}


export class InMemoryCodeEventSink implements CodeEventSink {
  private readonly events: CodeEvent[] = [];

  emit(event: CodeEvent): void {
    this.events.push(event);
  }

  all(): readonly CodeEvent[] {
    return this.events;
  }

  ofType(type: CodeEventType): readonly CodeEvent[] {
    return this.events.filter((e) => e.type === type);
  }
}

export class MemoryStoreCodeEventSink implements CodeEventSink {
  private constructor(
    private readonly sessionDir: string,
    private readonly storeId: string,
  ) {}

  static open(sessionDir: string, storeId: string): MemoryStoreCodeEventSink {
    return new MemoryStoreCodeEventSink(sessionDir, storeId);
  }

  emit(event: CodeEvent): void {
    try {
      const store = MemoryStore.open(this.sessionDir, this.storeId);
      const input = codeEventToMemoryInput(event);
      const eventLinks = relatedEventLinks(event, store.query({ domain: "code" }));
      store.append({ ...input, links: dedupeLinks([...(input.links ?? []), ...eventLinks]) });
    } catch {
    }
  }
}

interface RelatedEvent {
  readonly event: MemoryEvent;
  readonly rel: "same-symbol" | "imports" | "covers" | "same-file";
  readonly score: number;
}

function relatedEventLinks(event: CodeEvent, previous: readonly MemoryEvent[]): readonly MemoryLink[] {
  const related: RelatedEvent[] = [];
  const wantedCovers = new Set((event.covers ?? []).map(normalizePath));
  const importedStem = event.import && !event.import.external
    ? importStem(event.file, event.import.module)
    : "";
  for (const candidate of previous) {
    const file = payloadString(candidate, "file");
    const symbol = payloadString(candidate, "symbol");
    let rel: RelatedEvent["rel"] | null = null;
    let score = 0;
    if (event.symbol?.id && symbol === event.symbol.id) {
      rel = "same-symbol";
      score = 4;
    } else if (file && wantedCovers.has(normalizePath(file))) {
      rel = "covers";
      score = 3;
    } else if (file && importedStem && fileStem(file) === importedStem) {
      rel = "imports";
      score = 3;
    } else if (file && normalizePath(file) === normalizePath(event.file)) {
      rel = "same-file";
      score = 2;
    }
    if (rel) related.push({ event: candidate, rel, score });
  }
  return related
    .sort((a, b) =>
      b.score - a.score ||
      b.event.createdAt - a.event.createdAt ||
      b.event.id.localeCompare(a.event.id))
    .slice(0, 8)
    .map((item) => ({ rel: item.rel, target: item.event.id, domain: "code" }));
}

function dedupeLinks(links: readonly MemoryLink[]): readonly MemoryLink[] {
  const seen = new Set<string>();
  const out: MemoryLink[] = [];
  for (const link of links) {
    const key = `${link.rel}\u0000${link.target}\u0000${link.domain ?? ""}`;
    if (!link.target || seen.has(key)) continue;
    seen.add(key);
    out.push(link);
  }
  return out;
}

function payloadString(event: MemoryEvent, key: string): string {
  const value = event.payload[key];
  return typeof value === "string" ? value : "";
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "");
}

function fileStem(value: string): string {
  return normalizePath(value)
    .replace(/\/[Ii][Nn][Dd][Ee][Xx]\.[cm]?[jt]sx?$/, "")
    .replace(/\.[cm]?[jt]sx?$/i, "");
}

function importStem(fromFile: string, module: string): string {
  const base = normalizePath(fromFile).split("/").slice(0, -1);
  for (const segment of normalizePath(module).split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") base.pop();
    else base.push(segment);
  }
  return fileStem(base.join("/"));
}

export class FanoutCodeEventSink implements CodeEventSink {
  private readonly sinks: readonly CodeEventSink[];

  constructor(sinks: readonly CodeEventSink[]) {
    this.sinks = sinks;
  }

  emit(event: CodeEvent): void {
    for (const sink of this.sinks) {
      try {
        sink.emit(event);
      } catch {
      }
    }
  }
}
