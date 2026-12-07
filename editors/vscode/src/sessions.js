"use strict";

const UNITS = [
  ["y", 365 * 24 * 3600],
  ["d", 24 * 3600],
  ["h", 3600],
  ["m", 60],
];

function age(updatedAt, now) {
  const seconds = Math.max(0, Math.floor((now - updatedAt) / 1000));
  for (const [unit, size] of UNITS) {
    if (seconds >= size) return `${Math.floor(seconds / size)}${unit}`;
  }
  return `${seconds}s`;
}

function sessionItems(sessions, now, strings) {
  if (!Array.isArray(sessions)) return [];
  return sessions
    .filter((session) => session && typeof session.id === "string")
    .slice()
    .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
    .map((session) => {
      const label = String(session.name || session.preview || session.id).replace(/\s+/g, " ").trim();
      const parts = [];
      if (Number.isFinite(session.updatedAt)) parts.push(age(session.updatedAt, now));
      if (Number.isFinite(session.messages)) parts.push(`${session.messages} ${strings.messages}`);
      return {
        id: session.id,
        label: label.length > 80 ? `${label.slice(0, 79)}...` : label,
        description: parts.join(" - "),
        tooltip: [label, session.preview, session.id].filter(Boolean).join("\n"),
      };
    });
}

module.exports = { sessionItems, age };
