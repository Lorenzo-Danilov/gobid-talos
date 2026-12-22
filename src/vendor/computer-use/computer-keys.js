'use strict';

const VK = Object.freeze({
  BACKSPACE: 0x08, TAB: 0x09, CLEAR: 0x0C, ENTER: 0x0D, RETURN: 0x0D,
  SHIFT: 0x10, CTRL: 0x11, CONTROL: 0x11, ALT: 0x12, MENU: 0x12,
  PAUSE: 0x13, CAPSLOCK: 0x14, ESC: 0x1B, ESCAPE: 0x1B, SPACE: 0x20,
  PAGEUP: 0x21, PGUP: 0x21, PAGEDOWN: 0x22, PGDN: 0x22,
  END: 0x23, HOME: 0x24, LEFT: 0x25, UP: 0x26, RIGHT: 0x27, DOWN: 0x28,
  SELECT: 0x29, PRINT: 0x2A, EXECUTE: 0x2B,
  PRINTSCREEN: 0x2C, INSERT: 0x2D, DELETE: 0x2E, DEL: 0x2E, HELP: 0x2F,
  META: 0x5B, WIN: 0x5B, WINDOWS: 0x5B, SUPER: 0x5B, LWIN: 0x5B, RWIN: 0x5C, APPS: 0x5D, SLEEP: 0x5F,
  NUMPAD0: 0x60, NUMPAD1: 0x61, NUMPAD2: 0x62, NUMPAD3: 0x63, NUMPAD4: 0x64,
  NUMPAD5: 0x65, NUMPAD6: 0x66, NUMPAD7: 0x67, NUMPAD8: 0x68, NUMPAD9: 0x69,
  MULTIPLY: 0x6A, ADD: 0x6B, SEPARATOR: 0x6C, SUBTRACT: 0x6D, DECIMAL: 0x6E, DIVIDE: 0x6F,
  F1: 0x70, F2: 0x71, F3: 0x72, F4: 0x73, F5: 0x74, F6: 0x75,
  F7: 0x76, F8: 0x77, F9: 0x78, F10: 0x79, F11: 0x7A, F12: 0x7B,
  F13: 0x7C, F14: 0x7D, F15: 0x7E, F16: 0x7F, F17: 0x80, F18: 0x81,
  F19: 0x82, F20: 0x83, F21: 0x84, F22: 0x85, F23: 0x86, F24: 0x87,
  NUMLOCK: 0x90, SCROLLLOCK: 0x91,
  LSHIFT: 0xA0, RSHIFT: 0xA1, LCTRL: 0xA2, RCTRL: 0xA3, LALT: 0xA4, RALT: 0xA5,
  BROWSERBACK: 0xA6, BROWSERFORWARD: 0xA7, BROWSERREFRESH: 0xA8, BROWSERSTOP: 0xA9,
  BROWSERSEARCH: 0xAA, BROWSERFAVORITES: 0xAB, BROWSERHOME: 0xAC,
  MUTE: 0xAD, VOLUMEDOWN: 0xAE, VOLUMEUP: 0xAF,
  MEDIANEXT: 0xB0, MEDIAPREV: 0xB1, MEDIASTOP: 0xB2, MEDIAPLAY: 0xB3,
  LAUNCHMAIL: 0xB4, LAUNCHMEDIASELECT: 0xB5, LAUNCHAPP1: 0xB6, LAUNCHAPP2: 0xB7,
  SEMICOLON: 0xBA, EQUAL: 0xBB, COMMA: 0xBC, MINUS: 0xBD, PERIOD: 0xBE,
  SLASH: 0xBF, BACKTICK: 0xC0, LBRACKET: 0xDB, BACKSLASH: 0xDC,
  RBRACKET: 0xDD, QUOTE: 0xDE, OEM102: 0xE2,
});

const EXTENDED_VK = new Set([
  0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2C, 0x2D, 0x2E,
  0x5B, 0x5C, 0x5D, 0x5F, 0x6F, 0x90, 0xA3, 0xA5,
  0xA6, 0xA7, 0xA8, 0xA9, 0xAA, 0xAB, 0xAC, 0xAD, 0xAE, 0xAF,
  0xB0, 0xB1, 0xB2, 0xB3, 0xB4, 0xB5, 0xB6, 0xB7,
]);

