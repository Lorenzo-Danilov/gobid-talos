import { LOGOS } from "./bench-logos.mjs";
import { TOP, box, escape, page, text, textWidth, wrap } from "./memory-diagram.mjs";

const COLORS = { talos: "#FEC426", claude: "#D97757", opencode: "#4C8BF5", jcode: "#3FB950", "mmdr-lib": "#8250DF", "mmdr-cli": "#C297FF", agentgrep: "#1F883D", rg: "#6E7781", other: "#8B949E" };
const TALOS_VARIANTS = { native: "native", thin: "--thin", "bun-dist": "Bun", "node-dist": "Node", "talos-bun": "Bun", "talos-node": "Node" };
const HARNESS_NAMES = { talos: "Talos", claude: "Claude Code", opencode: "OpenCode", jcode: "jcode" };
const MERMAID_CASES = ["flowchart", "class", "sequence", "state"];

const median = (value) => typeof value === "number" ? value : value?.median;
const mean = (value) => typeof value === "number" ? value : value?.mean;
const colorOf = (id) => id.startsWith("talos") ? COLORS.talos : COLORS[id] ?? COLORS.other;

function format(value, digits, locale) {
  return Number(value).toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function compact(value, locale) {
  return value >= 1000 ? `${format(value / 1000, 1, locale)}k` : format(value, 0, locale);
}

const msText = (value, locale) => `${format(value, value < 1 ? 3 : value < 10 ? 2 : 1, locale)} ms`;

function finish(parts) {
  parts.push("</svg>");
  return parts.join("\n") + "\n";
}

function scale(values, span, log) {
  const max = Math.max(...values);
  if (!log) return { at: value => Math.max(3, Math.round(value / max * span)), ticks: [] };
  const lo = 10 ** Math.floor(Math.log10(Math.min(...values))), hi = 10 ** Math.ceil(Math.log10(max));
  const at = value => Math.max(3, Math.round((Math.log10(value) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo)) * span));
  const ticks = [];
  for (let tick = lo; tick <= hi * 1.0001; tick *= 10) ticks.push(tick);
  return { at, ticks, lo };
}

