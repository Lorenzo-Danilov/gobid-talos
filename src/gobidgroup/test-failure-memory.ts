import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { RoomMemory, type RoomRecord } from "./room-memory.js";
import { withLockSync } from "./file-lock.js";
import { quoteSafe } from "../core/text.js";

export type FailureStatus = "open" | "fixed" | "superseded";

export type TestEventType = "test.failed" | "test.fixed" | "test.superseded";

export interface TestFailureInput {
  readonly file: string;
  readonly testName?: string;
  readonly command?: string;
  readonly error: string;
  readonly stack?: string;
  readonly suspectedCause?: string;
  readonly fixedBy?: string;
}

export interface FailureRecord {
  readonly id: string;
  readonly file: string;
  readonly testName?: string;
  readonly command?: string;
  readonly error: string;
  readonly stack?: string;
  readonly suspectedCause?: string;
  readonly fixedBy?: string;
  readonly status: FailureStatus;
  readonly openedAt: number;
  readonly updatedAt: number;
}

export interface TestFailureEvent {
  readonly type: TestEventType;
  readonly id: string;
  readonly file: string;
  readonly testName?: string;
  readonly command?: string;
  readonly error: string;
  readonly stack?: string;
  readonly suspectedCause?: string;
  readonly fixedBy?: string;
  readonly status: FailureStatus;
  readonly at: number;
}

export interface TestEventSink {
  emit(event: TestFailureEvent): void;
}

export function failureId(file: string, testName?: string, command?: string): string {
  const key = `${normField(file)}\u0000${normField(testName)}\u0000${normField(command)}`;
  return "tf_" + createHash("sha1").update(key).digest("hex").slice(0, 12);
}

function normField(v?: string): string {
  return (v ?? "").trim().toLowerCase();
}

function testActionLabel(type: TestEventType): string {
  switch (type) {
    case "test.failed": return "fallito";
    case "test.fixed": return "risolto";
    case "test.superseded": return "superato";
  }
}

function failureTerms(...values: (string | undefined)[]): string[] {
  const out = new Set<string>();
  for (const v of values) {
    if (!v) continue;
    for (const whole of v.toLowerCase().match(/[a-z0-9_./-]{2,}/g) ?? []) {
      const t = whole.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
      if (t.length >= 2) out.add(t);
      for (const part of whole.split(/[-._/\s]+/)) {
        if (part.length >= 2) out.add(part);
      }
    }
  }
  return [...out].filter((t) => t.length >= 2);
}

export function formatTestFailureRecord(room: string, event: TestFailureEvent): RoomRecord {
  const action = testActionLabel(event.type);
  const where = event.testName ? `${event.file} :: ${event.testName}` : event.file;
  const title = `${event.type}: ${where}`;

  const indexTerms = [
    ...failureTerms(event.file, event.testName, event.command),
    ...failureTerms(event.error, event.suspectedCause, event.fixedBy),
    "test",
    "failure",
    "fallimento",
    action,
    event.status,
  ];
  const uniqTerms = [...new Set(indexTerms)].filter(Boolean).slice(0, 24);

  const def: string[] = [
    `@evento[${room}]: type=${event.type}, action=${action}, status=${event.status}, at=${event.at}`,
    `@fallimento[${event.id}]: file="${quoteSafe(event.file)}"${event.testName ? `, test="${quoteSafe(event.testName)}"` : ""}${event.command ? `, command="${quoteSafe(event.command)}"` : ""}`,
    `@errore[${event.id}]: "${quoteSafe(event.error).slice(0, 600)}"`,
  ];
  if (event.stack) {
    def.push(`@stack[${event.id}]: "${quoteSafe(event.stack).slice(0, 800)}"`);
  }
  if (event.suspectedCause) {
    def.push(`@causa_sospetta[${event.id}]: "${quoteSafe(event.suspectedCause).slice(0, 400)}"`);
  }
  if (event.fixedBy) {
    def.push(`@risolto_da[${event.id}]: "${quoteSafe(event.fixedBy).slice(0, 400)}"`);
  }

  const rel = `@R: ${room} -> ${event.type} -> fallimento:${event.id} -> status:${event.status}  [ ${action} ]`;

  const lesson = event.type === "test.failed"
    ? `fix gia' tentato registrato; PRIMA di ritentare consulta causa sospetta e fixedBy per non ripetere un fix fallito`
    : event.type === "test.fixed"
      ? `risolto da: ${quoteSafe(event.fixedBy ?? "(non indicato)")}`
      : `superato da un fallimento piu' recente o non piu' rilevante`;

  const body = `INDICE
${uniqTerms.map((t, i) => `${i + 1} = ${t}`).join("\n")}

DEFINIZIONI
${def.join("\n")}

RELAZIONI
${rel}

OUTPUT: ${where} ${action} (status=${event.status}); ${lesson}; richiamabile via recall.`;

  return {
    room,
    level: 0,
    title: quoteSafe(title).slice(0, 160),
    terms: uniqTerms,
    body,
    children: [],
    parent: null,
    createdAt: event.at,
  };
}

export class RoomMemoryTestSink implements TestEventSink {
  private constructor(
    private readonly sessionDir: string,
    private readonly storeId: string,
    private readonly namespace: string,
  ) {}

  static open(sessionDir: string, storeId: string, namespace = "testfail"): RoomMemoryTestSink {
    return new RoomMemoryTestSink(sessionDir, storeId, namespace);
  }