const ALIAS = Object.freeze({
  PLUS: 'ADD', SPACEBAR: 'SPACE', ESCAPEKEY: 'ESC', CMD: 'WIN', COMMAND: 'WIN', OPTION: 'ALT', OS: 'WIN',
  START: 'WIN', SUPERKEY: 'WIN', LCOMMAND: 'LWIN', RCOMMAND: 'RWIN',
  VOLUMEMUTE: 'MUTE', VOLMUTE: 'MUTE', MUTEVOLUME: 'MUTE', SPEAKERMUTE: 'MUTE', SOUNDMUTE: 'MUTE',
  MUTEAUDIO: 'MUTE', SILENZIA: 'MUTE', MUTO: 'MUTE',
  VOLUP: 'VOLUMEUP', VOLUMEINCREMENT: 'VOLUMEUP', VOLUMERAISE: 'VOLUMEUP', RAISEVOLUME: 'VOLUMEUP',
  VOLDOWN: 'VOLUMEDOWN', VOLUMEDECREMENT: 'VOLUMEDOWN', VOLUMELOWER: 'VOLUMEDOWN', LOWERVOLUME: 'VOLUMEDOWN',
  PLAYPAUSE: 'MEDIAPLAY', PLAY: 'MEDIAPLAY', MEDIAPLAYPAUSE: 'MEDIAPLAY', MEDIAPAUSE: 'MEDIAPLAY', TOGGLEPLAY: 'MEDIAPLAY',
  NEXTTRACK: 'MEDIANEXT', TRACKNEXT: 'MEDIANEXT', MEDIANEXTTRACK: 'MEDIANEXT', SKIP: 'MEDIANEXT',
  PREVTRACK: 'MEDIAPREV', PREVIOUSTRACK: 'MEDIAPREV', TRACKPREV: 'MEDIAPREV', MEDIAPREVIOUS: 'MEDIAPREV',
  MEDIAPREVTRACK: 'MEDIAPREV', MEDIAPREVIOUSTRACK: 'MEDIAPREV', STOPMEDIA: 'MEDIASTOP',
  PRTSC: 'PRINTSCREEN', PRTSCN: 'PRINTSCREEN', PRINTSCRN: 'PRINTSCREEN', PRINTSCR: 'PRINTSCREEN', SNAPSHOT: 'PRINTSCREEN',
  STAMP: 'PRINTSCREEN', INS: 'INSERT', CAPS: 'CAPSLOCK', CAPITAL: 'CAPSLOCK', BACK: 'BACKSPACE', BKSP: 'BACKSPACE',
  CONTEXTMENU: 'APPS', MENUKEY: 'APPS', APPLICATION: 'APPS',
  ARROWUP: 'UP', UPARROW: 'UP', ARROWDOWN: 'DOWN', DOWNARROW: 'DOWN',
  ARROWLEFT: 'LEFT', LEFTARROW: 'LEFT', ARROWRIGHT: 'RIGHT', RIGHTARROW: 'RIGHT',
  PRIOR: 'PAGEUP', NEXT: 'PAGEDOWN', PGDOWN: 'PAGEDOWN',
  LCONTROL: 'LCTRL', RCONTROL: 'RCTRL', LMENU: 'LALT', RMENU: 'RALT', ALTGR: 'RALT', OPTIONKEY: 'ALT',
  SCROLL: 'SCROLLLOCK', BREAK: 'PAUSE', CANCEL: 'PAUSE', NUMLK: 'NUMLOCK',
  OEM1: 'SEMICOLON', OEMPLUS: 'EQUAL', OEMCOMMA: 'COMMA', OEMMINUS: 'MINUS', OEMPERIOD: 'PERIOD',
  OEM2: 'SLASH', OEM3: 'BACKTICK', OEM4: 'LBRACKET', OEM5: 'BACKSLASH', OEM6: 'RBRACKET', OEM7: 'QUOTE',
  GRAVE: 'BACKTICK', TILDE: 'BACKTICK', APOSTROPHE: 'QUOTE', DOT: 'PERIOD', HYPHEN: 'MINUS', EQUALS: 'EQUAL',
  MAIL: 'LAUNCHMAIL', EMAIL: 'LAUNCHMAIL', CALCULATOR: 'LAUNCHAPP2', MYCOMPUTER: 'LAUNCHAPP1',
  MEDIASELECT: 'LAUNCHMEDIASELECT', BACKWARD: 'BROWSERBACK', FORWARD: 'BROWSERFORWARD', REFRESH: 'BROWSERREFRESH',
  SEARCH: 'BROWSERSEARCH', FAVORITES: 'BROWSERFAVORITES', HOMEPAGE: 'BROWSERHOME',
});

