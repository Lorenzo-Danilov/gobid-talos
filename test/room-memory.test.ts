import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { RoomMemory, formatRoomRecord, roomDisplayTitle } from "../src/gobidgroup/room-memory.js";
import type { Message } from "../src/core/types.js";

test('checkpoint conserva le immagini fuori dal testo e le recupera on demand dopo riapertura', () => {
  const dir = mkdtempSync(join(tmpdir(), 'room-media-'));
  const image = {type:'image' as const, data:'YWJj', mime:'image/png', source:'img #1'};
  const record = formatRoomRecord('R1', [{role:'user', content:[{type:'text',text:'Riproduci questa immagine'},image]}], 1);
  const store = RoomMemory.open(dir, 'test');
  store.append(record);
  const reopened = RoomMemory.open(dir, 'test');
  assert.equal(reopened.byRooms(['R1'])[0]?.attachments?.length, 1);
  assert.match(reopened.indexBlock(), /allegati=1/);
  assert.match(record.body, /attachments=true/);
  assert.ok(!record.body.includes('YWJj'));
  assert.deepEqual(reopened.attachmentMedia(['R1']), [image]);
  assert.deepEqual(reopened.attachmentMedia(['missing']), []);
});

function room(messages: Message[]): Message[] {
  return messages;
}

const turnFatturazione: Message[] = [
  { role: "user", content: [{ type: "text", text: "Sistema la fatturazione: calcolo IVA in fattura.py" }] },
  { role: "assistant", content: [{ type: "tool_call", id: "c1", name: "read_file", input: { path: "src/fattura.py" } }] },
  { role: "tool", content: [{ type: "tool_result", callId: "c1", output: "def iva(): ...", isError: false }] },
  { role: "assistant", content: [{ type: "text", text: "Ho corretto il calcolo IVA al 22% in fattura.py" }] },
];

const turnMagazzino: Message[] = [
  { role: "user", content: [{ type: "text", text: "Aggiungi la giacenza di magazzino con PMP" }] },
  { role: "assistant", content: [{ type: "tool_call", id: "c2", name: "write_file", input: { path: "src/inventory.py" } }] },
  { role: "tool", content: [{ type: "tool_result", callId: "c2", output: "scritto: src/inventory.py", isError: false }] },
  { role: "assistant", content: [{ type: "text", text: "Giacenza con prezzo medio ponderato pronta" }] },
];

test("room-memory: formatRoomRecord produce notazione Danilov con termini e output", () => {
  const rec = formatRoomRecord("R1", turnFatturazione, 1000);
  assert.equal(rec.room, "R1");
  assert.match(rec.title, /fatturazione/i);
  assert.match(rec.body, /INDICE/);
  assert.match(rec.body, /DEFINIZIONI/);
  assert.match(rec.body, /@goal\[R1\]/);
  assert.match(rec.body, /read_file/);
  assert.match(rec.body, /OUTPUT:.*IVA/i);
  assert.ok(rec.terms.includes("read_file"));
});

test("room-memory: estrae il titolo da un prompt avvolto [GOBIDGROUP_GOAL]", () => {
  const wrapped: Message[] = [
    { role: "user", content: [{ type: "text", text: "[GOBIDGROUP_GOAL]\nGOAL: x\nINPUT_UTENTE\nCorreggi il bug del login" }] },
    { role: "assistant", content: [{ type: "text", text: "fatto" }] },
  ];
  const rec = formatRoomRecord("R1", wrapped, 1);
  assert.match(rec.title, /Correggi il bug del login/);
});