  emit(event: TestFailureEvent): void {
    try {
      const mem = RoomMemory.open(this.sessionDir, this.storeId);
      mem.appendRoomNamespaced((room) => formatTestFailureRecord(room, event), this.namespace);
    } catch {
    }
  }
}

export class InMemoryTestSink implements TestEventSink {
  private readonly events: TestFailureEvent[] = [];

  emit(event: TestFailureEvent): void {
    this.events.push(event);
  }

  all(): readonly TestFailureEvent[] {
    return this.events;
  }

  ofType(type: TestEventType): readonly TestFailureEvent[] {
    return this.events.filter((e) => e.type === type);
  }
}

function reduceEvent(prev: FailureRecord | undefined, event: TestFailureEvent): FailureRecord {
  if (!prev) {
    return {
      id: event.id,
      file: event.file,
      testName: event.testName,
      command: event.command,
      error: event.error,
      stack: event.stack,
      suspectedCause: event.suspectedCause,
      fixedBy: event.fixedBy,
      status: event.status,
      openedAt: event.at,
      updatedAt: event.at,
    };
  }
  return {
    ...prev,
    error: event.type === "test.failed" ? event.error : prev.error,
    stack: event.type === "test.failed" ? (event.stack ?? prev.stack) : prev.stack,
    suspectedCause: event.suspectedCause ?? prev.suspectedCause,
    fixedBy: event.fixedBy ?? prev.fixedBy,
    status: event.status,
    updatedAt: event.at,
  };
}

export class TestFailureMemory {
  private events: TestFailureEvent[] = [];

  private constructor(
    private readonly file: string,
    private readonly sink: TestEventSink,
  ) {}

  static open(sessionDir: string, storeId: string, sink?: TestEventSink): TestFailureMemory {
    const file = join(sessionDir, `${storeId}.test-failures.jsonl`);
    const effectiveSink = sink ?? RoomMemoryTestSink.open(sessionDir, storeId);
    const mem = new TestFailureMemory(file, effectiveSink);
    mem.load();
    return mem;
  }

  private load(): void {
    this.events = [];
    if (!existsSync(this.file)) return;
    const raw = readFileSync(this.file, "utf8");
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        this.events.push(JSON.parse(line) as TestFailureEvent);
      } catch {
      }
    }
  }

  private writeEvent(event: TestFailureEvent): void {
    this.events.push(event);
    mkdirSync(dirname(this.file), { recursive: true });
    withLockSync(this.file, () => {
      appendFileSync(this.file, JSON.stringify(event) + "\n", "utf8");
    });
    this.sink.emit(event);
  }

  record(input: TestFailureInput, at: number = Date.now()): FailureRecord {
    const id = failureId(input.file, input.testName, input.command);
    const event: TestFailureEvent = {
      type: "test.failed",
      id,
      file: input.file,
      testName: input.testName,
      command: input.command,
      error: input.error,
      stack: input.stack,
      suspectedCause: input.suspectedCause,
      fixedBy: input.fixedBy,
      status: "open",
      at,
    };
    this.writeEvent(event);
    return this.byId(id)!;
  }

  markFixed(id: string, fixedBy?: string, at: number = Date.now()): FailureRecord | undefined {
    const cur = this.byId(id);
    if (!cur) return undefined;
    const event: TestFailureEvent = {
      ...toEventBase(cur),
      type: "test.fixed",
      fixedBy: fixedBy ?? cur.fixedBy,
      status: "fixed",
      at,
    };
    this.writeEvent(event);
    return this.byId(id);
  }

  markSuperseded(id: string, at: number = Date.now()): FailureRecord | undefined {
    const cur = this.byId(id);
    if (!cur) return undefined;
    const event: TestFailureEvent = {
      ...toEventBase(cur),
      type: "test.superseded",
      status: "superseded",
      at,
    };
    this.writeEvent(event);
    return this.byId(id);
  }

  allEvents(): readonly TestFailureEvent[] {
    return this.events;
  }

  records(): readonly FailureRecord[] {
    const byId = new Map<string, FailureRecord>();
    for (const event of this.events) {
      byId.set(event.id, reduceEvent(byId.get(event.id), event));
    }
    return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  byId(id: string): FailureRecord | undefined {
    let acc: FailureRecord | undefined;
    for (const event of this.events) {
      if (event.id === id) acc = reduceEvent(acc, event);
    }
    return acc;
  }

  byFile(file: string): readonly FailureRecord[] {
    const key = normField(file);
    return this.records().filter((r) => normField(r.file) === key);
  }

  byTestName(testName: string): readonly FailureRecord[] {
    const key = normField(testName);
    return this.records().filter((r) => normField(r.testName) === key);
  }

  open(): readonly FailureRecord[] {
    return this.records().filter((r) => r.status === "open");
  }

  query(file: string, testName?: string): readonly FailureRecord[] {
    const fkey = normField(file);
    const tkey = testName ? normField(testName) : undefined;
    return this.records().filter(
      (r) => normField(r.file) === fkey && (tkey === undefined || normField(r.testName) === tkey),
    );
  }
}

function toEventBase(r: FailureRecord): Omit<TestFailureEvent, "type" | "status" | "at"> {
  return {
    id: r.id,
    file: r.file,
    testName: r.testName,
    command: r.command,
    error: r.error,
    stack: r.stack,
    suspectedCause: r.suspectedCause,
    fixedBy: r.fixedBy,
  };
}
