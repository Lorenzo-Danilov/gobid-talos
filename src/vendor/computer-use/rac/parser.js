'use strict';


const G = require('./grammatica.js');

const PENSIERO_INIZIO = '<|thought_start|>';
const PENSIERO_FINE = '<|thought_end|>';
const CODA_MINIMA = Math.max(PENSIERO_INIZIO.length, PENSIERO_FINE.length, 'ACTION'.length);

function creaParser(options = {}) {
  const bufferMassimo = Number.isInteger(options.bufferMassimo)
    ? Math.max(256, options.bufferMassimo) : G.LIMITI.BUFFER_MASSIMO;
  let buffer = '';
  let stato = 'fuori';
  let azione = null;
  let sequenza = 0;

  const scartoCorrente = () => azione ? {
    observationId: azione.observationId,
    chunkEmessi: azione.mouseVisto + azione.keysetEmessi,
    ultimaSequenza: sequenza,
  } : null;

  function errore(motivo) {
    const scarto = scartoCorrente();
    azione = null;
    stato = 'avvelenato';
    return { tipo: 'errore', motivo, scarto };
  }

  function commitSegmento(grezzo) {
    if (!azione) return errore('segmento fuori da ACTION');
    const testo = grezzo.trim();
    let parsed;
    let indice;
    if (!azione.mouseVisto) {
      parsed = G.analizzaMouse(testo);
      indice = 0;
      if (!parsed.errore) azione.mouseVisto = 1;
    } else {
      if (azione.keysetEmessi >= G.LIMITI.CHUNK_PER_AZIONE) {
        return errore(`piu' di ${G.LIMITI.CHUNK_PER_AZIONE} keyset in un'azione`);
      }
      parsed = G.analizzaKeyset(testo);
      indice = azione.keysetEmessi;
      if (!parsed.errore) azione.keysetEmessi += 1;
    }
    if (parsed.errore) return errore(parsed.errore);
    sequenza += 1;
    return {
      tipo: 'chunk',
      chunk: {
        ...parsed,
        observationId: azione.observationId,
        ttlMs: azione.ttlMs,
        sequenza,
        indice,
      },
    };
  }

  function trovaAction() {
    const match = /(?:^|\n)ACTION(?=\s)/.exec(buffer);
    if (!match) return -1;
    return match.index + (buffer[match.index] === '\n' ? 1 : 0);
  }

  function passo(finale) {
    if (stato === 'pensiero') {
      const fine = buffer.indexOf(PENSIERO_FINE);
      if (fine < 0) {
        const sicuro = finale ? buffer.length : Math.max(0, buffer.length - CODA_MINIMA);
        if (!sicuro) return null;
        const testo = buffer.slice(0, sicuro);
        buffer = buffer.slice(sicuro);
        return { evento: { tipo: 'pensiero', testo } };
      }
      const testo = buffer.slice(0, fine);
      buffer = buffer.slice(fine + PENSIERO_FINE.length);
      stato = 'fuori';
      return { evento: testo ? { tipo: 'pensiero', testo } : { tipo: 'pensiero_fine' } };
    }

    if (stato !== 'corpo' && buffer.startsWith(PENSIERO_INIZIO)) {
      buffer = buffer.slice(PENSIERO_INIZIO.length);
      stato = 'pensiero';
      return { avanzato: true };
    }

    if (stato === 'fuori' || stato === 'avvelenato') {
      const idx = trovaAction();
      if (idx < 0) {
        const tieni = finale ? 0 : CODA_MINIMA;
        if (buffer.length > tieni) {
          buffer = tieni ? buffer.slice(-tieni) : '';
          return { avanzato: true };
        }
        return null;
      }
      if (idx > 0) {
        buffer = buffer.slice(idx);
        return { avanzato: true };
      }
      const aCapo = buffer.indexOf('\n');
      if (aCapo < 0) return null;
      const testa = G.analizzaIntestazione(buffer.slice(0, aCapo).replace(/\r$/, ''));
      buffer = buffer.slice(aCapo + 1);
      if (testa.errore) return { evento: errore(testa.errore) };
      azione = {
        observationId: testa.observationId,
        ttlMs: testa.ttlMs,
        mouseVisto: 0,
        keysetEmessi: 0,
      };
      stato = 'corpo';
      return { evento: { tipo: 'intestazione', ...testa } };
    }

    const punto = buffer.indexOf(';');
    const endMatch = /(?:^|\n)\s*END(?=\s|$)/.exec(buffer);
    const fine = endMatch ? endMatch.index : -1;
    if (punto >= 0 && (fine < 0 || punto < fine)) {
      const segmento = buffer.slice(0, punto);
      buffer = buffer.slice(punto + 1);
      return { evento: commitSegmento(segmento) };
    }
    if (fine >= 0) {
      const prefisso = buffer.slice(0, fine).trim();
      const conclusa = azione;
      buffer = buffer.slice(fine + endMatch[0].length);
      if (prefisso) return { evento: errore('segmento prima di END privo di delimitatore ;') };
      if (!conclusa.mouseVisto || conclusa.keysetEmessi !== G.LIMITI.CHUNK_PER_AZIONE) {
        return { evento: errore(`azione incompleta: attesi mouse + ${G.LIMITI.CHUNK_PER_AZIONE} keyset`) };
      }
      azione = null;
      stato = 'fuori';
      return { evento: { tipo: 'fine_azione', observationId: conclusa.observationId, ultimaSequenza: sequenza } };
    }
    return null;
  }

  function estrai(finale) {
    const eventi = [];
    for (;;) {
      const r = passo(finale);
      if (!r) break;
      if (r.evento) eventi.push(r.evento);
    }
    return eventi;
  }

  return {
    push(delta) {
      buffer += String(delta == null ? '' : delta);
      if (buffer.length > bufferMassimo) {
        const event = errore(`buffer oltre ${bufferMassimo} byte`);
        buffer = buffer.slice(-CODA_MINIMA);
        return [event, ...estrai(false)];
      }
      return estrai(false);
    },
    fine() {
      const eventi = estrai(true);
      if (stato === 'corpo' && azione) eventi.push({ tipo: 'troncata', ...scartoCorrente() });
      azione = null;
      stato = 'fuori';
      buffer = '';
      return eventi;
    },
    reset() {
      const scarto = scartoCorrente();
      buffer = '';
      stato = 'fuori';
      azione = null;
      return scarto;
    },
    stato: () => stato,
    diagnostica: () => ({ stato, bytesInBuffer: buffer.length, sequenza }),
  };
}

module.exports = { creaParser, PENSIERO_INIZIO, PENSIERO_FINE };