test("room-memory: estrae il task reale da un prompt vassallo (OBIETTIVO_CASTELLO)", () => {
  const steer =
    "[VASSALLO unify-sidebar]\nINDICE\n1 = ruolo\n2 = dipendenze\n3 = cooperazione\n4 = confine\n\n" +
    "DEFINIZIONI\n@ruolo[vassallo]: id=unify-sidebar, regno=parallelo, peer=[fix-scroll]\n\n" +
    "OUTPUT: esegui il castello cooperando coi vassalli.\n\nOBIETTIVO_CASTELLO\n";
  const vassal: Message[] = [
    { role: "user", content: [{ type: "text", text: steer + "Unifica la sidebar: rimuovi la sidebar destra duplicata in docs/index.html" }] },
    { role: "assistant", content: [{ type: "tool_call", id: "v1", name: "read_file", input: { path: "docs/index.html" } }] },
    { role: "tool", content: [{ type: "tool_result", callId: "v1", output: "<aside class='toc'>", isError: false }] },
    { role: "assistant", content: [{ type: "text", text: "Rimossa sidebar destra duplicata, una sola sidebar di navigazione" }] },
  ];
  const rec = formatRoomRecord("unify-sidebar-R1", vassal, 1);
  assert.match(rec.title, /Unifica la sidebar/);
  assert.doesNotMatch(rec.title, /VASSALLO/);
  assert.ok(rec.terms.includes("sidebar"), `terms attesi con 'sidebar', avuti: ${rec.terms.join(",")}`);
  assert.ok(!rec.terms.includes("ruolo") && !rec.terms.includes("dipendenze"), `terms inquinati dallo steering: ${rec.terms.join(",")}`);
});

test("room-memory: due vassalli producono indici DISTINTI (ricerca discrimina)", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rooms-"));
  const mem = RoomMemory.open(dir, "kw1");
  const mk = (slug: string, goal: string): Message[] => [
    { role: "user", content: [{ type: "text", text: `[VASSALLO ${slug}]\nINDICE\n1 = ruolo\n2 = dipendenze\n\nOUTPUT: esegui.\n\nOBIETTIVO_CASTELLO\n${goal}` }] },
    { role: "assistant", content: [{ type: "text", text: `fatto: ${goal}` }] },
  ];
  mem.append(formatRoomRecord("sidebar-R1", mk("sidebar", "Sidebar di navigazione sinistra"), 1));
  mem.append(formatRoomRecord("theme-R1", mk("theme", "Token di tema e palette colori dark mode"), 2));

  const hits = mem.search("palette colori dark", 3);
  assert.equal(hits[0]?.record.room, "theme-R1");
  const block = mem.indexBlock();
  assert.match(block, /Sidebar di navigazione/);
  assert.match(block, /tema/i);
});

test("room-memory: append persiste su JSONL e ricarica", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rooms-"));
  const mem = RoomMemory.open(dir, "s1");
  assert.equal(mem.count(), 0);
  assert.equal(mem.nextRoomId(), "R1");
  mem.append(formatRoomRecord("R1", turnFatturazione, 1));
  assert.equal(mem.count(), 1);
  assert.equal(existsSync(join(dir, "s1.rooms.jsonl")), false);
  assert.match(readFileSync(join(dir, "s1.jsonl"), "utf8"), /^\{"type":"room"/m);

  const reloaded = RoomMemory.open(dir, "s1");
  assert.equal(reloaded.count(), 1);
  assert.equal(reloaded.nextRoomId(), "R2");
});

test("room-memory: append emette evento room.closed nel MemoryStore", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rooms-"));
  const mem = RoomMemory.open(dir, "s1");
  mem.append(formatRoomRecord("R1", turnFatturazione, 1));

  const events = MemoryStore.open(dir, "s1").all();
  assert.equal(events.length, 1);
  assert.equal(events[0]?.type, "room.closed");
  assert.equal(events[0]?.domain, "rooms");
  assert.equal(events[0]?.subject, "R1");
  assert.equal((events[0]?.payload as { room?: { level?: number } } | undefined)?.room?.level, 0);
});

test("room-memory: search trova la stanza giusta per argomento", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rooms-"));
  const mem = RoomMemory.open(dir, "s1");
  mem.append(formatRoomRecord("R1", turnFatturazione, 1));
  mem.append(formatRoomRecord("R2", turnMagazzino, 2));

  const hits = mem.search("giacenza magazzino", 3);
  assert.ok(hits.length >= 1);
  assert.equal(hits[0]?.record.room, "R2");

  const iva = mem.search("calcolo iva fattura", 3);
  assert.equal(iva[0]?.record.room, "R1");
});

