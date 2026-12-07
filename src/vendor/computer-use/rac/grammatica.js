'use strict';


const LIMITI = Object.freeze({
  MOUSE_DELTA: 1000,
  SCROLL: 5,
  TASTI_PER_CHUNK: 4,
  CHUNK_PER_AZIONE: 6,
  TTL_MASSIMO_MS: 250,
  CHUNK_MS: 33,
  ORIZZONTE_MS: 200,
  BUFFER_MASSIMO: 16 * 1024,
});

const TASTI_INTERNI = (() => {
  const out = new Set(['Shift', 'Ctrl', 'Alt', 'Space', 'Tab', 'Esc', 'LB', 'RB', 'MB']);
  for (let c = 65; c <= 90; c += 1) out.add(String.fromCharCode(c));
  for (let d = 0; d <= 9; d += 1) out.add(String(d));
  return out;
})();
const TASTI = Object.freeze([...TASTI_INTERNI].sort());

function interoIn(testo, min, max) {
  if (!/^-?\d+$/.test(testo)) return null;
  const n = Number(testo);
  return n >= min && n <= max ? n : null;
}

function analizzaIntestazione(riga) {
  const m = /^ACTION\s+(\d+)\s+ttl=(\d+)$/.exec(String(riga || '').trim());
  if (!m) return { errore: 'intestazione malformata' };
  const observationNumber = Number(m[1]);
  const ttlMs = Number(m[2]);
  if (!Number.isSafeInteger(observationNumber)) return { errore: 'observation_id fuori limite' };
  if (ttlMs <= 0 || ttlMs > LIMITI.TTL_MASSIMO_MS) {
    return { errore: `ttl fuori limite (1..${LIMITI.TTL_MASSIMO_MS})` };
  }
  return { observationId: m[1], ttlMs };
}

function analizzaMouse(segmento) {
  const parti = String(segmento || '').trim().split(/\s+/);
  if (parti.length !== 3) return { errore: 'il movimento vuole esattamente dx dy scroll' };
  const dx = interoIn(parti[0], -LIMITI.MOUSE_DELTA, LIMITI.MOUSE_DELTA);
  const dy = interoIn(parti[1], -LIMITI.MOUSE_DELTA, LIMITI.MOUSE_DELTA);
  const scroll = interoIn(parti[2], -LIMITI.SCROLL, LIMITI.SCROLL);
  if (dx === null || dy === null || scroll === null) return { errore: 'movimento fuori range' };
  return { tipo: 'mouse', dx, dy, scroll };
}

function analizzaKeyset(segmento) {
  const testo = String(segmento || '').trim();
  if (testo === '_') return { tipo: 'keyset', tasti: [] };
  if (!testo) return { errore: 'keyset vuoto: usa _ per rilasciare tutti i tasti' };
  const token = testo.split(/\s+/);
  if (token.length > LIMITI.TASTI_PER_CHUNK) {
    return { errore: `piu' di ${LIMITI.TASTI_PER_CHUNK} tasti in un chunk` };
  }
  const visti = new Set();
  for (const t of token) {
    if (!TASTI_INTERNI.has(t)) return { errore: `tasto fuori alfabeto: ${t}` };
    visti.add(t);
  }
  return { tipo: 'keyset', tasti: [...visti].sort() };
}

function serializza(azione) {
  const testa = `ACTION ${azione.observationId} ttl=${azione.ttlMs}\n`;
  const mouse = `${azione.mouse.dx} ${azione.mouse.dy} ${azione.mouse.scroll}`;
  const keyset = azione.keyset.map((k) => (k.length ? k.join(' ') : '_'));
  return testa + [mouse, ...keyset].join(' ; ') + ' ;\nEND';
}

module.exports = { LIMITI, TASTI, analizzaIntestazione, analizzaMouse, analizzaKeyset, serializza };
