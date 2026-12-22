export const CELL = 8.4, LINE = 18, FONT = 14, BAR = 34, PAD = 14;
export const BACKGROUND = "#0F1012", FOREGROUND = "#E6E8EB";
const MONO = "ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace";
const BASE16 = ["#1C1E22", "#E5534B", "#57AB5A", "#C69026", "#539BF5", "#B083F0", "#39C5CF", "#C5CAD3",
  "#636E7B", "#F47067", "#6BC46D", "#DAAA3F", "#6CB6FF", "#DCBDFB", "#56D4DD", "#F0F3F6"];
const wide = /\p{Emoji_Presentation}|[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/u;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function xterm256(n) {
  if (n < 16) return BASE16[n];
  if (n >= 232) { const v = 8 + (n - 232) * 10; return rgb(v, v, v); }
  const i = n - 16, level = x => x ? 55 + x * 40 : 0;
  return rgb(level(Math.floor(i / 36)), level(Math.floor(i / 6) % 6), level(i % 6));
}

function rgb(r, g, b) { return "#" + [r, g, b].map(v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0")).join("").toUpperCase(); }

function color(params, index) {
  if (params[index + 1] === 2) return { value: rgb(params[index + 2] ?? 0, params[index + 3] ?? 0, params[index + 4] ?? 0), used: 5 };
  if (params[index + 1] === 5) return { value: xterm256(params[index + 2] ?? 0), used: 3 };
  return { value: undefined, used: 1 };
}

export function applySgr(style, codes) {
  const params = codes === "" ? [0] : codes.split(/[;:]/).map(Number);
  let next = { ...style };
  for (let i = 0; i < params.length; i++) {
    const p = params[i];
    if (p === 0) next = {};
    else if (p === 1) next.bold = true;
    else if (p === 2) next.dim = true;
    else if (p === 3) next.italic = true;
    else if (p === 4) next.underline = true;
    else if (p === 7) next.reverse = true;
    else if (p === 9) next.strike = true;
    else if (p === 22) { next.bold = false; next.dim = false; }
    else if (p === 23) next.italic = false;
    else if (p === 24) next.underline = false;
    else if (p === 27) next.reverse = false;
    else if (p === 29) next.strike = false;
    else if (p >= 30 && p <= 37) next.fg = BASE16[p - 30];
    else if (p >= 90 && p <= 97) next.fg = BASE16[p - 82];
    else if (p >= 40 && p <= 47) next.bg = BASE16[p - 40];
    else if (p >= 100 && p <= 107) next.bg = BASE16[p - 92];
    else if (p === 39) next.fg = undefined;
    else if (p === 49) next.bg = undefined;
    else if (p === 38 || p === 48) {
      const { value, used } = color(params, i);
      if (p === 38) next.fg = value; else next.bg = value;
      i += used - 1;
    }
  }
  return next;
}

const FLAGS = [["bold", 1], ["dim", 2], ["italic", 3], ["underline", 4], ["reverse", 7], ["strike", 9]];
const channels = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)).join(";");

function styleCodes(style) {
  const codes = [...FLAGS.flatMap(([name, code]) => style[name] ? [code] : []),
    ...(style.fg ? ["38;2;" + channels(style.fg)] : []), ...(style.bg ? ["48;2;" + channels(style.bg)] : [])];
  return codes.length ? `\x1b[${codes.join(";")}m` : "";
}

export function standaloneRows(rows) {
  let style = {};
  return rows.map(row => {
    const lead = styleCodes(style);
    for (const [, codes] of row.matchAll(/\x1b\[([0-9;:]*)m/g)) style = applySgr(style, codes);
    return lead + row;
  });
}

export function parseRow(line, cols) {
  const cells = [];
  let style = {};
  const pattern = /\x1b\[([0-9;:]*)m|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[^\[\]]/g;
  let last = 0;
  const push = text => {
    for (const { segment } of graphemes.segment(text)) {
      const width = wide.test(segment) || /[\ufe0f\u200d]/.test(segment) && /\p{Extended_Pictographic}/u.test(segment) ? 2 : 1;
      cells.push({ ch: segment, width, style });
      if (width === 2) cells.push({ ch: "", width: 0, style });
    }
  };
  for (const match of line.matchAll(pattern)) {
    push(line.slice(last, match.index));
    if (match[1] !== undefined) style = applySgr(style, match[1]);
    last = match.index + match[0].length;
  }
  push(line.slice(last));
  while (cells.length < cols) cells.push({ ch: " ", width: 1, style: {} });
  return cells.slice(0, cols);
}

function escape(text) { return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

function faces(style) {
  let fg = style.fg ?? FOREGROUND, bg = style.bg;
  if (style.reverse) { const swap = fg; fg = bg ?? BACKGROUND; bg = swap; }
  return { fg, bg };
}

const BLOCKS = { "█": [0, 1], "▀": [0, .5], "▄": [.5, 1], "▌": [0, 1, 0, .5], "▐": [0, 1, .5, 1], "▎": [0, 1, 0, .25] };
const VERTICAL = { "│": 1, "┃": 2, "║": 1 };
const HORIZONTAL = { "─": 1, "━": 2 };

export function renderRow(cells) {
  const out = [];
  let x = 0;
  while (x < cells.length) {
    const { bg } = faces(cells[x].style);
    let end = x + 1;
    while (end < cells.length && faces(cells[end].style).bg === bg) end++;
    if (bg && bg !== BACKGROUND) out.push(`<rect x="${r(x * CELL)}" width="${r((end - x) * CELL + .4)}" height="${LINE}" fill="${bg}"/>`);
    x = end;
  }
  x = 0;
  while (x < cells.length) {
    const cell = cells[x];
    const { fg } = faces(cell.style);
    if (cell.ch in BLOCKS) {
      const [top, bottom, left = 0, right = 1] = BLOCKS[cell.ch];
      out.push(`<rect x="${r((x + left) * CELL)}" y="${r(top * LINE)}" width="${r((right - left) * CELL + (right === 1 ? .4 : 0))}" height="${r((bottom - top) * LINE + .4)}" fill="${fg}"/>`);
      x++; continue;
    }
    if (cell.ch in VERTICAL) {
      const w = VERTICAL[cell.ch] * 1.2;
      out.push(`<rect x="${r(x * CELL + CELL / 2 - w / 2)}" width="${r(w)}" height="${LINE}" fill="${fg}"/>`);
      x++; continue;
    }
    if (cell.ch in HORIZONTAL) {
      let end = x + 1;
      while (end < cells.length && cells[end].ch === cell.ch && faces(cells[end].style).fg === fg) end++;
      const h = HORIZONTAL[cell.ch] * 1.2;
      out.push(`<rect x="${r(x * CELL)}" y="${r(LINE / 2 - h / 2)}" width="${r((end - x) * CELL)}" height="${r(h)}" fill="${fg}"/>`);
      x = end; continue;
    }
    if (cell.ch === " " || cell.ch === "") { x++; continue; }
    const key = JSON.stringify([fg, !!cell.style.bold, !!cell.style.italic, !!cell.style.dim, !!cell.style.underline, !!cell.style.strike]);
    let end = x, text = "", width = 0;
    while (end < cells.length) {
      const next = cells[end];
      if (next.ch in BLOCKS || next.ch in VERTICAL || next.ch in HORIZONTAL) break;
      if (JSON.stringify([faces(next.style).fg, !!next.style.bold, !!next.style.italic, !!next.style.dim, !!next.style.underline, !!next.style.strike]) !== key) break;
      if (next.ch === " " && cells[end + 1]?.ch === " " && cells[end + 2]?.ch === " ") break;
      text += next.ch; width += next.width; end++;
    }
    const trimmed = text.replace(/\s+$/, "");
    const span = width - (text.length - trimmed.length);
    const attrs = [`x="${r(x * CELL)}"`, `y="${r(LINE * .74)}"`, `fill="${fg}"`];
    if (cell.style.bold) attrs.push(`font-weight="700"`);
    if (cell.style.italic) attrs.push(`font-style="italic"`);
    if (cell.style.dim) attrs.push(`opacity=".62"`);
    if (cell.style.underline || cell.style.strike) attrs.push(`text-decoration="${cell.style.underline ? "underline" : "line-through"}"`);
    if ([...trimmed].length > 1) attrs.push(`textLength="${r(span * CELL)}"`, `lengthAdjust="spacingAndGlyphs"`);
    out.push(`<text ${attrs.join(" ")}>${escape(trimmed)}</text>`);
    x = end;
  }
  return out.join("");
}

function r(value) { return Math.round(value * 10) / 10; }

export function timeline(frames, { maxGap = 2200, hold = 3500, minGap = 40 } = {}) {
  const starts = [];
  let clock = 0;
  frames.forEach((frame, index) => {
    starts.push(clock);
    const next = frames[index + 1];
    clock += next ? Math.max(minGap, Math.min(maxGap, next.t - frame.t)) : hold;
  });
  return { starts, total: clock };
}

export function renderVideo(recording, { title = "talos", still = false, ...options } = {}) {
  const { cols, rows } = recording;
  const frames = still ? [recording.frames.at(-1)] : recording.frames;
  const { starts, total } = timeline(frames, options);
  const width = Math.round(cols * CELL + PAD * 2), height = Math.round(rows * LINE + BAR + PAD * 2);
  const ids = new Map(), defs = [], uses = [], durations = new Map();
  const rowId = markup => {
    if (!ids.has(markup)) { ids.set(markup, `r${ids.size.toString(36)}`); defs.push(`<g id="${ids.get(markup)}">${markup}</g>`); }
    return ids.get(markup);
  };
  const keyframe = (start, end) => {
    const share = Math.round(((end - start) / total) * 100000) / 1000;
    if (!durations.has(share)) durations.set(share, `k${durations.size.toString(36)}`);
    return durations.get(share);
  };
  const timed = (body, start, end) => {
    if (still || frames.length === 1) return body.replace(/^<(\w+)/, `<$1 class="z"`);
    const name = keyframe(start, end);
    const cls = end >= total ? ` class="z"` : "";
    return body.replace(/^<(\w+)/, `<$1${cls} style="animation:${name} ${total}ms ${start}ms infinite"`);
  };
  const parsed = frames.map(frame => frame.lines.map(line => renderRow(parseRow(line, cols))));
  for (let y = 0; y < rows; y++) {
    let from = 0;
    for (let i = 1; i <= frames.length; i++) {
      if (i < frames.length && parsed[i][y] === parsed[from][y]) continue;
      const markup = parsed[from][y];
      if (markup) uses.push(timed(`<use href="#${rowId(markup)}" y="${r(y * LINE)}"/>`, starts[from], i < frames.length ? starts[i] : total));
      from = i;
    }
  }
  const cursorKey = frame => frame.cursor?.visible ? `${frame.cursor.x},${frame.cursor.y}` : "";
  let from = 0;
  for (let i = 1; i <= frames.length; i++) {
    if (i < frames.length && cursorKey(frames[i]) === cursorKey(frames[from])) continue;
    const cursor = frames[from].cursor;
    if (cursor?.visible) uses.push(timed(`<rect x="${r(cursor.x * CELL)}" y="${r(cursor.y * LINE + 1)}" width="${r(CELL)}" height="${LINE - 2}" fill="${FOREGROUND}" fill-opacity=".45"/>`,
      starts[from], i < frames.length ? starts[i] : total));
    from = i;
  }
  const keyframes = [...durations].map(([share, name]) => `@keyframes ${name}{0%,${Math.max(0, share - .001)}%{opacity:1}${share}%,100%{opacity:0}}`).join("");
  const dots = ["#FF5F57", "#FEBC2E", "#28C840"].map((fill, i) => `<circle cx="${20 + i * 18}" cy="${BAR / 2}" r="6" fill="${fill}"/>`).join("");
  return [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(title)}" font-family="${MONO}" font-size="${FONT}">`,
    `<style>.s use,.s rect{opacity:0}.s .z{opacity:0}${keyframes}@media (prefers-reduced-motion:reduce){.s *{animation:none!important}.s .z{opacity:1}}${still ? ".s .z{opacity:1}" : ""}</style>`,
    `<rect width="${width}" height="${height}" rx="10" fill="${BACKGROUND}"/>`,
    `<rect width="${width}" height="${BAR}" rx="10" fill="#1A1C20"/><rect y="${BAR - 10}" width="${width}" height="10" fill="#1A1C20"/>`, dots,
    `<text x="${width / 2}" y="${BAR / 2 + 4.5}" fill="#8B929C" font-size="12" text-anchor="middle">${escape(title)}</text>`,
    `<defs>${defs.join("")}</defs>`,
    `<g class="s" transform="translate(${PAD} ${BAR + PAD})">${uses.join("")}</g>`,
    "</svg>", ""].join("\n");
}