test("room-memory: search migliorata - sinonimi, accenti, query parziali", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rooms-"));
  const mem = RoomMemory.open(dir, "s1");
  mem.append(formatRoomRecord("R1", turnFatturazione, 1));
  mem.append(formatRoomRecord("R2", turnMagazzino, 2));

  const synHit = mem.search("inventario scorta", 3);
  assert.equal(synHit[0]?.record.room, "R2");

  const accHit = mem.search("fatturazióne", 3);
  assert.equal(accHit[0]?.record.room, "R1");

  const partial = mem.search("fatture", 3);
  assert.equal(partial[0]?.record.room, "R1");

  const en = mem.search("inventory", 3);
  assert.equal(en[0]?.record.room, "R2");
});

test("room-memory: byRooms recupera id specifici", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rooms-"));
  const mem = RoomMemory.open(dir, "s1");
  mem.append(formatRoomRecord("R1", turnFatturazione, 1));
  mem.append(formatRoomRecord("R2", turnMagazzino, 2));

  const found = mem.byRooms(["r2"]);
  assert.equal(found.length, 1);
  assert.equal(found[0]?.room, "R2");
});

test("room-memory: indexBlock elenca le stanze e cita il tool recall", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rooms-"));
  const mem = RoomMemory.open(dir, "s1");
  assert.equal(mem.indexBlock(), "");
  mem.append(formatRoomRecord("R1", turnFatturazione, 1));
  const block = mem.indexBlock();
  assert.match(block, /ATTIVITA_ARCHIVIATE/);
  assert.match(block, /@attivita\[R1\]/);
  assert.match(block, /recall/);
});

test("room-memory: rollup chiude un castello quando il livello si riempie", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rooms-"));
  const mem = RoomMemory.open(dir, "s1", 2);
  mem.append(formatRoomRecord("R1", turnFatturazione, 1));
  mem.append(formatRoomRecord("R2", turnMagazzino, 2));
  mem.append(formatRoomRecord("R3", turnMagazzino, 3));
  assert.equal(mem.rollup(4), true);

  const front = mem.frontier();
  assert.equal(front.length, 2);
  assert.equal(front[0]?.room, "C1");
  assert.equal(front[0]?.level, 1);
  assert.deepEqual([...(front[0]?.children ?? [])], ["R1", "R2"]);
  assert.equal(front[1]?.room, "R3");
  const block = mem.indexBlock();
  assert.match(block, /@gruppo\[C1\]/);
  assert.doesNotMatch(block, /@attivita\[R1\]/);
  assert.match(block, /@attivita\[R3\]/);

  const events = MemoryStore.open(dir, "s1").query({ type: "rollup.created" });
  assert.equal(events.length, 1);
  assert.equal(events[0]?.subject, "C1");
  assert.deepEqual(events[0]?.links.map((l) => l.target), ["R1", "R2"]);
});

test("room-memory: la finestra di recenza non fa assorbire l'ultimo turno", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rooms-"));
  const mem = RoomMemory.open(dir, "s1", 2);
  for (let i = 1; i <= 7; i += 1) {
    mem.append(formatRoomRecord(`R${i}`, i % 2 ? turnFatturazione : turnMagazzino, i));
    mem.rollup(100 + i);
  }
  const front = mem.frontier();
  assert.equal(front[front.length - 1]?.room, "R7");
  assert.equal(front[front.length - 1]?.level, 0);
  assert.match(mem.indexBlock(), /@attivita\[R7\].*TURNO PIU' RECENTE/);
});

test("room-memory: il titolo di un castello descrive il gruppo, non il primo figlio", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rooms-"));
  const mem = RoomMemory.open(dir, "s1", 2);
  mem.append(formatRoomRecord("R1", turnFatturazione, 1));
  mem.append(formatRoomRecord("R2", turnFatturazione, 2));
  mem.append(formatRoomRecord("R3", turnMagazzino, 3));
  mem.rollup(4);

  const castle = mem.byRooms(["C1"])[0];
  assert.doesNotMatch(castle?.title ?? "", /…/);
  assert.match(castle?.title ?? "", /2 attivita/);
});

test("room-memory: rollup a cascata chiude un regno (castelli -> regno)", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rooms-"));
  const mem = RoomMemory.open(dir, "s1", 2);
  for (let i = 1; i <= 5; i += 1) {
    mem.append(formatRoomRecord(`R${i}`, i % 2 ? turnFatturazione : turnMagazzino, i));
    mem.rollup(100 + i);
  }
  const front = mem.frontier();
  assert.equal(front.length, 2);
  assert.ok(front.some((r) => r.room === "K1" && r.level === 2));
  assert.equal(front[front.length - 1]?.room, "R5");
  assert.match(mem.indexBlock(), /@lista\[K1\]/);
});

