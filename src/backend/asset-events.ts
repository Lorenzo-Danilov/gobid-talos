import { RoomMemory, type RoomRecord } from "../gobidgroup/room-memory.js";
import type { Asset } from "./types.js";

export type AssetEventType =
  | "asset.uploaded"
  | "asset.linked"
  | "asset.analyzed"
  | "asset.versioned";

export interface AssetEvent {
  readonly type: AssetEventType;
  readonly asset: Asset;
  readonly taskId?: string;
  readonly relation?: string;
  readonly analysis?: string;
  readonly version?: string;
  readonly note?: string;
  readonly at: number;
}

export interface AssetEventSink {
  emit(event: AssetEvent): void;
}

function actionLabel(type: AssetEventType): string {
  switch (type) {
    case "asset.uploaded": return "caricato";
    case "asset.linked": return "collegato";
    case "asset.analyzed": return "analizzato";
    case "asset.versioned": return "versionato";
  }
}

function terms(...values: (string | undefined)[]): string[] {
  const out = new Set<string>();
  const add = (raw: string) => {
    const t = raw.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
    if (t.length >= 2) out.add(t);
  };
  for (const v of values) {
    if (!v) continue;
    for (const whole of v.toLowerCase().match(/[a-z0-9_./-]{2,}/g) ?? []) {
      add(whole);
      for (const part of whole.split(/[-._/]+/)) add(part);
    }
  }
  return [...out].filter((t) => t.length >= 2);
}

function escapeValue(value: string): string {
  return value.replace(/\s+/g, " ").trim().replace(/"/g, "'");
}

export function formatAssetEventRecord(room: string, event: AssetEvent): RoomRecord {
  const { type, asset } = event;
  const action = actionLabel(type);
  const title = `${type}: ${asset.name} (${asset.kind})`;

  const indexTerms = [
    ...terms(asset.name, asset.kind, asset.mime, type.replace("asset.", "")),
    ...terms(asset.visionId, event.taskId, event.relation, event.version),
    ...terms(asset.description, event.analysis, event.note),
    "asset",
    action,
  ];
  const uniqTerms = [...new Set(indexTerms)].filter(Boolean).slice(0, 24);

  const def: string[] = [
    `@evento[${room}]: type=${type}, action=${action}, at=${event.at}`,
    `@asset[${asset.id}]: name="${escapeValue(asset.name)}", kind=${asset.kind}, mime=${asset.mime}, size=${asset.size}`,
    `@vision[${asset.visionId}]: proprietario_logico`,
  ];
  if (event.taskId) {
    def.push(`@task[${event.taskId}]: relazione=${event.relation ?? "appartiene"}`);
  }
  if (event.analysis) {
    def.push(`@analisi[${room}]: "${escapeValue(event.analysis).slice(0, 600)}"`);
  }
  if (event.version) {
    def.push(`@versione[${room}]: ${escapeValue(event.version)}`);
  }
  if (asset.description) {
    def.push(`@descrizione[${asset.id}]: "${escapeValue(asset.description).slice(0, 400)}"`);
  }
  if (event.note) {
    def.push(`@nota[${room}]: "${escapeValue(event.note).slice(0, 400)}"`);
  }

  const target = event.taskId ? `task:${event.taskId}` : `vision:${asset.visionId}`;
  const rel = `@R: ${room} -> ${type} -> asset:${asset.id} -> ${target}  [ ${action} ]`;

  const body = `INDICE
${uniqTerms.map((t, i) => `${i + 1} = ${t}`).join("\n")}

DEFINIZIONI
${def.join("\n")}

RELAZIONI
${rel}

OUTPUT: asset ${asset.id} "${escapeValue(asset.name)}" ${action}${event.taskId ? ` e collegato a ${event.taskId}` : ""}; richiamabile via recall.`;

  return {
    room,
    level: 0,
    title: escapeValue(title).slice(0, 160),
    terms: uniqTerms,
    body,
    children: [],
    parent: null,
    createdAt: event.at,
  };
}

export class RoomMemoryAssetSink implements AssetEventSink {
  private constructor(
    private readonly sessionDir: string,
    private readonly storeId: string,
    private readonly namespace: string,
  ) {}

  static open(sessionDir: string, storeId: string, namespace = "asset"): RoomMemoryAssetSink {
    return new RoomMemoryAssetSink(sessionDir, storeId, namespace);
  }

  emit(event: AssetEvent): void {
    try {
      const mem = RoomMemory.open(this.sessionDir, this.storeId);
      const room = mem.nextRoomId(this.namespace);
      mem.append(formatAssetEventRecord(room, event));
    } catch {
    }
  }
}

export class InMemoryAssetSink implements AssetEventSink {
  private readonly events: AssetEvent[] = [];

  emit(event: AssetEvent): void {
    this.events.push(event);
  }

  all(): readonly AssetEvent[] {
    return this.events;
  }

  ofType(type: AssetEventType): readonly AssetEvent[] {
    return this.events.filter((e) => e.type === type);
  }
}
