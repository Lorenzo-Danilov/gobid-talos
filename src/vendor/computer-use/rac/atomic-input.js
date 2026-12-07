'use strict';

const MAX_OPERATIONS = 12;
const MAX_TEXT = 4000;

const KEY_ALIASES = Object.freeze({
  ctrl: 'Ctrl', control: 'Ctrl', shift: 'Shift', alt: 'Alt',
  space: 'Space', tab: 'Tab', esc: 'Esc', escape: 'Esc',
  enter: 'Enter', return: 'Enter', backspace: 'Backspace', delete: 'Delete', del: 'Delete',
  home: 'Home', end: 'End', left: 'ArrowLeft', arrowleft: 'ArrowLeft',
  up: 'ArrowUp', arrowup: 'ArrowUp', right: 'ArrowRight', arrowright: 'ArrowRight',
  down: 'ArrowDown', arrowdown: 'ArrowDown',
});

function normalizeKey(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const alias = KEY_ALIASES[raw.toLowerCase()];
  if (alias) return alias;
  if (/^[a-z0-9]$/i.test(raw)) return raw.toUpperCase();
  return null;
}

function normalizeShortcut(keys) {
  const source = Array.isArray(keys)
    ? keys
    : String(keys || '').split(/[+\s]+/).filter(Boolean);
  if (!source.length || source.length > 4) {
    return { ok: false, code: 'BAD_SHORTCUT', error: 'Una scorciatoia richiede da uno a quattro tasti.' };
  }
  const normalized = [];
  for (const value of source) {
    const key = normalizeKey(value);
    if (!key) return { ok: false, code: 'BAD_SHORTCUT', error: `Tasto non ammesso: ${String(value)}` };
    if (!normalized.includes(key)) normalized.push(key);
  }
  return { ok: true, keys: normalized };
}

function normalizeAtomicOperations(value) {
  if (!Array.isArray(value) || !value.length || value.length > MAX_OPERATIONS) {
    return { ok: false, code: 'BAD_OPERATIONS', error: `Servono da 1 a ${MAX_OPERATIONS} operazioni.` };
  }
  const operations = [];
  for (const raw of value) {
    const type = String(raw && raw.type || '').trim().toLowerCase();
    if (type === 'shortcut') {
      const shortcut = normalizeShortcut(raw.keys);
      if (!shortcut.ok) return shortcut;
      operations.push({ type, keys: shortcut.keys });
      continue;
    }
    if (type === 'text') {
      const text = String(raw && raw.text != null ? raw.text : '');
      if (!text || text.length > MAX_TEXT || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) {
        return { ok: false, code: 'BAD_TEXT', error: `Il testo deve contenere da 1 a ${MAX_TEXT} caratteri stampabili.` };
      }
      operations.push({ type, text });
      continue;
    }
    if (type === 'mouse') {
      const dx = Number(raw && raw.dx || 0);
      const dy = Number(raw && raw.dy || 0);
      const scroll = Number(raw && raw.scroll || 0);
      if (![dx, dy, scroll].every(Number.isInteger)
        || Math.abs(dx) > 1000 || Math.abs(dy) > 1000 || Math.abs(scroll) > 5) {
        return { ok: false, code: 'BAD_MOUSE', error: 'Mouse fuori range: dx/dy ±1000, scroll ±5.' };
      }
      operations.push({ type, dx, dy, scroll });
      continue;
    }
    if (type === 'click') {
      const button = String(raw && raw.button || 'left').toLowerCase();
      if (!['left', 'right', 'middle'].includes(button)) {
        return { ok: false, code: 'BAD_BUTTON', error: 'Pulsante ammesso: left, right o middle.' };
      }
      operations.push({ type, button });
      continue;
    }
    return { ok: false, code: 'BAD_OPERATION', error: `Operazione non ammessa: ${type || '(vuota)'}` };
  }
  return { ok: true, operations };
}

module.exports = {
  MAX_OPERATIONS,
  MAX_TEXT,
  normalizeKey,
  normalizeShortcut,
  normalizeAtomicOperations,
};
