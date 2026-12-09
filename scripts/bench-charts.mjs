import { LOGOS } from "./bench-logos.mjs";

const COLORS = { talos: "#FEC426", claude: "#D97757", opencode: "#4C8BF5", jcode: "#3FB950", other: "#8B949E" };
const INK = "#768390";
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const TALOS_VARIANTS = { native: "native", thin: "--thin", "bun-dist": "Bun", "node-dist": "Node", "talos-bun": "Bun", "talos-node": "Node" };
const HARNESS_NAMES = { talos: "Talos", claude: "Claude Code", opencode: "OpenCode", jcode: "jcode" };

const escape = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const median = (value) => typeof value === "number" ? value : value?.median;
const colorOf = (id) => id.startsWith("talos") ? COLORS.talos : COLORS[id] ?? COLORS.other;

function format(value, digits, locale) {
  return Number(value).toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function compact(value, locale) {
  return value >= 1000 ? `${format(value / 1000, 1, locale)}k` : format(value, 0, locale);
}

function frame(width, height, title, subtitle, body) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(title)}">`,
    `<style>text{font-family:${FONT};fill:${INK}}.title{font-size:15px;font-weight:600}.sub{font-size:12px}.label{font-size:13px}.value{font-size:12px;font-weight:600}.strong{font-weight:700}</style>`,
    `<text class="title" x="0" y="18">${escape(title)}</text>`,
    subtitle ? `<text class="sub" x="${width}" y="18" text-anchor="end">${escape(subtitle)}</text>` : "",
    `<line x1="0" y1="30" x2="${width}" y2="30" stroke="${INK}" stroke-opacity="0.25"/>`,
    ...body,
    "</svg>",
  ].filter(Boolean).join("\n") + "\n";
}

export function barChart({ title, subtitle, rows, width = 480, max = Math.max(...rows.map(row => row.value)) }) {
  const labelWidth = 150, valueWidth = 84, rowHeight = 30, top = 44, barHeight = 18;
  const span = width - labelWidth - valueWidth;
  const body = rows.flatMap((row, index) => {
    const y = top + index * rowHeight;
    const length = Math.max(3, Math.round(row.value / max * span));
    const strong = row.id.startsWith("talos") ? " strong" : "";
    return [
      `<text class="label${strong}" x="${labelWidth - 10}" y="${y + 13}" text-anchor="end">${escape(row.label)}</text>`,
      `<rect x="${labelWidth}" y="${y}" width="${length}" height="${barHeight}" rx="4" fill="${colorOf(row.id)}"/>`,
      `<text class="value" x="${labelWidth + length + 8}" y="${y + 13}">${escape(row.text)}</text>`,
    ];
  });
  return frame(width, top + rows.length * rowHeight, title, subtitle, body);
}

export function groupedChart({ title, subtitle, series, groups, width = 960 }) {
  const labelWidth = 170, valueWidth = 70, barHeight = 12, gap = 4, groupGap = 18, top = 70;
  const span = width - labelWidth - valueWidth;
  const max = Math.max(...groups.flatMap(group => group.values.map(item => item.value)));
  const groupHeight = series.length * (barHeight + gap) - gap + groupGap;
  let legendX = 0;
  const legend = series.flatMap(item => {
    const x = legendX;
    legendX += 28 + item.label.length * 8;
    return [`<rect x="${x}" y="42" width="12" height="12" rx="3" fill="${colorOf(item.id)}"/>`, `<text class="label" x="${x + 18}" y="53">${escape(item.label)}</text>`];
  });
  const body = groups.flatMap((group, index) => {
    const y = top + index * groupHeight;
    const middle = y + (series.length * (barHeight + gap) - gap) / 2 + 4;
    return [
      `<text class="label" x="${labelWidth - 12}" y="${middle}" text-anchor="end">${escape(group.label)}</text>`,
      ...series.flatMap((item, position) => {
        const entry = group.values.find(value => value.id === item.id);
        if (!entry) return [];
        const barY = y + position * (barHeight + gap);
        const length = Math.max(3, Math.round(entry.value / max * span));
        return [
          `<rect x="${labelWidth}" y="${barY}" width="${length}" height="${barHeight}" rx="3" fill="${colorOf(item.id)}"/>`,
          `<text class="value" x="${labelWidth + length + 6}" y="${barY + 10}">${escape(entry.text)}</text>`,
        ];
      }),
    ];
  });
  return frame(width, top + groups.length * groupHeight - groupGap + 6, title, subtitle, [...legend, ...body]);
}

