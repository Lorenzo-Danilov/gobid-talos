export const LIVE_APP_URI = "ui://talos/live";
export const LIVE_APP_MIME = "text/html;profile=mcp-app";

export interface TerminalFit {
  readonly cw: number;
  readonly ch: number;
  readonly rows: number;
  readonly columns: number;
  readonly rowOffset: number;
}

export function terminalFit(width: number, height: number, columns: number, rows: number, dpr: number): TerminalFit {
  const ratio = 0.48, minimumCell = 12;
  const natural = Math.min(height / Math.max(1, rows), width / (Math.max(1, columns) * ratio));
  const ch = Math.max(1, Math.floor(Math.max(natural, minimumCell) * dpr)) / dpr;
  const cw = ch * ratio;
  const visibleRows = Math.max(1, Math.min(rows, Math.floor(height / ch + 1e-6)));
  const visibleColumns = Math.max(1, Math.min(columns, Math.floor(width / cw + 1e-6)));
  return { cw, ch, rows: visibleRows, columns: visibleColumns, rowOffset: Math.max(0, rows - visibleRows) };
}

const STYLE = `
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: var(--term-bg, #111f24); color: var(--term-fg, #e8ebef); }
body { display: flex; flex-direction: column; font-family: var(--font-mono, ui-monospace, "Cascadia Mono", "JetBrains Mono", Consolas, monospace); overflow: hidden; }
#wrap { position: relative; flex: 1; min-height: 0; margin: 6px 8px 2px; overflow: hidden; }
#screen { position: absolute; left: 0; top: 0; outline: none; cursor: text; }
#cursor { position: absolute; background: var(--term-fg, #e8ebef); opacity: .7; display: none; pointer-events: none; }
#wrap.focus #cursor.on { display: block; animation: blink 1.1s steps(1) infinite; }
@keyframes blink { 50% { opacity: 0; } }
#bar { display: flex; gap: 12px; align-items: center; padding: 3px 10px 6px; font-size: 11.5px; opacity: .72; white-space: nowrap; }
#bar .grow, #hint, #action { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
#hint, #action { flex: 0 1 auto; }
#dot, #bar button { flex: 0 0 auto; }
@media (max-width: 520px) { #where, #action { display: none; } #bar { gap: 8px; padding: 2px 8px 4px; } }
#bar button { all: unset; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
#dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; opacity: .5; }
#dot.run { opacity: 1; background: #9fd356; }
#wrap.focus ~ #bar #hint { display: none; }
#notice { display: none; margin: 0 8px 6px; padding: 5px 10px; border-radius: 4px; font-size: 12px; background: rgba(254,196,38,.16); border-left: 3px solid #fec426; }
#guide { display: none; margin: 0 8px 8px; padding: 8px 10px; max-height: 45vh; overflow-y: auto; white-space: pre-wrap; font-size: 12px; line-height: 1.45; border-radius: 4px; background: rgba(127,127,127,.14); }
#empty { position: absolute; inset: 0; padding: 28px 12px; opacity: .7; display: none; }
`;