function bar(x, y, width, height, id) {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="3" fill="${colorOf(id)}" class="grow"/>`;
}

export function barChart({ title, subtitle, rows, width = 480, max = Math.max(...rows.map(row => row.value)) }) {
  const labelWidth = 156, valueWidth = 84, rowHeight = 30, top = TOP + 58, barHeight = 16;
  const span = width - labelWidth - valueWidth;
  const height = 58 + rows.length * rowHeight + 10;
  const parts = page(width, TOP + height, title);
  parts.push(box(0, TOP, width, height, title, { note: subtitle }));
  rows.forEach((row, index) => {
    const y = top + index * rowHeight;
    const length = Math.max(3, Math.round(row.value / max * span));
    parts.push(
      text(labelWidth - 12, y + 13, row.label, { size: 13, weight: row.id.startsWith("talos") ? 600 : 400, anchor: "end" }),
      `<rect x="${labelWidth}" y="${y}" width="${span}" height="${barHeight}" rx="3" class="track" opacity="0.6"/>`,
      bar(labelWidth, y, length, barHeight, row.id),
      text(labelWidth + length + 8, y + 13, row.text, { size: 12, weight: 600 }),
    );
  });
  return finish(parts);
}

export function groupedChart({ title, subtitle, series, groups, width = 960, log = false, unit = "", locale = "en-US" }) {
  const labelWidth = 190, valueWidth = 76, barHeight = 12, gap = 4, groupGap = 18, top = TOP + 92;
  const span = width - labelWidth - valueWidth;
  const axis = scale(groups.flatMap(group => group.values.map(item => item.value)), span, log);
  const groupHeight = series.length * (barHeight + gap) - gap + groupGap;
  const body = groups.length * groupHeight - groupGap;
  const height = 92 - 0 + body + (axis.ticks.length ? 40 : 16);
  const parts = page(width, TOP + height, title);
  parts.push(box(0, TOP, width, height, title, { note: subtitle }));
  let legendX = 16;
  for (const item of series) {
    parts.push(`<rect x="${legendX}" y="${TOP + 56}" width="12" height="12" rx="3" fill="${colorOf(item.id)}"/>`, text(legendX + 18, TOP + 66, item.label, { size: 12.5, cls: "muted" }));
    legendX += 18 + textWidth(item.label, 12.5, false) + 24;
  }
  for (const tick of axis.ticks) {
    const x = labelWidth + axis.at(tick);
    parts.push(`<line x1="${x}" y1="${top - 6}" x2="${x}" y2="${top + body + 4}" class="line" stroke-opacity="0.35" stroke-dasharray="3 3"/>`,
      text(x, top + body + 22, `${format(tick, tick < 1 ? Math.round(-Math.log10(tick)) : 0, locale)}${unit}`, { size: 11, cls: "muted", anchor: "middle" }));
  }
  groups.forEach((group, index) => {
    const y = top + index * groupHeight;
    const middle = y + (series.length * (barHeight + gap) - gap) / 2 + 4;
    parts.push(text(labelWidth - 14, middle, group.label, { size: 13, anchor: "end" }));
    series.forEach((item, position) => {
      const entry = group.values.find(value => value.id === item.id);
      if (!entry) return;
      const barY = y + position * (barHeight + gap);
      const length = axis.at(entry.value);
      parts.push(bar(labelWidth, barY, length, barHeight, item.id), text(labelWidth + length + 6, barY + 10, entry.text, { size: 11.5, weight: 600 }));
    });
  });
  return finish(parts);
}

function tokensChart(store, labels) {
  const scenarios = Object.values(store.tokens?.scenarios ?? {}).sort((a, b) => Number(Boolean(a.realistic)) - Number(Boolean(b.realistic)) || a.turns - b.turns);
  const groups = scenarios.map(report => ({
    label: `${report.turns} ${labels.turns}${report.realistic ? ` · ${labels.realistic}` : ""}`,
    values: report.results.filter(row => row.valid && HARNESS_NAMES[row.harness]).map(row => ({ id: row.harness, value: row.effectiveTokens, text: compact(row.effectiveTokens, labels.locale) })),
  })).filter(group => group.values.length);
  if (!groups.length) return undefined;
  const ids = [...new Set(groups.flatMap(group => group.values.map(value => value.id)))];
  const series = Object.keys(HARNESS_NAMES).filter(id => ids.includes(id)).map(id => ({ id, label: HARNESS_NAMES[id] }));
  return groupedChart({ title: labels.tokensTitle, subtitle: labels.lowerIsBetter, series, groups, locale: labels.locale });
}

function startupRows(store, labels) {
  const harnesses = store.startup?.harnesses ?? {};
  return Object.entries(harnesses).flatMap(([id, entry]) => {
    const value = median(entry.firstFrameMs);
    if (typeof value !== "number") return [];
    const label = id === "talos" ? `Talos (${labels.native})` : TALOS_VARIANTS[id] ? `Talos (${TALOS_VARIANTS[id]})` : HARNESS_NAMES[id] ?? id;
    return [{ id: TALOS_VARIANTS[id] ? `talos-${id}` : id, label, value, text: `${format(value, 1, labels.locale)} ms` }];
  }).sort((a, b) => a.value - b.value);
}

function memoryRows(store, labels) {
  return (store.memory?.report ?? []).flatMap(row => {
    if (typeof row.extraPerSessionMb !== "number") return [];
    const variant = TALOS_VARIANTS[row.target];
    const label = variant ? `Talos (${row.target === "native" ? labels.native : variant})` : row.target === "jcode" ? `jcode (${labels.clientOnly})` : HARNESS_NAMES[row.target] ?? row.target;
    return [{ id: variant ? `talos-${row.target}` : row.target, target: row.target, label, value: row.extraPerSessionMb, text: `${format(row.extraPerSessionMb, 1, labels.locale)} MB` }];
  }).sort((a, b) => a.value - b.value);
}

function startupChart(store, labels) {
  const rows = startupRows(store, labels);
  return rows.length ? barChart({ title: labels.startupTitle, subtitle: labels.lowerIsBetter, rows }) : undefined;
}

function memoryChart(store, labels) {
  const rows = memoryRows(store, labels);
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

function usageScenario(store) {
  const scenarios = Object.values(store.tokens?.scenarios ?? {}).filter(report => report.results.some(row => row.harness === "talos" && row.valid));
  return scenarios.sort((a, b) => Number(Boolean(b.realistic)) - Number(Boolean(a.realistic)) || b.turns - a.turns)[0];
}

function positionChart(store, labels) {
  const ratios = tokenRatios(store);
  const points = Object.keys(HARNESS_NAMES).flatMap(id => {
    const frameMs = median(store.startup?.harnesses?.[id]?.firstFrameMs);
    return typeof frameMs === "number" && typeof ratios[id] === "number" ? [{ id, label: HARNESS_NAMES[id], x: frameMs, y: ratios[id] }] : [];
  });
  if (points.length < 2 || !points.some(point => point.id === "talos")) return undefined;
  const width = 960, left = 78, right = 548, top = TOP + 96, bottom = top + 262, height = bottom - TOP + 96;
  const steps = Array.from({ length: 8 }, (_, power) => [1, 3].map(step => step * 10 ** (power - 1))).flat();
  const xMin = steps.filter(step => step <= Math.min(...points.map(p => p.x)) / 1.2).at(-1) ?? steps[0];
  const xMax = steps.find(step => step >= Math.max(...points.map(p => p.x)) * 1.2) ?? steps.at(-1);
  const yMax = Math.ceil(Math.max(...points.map(p => p.y)) * 1.15 * 2) / 2;
  const sx = (value) => left + (Math.log10(value) - Math.log10(xMin)) / (Math.log10(xMax) - Math.log10(xMin)) * (right - left);
  const sy = (value) => bottom - value / yMax * (bottom - top);
  const xTicks = steps.filter(step => step >= xMin && step <= xMax);
  const yTicks = Array.from({ length: Math.round(yMax / 0.5) + 1 }, (_, index) => index * 0.5);
  const parts = page(width, TOP + height, labels.positionTitle);
  parts.push(
    `<defs><radialGradient id="better" cx="0" cy="1" r="0.8"><stop offset="0" stop-color="${COLORS.talos}" stop-opacity="0.28"/><stop offset="0.6" stop-color="${COLORS.talos}" stop-opacity="0.06"/><stop offset="1" stop-color="${COLORS.talos}" stop-opacity="0"/></radialGradient>`,
    `<radialGradient id="glow"><stop offset="0" stop-color="${COLORS.talos}" stop-opacity="0.45"/><stop offset="1" stop-color="${COLORS.talos}" stop-opacity="0"/></radialGradient></defs>`,
    box(0, TOP, width, height, labels.positionTitle),
    text(16, TOP + 66, labels.positionHint, { size: 12.5, cls: "muted" }),
    `<rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" rx="6" fill="url(#better)"/>`,
  );
  for (const tick of xTicks) parts.push(`<line x1="${sx(tick).toFixed(1)}" y1="${top}" x2="${sx(tick).toFixed(1)}" y2="${bottom}" class="line" stroke-opacity="0.35" stroke-dasharray="3 4"/>`,
    text(sx(tick).toFixed(1), bottom + 20, `${format(tick, 0, labels.locale)} ms`, { size: 11.5, cls: "muted", anchor: "middle" }));
  for (const tick of yTicks) parts.push(`<line x1="${left}" y1="${sy(tick).toFixed(1)}" x2="${right}" y2="${sy(tick).toFixed(1)}" class="line" stroke-opacity="${tick === 0 ? 0.7 : 0.35}"${tick === 0 ? "" : ' stroke-dasharray="3 4"'}/>`,
    text(left - 8, (sy(tick) + 4).toFixed(1), `${format(tick, 1, labels.locale)}x`, { size: 11.5, cls: "muted", anchor: "end" }));
  parts.push(
    text((left + right) / 2, bottom + 44, labels.axisFrame, { size: 12.5, cls: "muted", anchor: "middle" }),
    `<text x="26" y="${(top + bottom) / 2}" font-size="12.5" class="muted" text-anchor="middle" transform="rotate(-90 26 ${(top + bottom) / 2})">${escape(labels.axisTokens)}</text>`,
    text(left + 12, bottom - 12, labels.better, { size: 12.5, weight: 600, cls: "attention" }),
    text(right - 12, top + 20, labels.worse, { size: 12.5, cls: "muted", anchor: "end" }),
  );
  for (const point of points) {
    const logo = LOGOS[point.id];
    const cx = sx(point.x), cy = sy(point.y), radius = point.id === "talos" ? 24 : 20, size = point.id === "talos" ? 36 : 24;
    const flip = cx > right - 200;
    const tx = flip ? cx - radius - 10 : cx + radius + 10, anchor = flip ? "end" : "start";
    if (point.id === "talos") parts.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${radius + 20}" fill="url(#glow)" class="twinkle"/>`);
    parts.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${radius}" fill="${logo?.badge ?? colorOf(point.id)}" stroke="${logo?.ring ?? colorOf(point.id)}" stroke-width="2.5"/>`);
    if (logo) parts.push(`<svg x="${(cx - size / 2).toFixed(1)}" y="${(cy - size / 2).toFixed(1)}" width="${size}" height="${size}" viewBox="${logo.viewBox}">${logo.body}</svg>`);
    parts.push(
      text(tx.toFixed(1), (cy - 3).toFixed(1), point.label, { size: 15, weight: 600, anchor }),
      text(tx.toFixed(1), (cy + 15).toFixed(1), `${format(point.y, 2, labels.locale)}x ${labels.tokensWord} \u00b7 ${format(point.x, 1, labels.locale)} ms`, { size: 12, cls: "muted", anchor }),
    );
  }
  const usage = usageScenario(store);
  const panel = 600, panelW = width - 16 - panel;
  parts.push(`<line x1="${panel - 24.5}" y1="${TOP + 52}" x2="${panel - 24.5}" y2="${TOP + height - 52}" class="sep"/>`);
  if (usage) {
    const rows = usage.results.filter(row => row.valid && HARNESS_NAMES[row.harness]).sort((a, b) => a.effectiveTokens - b.effectiveTokens);
    const max = Math.max(...rows.map(row => row.effectiveTokens));
    const base = rows.find(row => row.harness === "talos");
    parts.push(text(panel, TOP + 66, labels.usageTitle(usage.turns, usage.realistic), { size: 13, weight: 600 }));
    rows.forEach((row, index) => {
      const y = TOP + 98 + index * 66;
      const length = Math.max(3, Math.round(row.effectiveTokens / max * panelW));
      const times = base && row.harness !== "talos" ? ` \u00b7 ${format(row.effectiveTokens / base.effectiveTokens, 2, labels.locale)}x` : "";
      parts.push(
        `<circle cx="${panel + 5}" cy="${y - 4}" r="5" fill="${colorOf(row.harness)}"/>`,
        text(panel + 16, y, HARNESS_NAMES[row.harness], { size: 13, weight: row.harness === "talos" ? 600 : 400 }),
        text(panel + panelW, y, `${compact(row.effectiveTokens, labels.locale)}${times}`, { size: 13, weight: 600, anchor: "end" }),
        `<rect x="${panel}" y="${y + 9}" width="${panelW}" height="10" rx="5" class="track" opacity="0.6"/>`,
        `<rect x="${panel}" y="${y + 9}" width="${length}" height="10" rx="5" fill="${colorOf(row.harness)}"/>`,
      );
      const detail = [typeof row.inputTokens === "number" ? `${labels.inputWord} ${compact(row.inputTokens, labels.locale)}` : "", typeof row.cacheHitRatio === "number" ? `${labels.cacheWord} ${format(row.cacheHitRatio * 100, 1, labels.locale)}%` : ""].filter(Boolean).join(" \u00b7 ");
      if (detail) parts.push(text(panel, y + 36, detail, { size: 11.5, cls: "muted" }));
    });
    wrap(labels.usageNote, 52).slice(0, 3).forEach((line, row) => parts.push(text(panel, TOP + 98 + rows.length * 66 + 4 + row * 16, line, { size: 11, cls: "muted" })));
  }
  parts.push(text(16, TOP + height - 16, labels.positionSource(Object.keys(store.tokens?.scenarios ?? {}).length), { size: 11, cls: "muted" }));
  return finish(parts);
}

function qualityChart(store, labels) {
  const harnesses = store.quality?.harnesses ?? {};
  const rows = Object.entries(harnesses).filter(([, h]) => h.total).map(([id, h]) => {
    const percent = h.solved / h.total * 100;
    return { id, label: HARNESS_NAMES[id] ?? id, value: percent, text: `${h.solved}/${h.total} (${format(percent, 0, labels.locale)}%)` };
  }).sort((a, b) => b.value - a.value);
  return rows.length ? barChart({ title: labels.qualityTitle, subtitle: labels.higherIsBetter, rows, max: 100 }) : undefined;
}

function mermaidChart(store, labels) {
  const rows = store.mermaid?.rows ?? [];
  const groups = MERMAID_CASES.flatMap(name => {
    const row = rows.find(item => item.case === name && item.supported !== false);
    if (!row) return [];
    const values = [["talos", mean(row.svgMs)], ["mmdr-lib", row.mmdrLibraryMs], ["mmdr-cli", row.mmdrCliMs?.error ? undefined : mean(row.mmdrCliMs)]]
      .filter(([, value]) => typeof value === "number" && value > 0).map(([id, value]) => ({ id, value, text: msText(value, labels.locale) }));
    return values.length ? [{ label: name, values }] : [];
  });
  if (!groups.length) return undefined;
  const series = [["talos", labels.talosSvg], ["mmdr-lib", labels.mmdrLibrary], ["mmdr-cli", labels.mmdrCli]].filter(([id]) => groups.some(group => group.values.some(value => value.id === id))).map(([id, label]) => ({ id, label }));
  return groupedChart({ title: labels.mermaidTitle, subtitle: `${labels.lowerIsBetter} · ${labels.logScale}`, series, groups, log: true, unit: " ms", locale: labels.locale });
}

function searchChart(store, labels) {
  const report = [store.search].flat().find(item => item?.talos);
  if (!report) return undefined;
  const groups = ["grep", "find", "outline"].flatMap(op => {
    const values = [["talos", mean(report.talos[op]?.warmMs)], ["agentgrep", mean(report.agentgrepProcessMs?.[op])], ["rg", op === "grep" ? mean(report.rgProcessMs) : undefined]]
      .filter(([, value]) => typeof value === "number" && value > 0).map(([id, value]) => ({ id, value, text: msText(value, labels.locale) }));
    return values.length ? [{ label: op, values }] : [];
  });
  if (!groups.length) return undefined;
  const series = [["talos", labels.warm], ["agentgrep", labels.agentgrep], ["rg", labels.rg]].filter(([id]) => groups.some(group => group.values.some(value => value.id === id))).map(([id, label]) => ({ id, label }));
  return groupedChart({ title: labels.searchTitle, subtitle: `${labels.lowerIsBetter} · ${labels.logScale}`, series, groups, log: true, unit: " ms", locale: labels.locale });
}

function summaryChart(store, labels) {
  const cards = [];
  const ratios = tokenRatios(store);
  if (typeof ratios.claude === "number") {
    const rows = ["talos", "opencode", "claude"].filter(id => typeof ratios[id] === "number").map(id => ({ id, label: HARNESS_NAMES[id], value: ratios[id], text: `${format(ratios[id], 2, labels.locale)}x` }));
    cards.push({ title: labels.cardTokensTitle, big: `${format(ratios.claude, 1, labels.locale)}x`, caption: labels.cardTokens, rows });
  }
  const startup = store.startup?.harnesses ?? {};
  const frame = median(startup.talos?.firstFrameMs);
  if (typeof frame === "number") {
    const rows = ["talos", "jcode", "claude", "opencode"].filter(id => typeof median(startup[id]?.firstFrameMs) === "number")
      .map(id => ({ id, label: HARNESS_NAMES[id], value: median(startup[id].firstFrameMs), text: `${format(median(startup[id].firstFrameMs), 0, labels.locale)} ms` }));
    cards.push({ title: labels.cardFrameTitle, big: `${format(frame, 1, labels.locale)} ms`, caption: labels.cardFrame, rows });
  }
  const memory = memoryRows(store, labels).filter(row => row.target !== "jcode");
  const thin = memory.find(row => row.target === "thin") ?? memory.find(row => row.id.startsWith("talos"));
  if (thin) {
    const rows = memory.filter(row => row.id.startsWith("talos")).slice(0, 3).map(row => ({ id: row.id, label: TALOS_VARIANTS[row.target] === "native" ? labels.native : TALOS_VARIANTS[row.target], value: row.value, text: `${format(row.value, 0, labels.locale)} MB` }));
    cards.push({ title: labels.cardMemoryTitle, big: `${format(thin.value, 1, labels.locale)} MB`, caption: thin.target === "thin" ? labels.cardMemory : labels.memoryTitle, rows });
  }
  const quality = store.quality?.harnesses?.talos;
  if (quality?.total) cards.push({ title: labels.cardQualityTitle, big: `${quality.solved}/${quality.total}`, caption: labels.cardQuality, progress: quality.solved / quality.total });
  if (!cards.length) return undefined;
  const width = 960, gap = 16, height = 214, cw = (width - gap * (cards.length - 1)) / cards.length;
  const parts = page(width, TOP + height, labels.summaryTitle);
  cards.forEach((card, index) => {
    const x = Math.round(index * (cw + gap)), w = Math.round(cw);
    parts.push(box(x, TOP, w, height, card.title), text(x + 16, TOP + 84, card.big, { size: 30, weight: 600 }));
    wrap(card.caption, Math.floor((w - 32) / 6.6)).slice(0, 2).forEach((line, row) => parts.push(text(x + 16, TOP + 106 + row * 17, line, { size: 12.5, cls: "muted" })));
    if (card.rows) {
      const max = Math.max(...card.rows.map(row => row.value)), nameW = 74, valueW = 52, span = w - 32 - nameW - valueW;
      card.rows.slice(0, 4).forEach((row, i) => {
        const y = TOP + 144 + i * 17;
        const length = Math.max(2, Math.round(row.value / max * span));
        parts.push(text(x + 16, y + 8, row.label, { size: 11, cls: "muted" }), bar(x + 16 + nameW, y, length, 9, row.id), text(x + 16 + nameW + length + 6, y + 8.5, row.text, { size: 11, weight: 600 }));
      });
    }
    if (card.progress !== undefined) {
      const span = w - 32;
      parts.push(`<rect x="${x + 16}" y="${TOP + 150}" width="${span}" height="10" rx="5" class="track"/>`, `<rect x="${x + 16}" y="${TOP + 150}" width="${Math.round(span * card.progress)}" height="10" rx="5" fill="${COLORS.talos}" class="grow"/>`,
        text(x + 16, TOP + 182, labels.cardQualityNote, { size: 11, cls: "muted" }));
    }
  });
  return finish(parts);
}

export const CHART_DIR = "assets/bench";

export function renderCharts(store, labels) {
  const lang = (labels.locale ?? "en-US").slice(0, 2);
  const charts = { summary: summaryChart(store, labels), position: positionChart(store, labels), tokens: tokensChart(store, labels), startup: startupChart(store, labels), memory: memoryChart(store, labels),
    quality: qualityChart(store, labels), mermaid: mermaidChart(store, labels), search: searchChart(store, labels) };
  return Object.fromEntries(Object.entries(charts).filter(([, svg]) => svg).map(([name, svg]) => [`${CHART_DIR}/${name}.${lang}.svg`, svg]));
}