const SYMBOLS = Object.freeze({
  ';': 'SEMICOLON', '=': 'EQUAL', ',': 'COMMA', '-': 'MINUS', '.': 'PERIOD', '/': 'SLASH',
  '`': 'BACKTICK', '[': 'LBRACKET', '\\': 'BACKSLASH', ']': 'RBRACKET', "'": 'QUOTE', '*': 'MULTIPLY',
});

const NOISE_PREFIXES = Object.freeze(['VK', 'KEY', 'AUDIO', 'MEDIA', 'SYSTEM']);
const NOISE_SUFFIXES = Object.freeze(['KEY', 'BUTTON', 'TASTO']);

const KEY_GROUPS = Object.freeze({
  modificatori: ['CTRL', 'SHIFT', 'ALT', 'WIN', 'LCTRL', 'RCTRL', 'LSHIFT', 'RSHIFT', 'LALT', 'RALT', 'LWIN', 'RWIN'],
  navigazione: ['UP', 'DOWN', 'LEFT', 'RIGHT', 'HOME', 'END', 'PAGEUP', 'PAGEDOWN', 'TAB'],
  modifica: ['ENTER', 'ESC', 'SPACE', 'BACKSPACE', 'DELETE', 'INSERT', 'APPS', 'PRINTSCREEN', 'PAUSE', 'CAPSLOCK', 'NUMLOCK', 'SCROLLLOCK'],
  funzione: ['F1', '...', 'F24'],
  multimediali: ['MUTE', 'VOLUMEDOWN', 'VOLUMEUP', 'MEDIAPLAY', 'MEDIANEXT', 'MEDIAPREV', 'MEDIASTOP'],
  browser: ['BROWSERBACK', 'BROWSERFORWARD', 'BROWSERREFRESH', 'BROWSERSTOP', 'BROWSERSEARCH', 'BROWSERFAVORITES', 'BROWSERHOME'],
  avvio: ['LAUNCHMAIL', 'LAUNCHMEDIASELECT', 'LAUNCHAPP1', 'LAUNCHAPP2', 'SLEEP'],
  tastierino: ['NUMPAD0', '...', 'NUMPAD9', 'MULTIPLY', 'ADD', 'SUBTRACT', 'DECIMAL', 'DIVIDE'],
  simboli: ['SEMICOLON', 'EQUAL', 'COMMA', 'MINUS', 'PERIOD', 'SLASH', 'BACKTICK', 'LBRACKET', 'BACKSLASH', 'RBRACKET', 'QUOTE'],
  caratteri: ['A-Z', '0-9', '; = , - . / ` [ \\ ] \' *'],
  codici: ['0x01-0xFE: codice virtual-key di Windows', 'VK_VOLUME_MUTE e gli altri nomi VK_ della documentazione Microsoft'],
});

const KNOWN_NAMES = Object.freeze([...new Set([...Object.keys(VK), ...Object.keys(ALIAS)])]);

function normalizedKeyName(value) {
  return String(value == null ? '' : value).trim().toUpperCase().replace(/[\s_\-.]+/g, '');
}