const SCRIPT = `
const $ = id => document.getElementById(id);
const canvas = $("screen"), ctx = canvas.getContext("2d", { alpha: false });
let next = 1, instance, rev = "", frame = null, lines = [], cw = 8, ch = 16, dpr = 1, font = "", baseline = 0, pending = [], flushTimer, lastNotice = "", host = {}, view = { rows: 0, columns: 0, rowOffset: 0 }, offsetX = 0;
const terminalFit = ${terminalFit.toString()};
const calls = new Map();
function post(message) { window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*"); }
function request(method, params) { const id = next++; return new Promise((resolve, reject) => { calls.set(id, { resolve, reject }); post({ id, method, params }); }); }
async function tool(name, args) {
  const result = await request("tools/call", { name, arguments: { ...(instance ? { instance } : {}), ...args } });
  const value = result?.structuredContent ?? {};
  if (result?.isError) throw new Error(value.error || "error");
  return value;
}
window.addEventListener("message", event => {
  const message = event.data;
  if (!message || message.jsonrpc !== "2.0") return;
  if (message.id !== undefined && calls.has(message.id)) {
    const call = calls.get(message.id); calls.delete(message.id);
    if (message.error) call.reject(new Error(message.error.message)); else call.resolve(message.result);
    return;
  }
  if (message.method === "ui/notifications/tool-input" && message.params?.arguments?.instance) instance = message.params.arguments.instance;
  if (message.method === "ui/notifications/host-context-changed") { host = { ...host, ...message.params }; layout(); }
});
function wide(codePoint) {
  return codePoint >= 0x1100 && (codePoint <= 0x115f || (codePoint >= 0x2e80 && codePoint <= 0xa4cf) || (codePoint >= 0xac00 && codePoint <= 0xd7a3)
    || (codePoint >= 0xf900 && codePoint <= 0xfaff) || (codePoint >= 0xfe30 && codePoint <= 0xfe4f) || (codePoint >= 0xff00 && codePoint <= 0xff60)
    || (codePoint >= 0xffe0 && codePoint <= 0xffe6) || (codePoint >= 0x1f300 && codePoint <= 0x1faff) || (codePoint >= 0x20000 && codePoint <= 0x3fffd));
}
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function cells(text) {
  const out = [];
  for (const { segment } of segmenter.segment(text)) out.push([segment, wide(segment.codePointAt(0)) ? 2 : 1]);
  return out;
}
function px(value) { return Math.round(value * dpr); }
function rect(color, x0, y0, x1, y1) { ctx.fillStyle = color; ctx.fillRect(px(x0), px(y0), px(x1) - px(x0), px(y1) - px(y0)); }
function block(code, color, x, y, w) {
  const h = ch, x2 = x + w, y2 = y + h, mx = x + w / 2, my = y + h / 2;
  if (code === 0x2588) return rect(color, x, y, x2, y2), true;
  if (code === 0x2580) return rect(color, x, y, x2, my), true;
  if (code >= 0x2581 && code <= 0x2587) return rect(color, x, y2 - h * (code - 0x2580) / 8, x2, y2), true;
  if (code >= 0x2589 && code <= 0x258f) return rect(color, x, y, x + w * (0x2590 - code) / 8, y2), true;
  if (code === 0x2590) return rect(color, mx, y, x2, y2), true;
  if (code === 0x2594) return rect(color, x, y, x2, y + h / 8), true;
  if (code === 0x2595) return rect(color, x2 - w / 8, y, x2, y2), true;
  const quads = { 0x2596: 4, 0x2597: 8, 0x2598: 1, 0x2599: 13, 0x259a: 9, 0x259b: 7, 0x259c: 11, 0x259d: 2, 0x259e: 6, 0x259f: 14 }[code];
  if (quads === undefined) return false;
  if (quads & 1) rect(color, x, y, mx, my);
  if (quads & 2) rect(color, mx, y, x2, my);
  if (quads & 4) rect(color, x, my, mx, y2);
  if (quads & 8) rect(color, mx, my, x2, y2);
  return true;
}
function drawRow(index) {
  if (!frame || index < view.rowOffset) return;
  const y = (index - view.rowOffset) * ch;
  rect(frame.background, 0, y, frame.columns * cw, y + ch);
  let col = 0;
  for (const run of lines[index] || []) {
    let fg = run.fg || frame.foreground, bg = run.bg;
    if (run.r) { const swap = fg; fg = bg || frame.background; bg = swap; }
    const parts = cells(run.t), width = parts.reduce((sum, part) => sum + part[1], 0);
    if (bg) rect(bg, col * cw, y, (col + width) * cw, y + ch);
    ctx.globalAlpha = run.d ? 0.62 : 1;
    ctx.font = (run.i ? "italic " : "") + (run.b ? "700 " : "") + font;
    ctx.fillStyle = fg;
    for (const [text, size] of parts) {
      const x = col * cw;
      if (text !== " " && !block(text.codePointAt(0), fg, x, y, cw * size)) ctx.fillText(text, px(x), px(y + baseline));
      col += size;
    }
    if (run.u) rect(fg, (col - width) * cw, y + ch - Math.max(1, ch / 14), col * cw, y + ch);
    ctx.globalAlpha = 1;
  }
}
function drawAll() {
  if (!frame) return;
  for (let index = 0; index < frame.rows; index++) drawRow(index);
  drawCursor();
}
function drawCursor() {
  const cursor = $("cursor");
  if (!frame?.cursor || frame.cursor.row - 1 < view.rowOffset || frame.cursor.col > view.columns) { cursor.className = ""; return; }
  cursor.className = "on";
  cursor.style.left = offsetX + (frame.cursor.col - 1) * cw + "px"; cursor.style.top = (frame.cursor.row - 1 - view.rowOffset) * ch + "px";
  cursor.style.width = Math.max(2, cw) + "px"; cursor.style.height = ch + "px";
}
function layout() {
  const box = $("wrap").getBoundingClientRect();
  if (!frame || box.width < 2 || box.height < 2) return;
  dpr = window.devicePixelRatio || 1;
  view = terminalFit(box.width, box.height, frame.columns, frame.rows, dpr);
  cw = view.cw; ch = view.ch;
  const width = view.columns * cw, height = view.rows * ch;
  offsetX = view.columns < frame.columns ? 0 : Math.floor((box.width - width) / 2);
  canvas.style.left = offsetX + "px"; canvas.style.width = width + "px"; canvas.style.height = height + "px";
  canvas.width = Math.max(1, Math.round(width * dpr)); canvas.height = Math.max(1, Math.round(height * dpr));
  font = (ch * 0.8 * dpr).toFixed(2) + "px " + getComputedStyle(document.body).fontFamily;
  baseline = ch * 0.5;
  $("hint").textContent = view.rowOffset || view.columns < frame.columns ? "anteprima parziale: Schermo intero mostra tutto" : "clicca sul terminale per scrivere";
  ctx.textBaseline = "middle";
  drawAll();
}
function notice(text) {
  if (text === lastNotice) return;
  lastNotice = text; $("notice").textContent = text; $("notice").style.display = text ? "block" : "none"; layout();
}
function render(data) {
  $("dot").className = data.state?.tabs?.some(tab => tab.running) ? "run" : "";
  $("where").textContent = data.state ? [data.state.cwd, data.state.model].filter(Boolean).join(" · ") : "";
  const action = (data.actions || []).at(-1);
  $("action").textContent = action ? "Claude: " + action.tool.replace(/^talos_/, "") + (action.detail ? " " + action.detail : "") + (action.ok ? "" : " ✗") : "";
  notice(data.error ? data.error : data.state?.waitingForUser ? "Talos aspetta una tua risposta nel terminale (permesso o domanda)." : "");
  const patch = data.frame;
  $("empty").style.display = patch?.rows ? "none" : "block";
  if (!patch?.rows) { $("empty").textContent = data.error || "Nessun terminale Talos aperto: avvia talos in una cartella."; rev = ""; return; }
  document.documentElement.style.setProperty("--term-bg", patch.background);
  document.documentElement.style.setProperty("--term-fg", patch.foreground);
  if (patch.lines) {
    const resized = !frame || frame.columns !== patch.columns || frame.rows !== patch.rows;
    frame = patch; lines = patch.lines.slice();
    if (resized) layout(); else drawAll();
  } else if (frame && patch.base === rev && patch.rows === frame.rows) {
    frame = { ...patch, lines: undefined };
    for (const [index, runs] of patch.changes) { lines[index] = runs; drawRow(index); }
    drawCursor();
  } else { rev = ""; return; }
  rev = patch.rev;
}
async function poll(wait) {
  try { render(await tool("talos_app_poll", { rev, wait_ms: wait })); return true; }
  catch (error) { render({ error: String(error.message || error) }); return false; }
}
async function live() {
  for (;;) { if (!await poll(rev ? 4000 : 0)) await new Promise(resolve => setTimeout(resolve, 1500)); }
}
function send(keys) {
  pending.push(...keys);
  clearTimeout(flushTimer);
  flushTimer = setTimeout(async () => {
    const batch = pending.splice(0, 400);
    if (!batch.length) return;
    try { await tool("talos_app_input", { keys: batch }); notice(""); } catch (error) { notice(String(error.message || error)); }
  }, 4);
}
const NAMED = { Enter: "enter", Escape: "escape", Tab: "tab", Backspace: "backspace", Delete: "delete", ArrowUp: "up", ArrowDown: "down",
  ArrowLeft: "left", ArrowRight: "right", PageUp: "pageup", PageDown: "pagedown", Home: "home", End: "end" };
function cell(event) {
  const box = canvas.getBoundingClientRect();
  return [Math.max(1, Math.floor((event.clientX - box.left) / cw) + 1), Math.max(1, Math.floor((event.clientY - box.top) / ch) + 1 + view.rowOffset)];
}
canvas.addEventListener("focus", () => $("wrap").classList.add("focus"));
canvas.addEventListener("blur", () => $("wrap").classList.remove("focus"));
canvas.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && !event.altKey) return;
  let key = NAMED[event.key];
  if (key === "tab" && event.shiftKey) key = "shift+tab";
  if (key === "enter" && (event.altKey || event.shiftKey)) key = "alt+enter";
  if (!key && event.key.length === 1) key = event.key;
  if (!key) return;
  event.preventDefault(); send([key]);
});
document.addEventListener("paste", event => {
  if (document.activeElement !== canvas) return;
  const text = event.clipboardData?.getData("text") ?? "";
  event.preventDefault();
  send([...text.slice(0, 4000)].map(ch => ch === "\\n" ? "alt+enter" : ch).filter(ch => ch.length > 1 || ch >= " "));
});
canvas.addEventListener("mousedown", event => {
  canvas.focus();
  const [col, row] = cell(event); send(["click@" + col + "," + row]);
});
let wheel = 0;
canvas.addEventListener("wheel", event => {
  event.preventDefault(); wheel += event.deltaY;
  const [col, row] = cell(event), steps = Math.trunc(wheel / 60);
  if (!steps) return;
  wheel -= steps * 60;
  send(Array.from({ length: Math.min(6, Math.abs(steps)) }, () => (steps < 0 ? "wheelup@" : "wheeldown@") + col + "," + row));
}, { passive: false });
$("esc").onclick = () => { send(["escape"]); canvas.focus(); };
$("full").onclick = async () => {
  const mode = host.displayMode === "fullscreen" ? "inline" : "fullscreen";
  try { const result = await request("ui/request-display-mode", { mode }); host = { ...host, displayMode: result?.mode || mode }; } catch { }
  $("full").textContent = host.displayMode === "fullscreen" ? "Riduci" : "Schermo intero";
};
$("help").onclick = async () => {
  const guide = $("guide");
  if (guide.style.display === "block") { guide.style.display = "none"; layout(); return; }
  try { const result = await request("tools/call", { name: "talos_guide", arguments: {} }); guide.textContent = result?.content?.[0]?.text || ""; }
  catch (error) { guide.textContent = String(error.message || error); }
  guide.style.display = "block"; layout();
};
new ResizeObserver(() => layout()).observe($("wrap"));
(async () => {
  try { host = (await request("ui/initialize", { protocolVersion: "2025-11-21", appInfo: { name: "talos-live", version: "1" }, appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] } }))?.hostContext || {}; } catch { }
  post({ method: "ui/notifications/initialized", params: {} });
  const height = host.containerDimensions?.height || host.containerDimensions?.maxHeight;
  if (!height) post({ method: "ui/notifications/size-changed", params: { height: Math.round(Math.min(760, Math.max(420, window.innerWidth * 0.62))) } });
  layout();
  live();
})();
`;

export function liveAppHtml(): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Talos</title><style>${STYLE}</style></head>
<body><div id="wrap"><canvas id="screen" tabindex="0"></canvas><div id="cursor"></div><div id="empty">Collegamento a Talos…</div></div>
<div id="notice"></div><div id="guide"></div>
<div id="bar"><span id="dot"></span><span id="where" class="grow"></span><span id="action"></span><span id="hint">clicca sul terminale per scrivere</span><button id="esc" title="Chiude il pannello aperto in Talos">Esc</button><button id="full">Schermo intero</button><button id="help">Guida</button></div>
<script>${SCRIPT}</script></body></html>`;
}