test("room-memory: drill-down dal castello alle sue stanze", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rooms-"));
  const mem = RoomMemory.open(dir, "s1", 2);
  mem.append(formatRoomRecord("R1", turnFatturazione, 1));
  mem.append(formatRoomRecord("R2", turnMagazzino, 2));
  mem.append(formatRoomRecord("R3", turnMagazzino, 3));
  mem.rollup(4);

  const castle = mem.byRooms(["C1"])[0];
  assert.match(castle?.body ?? "", /@attivita\[R1\]/);
  const room = mem.byRooms(["R1"])[0];
  assert.match(room?.body ?? "", /@goal\[R1\]/);
});

test("room-memory: a parita' di rilevanza, search privilegia la stanza piu' RECENTE", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rooms-"));
  const mem = RoomMemory.open(dir, "s1", 8);
  mem.append(formatRoomRecord("R_old", turnFatturazione, 1000));
  mem.append(formatRoomRecord("R_new", turnFatturazione, 2000));
  const hits = mem.search("IVA fattura");
  assert.equal(hits[0]?.record.room, "R_new", "deve vincere la stanza piu' recente");
});

test("room-memory: indexBlock numera in ordine cronologico e marca il turno piu' recente", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rooms-"));
  const mem = RoomMemory.open(dir, "s1", 8);
  mem.append(formatRoomRecord("R1", turnFatturazione, 1000));
  mem.append(formatRoomRecord("R2", turnMagazzino, 2000));
  const block = mem.indexBlock();
  assert.match(block, /ordine cronologico/i);
  assert.match(block, /2\. .*\[R2\].*TURNO PIU' RECENTE/);
  assert.doesNotMatch(block, /\[R1\].*TURNO PIU' RECENTE/);
});

test("room-memory: expandRooms espande castelli/regni nei discendenti", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rooms-"));
  const mem = RoomMemory.open(dir, "s1", 2);
  mem.append(formatRoomRecord("R1", turnFatturazione, 1));
  mem.append(formatRoomRecord("R2", turnMagazzino, 2));
  mem.append(formatRoomRecord("R3", turnMagazzino, 3));
  mem.rollup(4);

  assert.deepEqual(mem.expandRooms(["C1"]).map((r) => r.room), ["C1", "R1", "R2"]);
});

test("room-memory: una risposta breve come titolo viene completata con l'esito del turno", () => {
  const turn = (user: string, assistant?: string): Message[] => [
    { role: "user", content: [{ type: "text", text: user }] },
    ...(assistant ? [{ role: "assistant" as const, content: [{ type: "text" as const, text: assistant }] }] : []),
  ];
  const short = formatRoomRecord("R1", turn("si", "Le tre decisioni finte sono **corrette**. Dettagli sotto."), 1);
  assert.equal(short.title, "si: Le tre decisioni finte sono corrette");
  assert.ok(short.terms.includes("decisioni"), "anche i termini-indice descrivono il turno");
  assert.equal(formatRoomRecord("R2", turn("si"), 1).title, "si", "senza esito resta com'era");
  const long = "Correggi il parser OAuth e aggiungi i test";
  assert.equal(formatRoomRecord("R3", turn(long, "Fatto."), 1).title, long, "una richiesta vera non cambia");
  assert.equal(roomDisplayTitle({ title: "correggi", level: 0, body: "INDICE\n1 = correggi\n\nOUTPUT: Il filtro ora copre gli import. Resta il test." }),
    "correggi: Il filtro ora copre gli import");
  assert.equal(roomDisplayTitle({ title: "si", level: 0, body: "OUTPUT: (nessun output testuale)" }), "si");
  assert.equal(roomDisplayTitle({ title: "si", level: 1, body: "OUTPUT: riepilogo del gruppo" }), "si", "i riepiloghi di gruppo non si toccano");
  assert.equal(roomDisplayTitle(short), short.title, "un titolo gia' completato non si allunga di nuovo");
});