function directKeyCode(name) {
  if (!name) return null;
  if (Object.hasOwn(VK, name)) return VK[name];
  if (Object.hasOwn(ALIAS, name)) return VK[ALIAS[name]];
  if (/^[A-Z0-9]$/.test(name)) return name.charCodeAt(0);
  const numpad = /^(?:NUM|NUMPAD|KP|PAD)(\d)$/.exec(name);
  if (numpad) return 0x60 + Number(numpad[1]);
  const hex = /^0X([0-9A-F]{1,2})$/.exec(name);
  if (hex) {
    const code = parseInt(hex[1], 16);
    return code >= 0x01 && code <= 0xFE ? code : null;
  }
  return null;
}

function keyNameVariants(name) {
  const variants = [name];
  for (let index = 0; index < variants.length && variants.length < 24; index += 1) {
    const current = variants[index];
    for (const prefix of NOISE_PREFIXES) {
      if (current.length > prefix.length && current.startsWith(prefix)) variants.push(current.slice(prefix.length));
    }
    for (const suffix of NOISE_SUFFIXES) {
      if (current.length > suffix.length && current.endsWith(suffix)) variants.push(current.slice(0, -suffix.length));
    }
  }
  return [...new Set(variants)];
}

function resolveKey(value) {
  const raw = String(value == null ? '' : value).trim();
  if (raw.length === 1 && Object.hasOwn(SYMBOLS, raw)) return VK[SYMBOLS[raw]];
  const name = normalizedKeyName(raw);
  if (!name) return null;
  for (const variant of keyNameVariants(name)) {
    const code = directKeyCode(variant);
    if (code != null) return code;
  }
  return null;
}

function keyTokens(value) {
  if (Array.isArray(value)) return value.map((item) => String(item == null ? '' : item));
  return String(value == null ? '' : value).split(/[+\s]+/);
}

function keyCodes(value) {
  const out = [];
  for (const item of keyTokens(value).slice(0, 8)) {
    if (!String(item).trim()) continue;
    const code = resolveKey(item);
    if (code == null) return [];
    if (!out.includes(code)) out.push(code);
  }
  return out;
}

function keyChords(value) {
  const list = Array.isArray(value) ? value : [value];
  const flatChord = list.every((item) => typeof item === 'string' && !/[+\s]/.test(String(item).trim()))
    && list.length > 1 && keyCodes(list).length === list.length;
  const chords = flatChord ? [list] : list;
  const out = [];
  for (const chord of chords.slice(0, 12)) {
    const codes = keyCodes(chord);
    if (!codes.length) return [];
    out.push(codes);
  }
  return out;
}

function unknownKeys(value) {
  const list = Array.isArray(value) ? value : [value];
  const unknown = [];
  for (const chord of list) {
    for (const item of keyTokens(chord)) {
      const token = String(item).trim();
      if (token && resolveKey(token) == null && !unknown.includes(token)) unknown.push(token);
    }
  }
  return unknown.slice(0, 12);
}

function editDistance(left, right) {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const above = previous[j];
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (left[i - 1] === right[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return previous[right.length];
}

function sharedPrefix(left, right) {
  let length = 0;
  while (length < left.length && length < right.length && left[length] === right[length]) length += 1;
  return length;
}

function canonicalName(name) {
  return Object.hasOwn(ALIAS, name) ? ALIAS[name] : name;
}

function keySuggestions(value, limit = 4) {
  const name = normalizedKeyName(value);
  if (!name) return [];
  const scored = [];
  for (const known of KNOWN_NAMES) {
    const contained = name.length >= 3 && known.length >= 3 && (known.includes(name) || name.includes(known));
    const prefix = sharedPrefix(name, known);
    const distance = editDistance(name, known);
    const budget = Math.max(2, Math.floor(Math.max(name.length, known.length) / 3));
    if (!contained && prefix < 4 && distance > budget) continue;
    scored.push({ name: canonicalName(known), score: (contained ? distance - 100 : distance) - prefix * 2 });
  }
  scored.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
  return [...new Set(scored.map((entry) => entry.name))].slice(0, limit);
}

function keyCatalog() {
  return Object.fromEntries(Object.entries(KEY_GROUPS).map(([group, names]) => [group, [...names]]));
}

module.exports = {
  VK,
  EXTENDED_VK,
  ALIAS,
  resolveKey,
  keyCodes,
  keyChords,
  unknownKeys,
  keySuggestions,
  keyCatalog,
};