function tokensChart(store, labels) {
  const scenarios = Object.values(store.tokens?.scenarios ?? {});
  const groups = scenarios.map(report => ({
    label: `${report.turns} ${labels.turns}${report.realistic ? ` · ${labels.realistic}` : ""}`,
    values: report.results.filter(row => row.valid && HARNESS_NAMES[row.harness]).map(row => ({ id: row.harness, value: row.effectiveTokens, text: compact(row.effectiveTokens, labels.locale) })),
  })).filter(group => group.values.length);
  if (!groups.length) return undefined;
  const ids = [...new Set(groups.flatMap(group => group.values.map(value => value.id)))];
  const series = Object.keys(HARNESS_NAMES).filter(id => ids.includes(id)).map(id => ({ id, label: HARNESS_NAMES[id] }));
  return groupedChart({ title: labels.tokensTitle, subtitle: labels.lowerIsBetter, series, groups });
}

function startupChart(store, labels) {
  const harnesses = store.startup?.harnesses ?? {};
  const rows = Object.entries(harnesses).flatMap(([id, entry]) => {
    const value = median(entry.firstFrameMs);
    if (typeof value !== "number") return [];
    const label = id === "talos" ? `Talos (${labels.native})` : TALOS_VARIANTS[id] ? `Talos (${TALOS_VARIANTS[id]})` : HARNESS_NAMES[id] ?? id;
    return [{ id: TALOS_VARIANTS[id] ? `talos-${id}` : id, label, value, text: `${format(value, 1, labels.locale)} ms` }];
  }).sort((a, b) => a.value - b.value);
  return rows.length ? barChart({ title: labels.startupTitle, subtitle: labels.lowerIsBetter, rows }) : undefined;
}

function memoryChart(store, labels) {
  const rows = (store.memory?.report ?? []).flatMap(row => {
    if (typeof row.extraPerSessionMb !== "number") return [];
    const variant = TALOS_VARIANTS[row.target];
    const label = variant ? `Talos (${row.target === "native" ? labels.native : variant})` : row.target === "jcode" ? `jcode (${labels.clientOnly})` : HARNESS_NAMES[row.target] ?? row.target;
    return [{ id: variant ? `talos-${row.target}` : row.target, label, value: row.extraPerSessionMb, text: `${format(row.extraPerSessionMb, 1, labels.locale)} MB` }];
  }).sort((a, b) => a.value - b.value);
  return rows.length ? barChart({ title: labels.memoryTitle, subtitle: labels.lowerIsBetter, rows }) : undefined;
}

export function tokenRatios(store) {
  const ratios = {};
  for (const report of Object.values(store.tokens?.scenarios ?? {})) {
    const base = report.results.find(row => row.harness === "talos");
    if (!base?.valid) continue;
    for (const row of report.results) if (row.valid && HARNESS_NAMES[row.harness]) (ratios[row.harness] ??= []).push(row.effectiveTokens / base.effectiveTokens);
  }
  return Object.fromEntries(Object.entries(ratios).map(([id, values]) => [id, Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length)]));
}

