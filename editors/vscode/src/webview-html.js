"use strict";

const crypto = require("node:crypto");

function escapeAttribute(value) {
  return String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const ICON_SEND = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3.5M3.75 7.5 8 3.25l4.25 4.25" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_STOP = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor"/></svg>';
const ICON_PLUS = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.75v10.5M2.75 8h10.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
const ICON_CHEVRON_DOWN = '<svg class="chevron-down" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_FOLDER = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.4 1.5h5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
const ICON_HISTORY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.75 8a5.25 5.25 0 1 0 1.6-3.78" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M2.5 2.75v2.5H5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 5.25V8l1.9 1.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_BOOKMARK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.25 2.5h7.5v11L8 10.75 4.25 13.5z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
const ICON_NEW = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11.5 2.5l2 2L7 11l-2.75.75L5 9z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M2.5 13.5h11" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';

const ICON_PANEL = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.75" width="12" height="10.5" rx="1.75" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M10 2.75v10.5" stroke="currentColor" stroke-width="1.3"/></svg>';

function renderChatHtml(options) {
  const nonce = options.nonce || crypto.randomBytes(16).toString("base64");
  const csp = [
    "default-src 'none'",
    `style-src ${options.cspSource}`,
    `font-src ${options.cspSource}`,
    `img-src ${options.cspSource} data:`,
    `script-src 'nonce-${nonce}'`,
  ].join("; ");
  const s = options.strings;
  const strings = escapeAttribute(JSON.stringify(s));
  const meta = escapeAttribute(JSON.stringify({ workspace: options.workspace || "", mode: options.mode || "interactive", model: options.model || "" }));
  const scripts = [options.logoUri, options.markdownUri, options.slashUri, options.galleryUri, options.environmentUri, options.modPaneUri, options.scriptUri]
    .filter(Boolean)
    .map((uri) => `<script nonce="${nonce}" src="${escapeAttribute(uri)}"></script>`)
    .join("\n");
  const suggestions = [s.suggest1, s.suggest2, s.suggest3]
    .filter(Boolean)
    .map((text) => `<button class="suggestion" data-prompt="${escapeAttribute(text)}">${escapeAttribute(text)}</button>`)
    .join("");
  return `<!DOCTYPE html>
<html lang="${escapeAttribute(options.language)}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${escapeAttribute(options.styleUri)}">
<title>${escapeAttribute(s.title)}</title>
</head>
<body class="is-empty" data-strings="${strings}" data-meta="${meta}">
<div class="chat-column">
<header class="topbar">
  <span class="brand"><span class="brand-logo logo-slot"></span><span class="brand-name">Talos</span></span>
  <span id="session-title" class="session-title"></span>
  <span class="spacer"></span>
  <button id="env-toggle" class="icon-button" aria-pressed="false" aria-controls="env-side" title="${escapeAttribute(s.envToggle)}" aria-label="${escapeAttribute(s.envToggle)}">${ICON_PANEL}</button>
  <button id="rename" class="icon-button" title="${escapeAttribute(s.renameTitle)}" aria-label="${escapeAttribute(s.renameTitle)}">${ICON_BOOKMARK}</button>
  <button id="history" class="icon-button" aria-haspopup="menu" aria-expanded="false" title="${escapeAttribute(s.historyTitle)}" aria-label="${escapeAttribute(s.historyTitle)}">${ICON_HISTORY}</button>
  <div id="history-menu" class="menu menu-history" role="menu" hidden></div>
  <button id="new" class="icon-button" title="${escapeAttribute(s.newChat)}" aria-label="${escapeAttribute(s.newChat)}">${ICON_NEW}</button>
</header>
<main id="log" class="log tv-scroll" aria-live="polite">
  <section id="welcome" class="welcome">
    <h1 class="hero-title"><span class="hero-logo logo-slot" aria-hidden="true"></span>${escapeAttribute(s.heroTitle)}</h1>
  </section>
</main>
<footer class="dock">
  <div class="suggestions">${suggestions}</div>
  <div id="widgets" class="widgets" hidden></div>
  <div id="mod-panes" class="mod-panes"></div>
  <section id="plan" class="plan" aria-live="polite" hidden></section>
  <div class="composer-wrap">
    <div id="plus-menu" class="menu menu-plus" role="menu" hidden></div>
    <div id="perm-menu" class="menu menu-perm" role="menu" hidden></div>
    <div id="slash-menu" class="menu menu-slash" role="listbox" hidden></div>
    <div class="composer">
      <textarea id="input" class="tv-scroll" rows="1" placeholder="${escapeAttribute(s.placeholder)}" aria-label="${escapeAttribute(s.placeholder)}"></textarea>
      <div class="composer-tools">
        <div class="tools-left">
          <button id="plus" class="tool-button" aria-haspopup="menu" aria-expanded="false" title="${escapeAttribute(s.plusTitle)}" aria-label="${escapeAttribute(s.plusTitle)}">${ICON_PLUS}</button>
          <button id="perm" class="text-button" aria-haspopup="menu" aria-expanded="false"><span id="perm-icon" class="icon"></span><span id="perm-label"></span>${ICON_CHEVRON_DOWN}</button>
        </div>
        <div class="tools-right">
          <button id="stop" class="send-button" hidden title="${escapeAttribute(s.stop)}" aria-label="${escapeAttribute(s.stop)}">${ICON_STOP}</button>
          <button id="send" class="send-button" disabled title="${escapeAttribute(s.send)}" aria-label="${escapeAttribute(s.send)}">${ICON_SEND}</button>
        </div>
      </div>
    </div>
    <div class="under">
      <span id="place" class="place">${ICON_FOLDER}<span id="place-label"></span></span>
      <span id="shell-hint" class="shell-hint" hidden>${escapeAttribute(s.shellHint)}</span>
      <span id="ext-status" class="ext-status" hidden></span>
      <span id="context" class="context" hidden><span class="meter"><span id="meter-fill" class="meter-fill"></span></span><span id="context-label"></span></span>
      <span class="spacer"></span>
      <button id="usage" class="usage-button" aria-haspopup="menu" aria-expanded="false" hidden><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="var(--om-fill-strong)" stroke-width="2.2"/><circle id="usage-arc" cx="8" cy="8" r="6.5" fill="none" stroke="transparent" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="0 41"/></svg></button>
      <div id="usage-menu" class="menu menu-usage" role="menu" hidden></div>
      <button id="model" class="text-button model-button" aria-haspopup="menu" aria-expanded="false"><span id="model-name" class="model-name"></span><span id="model-effort" class="model-effort"></span>${ICON_CHEVRON_DOWN}</button>
      <div id="model-menu" class="menu menu-model" role="menu" hidden></div>
    </div>
  </div>
</footer>
</div>
<aside id="env-side" class="env-side tv-scroll" aria-label="${escapeAttribute(s.envTitle)}" hidden></aside>
${scripts}
</body>
</html>`;
}

module.exports = { renderChatHtml, escapeAttribute };