'use strict';

const NOTCH = 120;
const DEFAULT_NOTCHES = 5;
const MAX_NOTCHES = 100;

function scrollRequest(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const direction = String(input.direction || '').trim().toLowerCase();
  const known = ['up', 'down', 'left', 'right'].includes(direction) ? direction : '';
  const axisText = String(input.axis || '').trim().toLowerCase();
  const axis = known === 'left' || known === 'right' || (!known && axisText === 'horizontal') ? 'horizontal' : 'vertical';
  const value = Number(input.amount);
  const given = Number.isFinite(value) && value !== 0;
  const magnitude = given ? Math.abs(value) : DEFAULT_NOTCHES * NOTCH;
  const units = magnitude < NOTCH ? magnitude * NOTCH : magnitude;
  const capped = Math.min(MAX_NOTCHES * NOTCH, Math.max(NOTCH, Math.round(units / NOTCH) * NOTCH));
  const forward = known ? known === 'down' || known === 'right' : given ? value < 0 : true;
  return { amount: forward ? -capped : capped, axis, notches: capped / NOTCH };
}

function parseScrollOutput(result) {
  const text = String(result && result.output || '').trim();
  if (!text) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch (_) {
    return null;
  }
}

function percent(position, axis) {
  if (!position || typeof position !== 'object') return null;
  const value = Number(axis === 'horizontal' ? position.h : position.v);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function scrollMotion(result, request) {
  const data = parseScrollOutput(result);
  const axis = request && request.axis === 'horizontal' ? 'horizontal' : 'vertical';
  const forward = !!(request && request.amount < 0);
  const point = data && Number.isFinite(Number(data.x)) ? { x: Number(data.x), y: Number(data.y) } : null;
  const before = percent(data && data.before, axis);
  const after = percent(data && data.after, axis);
  if (before === null || after === null) return { measured: false, point };
  const moved = Math.abs(after - before) >= 0.05;
  const atEdge = !moved && (forward ? after >= 99.5 : after <= 0.5);
  return { measured: true, moved, atEdge, before, after, point };
}

function scrollSummary(motion, request) {
  const forward = request.amount < 0;
  const way = request.axis === 'horizontal' ? (forward ? 'a destra' : 'a sinistra') : (forward ? 'in basso' : 'in alto');
  if (!motion.measured) return `Scorrimento ${way} di ${request.notches} scatti inviato; la posizione non e misurabile da UI Automation.`;
  if (motion.moved) return `Scorrimento ${way} di ${request.notches} scatti: posizione ${motion.before}% -> ${motion.after}%.`;
  if (motion.atEdge) return `La pagina e gia ${forward ? 'alla fine' : 'all inizio'} (${motion.after}%): non c e altro da scorrere ${way}.`;
  return `Lo scorrimento ${way} non ha mosso l area sotto il puntatore (${motion.after}%).`;
}

module.exports = { scrollRequest, scrollMotion, scrollSummary, NOTCH };