function positionChart(store, labels) {
  const ratios = tokenRatios(store);
  const points = Object.keys(HARNESS_NAMES).flatMap(id => {
    const frameMs = median(store.startup?.harnesses?.[id]?.firstFrameMs);
    return typeof frameMs === "number" && typeof ratios[id] === "number" ? [{ id, label: HARNESS_NAMES[id], x: frameMs, y: ratios[id] }] : [];
  });
  if (points.length < 2 || !points.some(point => point.id === "talos")) return undefined;
  const source = labels.positionSource(Object.keys(store.tokens?.scenarios ?? {}).length);
  const sourceLines = source.length > 104 ? [source.slice(0, source.indexOf(". ", source.length / 2 - 20) + 1), source.slice(source.indexOf(". ", source.length / 2 - 20) + 2)] : [source];
  const width = 760, height = 470 + sourceLines.length * 16, left = 88, right = width - 64, top = 96, bottom = 380;
  const steps = Array.from({ length: 8 }, (_, power) => [1, 3].map(step => step * 10 ** (power - 1))).flat();
  const xMin = steps.filter(step => step <= Math.min(...points.map(p => p.x)) / 1.2).at(-1) ?? steps[0];
  const xMax = steps.find(step => step >= Math.max(...points.map(p => p.x)) * 1.2) ?? steps.at(-1);
  const yMax = Math.ceil(Math.max(...points.map(p => p.y)) * 1.15 * 2) / 2;
  const sx = (value) => left + (Math.log10(value) - Math.log10(xMin)) / (Math.log10(xMax) - Math.log10(xMin)) * (right - left);
  const sy = (value) => bottom - value / yMax * (bottom - top);
  const xTicks = steps.filter(step => step >= xMin && step <= xMax);
  const yTicks = Array.from({ length: Math.round(yMax / 0.5) + 1 }, (_, index) => index * 0.5);
  const text = { bright: "#E6EDF3", muted: "#8B949E", faint: "#6E7681", grid: "#30363D" };
  const defs = [
    "<defs>",
    `<linearGradient id="card" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#161B22"/><stop offset="1" stop-color="#0D1117"/></linearGradient>`,
    `<radialGradient id="better" cx="0" cy="1" r="0.75"><stop offset="0" stop-color="${COLORS.talos}" stop-opacity="0.30"/><stop offset="0.6" stop-color="${COLORS.talos}" stop-opacity="0.06"/><stop offset="1" stop-color="${COLORS.talos}" stop-opacity="0"/></radialGradient>`,
    `<radialGradient id="glow"><stop offset="0" stop-color="${COLORS.talos}" stop-opacity="0.45"/><stop offset="1" stop-color="${COLORS.talos}" stop-opacity="0"/></radialGradient>`,
    "</defs>",
  ];
  const card = [
    `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="16" fill="url(#card)" stroke="${text.grid}"/>`,
    `<text x="28" y="42" font-size="21" font-weight="700" fill="${text.bright}">${escape(labels.positionTitle)}</text>`,
    `<text x="28" y="66" font-size="13" fill="${text.muted}">${escape(labels.positionHint)}</text>`,
    `<rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" rx="6" fill="url(#better)"/>`,
  ];
  const grid = [
    ...xTicks.flatMap(tick => [`<line x1="${sx(tick).toFixed(1)}" y1="${top}" x2="${sx(tick).toFixed(1)}" y2="${bottom}" stroke="${text.grid}" stroke-dasharray="3 4"/>`, `<text x="${sx(tick).toFixed(1)}" y="${bottom + 20}" font-size="12" fill="${text.muted}" text-anchor="middle">${format(tick, 0, labels.locale)} ms</text>`]),
    ...yTicks.flatMap(tick => [`<line x1="${left}" y1="${sy(tick).toFixed(1)}" x2="${right}" y2="${sy(tick).toFixed(1)}" stroke="${text.grid}" stroke-dasharray="${tick === 0 ? "0" : "3 4"}"/>`, `<text x="${left - 10}" y="${(sy(tick) + 4).toFixed(1)}" font-size="12" fill="${text.muted}" text-anchor="end">${format(tick, 1, labels.locale)}x</text>`]),
    `<text x="${(left + right) / 2}" y="${bottom + 44}" font-size="13" fill="${text.muted}" text-anchor="middle">${escape(labels.axisFrame)}</text>`,
    `<text x="26" y="${(top + bottom) / 2}" font-size="13" fill="${text.muted}" text-anchor="middle" transform="rotate(-90 26 ${(top + bottom) / 2})">${escape(labels.axisTokens)}</text>`,
    `<text x="${left + 14}" y="${bottom - 14}" font-size="13" font-weight="700" fill="${COLORS.talos}">${escape(labels.better)}</text>`,
    `<text x="${right - 14}" y="${top + 22}" font-size="13" fill="${text.faint}" text-anchor="end">${escape(labels.worse)}</text>`,
  ];
  const badges = points.flatMap(point => {
    const logo = LOGOS[point.id];
    const cx = sx(point.x), cy = sy(point.y), radius = point.id === "talos" ? 26 : 22, size = point.id === "talos" ? 40 : 26;
    const flip = cx > right - 200;
    const tx = flip ? cx - radius - 12 : cx + radius + 12, anchor = flip ? ` text-anchor="end"` : "";
    return [
      ...(point.id === "talos" ? [`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${radius + 22}" fill="url(#glow)"/>`] : []),
      `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${radius}" fill="${logo?.badge ?? colorOf(point.id)}" stroke="${logo?.ring ?? colorOf(point.id)}" stroke-width="2.5"/>`,
      ...(logo ? [`<svg x="${(cx - size / 2).toFixed(1)}" y="${(cy - size / 2).toFixed(1)}" width="${size}" height="${size}" viewBox="${logo.viewBox}">${logo.body}</svg>`] : []),
      `<text x="${tx.toFixed(1)}" y="${(cy - 3).toFixed(1)}" font-size="16" font-weight="700" fill="${point.id === "talos" ? COLORS.talos : text.bright}"${anchor}>${escape(point.label)}</text>`,
      `<text x="${tx.toFixed(1)}" y="${(cy + 16).toFixed(1)}" font-size="12.5" fill="${text.muted}"${anchor}>${format(point.y, 2, labels.locale)}x ${escape(labels.tokensWord)} · ${format(point.x, 1, labels.locale)} ms</text>`,
    ];
  });
  const footer = sourceLines.map((line, index) => `<text x="28" y="${height - 22 - (sourceLines.length - 1 - index) * 16}" font-size="11" fill="${text.faint}">${escape(line)}</text>`);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(labels.positionTitle)}" font-family="${FONT.replace(/"/g, "'")}">`,
    ...defs, ...card, ...grid, ...badges, ...footer, "</svg>",
  ].join("\n") + "\n";
}

function qualityChart(store, labels) {
  const harnesses = store.quality?.harnesses ?? {};
  const rows = Object.entries(harnesses).filter(([, h]) => h.total).map(([id, h]) => {
    const percent = h.solved / h.total * 100;
    return { id, label: HARNESS_NAMES[id] ?? id, value: percent, text: `${h.solved}/${h.total} (${format(percent, 0, labels.locale)}%)` };
  }).sort((a, b) => b.value - a.value);
  return rows.length ? barChart({ title: labels.qualityTitle, subtitle: labels.higherIsBetter, rows, max: 100 }) : undefined;
}

export const CHART_DIR = "assets/bench";

export function renderCharts(store, labels) {
  const lang = (labels.locale ?? "en-US").slice(0, 2);
  const charts = { position: positionChart(store, labels), tokens: tokensChart(store, labels), startup: startupChart(store, labels), memory: memoryChart(store, labels), quality: qualityChart(store, labels) };
  return Object.fromEntries(Object.entries(charts).filter(([, svg]) => svg).map(([name, svg]) => [`${CHART_DIR}/${name}.${lang}.svg`, svg]));
}
