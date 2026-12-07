"use strict";

(function (root) {
  const COMMAND = /^\/([A-Za-z][\w.:-]*)(?:\s+([\s\S]*))?$/;
  const QUERY = /^\/([\w.:-]*)$/;

  function parseCommand(text) {
    const match = COMMAND.exec(String(text || "").trim());
    return match ? { name: match[1], args: (match[2] || "").trim() } : null;
  }

  function slashQuery(text) {
    const match = QUERY.exec(String(text || ""));
    return match ? match[1].toLowerCase() : null;
  }

  function isShell(text) {
    const first = String(text || "").charAt(0);
    return first === "!" || first === ">";
  }

  function mergeCommands(client, server) {
    const seen = new Set();
    const merged = [];
    for (const command of [...(client || []), ...(server || [])]) {
      if (!command || !command.name || seen.has(command.name)) continue;
      seen.add(command.name);
      merged.push(command);
    }
    return merged;
  }

  function filterCommands(commands, query) {
    const needle = String(query || "").toLowerCase();
    if (!needle) return commands.slice();
    const starts = [];
    const contains = [];
    for (const command of commands) {
      const name = command.name.toLowerCase();
      if (name.startsWith(needle) || (command.aliases || []).some((alias) => alias.startsWith(needle))) starts.push(command);
      else if (name.includes(needle) || String(command.description || "").toLowerCase().includes(needle)) contains.push(command);
    }
    return starts.concat(contains);
  }

  const api = { parseCommand, slashQuery, isShell, mergeCommands, filterCommands };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TalosSlash = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
