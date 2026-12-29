"use strict";

(function () {
  const vscode = acquireVsCodeApi();
  const strings = JSON.parse(document.body.dataset.strings || "{}");
  const meta = JSON.parse(document.body.dataset.meta || "{}");
  const { renderMarkdown, escapeHtml, stableBoundary, markSecrets } = window.TalosMarkdown;
  const log = document.getElementById("log");
  const welcome = document.getElementById("welcome");
  const input = document.getElementById("input");
  const send = document.getElementById("send");
  const stop = document.getElementById("stop");
  const newChat = document.getElementById("new");
  const modelButton = document.getElementById("model");
  const modelName = document.getElementById("model-name");
  const modelEffort = document.getElementById("model-effort");
  const modelMenu = document.getElementById("model-menu");
  const usageButton = document.getElementById("usage");
  const usageMenu = document.getElementById("usage-menu");
  const usageArc = document.getElementById("usage-arc");
  const permButton = document.getElementById("perm");
  const permIcon = document.getElementById("perm-icon");
  const permLabel = document.getElementById("perm-label");
  const permMenu = document.getElementById("perm-menu");
  const plusButton = document.getElementById("plus");
  const plusMenu = document.getElementById("plus-menu");
  const placeLabel = document.getElementById("place-label");
  const context = document.getElementById("context");
  const contextLabel = document.getElementById("context-label");
  const meterFill = document.getElementById("meter-fill");
  const historyButton = document.getElementById("history");
  const historyMenu = document.getElementById("history-menu");
  const renameButton = document.getElementById("rename");
  const sessionTitle = document.getElementById("session-title");
  let currentSessionId = null;
  let sessionList = null;
  const slashMenu = document.getElementById("slash-menu");
  const gallery = window.TalosGallery ? window.TalosGallery.create({ strings, onOpenFile: (item) => vscode.postMessage({ type: "openFile", path: item.path }) }) : null;
  const environmentSide = window.TalosEnvironment ? window.TalosEnvironment.create({ vscode, strings, gallery, language: document.documentElement.lang, aside: document.getElementById("env-side"), toggle: document.getElementById("env-toggle") }) : null;
  const shellHint = document.getElementById("shell-hint");
  const modPanes = window.TalosModPane ? window.TalosModPane.create({ document, container: document.getElementById("mod-panes"), closeLabel: strings.galleryClose,
    post: (message) => vscode.postMessage(message) }) : null;
  const composer = document.querySelector(".composer");
  const Slash = window.TalosSlash;
  const CLIENT_COMMANDS = [
    { name: "new", source: "client" },
    { name: "clear", source: "client" },
    { name: "model", source: "client" },
    { name: "effort", hint: "[low|high|max]", source: "client" },
    { name: "permissions", hint: "[ask|edits|plan|auto|deny|bypass]", source: "client" },
    { name: "copy", source: "client" },
    { name: "resume", source: "client" },
    { name: "rename", hint: "[nome]", source: "client" },
    { name: "help", source: "client" },
  ];
  const GROUPS = { client: "talos", builtin: "talos", skill: "skill", template: "template", plugin: "plugin", mcp: "mcp" };
  let serverCommands = [];
  let slashItems = [];
  let slashIndex = 0;
  let slashClosedFor = null;
  const turns = new Map();
  const tools = new Map();
  let pendingRender = null;
  let busy = false;
  let turnStartedAt = 0;
  let outputTokens = 0;
  let currentLabel = "";
  let ticker = null;
  let modelState = null;
  let permissionMode = "normal";
  let activeOption = -1;

  function element(tag, className, html) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (html !== undefined) node.innerHTML = html;
    return node;
  }

  function nearBottom() {
    return log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  }

  function scrollToEnd(force) {
    if (force || nearBottom()) log.scrollTop = log.scrollHeight;
  }

  function drawLogo() {
    const svg = (window.GobidLogo && window.GobidLogo.svg) || "";
    for (const slot of document.querySelectorAll(".logo-slot")) slot.innerHTML = svg;
  }

  function compactNumber(value) {
    if (!Number.isFinite(value)) return "";
    if (value >= 1000000) return `${Math.round(value / 100000) / 10}M`;
    if (value >= 1000) return `${Math.round(value / 100) / 10}k`;
    return String(Math.round(value));
  }

  function elapsed() {
    const seconds = Math.max(0, Math.floor((Date.now() - turnStartedAt) / 1000));
    return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
  }

  function setText(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
  }

  function renderLabel() {
    if (busy) setText(thinkingLabel, currentLabel || strings.thinking);
  }

  function renderActivity() {
    if (!busy) return;
    renderLabel();
    const parts = [elapsed()];
    const tokens = Math.max(outputTokens, progressTokens);
    if (tokens) parts.push(`${compactNumber(tokens)} ${strings.tokens}`);
    parts.push(strings.interrupt);
    setText(thinkingMeta, parts.join(" \u00b7 "));
  }

  function updateSend() {
    send.disabled = busy || !input.value.trim();
  }

  function setBusy(value) {
    if (environmentSide) environmentSide.setBusy(value);
    if (value && !busy) {
      turnStartedAt = Date.now();
      outputTokens = 0;
      progressTokens = 0;
      currentLabel = "";
    }
    busy = value;
    stop.hidden = !busy;
    send.hidden = busy;
    if (busy) showThinking(activeTurn);
    else {
      hideThinking();
      finalizeTurn(activeTurn);
    }
    if (busy && !ticker) ticker = setInterval(renderActivity, ACTIVITY_TICK_MS);
    else if (!busy && ticker) {
      clearInterval(ticker);
      ticker = null;
    }
    updateSend();
    renderActivity();
  }

  const ICONS = {
    check: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    chevronRight: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    back: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 4L6 8l4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    hand: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 8V3.75a1 1 0 0 1 2 0V7.5m0-4.5V2.75a1 1 0 0 1 2 0V7.5m0-3.25a1 1 0 0 1 2 0V9.5a4.5 4.5 0 0 1-4.5 4.5h-.4a4 4 0 0 1-3.2-1.6L2.2 10a1 1 0 0 1 1.5-1.3L5.5 10" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    fast: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4l5.5 4L2 12zM8.5 4L14 8l-5.5 4z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
    attach: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 10.5V2.75M4.75 6 8 2.75 11.25 6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.75 10v2a1.25 1.25 0 0 0 1.25 1.25h8A1.25 1.25 0 0 0 13.25 12v-2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
    mention: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.75h5l3 3v9.5H4z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M9 1.75v3h3M6 8.5h4M6 11h3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    web: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.75" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M2.5 8h11M8 2.25c1.6 1.6 2.4 3.5 2.4 5.75S9.6 12.15 8 13.75C6.4 12.15 5.6 10.25 5.6 8S6.4 3.85 8 2.25z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
    list: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 4h7M6.5 8h7M6.5 12h7" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M2.5 4l.9.9 1.6-1.8M2.5 8l.9.9 1.6-1.8M2.5 12l.9.9 1.6-1.8" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    chevronDown: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    team: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="6" cy="5.5" r="2.25" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M2 13c.4-2.2 2-3.5 4-3.5s3.6 1.3 4 3.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M10.5 3.5a2.25 2.25 0 0 1 0 4.25M12 9.75c1.1.5 1.8 1.6 2 3.25" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
    chat: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11.5 2.5l2 2L7 11l-2.75.75L5 9z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M2.5 13.5h11" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  };

  const EFFORT_LABELS = { low: "effortLow", medium: "effortMedium", high: "effortHigh", xhigh: "effortExtra", max: "effortMax" };
  const FEATURED = 4;
  let modelView = "main";

  function shortModel(model) {
    const id = String(model || "");
    return id.includes("/") ? id.slice(id.indexOf("/") + 1) : id;
  }

  function effortName(effort) {
    if (!effort) return strings.effortDefault;
    return strings[EFFORT_LABELS[effort]] || effort;
  }

  function renderModelChip() {
    if (!modelState) return;
    modelName.textContent = shortModel(modelState.model);
    const levels = modelState.efforts || [];
    modelEffort.textContent = levels.length > 1 ? effortName(modelState.effort) : "";
    modelButton.title = modelState.effort ? `${modelState.model} \u00b7 ${modelState.effort}` : modelState.model;
  }

  function setModel(model) {
    if (!model || modelState) return;
    modelName.textContent = shortModel(model);
  }

  function featuredModels() {
    const models = (modelState && modelState.models) || [];
    const current = modelState ? modelState.model : "";
    const provider = current.includes("/") ? current.slice(0, current.indexOf("/") + 1) : "";
    const siblings = models.filter((model) => model !== current && provider && model.startsWith(provider));
    return [current, ...siblings].filter(Boolean).slice(0, FEATURED);
  }

  function menuItem(options) {
    const item = element("button", `menu-item${options.rich ? " rich" : ""}${options.active ? " active" : ""}`);
    item.setAttribute("role", "menuitem");
    if (options.icon) item.appendChild(element("span", "icon", options.icon));
    if (options.rich) {
      const text = element("span", "text");
      text.appendChild(element("span", "title", escapeHtml(options.label)));
      text.appendChild(element("span", "desc", escapeHtml(options.description)));
      item.appendChild(text);
    } else {
      const label = element("span", "label", escapeHtml(options.label));
      if (options.badge) label.appendChild(element("span", `badge${options.warn ? " warn" : ""}`, escapeHtml(options.badge)));
      item.appendChild(label);
    }
    if (options.checked) item.appendChild(element("span", "check", ICONS.check));
    else if (options.meta) item.appendChild(element("span", "meta", escapeHtml(options.meta)));
    if (options.submenu) item.appendChild(element("span", "chev", ICONS.chevronRight));
    item.addEventListener("click", options.onClick);
    return item;
  }

  function menuHead(title) {
    const head = element("div", "menu-head");
    const back = element("button", "menu-back", ICONS.back);
    back.setAttribute("aria-label", strings.back);
    back.addEventListener("click", () => showModelView("main"));
    head.append(back, element("span", "title", escapeHtml(title)));
    return head;
  }

  function renderModelMain() {
    if (!modelState) {
      modelMenu.appendChild(element("div", "menu-empty", escapeHtml(strings.loadingModels)));
      return;
    }
    featuredModels().forEach((model, index) => {
      modelMenu.appendChild(menuItem({ label: shortModel(model), checked: model === modelState.model, meta: String(index + 1), onClick: () => chooseModel(model) }));
    });
    const levels = modelState.efforts || [];
    if (levels.length > 1) {
      modelMenu.appendChild(element("div", "menu-separator"));
      modelMenu.appendChild(menuItem({ label: strings.effort, meta: effortName(modelState.effort), submenu: true, onClick: () => showModelView("effort") }));
    }
    if ((modelState.models || []).length > featuredModels().length) {
      modelMenu.appendChild(element("div", "menu-separator"));
      modelMenu.appendChild(menuItem({ label: strings.otherModels, submenu: true, onClick: () => showModelView("models") }));
    }
  }

  function renderEffortView() {
    modelMenu.appendChild(menuHead(strings.effort));
    modelMenu.appendChild(element("div", "menu-label", escapeHtml(strings.effortHint)));
    for (const level of modelState.efforts || []) {
      const badge = level === "medium" ? strings.recommended : level === "max" ? strings.effortWarn : "";
      modelMenu.appendChild(menuItem({
        label: effortName(level),
        badge,
        warn: level === "max",
        checked: level === (modelState.effort || ""),
        onClick: () => {
          vscode.postMessage({ type: "model", effort: level });
          closeMenus(true);
        },
      }));
    }
  }

  function filteredModels(query) {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return ((modelState && modelState.models) || []).filter((model) => words.every((word) => model.toLowerCase().includes(word))).slice(0, 300);
  }

  function renderModelList(list, query) {
    list.replaceChildren();
    const models = filteredModels(query);
    if (!models.length) {
      list.appendChild(element("div", "menu-empty", escapeHtml(strings.noModels)));
      return;
    }
    let group = "";
    models.forEach((model, index) => {
      const provider = model.includes("/") ? model.slice(0, model.indexOf("/")) : "";
      if (provider !== group) {
        group = provider;
        list.appendChild(element("div", "menu-group", escapeHtml(provider)));
      }
      list.appendChild(menuItem({ label: shortModel(model), active: index === activeOption, checked: model === modelState.model, onClick: () => chooseModel(model) }));
    });
    const active = list.querySelector(".menu-item.active");
    if (active) active.scrollIntoView({ block: "nearest" });
  }

  function renderModelsView() {
    modelMenu.appendChild(menuHead(strings.otherModels));
    const search = element("input", "menu-search");
    search.type = "text";
    search.placeholder = strings.searchModels;
    search.autocomplete = "off";
    search.spellcheck = false;
    const list = element("div", "menu-scroll tv-scroll");
    modelMenu.append(search, list);
    activeOption = -1;
    renderModelList(list, "");
    search.addEventListener("input", () => {
      activeOption = search.value.trim() ? 0 : -1;
      renderModelList(list, search.value);
    });
    search.addEventListener("keydown", (event) => {
      const models = filteredModels(search.value);
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        showModelView("main");
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (!models.length) return;
        activeOption = (activeOption + (event.key === "ArrowDown" ? 1 : -1) + models.length) % models.length;
        renderModelList(list, search.value);
      } else if (event.key === "Enter") {
        event.preventDefault();
        const model = models[Math.max(0, activeOption)];
        if (model) chooseModel(model);
      }
    });
    search.focus();
  }

  function showModelView(view) {
    modelView = view;
    renderModelMenu();
  }

  function renderModelMenu() {
    if (modelMenu.hidden) return;
    modelMenu.replaceChildren();
    if (modelView === "effort" && modelState) renderEffortView();
    else if (modelView === "models" && modelState) renderModelsView();
    else renderModelMain();
  }

  const PERM_MODES = [
    { id: "normal", tone: "", icon: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 8V3.8a1 1 0 0 1 2 0V7.5M7 7V3a1 1 0 0 1 2 0v4M9 7V3.6a1 1 0 0 1 2 0V8.5M11 6.5a1 1 0 0 1 2 0v3a4.5 4.5 0 0 1-4.5 4.5h-.6a4 4 0 0 1-3.2-1.6L2.9 10a1 1 0 0 1 1.5-1.3L5 9.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>' },
    { id: "acceptEdits", tone: "success", icon: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.5l3 3L6 13H3v-3z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>' },
    { id: "plan", tone: "accent", icon: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4h7M6 8h7M6 12h7M3 4h.01M3 8h.01M3 12h.01" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>' },
    { id: "auto", tone: "warn", icon: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8l5 2v4c0 3-2.2 5.3-5 6.4C5.2 13.1 3 10.8 3 7.8v-4z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M5.8 8l1.6 1.6 3-3.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>' },
    { id: "dontAsk", tone: "muted", icon: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M4.2 11.8l7.6-7.6" stroke="currentColor" stroke-width="1.3"/></svg>' },
    { id: "bypassPermissions", tone: "danger", icon: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9 1.5L3.5 9H8l-1 5.5L12.5 7H8z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>' },
  ];
  const EDIT_ACTIONS = new Set(["write_file", "edit_file", "skill_create"]);
  const HOOK_ACTIONS = new Set(["hook_permission_request", "sandbox_escape", "permission_rule_ask"]);

  function permModeInfo(id) {
    return PERM_MODES.find((mode) => mode.id === id) || PERM_MODES[0];
  }

  function cyclePermissionMode() {
    const index = PERM_MODES.findIndex((mode) => mode.id === permissionMode);
    const next = PERM_MODES[(index + 1) % PERM_MODES.length];
    vscode.postMessage({ type: "permissions", mode: next.id });
  }

  function renderPermMenu() {
    permMenu.replaceChildren();
    PERM_MODES.forEach((mode, index) => {
      permMenu.appendChild(menuItem({
        rich: true,
        icon: mode.icon,
        label: strings[`perm_${mode.id}`],
        description: strings[`perm_${mode.id}_desc`],
        meta: String(index + 1),
        checked: mode.id === permissionMode,
        onClick: () => {
          if (mode.id !== permissionMode) vscode.postMessage({ type: "permissions", mode: mode.id });
          closeMenus(true);
        },
      }));
    });
    permMenu.appendChild(element("div", "menu-hint", escapeHtml(strings.permCycleHint)));
  }

  function insertAtCursor(text) {
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    const before = input.value.slice(0, start);
    const after = input.value.slice(end);
    const lead = before && !/\s$/.test(before) ? " " : "";
    const value = `${lead}${text}${after.startsWith(" ") ? "" : " "}`;
    input.value = before + value + after;
    const caret = before.length + value.length;
    autosize();
    input.focus();
    input.setSelectionRange(caret, caret);
  }

  function renderPlusMenu() {
    plusMenu.replaceChildren();
    const items = [
      { icon: ICONS.attach, label: strings.attachFile, run: () => vscode.postMessage({ type: "attach" }) },
      { icon: ICONS.mention, label: strings.mentionFile, run: () => vscode.postMessage({ type: "mentionFile" }) },
      { icon: ICONS.web, label: strings.browseWeb, run: () => insertAtCursor(strings.webPrefix) },
    ];
    for (const item of items) {
      plusMenu.appendChild(menuItem({
        icon: item.icon,
        label: item.label,
        onClick: () => {
          closeMenus(true);
          item.run();
        },
      }));
    }
  }

  function sessionLabel(session) {
    return String(session.name || session.preview || session.id).replace(/\s+/g, " ").trim() || strings.untitled;
  }

  function sessionAge(updatedAt) {
    const seconds = Math.max(0, Math.floor((Date.now() - Number(updatedAt)) / 1000));
    if (!Number.isFinite(seconds)) return "";
    if (seconds < 60) return strings.ageNow;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
    return `${Math.floor(seconds / 86400)}d`;
  }

  function renderHistoryList(list, query) {
    list.replaceChildren();
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const sessions = (sessionList || []).filter((session) => words.every((word) => `${sessionLabel(session)} ${session.preview || ""}`.toLowerCase().includes(word))).slice(0, 200);
    if (!sessions.length) {
      list.appendChild(element("div", "menu-empty", escapeHtml(sessionList ? strings.noPastSessions : strings.loadingSessions)));
      return;
    }
    for (const session of sessions) {
      list.appendChild(menuItem({
        label: sessionLabel(session),
        meta: sessionAge(session.updatedAt),
        checked: session.id === currentSessionId,
        onClick: () => {
          closeMenus(true);
          if (session.id !== currentSessionId) vscode.postMessage({ type: "resume", sessionId: session.id });
        },
      }));
    }
  }

  function renderHistoryMenu() {
    historyMenu.replaceChildren();
    const search = element("input", "menu-search");
    search.type = "text";
    search.placeholder = strings.searchSessions;
    search.autocomplete = "off";
    search.spellcheck = false;
    const list = element("div", "menu-scroll tv-scroll");
    historyMenu.append(search, list);
    renderHistoryList(list, "");
    search.addEventListener("input", () => renderHistoryList(list, search.value));
    search.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMenus(true);
      } else if (event.key === "Enter") {
        event.preventDefault();
        const first = list.querySelector(".menu-item");
        if (first) first.click();
      }
    });
    search.focus();
  }

  function openHistory() {
    sessionList = null;
    vscode.postMessage({ type: "sessions" });
    openMenu(menuEntry(historyMenu));
  }

  function setTitle(name) {
    sessionTitle.textContent = name || "";
    sessionTitle.title = name || "";
  }

  function askRename() {
    vscode.postMessage({ type: "askRename", current: sessionTitle.textContent || "" });
  }

  function appendUser(id, text, images) {
    welcome.hidden = true;
    document.body.classList.remove("is-empty");
    const row = element("div", "user message");
    const shellPrompt = Slash.isShell(text);
    if (gallery && Array.isArray(images) && images.length) row.appendChild(gallery.strip(images, "user-media"));
    if (text) row.appendChild(element("div", shellPrompt ? "bubble shell" : "bubble", shellPrompt ? `<span class="prompt">${escapeHtml(text.charAt(0))}</span>${escapeHtml(text.slice(1).trim())}` : escapeHtml(text)));
    const meta = element("div", "message-meta");
    meta.append(element("span", "clock", escapeHtml(clock())), copyButton(() => text));
    row.appendChild(meta);
    log.appendChild(row);
    return turnFor(id);
  }

  function replayHistory(data) {
    if (data.sessionId) currentSessionId = data.sessionId;
    setTitle(data.name);
    const entries = Array.isArray(data.entries) ? data.entries : [];
    if (!entries.length || busy) return;
    turns.clear();
    tools.clear();
    activeTurn = null;
    hideThinking();
    log.replaceChildren(welcome);
    if (data.truncated) appendNotice(strings.historyTruncated, "info");
    let turn = null;
    let count = 0;
    const finish = () => {
      if (turn) finalizeTurn(turn);
      turn = null;
    };
    for (const entry of entries) {
      if (entry.kind === "user") {
        finish();
        count += 1;
        turn = appendUser(`history-${count}`, entry.text || "", entry.images);
        continue;
      }
      if (!turn) {
        count += 1;
        turn = turnFor(`history-${count}`);
      }
      if (entry.kind === "assistant") {
        appendText(turn, entry.text);
        renderSegment(turn.segment);
        if (pendingRender === turn.segment) pendingRender = null;
        turn.segment = null;
      } else if (entry.kind === "tool_call") {
        appendTool(turn, { id: entry.id, name: entry.name, input: entry.input || {} });
      } else if (entry.kind === "tool_result") {
        appendToolResult(turn, { callId: entry.callId, output: entry.output, isError: entry.isError, images: entry.images });
      }
    }
    finish();
    welcome.hidden = true;
    document.body.classList.remove("is-empty");
    scrollToEnd(true);
  }

  let usageReport = null;
  const USAGE_RING = 2 * Math.PI * 6.5;

  function windowPercent(window) {
    if (Number.isFinite(window.utilization)) return Math.max(0, Math.min(100, window.utilization * 100));
    if (Number.isFinite(window.remaining) && Number.isFinite(window.limit) && window.limit > 0) return Math.max(0, Math.min(100, (1 - window.remaining / window.limit) * 100));
    return null;
  }

  function windowLabel(window) {
    const label = String(window.label || window.id || "");
    if (/^Limite 5 ore/i.test(label)) return label.replace(/^Limite 5 ore/i, strings.limitSession);
    if (/^Settimanale/i.test(label)) return label.replace(/^Settimanale/i, strings.limitWeekly);
    if (/^Finestra /i.test(label)) return label.replace(/^Finestra /i, "");
    return label;
  }

  function usageTone(percent, window) {
    if ((window && window.status === "rejected") || percent >= 90) return "var(--om-danger)";
    if (percent >= 75) return "var(--om-warning)";
    return "var(--om-text-accent)";
  }

  function resetText(at) {
    if (!Number.isFinite(at) || !at) return "";
    const date = new Date(Math.round(at / 60000) * 60000);
    const time = date.toLocaleTimeString(strings.locale, { hour: "2-digit", minute: "2-digit" });
    if (at - Date.now() < 20 * 3600000) return `${strings.resetsAt} ${time}`;
    return `${strings.resetsOn} ${date.toLocaleDateString(strings.locale, { weekday: "short" })} ${time}`;
  }

  function usageWindows() {
    const windows = usageReport && usageReport.limits && Array.isArray(usageReport.limits.windows) ? usageReport.limits.windows : [];
    return windows
      .map((window) => ({ window, percent: windowPercent(window) }))
      .filter((row) => row.percent !== null || row.window.status === "rejected");
  }

  function renderUsageButton() {
    const rows = usageWindows().filter((row) => row.percent !== null);
    const top = rows.reduce((best, row) => (!best || row.percent > best.percent ? row : best), null);
    const session = usageReport && usageReport.session;
    usageButton.hidden = !usageReport || (!rows.length && !(session && session.requests));
    if (usageButton.hidden) return;
    const percent = top ? top.percent : 0;
    usageArc.setAttribute("stroke", top ? usageTone(percent, null) : "transparent");
    usageArc.setAttribute("stroke-dasharray", `${Math.max(0.04, percent / 100) * USAGE_RING} ${USAGE_RING}`);
    const summary = top ? `${windowLabel(top.window)} ${Math.round(percent)}%` : strings.noLimits;
    usageButton.setAttribute("aria-label", `${strings.usageTitle}: ${summary}`);
    usageButton.title = `${strings.usageTitle}: ${summary}`;
  }

  function renderUsageMenu() {
    usageMenu.replaceChildren();
    const head = element("div", "usage-head");
    head.appendChild(element("span", "", escapeHtml(strings.usageTitle)));
    if (usageReport && usageReport.providerId) head.appendChild(element("span", "usage-provider", escapeHtml(usageReport.providerId)));
    usageMenu.appendChild(head);
    const limits = usageReport && usageReport.limits;
    if (limits && Date.now() - limits.capturedAt > 5 * 60000) {
      const at = new Date(limits.capturedAt).toLocaleTimeString(strings.locale, { hour: "2-digit", minute: "2-digit" });
      usageMenu.appendChild(element("p", "usage-note", escapeHtml(`${strings.usageUpdated} ${at}`)));
    }
    const rows = usageWindows();
    if (!rows.length) usageMenu.appendChild(element("p", "usage-note", escapeHtml(strings.noLimits)));
    for (const { window, percent } of rows) {
      const row = element("div", "usage-row");
      const line = element("div", "usage-line");
      line.appendChild(element("span", "usage-label", escapeHtml(windowLabel(window))));
      line.appendChild(element("span", "usage-reset", escapeHtml(window.status === "rejected" ? strings.limitReached : resetText(window.resetAt))));
      line.appendChild(element("span", "usage-percent", percent === null ? "\u2014" : `${Math.round(percent)}%`));
      row.appendChild(line);
      if (percent === null) {
        usageMenu.appendChild(row);
        continue;
      }
      const bar = element("div", "usage-bar");
      const fill = element("div", "usage-fill");
      fill.style.width = `${Math.max(1, percent)}%`;
      fill.style.background = usageTone(percent, window);
      bar.appendChild(fill);
      row.appendChild(bar);
      usageMenu.appendChild(row);
    }
    const session = usageReport && usageReport.session;
    if (session && session.requests) {
      usageMenu.appendChild(element("div", "menu-separator"));
      const parts = [`${session.requests} ${strings.usageRequests}`, `${compactNumber(session.inputTokens)} ${strings.usageIn}`, `${compactNumber(session.outputTokens)} ${strings.usageOut}`];
      if (session.cacheReadTokens) parts.push(`${compactNumber(session.cacheReadTokens)} ${strings.usageCache}`);
      if (session.costUsd) parts.push(`${session.costUsd.toFixed(2)}`);
      const block = element("div", "usage-session");
      block.appendChild(element("span", "usage-label", escapeHtml(strings.usageSession)));
      block.appendChild(element("span", "usage-reset", escapeHtml(parts.join(" \u00b7 "))));
      usageMenu.appendChild(block);
    }
  }

  function setUsage(report) {
    usageReport = report && typeof report === "object" ? report : null;
    renderUsageButton();
    if (!usageMenu.hidden) renderUsageMenu();
  }

  function mergeTurnLimits(limits) {
    if (!limits || !Array.isArray(limits.windows)) return;
    const base = usageReport || { providerId: limits.providerId, limits: null, session: null };
    if (base.limits && base.limits.capturedAt > limits.capturedAt) return;
    setUsage({ ...base, providerId: limits.providerId, limits });
  }

  const menus = [
    { button: usageButton, menu: usageMenu, render: renderUsageMenu },
    { button: modelButton, menu: modelMenu, render: () => { modelView = "main"; renderModelMenu(); } },
    { button: permButton, menu: permMenu, render: renderPermMenu },
    { button: plusButton, menu: plusMenu, render: renderPlusMenu },
    { button: historyButton, menu: historyMenu, render: renderHistoryMenu },
  ];

  function menuEntry(menu) {
    return menus.find((entry) => entry.menu === menu);
  }

  function openMenu(entry) {
    closeMenus(false);
    entry.menu.hidden = false;
    entry.button.setAttribute("aria-expanded", "true");
    entry.render();
  }

  function anyMenuOpen() {
    return menus.some((entry) => !entry.menu.hidden);
  }

  function closeMenus(refocus) {
    for (const entry of menus) {
      entry.menu.hidden = true;
      entry.button.setAttribute("aria-expanded", "false");
    }
    if (refocus) input.focus();
  }

  function chooseModel(model) {
    if (!modelState || model !== modelState.model) vscode.postMessage({ type: "model", model });
    closeMenus(true);
  }

  function setPermissions(mode) {
    const info = permModeInfo(mode);
    permissionMode = info.id;
    permIcon.innerHTML = info.icon;
    permLabel.textContent = strings[`perm_${info.id}_short`];
    permButton.className = `text-button perm-button${info.tone ? ` tone-${info.tone}` : ""}`;
    permButton.setAttribute("aria-label", `${strings.permTitle}: ${strings[`perm_${info.id}`]}`);
    permButton.title = `${strings[`perm_${info.id}`]} \u00b7 Shift+Tab`;
    if (!permMenu.hidden) renderPermMenu();
  }

  function commandDescription(command) {
    if (command.source === "client" || command.source === "builtin") return strings[`cmd_${command.name}`] || command.description || "";
    return command.description || "";
  }

  function allCommands() {
    return Slash.mergeCommands(CLIENT_COMMANDS, serverCommands);
  }

  function hideSlash() {
    slashMenu.hidden = true;
    slashItems = [];
  }

  function renderSlash() {
    const query = Slash.slashQuery(input.value);
    if (query === null || slashClosedFor === input.value) {
      hideSlash();
      return;
    }
    const items = Slash.filterCommands(allCommands(), query);
    if (!items.length) {
      slashMenu.hidden = false;
      slashItems = [];
      slashMenu.replaceChildren(element("div", "menu-empty", escapeHtml(strings.noCommands)));
      return;
    }
    closeMenus(false);
    slashItems = items;
    slashIndex = Math.min(slashIndex, items.length - 1);
    slashMenu.hidden = false;
    const list = element("div", "menu-scroll tv-scroll");
    let group = "";
    items.forEach((command, index) => {
      const next = GROUPS[command.source] || "plugin";
      if (next !== group) {
        group = next;
        list.appendChild(element("div", "menu-group", escapeHtml(strings[`cmdGroup_${group}`] || group)));
      }
      const item = element("div", `menu-item slash-item${index === slashIndex ? " active" : ""}`);
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(index === slashIndex));
      item.appendChild(element("span", "slash-name", `/${escapeHtml(command.name)}${command.hint ? ` <span class="slash-hint">${escapeHtml(command.hint)}</span>` : ""}`));
      item.appendChild(element("span", "slash-desc", escapeHtml(commandDescription(command))));
      item.addEventListener("mousedown", (event) => event.preventDefault());
      item.addEventListener("mousemove", () => {
        if (slashIndex === index) return;
        slashIndex = index;
        for (const [position, node] of [...list.querySelectorAll(".slash-item")].entries()) node.classList.toggle("active", position === index);
      });
      item.addEventListener("click", () => pickSlash(command));
      list.appendChild(item);
    });
    slashMenu.replaceChildren(list);
    const active = list.querySelector(".slash-item.active");
    if (active) active.scrollIntoView({ block: "nearest" });
  }

  function pickSlash(command) {
    hideSlash();
    if (command.source === "client" && !command.hint) {
      input.value = "";
      autosize();
      runClientCommand(command.name, "");
      return;
    }
    input.value = `/${command.name} `;
    autosize();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  function handleSlashKey(event) {
    if (slashMenu.hidden || !slashItems.length) {
      if (!slashMenu.hidden && event.key === "Escape") {
        event.preventDefault();
        slashClosedFor = input.value;
        hideSlash();
        return true;
      }
      return false;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      slashIndex = (slashIndex + (event.key === "ArrowDown" ? 1 : -1) + slashItems.length) % slashItems.length;
      renderSlash();
      return true;
    }
    if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
      event.preventDefault();
      pickSlash(slashItems[slashIndex]);
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      slashClosedFor = input.value;
      hideSlash();
      return true;
    }
    return false;
  }

  function lastAnswer() {
    const texts = [...log.querySelectorAll(".assistant .text")];
    return texts.length ? texts[texts.length - 1].innerText.trim() : "";
  }

  function runClientCommand(name, args) {
    const value = String(args || "").trim().toLowerCase();
    switch (name) {
      case "new":
      case "clear":
        vscode.postMessage({ type: "new" });
        return true;
      case "model":
        openMenu(menuEntry(modelMenu));
        return true;
      case "effort": {
        const levels = (modelState && modelState.efforts) || [];
        const level = value === "default" || value === "predefinito" ? "" : value;
        if (value && levels.includes(level)) vscode.postMessage({ type: "model", effort: level });
        else {
          openMenu(menuEntry(modelMenu));
          if (modelState && levels.length > 1) showModelView("effort");
        }
        return true;
      }
      case "permissions":
        {
          const aliases = { ask: "normal", chiedi: "normal", normal: "normal", interactive: "normal", edits: "acceptEdits", modifiche: "acceptEdits", acceptedits: "acceptEdits", plan: "plan", piano: "plan", auto: "auto", deny: "dontAsk", nega: "dontAsk", dontask: "dontAsk", bypass: "bypassPermissions", yolo: "bypassPermissions", bypasspermissions: "bypassPermissions" };
          const chosen = aliases[value.toLowerCase()];
          if (chosen) vscode.postMessage({ type: "permissions", mode: chosen });
          else openMenu(menuEntry(permMenu));
        }
        return true;
      case "resume":
        openHistory();
        return true;
      case "rename":
        if (args && args.trim()) vscode.postMessage({ type: "rename", name: args.trim() });
        else askRename();
        return true;
      case "copy": {
        const text = lastAnswer();
        if (text) vscode.postMessage({ type: "copy", text });
        appendNotice(text ? strings.copiedLast : strings.nothingToCopy, "info");
        return true;
      }
      case "help":
        input.value = "/";
        slashClosedFor = null;
        autosize();
        input.focus();
        renderSlash();
        return true;
      default:
        return false;
    }
  }

  function updateComposerMode() {
    const shell = Slash.isShell(input.value);
    composer.classList.toggle("shell", shell);
    document.body.classList.toggle("shell-mode", shell);
    shellHint.hidden = !shell;
    if (slashClosedFor !== null && slashClosedFor !== input.value) slashClosedFor = null;
    renderSlash();
  }

  function appendShellRun(turn, call) {
    hideThinking();
    turn.segment = null;
    turn.reasoning = null;
    turn.group = null;
    const node = element("div", "shell-run running");
    node.appendChild(element("div", "shell-command", `<span class="prompt">$</span><span class="command">${escapeHtml(call.input.command || "")}</span>`));
    turn.container.appendChild(node);
    turn.blocks.push({ kind: "shell", node });
    tools.set(call.id, { shell: node, turn });
    scrollToEnd();
  }

  function finishShellRun(ref, result) {
    const output = typeof result.output === "string" ? result.output : JSON.stringify(result.output);
    const clipped = output && output.length > 8000 ? `${output.slice(0, 8000)}\n...` : output || "";
    ref.shell.classList.remove("running");
    ref.shell.classList.toggle("error", Boolean(result.isError));
    if (clipped.trim()) ref.shell.appendChild(element("pre", "shell-output", markSecrets(escapeHtml(clipped))));
    else ref.shell.appendChild(element("div", "shell-empty", escapeHtml(strings.noOutput)));
    scrollToEnd();
    showThinking(ref.turn);
  }

  function appendCommandOutput(turn, event) {
    hideThinking();
    turn.segment = null;
    turn.reasoning = null;
    turn.group = null;
    if (event.status) {
      turn.container.appendChild(element("div", "command-status", escapeHtml(strings[`compact_${event.status}`] || event.status)));
      scrollToEnd(true);
      return;
    }
    const node = element("div", "text command-output");
    node.innerHTML = renderMarkdown(event.text || "");
    decorateCode(node);
    turn.container.appendChild(node);
    turn.blocks.push({ kind: "text", node, segment: { text: event.text || "" } });
    scrollToEnd();
  }

  const STEP_ICONS = {
    completed: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.25" fill="currentColor"/><path d="M5.25 8.25l1.9 1.9 3.6-4" fill="none" stroke="var(--om-surface)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    running: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="2.4 2.2"/><circle cx="8" cy="8" r="2.4" fill="currentColor"/></svg>',
    failed: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.9 5.9l4.2 4.2M10.1 5.9l-4.2 4.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
    pending: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  };
  const planCard = document.getElementById("plan");
  let planGroups = [];
  let planOpen = true;

  function renderPlan(groups) {
    if (Array.isArray(groups)) planGroups = groups.filter((group) => group && Array.isArray(group.tasks) && group.tasks.length);
    const tasks = planGroups.flatMap((group) => group.tasks);
    planCard.hidden = !tasks.length;
    if (!tasks.length) {
      planCard.replaceChildren();
      return;
    }
    const done = tasks.filter((task) => task.status === "completed").length;
    const running = tasks.find((task) => task.status === "running");
    planCard.replaceChildren();
    const head = element("button", "plan-head");
    head.setAttribute("aria-expanded", String(planOpen));
    head.innerHTML = `${ICONS.list}<span class="plan-title">${escapeHtml(strings.planTitle)}</span><span class="plan-count">${done}/${tasks.length}</span>${!planOpen && running ? `<span class="plan-now">${escapeHtml(running.title)}</span>` : ""}<span class="plan-chev">${ICONS.chevronDown}</span>`;
    head.addEventListener("click", () => {
      planOpen = !planOpen;
      renderPlan();
    });
    planCard.appendChild(head);
    if (!planOpen) return;
    const body = element("div", "plan-body tv-scroll");
    const grouped = planGroups.length > 1;
    for (const group of planGroups) {
      if (grouped) body.appendChild(element("div", "plan-group", escapeHtml(group.title || group.slug)));
      const list = element("ol", "plan-list");
      for (const task of group.tasks) {
        const status = STEP_ICONS[task.status] ? task.status : "pending";
        const item = element("li", `plan-task ${status}`);
        item.title = task.evidence || "";
        item.innerHTML = `<span class="plan-icon">${STEP_ICONS[status]}</span><span class="plan-text"><span class="plan-id">${escapeHtml(task.id)}</span>${escapeHtml(task.title)}</span>`;
        list.appendChild(item);
      }
      body.appendChild(list);
    }
    planCard.appendChild(body);
  }

  function appendNextSteps(turn, steps) {
    if (!steps || !Array.isArray(steps.options) || !steps.options.length) return;
    hideThinking();
    const card = element("div", "next-steps");
    if (steps.question) card.appendChild(element("div", "next-question", escapeHtml(steps.question)));
    if (steps.hint) card.appendChild(element("div", "next-hint", escapeHtml(steps.hint)));
    const options = element("div", "next-options");
    for (const option of steps.options) {
      const button = element("button", "suggestion", escapeHtml(option.label || option.prompt));
      button.title = option.prompt || "";
      button.addEventListener("click", () => {
        input.value = option.prompt || option.label || "";
        autosize();
        input.focus();
      });
      options.appendChild(button);
    }
    card.appendChild(options);
    turn.container.appendChild(card);
    turn.segment = null;
    turn.group = null;
    scrollToEnd();
  }

  function teamFor(turn) {
    if (turn.team) return turn.team;
    const node = element("div", "team");
    const head = element("div", "team-head", `${ICONS.team}<span>${escapeHtml(strings.teamTitle)}</span>`);
    const list = element("div", "team-list");
    node.append(head, list);
    turn.container.appendChild(node);
    turn.blocks.push({ kind: "work", node });
    turn.team = { node, list, rows: new Map() };
    turn.segment = null;
    turn.group = null;
    return turn.team;
  }

  function teamRow(team, slug, goal) {
    let row = team.rows.get(slug);
    if (!row) {
      const node = element("div", "team-row pending");
      node.innerHTML = `<span class="plan-icon">${STEP_ICONS.pending}</span><span class="team-slug">${escapeHtml(slug)}</span><span class="team-goal"></span><span class="team-last"></span>`;
      team.list.appendChild(node);
      row = { node, goal: node.querySelector(".team-goal"), last: node.querySelector(".team-last"), icon: node.querySelector(".plan-icon") };
      team.rows.set(slug, row);
    }
    if (goal) row.goal.textContent = goal;
    return row;
  }

  function setTeamState(row, state) {
    const status = state === "done" ? "completed" : state === "error" ? "failed" : state === "active" || state === "start" ? "running" : "pending";
    row.node.className = `team-row ${status}`;
    row.icon.innerHTML = STEP_ICONS[status];
  }

  function handleKingdom(turn, event) {
    switch (event.phase) {
      case "start": {
        const team = teamFor(turn);
        for (const castle of event.castles || []) teamRow(team, castle.slug || castle.name || "agent", castle.goal || castle.task || "");
        break;
      }
      case "vassal": {
        const row = teamRow(teamFor(turn), event.label || event.slug, event.goal || "");
        setTeamState(row, event.state);
        break;
      }
      case "task": {
        const row = teamRow(teamFor(turn), event.slug, "");
        row.last.textContent = `${event.taskRef} \u00b7 ${strings[`task_${event.status}`] || event.status}`;
        break;
      }
      case "tool": {
        if (event.state !== "start") break;
        const row = teamRow(teamFor(turn), event.slug, "");
        row.last.textContent = [event.tool, event.command || ""].filter(Boolean).join(" ");
        break;
      }
      case "say": {
        const row = teamRow(teamFor(turn), event.slug, "");
        row.last.textContent = String(event.text || "").split("\n")[0];
        break;
      }
      case "notice":
        appendNotice(event.text, "info");
        return;
      default:
        return;
    }
    scrollToEnd();
  }

  function handleTurnEnd(event) {
    if (event.limits) mergeTurnLimits(event.limits);
    if (event.refusal) appendNotice(strings.stopRefusal, "error");
    else if (event.stopReason === "max_tokens" || event.stopReason === "length") appendNotice(strings.stopMaxTokens, "info");
  }

  let progressTokens = 0;

  function applyProgress(id, event) {
    if (Number.isFinite(event.tokens)) progressTokens = event.tokens;
    const turn = turns.get(id);
    if (!turn || turn.finished) return;
    if (event.phase === "text") {
      currentLabel = "";
      renderLabel();
      return;
    }
    const files = Array.isArray(event.files) ? event.files : [];
    let label = event.activity || "";
    if (files.length > 1) label = `${label} (${files.length} ${strings.filesWord})`;
    currentLabel = label;
    if (label && placeThinking(turn)) scrollToEnd();
    renderLabel();
  }

  function advisorLine(event) {
    if (event.phase === "reviewed") return { text: `${strings.advisor} \u00b7 ${event.model} \u00b7 ${strings.advisorReviewed}`, level: "info" };
    if (event.phase === "declined") return { text: `${strings.advisor} \u00b7 ${event.model} \u00b7 ${strings.advisorDeclined}`, level: "info" };
    if (event.phase === "unavailable") return { text: `${strings.advisorUnavailable} (${event.code})`, level: "warn" };
    return null;
  }

  function inlineNotice(turn, text, level) {
    if (!text) return;
    const node = element("div", `inline-notice ${level || "info"}`, escapeHtml(text));
    turn.container.appendChild(node);
    turn.segment = null;
    turn.group = null;
    scrollToEnd();
  }

  function fileCoordination(turn, event) {
    if (event.phase !== "blocked") return;
    const who = (event.others || []).map((other) => other.label || other.sessionId || other.id).filter(Boolean).join(", ");
    inlineNotice(turn, `${strings.fileBlocked}: ${event.path}${who ? ` \u00b7 ${who}` : ""}`, "warn");
  }

  const uiCards = new Map();
  const uiStatus = new Map();
  const uiWidgets = new Map();
  const widgetsBox = document.getElementById("widgets");
  const statusBox = document.getElementById("ext-status");

  function answerUi(requestId, value, card, summary) {
    if (!uiCards.has(requestId)) return;
    uiCards.delete(requestId);
    vscode.postMessage({ type: "ui_response", requestId, value });
    card.classList.add("answered");
    card.querySelector(".ui-actions").replaceChildren(element("span", "answer", escapeHtml(summary)));
    input.focus();
  }

  function appendUiRequest(event) {
    hideThinking();
    document.body.classList.remove("is-empty");
    welcome.hidden = true;
    const card = element("div", `permission ui-card${event.permission ? " is-permission" : ""}`);
    card.appendChild(element("div", "title", escapeHtml(event.title || strings.extensionAsks)));
    if (event.message) card.appendChild(element("div", "ui-message", escapeHtml(event.message)));
    const actions = element("div", "ui-actions");
    let focusTarget = null;
    if (event.kind === "confirm") {
      const yes = element("button", "button", escapeHtml(strings.yes));
      const no = element("button", "button ghost", escapeHtml(strings.no));
      yes.addEventListener("click", () => answerUi(event.requestId, true, card, strings.yes));
      no.addEventListener("click", () => answerUi(event.requestId, false, card, strings.no));
      actions.append(yes, no);
      focusTarget = yes;
    } else if (event.kind === "select") {
      const list = element("div", "ui-options");
      (event.items || []).forEach((label, index) => {
        const option = element("button", "menu-item", `<span class="label">${escapeHtml(label)}</span>`);
        option.addEventListener("click", () => answerUi(event.requestId, index, card, label));
        list.appendChild(option);
        if (!focusTarget) focusTarget = option;
      });
      const cancel = element("button", "button ghost", escapeHtml(strings.cancel));
      cancel.addEventListener("click", () => answerUi(event.requestId, null, card, strings.cancelled));
      actions.append(list, cancel);
    } else {
      const field = element("input", "menu-search ui-input");
      field.type = "text";
      field.placeholder = event.placeholder || "";
      const ok = element("button", "button", escapeHtml(strings.ok));
      const cancel = element("button", "button ghost", escapeHtml(strings.cancel));
      const submitValue = () => answerUi(event.requestId, field.value, card, field.value || strings.empty);
      ok.addEventListener("click", submitValue);
      cancel.addEventListener("click", () => answerUi(event.requestId, null, card, strings.cancelled));
      field.addEventListener("keydown", (keyEvent) => {
        if (keyEvent.key === "Enter") {
          keyEvent.preventDefault();
          submitValue();
        } else if (keyEvent.key === "Escape") {
          keyEvent.preventDefault();
          answerUi(event.requestId, null, card, strings.cancelled);
        }
      });
      actions.append(field, ok, cancel);
      focusTarget = field;
    }
    card.appendChild(actions);
    uiCards.set(event.requestId, card);
    log.appendChild(card);
    scrollToEnd(true);
    if (focusTarget) focusTarget.focus();
  }

  function cancelUiRequest(requestId) {
    const card = uiCards.get(requestId);
    if (!card) return;
    uiCards.delete(requestId);
    card.classList.add("answered");
    card.querySelector(".ui-actions").replaceChildren(element("span", "answer", escapeHtml(strings.cancelled)));
  }

  function renderExtensionStatus() {
    statusBox.replaceChildren();
    for (const [key, text] of uiStatus) {
      const chip = element("span", "ext-chip", escapeHtml(text));
      chip.title = key;
      statusBox.appendChild(chip);
    }
    statusBox.hidden = !uiStatus.size;
  }

  function renderWidgets() {
    widgetsBox.replaceChildren();
    for (const [key, lines] of uiWidgets) {
      const widget = element("div", "ext-widget");
      widget.title = key;
      widget.appendChild(element("pre", "", escapeHtml(lines.join("\n"))));
      widgetsBox.appendChild(widget);
    }
    widgetsBox.hidden = !uiWidgets.size;
  }

  function handleUi(event) {
    if (modPanes && modPanes.handle(event)) return;
    switch (event.type) {
      case "ui_request":
        appendUiRequest(event);
        return;
      case "ui_cancel":
        cancelUiRequest(event.requestId);
        return;
      case "ui_notify":
        appendNotice(event.message, event.level === "error" ? "error" : event.level === "warn" ? "warn" : "info");
        return;
      case "ui_status":
        if (event.text) uiStatus.set(event.key, event.text);
        else uiStatus.delete(event.key);
        renderExtensionStatus();
        return;
      case "ui_widget":
        if (Array.isArray(event.lines) && event.lines.length) uiWidgets.set(event.key, event.lines);
        else uiWidgets.delete(event.key);
        renderWidgets();
        return;
      default:
        return;
    }
  }

  function setContext(ledger) {
    if (!ledger || !Number.isFinite(ledger.tokens)) return;
    const fraction = Number.isFinite(ledger.fraction) ? Math.min(1, Math.max(0, ledger.fraction)) : 0;
    context.hidden = false;
    meterFill.style.width = `${Math.round(fraction * 100)}%`;
    meterFill.className = `meter-fill${fraction >= 0.85 ? " high" : fraction >= 0.6 ? " warn" : ""}`;
    const windowSize = Number.isFinite(ledger.window) ? ` / ${compactNumber(ledger.window)}` : "";
    contextLabel.textContent = `${compactNumber(ledger.tokens)}${windowSize}`;
    context.title = `${strings.context} ${Math.round(fraction * 100)}%`;
    setModel(ledger.model);
  }

  const ICON_COPY = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M10.5 3.5v-.25A1.25 1.25 0 0 0 9.25 2h-6A1.25 1.25 0 0 0 2 3.25v6a1.25 1.25 0 0 0 1.25 1.25h.25" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>';
  const ICON_DONE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_CHEVRON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const TOOL_KINDS = [
    [/^(bash|shell|process_|run_|terminal)/, "terminal"],
    [/^(read_file|list_dir|output_page|view_|ls$)/, "read"],
    [/^(write_file|edit_file|apply_patch|multi_edit|notebook_edit)/, "write"],
    [/^(grep|glob|search|rg$|find)/, "search"],
    [/^(web_|fetch)/, "web"],
    [/^browser_/, "browser"],
    [/^(danilov_|gobidgroup_|plan_|todo)/, "plan"],
    [/^(memory_|recall|remember)/, "memory"],
    [/^(agent|task$|team_)/, "agent"],
    [/^skill_/, "skill"],
    [/^resolve$/, "lookup"],
    [/^program$/, "program"],
  ];
  const MONO_KINDS = new Set(["terminal", "read", "write", "search", "program"]);
  const ACTIVITY_TICK_MS = 1000;
  const thinkingRow = element("div", "thinking", '<span class="label shimmer"></span><span class="meta"></span>');
  const thinkingLabel = thinkingRow.querySelector(".label");
  const thinkingMeta = thinkingRow.querySelector(".meta");

  function placeThinking(turn) {
    if (thinkingRow.parentNode === turn.container && turn.container.lastChild === thinkingRow) return false;
    turn.container.appendChild(thinkingRow);
    return true;
  }
  let activeTurn = null;

  function clock(date) {
    return (date || new Date()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  function copyButton(getText) {
    const button = element("button", "ghost-button", ICON_COPY);
    button.setAttribute("aria-label", strings.copy);
    button.title = strings.copy;
    button.addEventListener("click", () => {
      vscode.postMessage({ type: "copy", text: getText() });
      button.innerHTML = ICON_DONE;
      button.title = strings.copied;
      setTimeout(() => {
        button.innerHTML = ICON_COPY;
        button.title = strings.copy;
      }, 1400);
    });
    return button;
  }

  function decorateCode(container) {
    for (const pre of container.querySelectorAll("pre")) {
      if (pre.parentElement && pre.parentElement.classList.contains("codeblock")) continue;
      const block = element("div", "codeblock");
      pre.replaceWith(block);
      block.append(pre, copyButton(() => pre.textContent));
    }
  }

  function hideThinking() {
    thinkingRow.remove();
  }

  function showThinking(turn) {
    if (!busy || !turn || turn.finished) return;
    if (turn.calls.some((call) => call.state === "running")) return;
    const moved = placeThinking(turn);
    renderActivity();
    if (moved) scrollToEnd();
  }

  function turnFor(id) {
    let turn = turns.get(id);
    if (!turn) {
      const container = element("div", "assistant message");
      log.appendChild(container);
      turn = { container, segment: null, reasoning: null, group: null, blocks: [], calls: [], startedAt: Date.now(), finished: false };
      turns.set(id, turn);
    }
    return turn;
  }

  function markdownNodes(source) {
    const template = document.createElement("template");
    template.innerHTML = renderMarkdown(source);
    decorateCode(template.content);
    return [...template.content.childNodes];
  }

  function renderSegment(segment) {
    const node = segment.node;
    if (segment.rendered !== undefined && !segment.text.startsWith(segment.rendered)) {
      node.replaceChildren();
      segment.frozen = 0;
      segment.tail = [];
    }
    if (!segment.tail) segment.tail = [];
    if (!segment.frozen) segment.frozen = 0;
    for (const child of segment.tail) child.remove();
    const boundary = stableBoundary(segment.text, segment.frozen);
    if (boundary > segment.frozen) {
      node.append(...markdownNodes(segment.text.slice(segment.frozen, boundary)));
      segment.frozen = boundary;
    }
    segment.tail = markdownNodes(segment.text.slice(segment.frozen));
    node.append(...segment.tail);
    segment.rendered = segment.text;
  }

  function scheduleRender(segment) {
    if (pendingRender === segment) return;
    if (pendingRender) renderSegment(pendingRender);
    pendingRender = segment;
    requestAnimationFrame(() => {
      const stick = nearBottom();
      if (pendingRender) renderSegment(pendingRender);
      pendingRender = null;
      scrollToEnd(stick);
    });
  }

  function appendText(turn, delta) {
    hideThinking();
    turn.reasoning = null;
    turn.group = null;
    if (!turn.segment) {
      turn.segment = { node: element("div", "text"), text: "" };
      turn.container.appendChild(turn.segment.node);
      turn.blocks.push({ kind: "text", node: turn.segment.node, segment: turn.segment });
    }
    turn.segment.text += delta;
    scheduleRender(turn.segment);
  }

  function appendReasoning(turn, delta) {
    if (!turn.reasoning) {
      hideThinking();
      turn.reasoning = element("div", "reasoning");
      turn.container.appendChild(turn.reasoning);
      turn.blocks.push({ kind: "work", node: turn.reasoning });
      turn.segment = null;
      turn.group = null;
      showThinking(turn);
    }
    turn.reasoning.textContent += delta;
    scrollToEnd();
  }

  function humanize(name) {
    return String(name || "").replace(/[_-]+/g, " ").trim();
  }

  function effectiveCall(call) {
    const input = call && call.input && typeof call.input === "object" ? call.input : {};
    if (call.name === "execute" && input.mode === "program") return { name: "program", input: { code: input.code } };
    if (call.name === "execute" && typeof input.tool === "string") return { name: input.tool, input: input.args && typeof input.args === "object" ? input.args : {} };
    return { name: call.name, input };
  }

  function toolKind(name) {
    for (const [pattern, kind] of TOOL_KINDS) if (pattern.test(name)) return kind;
    return "other";
  }

  function firstText(input, keys) {
    for (const key of keys) {
      const value = input[key];
      if (typeof value === "string" && value.trim()) return value.trim().split("\n")[0];
    }
    return "";
  }

  function rowParts(call, live) {
    const { name, input } = effectiveCall(call);
    const kind = toolKind(name);
    const action = kind === "other" ? humanize(name) : strings[`${live ? "live" : "act"}_${kind}`] || humanize(name);
    let detail = "";
    if (kind === "terminal") detail = firstText(input, ["command", "cmd", "id"]);
    else if (kind === "read" || kind === "write") detail = firstText(input, ["path", "file", "file_path", "id"]);
    else if (kind === "search") detail = firstText(input, ["pattern", "query", "glob", "path"]);
    else if (kind === "web" || kind === "browser") detail = firstText(input, ["url", "query", "selector", "pageId"]);
    else if (kind === "program") detail = firstText(input, ["code"]);
    else if (kind === "lookup") detail = [].concat(input.capabilities || [], input.names || []).join(", ") || firstText(input, ["namespace"]);
    else if (kind === "agent") detail = firstText(input, ["description", "prompt", "title"]);
    else if (kind === "plan") detail = firstText(input, ["title", "ref", "status"]);
    else detail = firstText(input, ["description", "path", "query", "command", "name"]);
    if (!detail && kind === "other") {
      const json = JSON.stringify(input);
      detail = json && json !== "{}" ? json : "";
    }
    if (detail.length > 200) detail = `${detail.slice(0, 200)}...`;
    return { action, detail, mono: MONO_KINDS.has(kind) };
  }

  const DIFF_MAX_LINES = 240;

  function editPairs(input) {
    if (Array.isArray(input.edits)) return input.edits.filter((edit) => edit && typeof edit === "object").map((edit) => [String(edit.old_string ?? edit.oldString ?? ""), String(edit.new_string ?? edit.newString ?? "")]);
    if (typeof input.old_string === "string" || typeof input.new_string === "string") return [[String(input.old_string ?? ""), String(input.new_string ?? "")]];
    if (typeof input.content === "string") return [["", input.content]];
    return [];
  }

  function diffLines(oldText, newText) {
    const before = oldText ? oldText.split("\n") : [];
    const after = newText ? newText.split("\n") : [];
    let start = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
    let endBefore = before.length;
    let endAfter = after.length;
    while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
      endBefore -= 1;
      endAfter -= 1;
    }
    const lines = [];
    if (start > 0) lines.push([" ", before[start - 1]]);
    for (let index = start; index < endBefore; index += 1) lines.push(["-", before[index]]);
    for (let index = start; index < endAfter; index += 1) lines.push(["+", after[index]]);
    if (endBefore < before.length) lines.push([" ", before[endBefore]]);
    return lines;
  }

  function fileDiff(call) {
    const { name, input } = effectiveCall(call);
    if (toolKind(name) !== "write") return null;
    const pairs = editPairs(input);
    if (!pairs.length) return null;
    const lines = [];
    let added = 0;
    let removed = 0;
    pairs.forEach(([oldText, newText], index) => {
      if (index > 0) lines.push(["@", "\u22ef"]);
      for (const line of diffLines(oldText, newText)) {
        if (line[0] === "+") added += 1;
        else if (line[0] === "-") removed += 1;
        lines.push(line);
      }
    });
    const shown = lines.slice(0, DIFF_MAX_LINES);
    const node = element("pre", "diff");
    node.innerHTML = shown.map(([mark, text]) => `<span class="${mark === "+" ? "add" : mark === "-" ? "del" : mark === "@" ? "hunk" : "ctx"}">${escapeHtml(mark === "@" ? text : `${mark} ${text}`)}</span>`).join("");
    if (lines.length > shown.length) node.appendChild(element("span", "hunk", escapeHtml(`\u2026 ${lines.length - shown.length} ${strings.moreLines}`)));
    return { node, added, removed };
  }

  function groupSummary(calls) {
    const counts = new Map();
    for (const entry of calls) {
      const { name } = effectiveCall(entry.call);
      const kind = toolKind(name);
      const key = kind === "other" ? `other:${name}` : kind;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const parts = [...counts].map(([key, count]) => {
      const [kind, name] = key.split(":");
      const template = strings[`work_${kind}_${count === 1 ? "one" : "many"}`] || strings[`work_other_${count === 1 ? "one" : "many"}`];
      return template.replace("{n}", String(count)).replace("{tool}", humanize(name));
    });
    return parts.length > 3 ? `${parts.slice(0, 3).join(", ")} ${strings.workMore}` : parts.join(", ");
  }

  function inputText(call) {
    const { input } = effectiveCall(call);
    if (typeof input.command === "string") return input.command;
    if (typeof input.code === "string") return input.code;
    return JSON.stringify(input, null, 2);
  }

  function renderGroup(group) {
    const live = group.calls.find((entry) => entry.state === "running");
    if (group.label.classList.contains("shimmer") !== Boolean(live)) group.label.classList.toggle("shimmer", Boolean(live));
    if (live) {
      const parts = rowParts(live.call, true);
      setText(group.label, [parts.action, parts.detail].filter(Boolean).join(" "));
    } else {
      setText(group.label, groupSummary(group.calls));
    }
  }

  function groupFor(turn) {
    if (turn.group) return turn.group;
    const node = element("div", "work");
    const summary = element("button", "work-summary");
    summary.setAttribute("aria-expanded", "false");
    const label = element("span", "work-label");
    summary.append(label, element("span", "chev", ICON_CHEVRON));
    const box = element("div", "work-box");
    box.hidden = true;
    summary.addEventListener("click", () => {
      box.hidden = !box.hidden;
      summary.setAttribute("aria-expanded", String(!box.hidden));
    });
    node.append(summary, box);
    turn.container.appendChild(node);
    const group = { node, summary, label, box, calls: [] };
    turn.group = group;
    turn.blocks.push({ kind: "work", node });
    return group;
  }

  function appendTool(turn, call) {
    if (call.input && call.input.source === "user") {
      appendShellRun(turn, call);
      return;
    }
    hideThinking();
    turn.segment = null;
    turn.reasoning = null;
    const group = groupFor(turn);
    const parts = rowParts(call, true);
    const item = element("div", "work-item");
    const row = element("button", "work-row");
    const action = element("span", "action shimmer", escapeHtml(parts.action));
    row.append(action, element("span", `detail${parts.mono ? " mono" : ""}`, escapeHtml(parts.detail)));
    row.title = call.name;
    const io = element("div", "work-io");
    io.hidden = true;
    const diff = fileDiff(call);
    if (diff) {
      io.appendChild(diff.node);
      row.appendChild(element("span", "stat", `<span class="plus">+${diff.added}</span><span class="minus">\u2212${diff.removed}</span>`));
    } else {
      io.appendChild(element("pre", "input", escapeHtml(inputText(call))));
    }
    row.addEventListener("click", () => {
      io.hidden = !io.hidden;
    });
    item.append(row, io);
    group.box.appendChild(item);
    const entry = { call, state: "running", row, io, action };
    group.calls.push(entry);
    turn.calls.push(entry);
    tools.set(call.id, { entry, group, turn });
    currentLabel = "";
    renderGroup(group);
    scrollToEnd();
  }

  function appendToolResult(turn, result) {
    const ref = tools.get(result.callId);
    if (!ref) return;
    if (ref.shell) {
      finishShellRun(ref, result);
      return;
    }
    const { entry, group } = ref;
    entry.state = result.isError ? "error" : "done";
    entry.action.classList.remove("shimmer");
    entry.action.textContent = rowParts(entry.call, false).action;
    if (result.isError) entry.row.appendChild(element("span", "failed", escapeHtml(strings.failed)));
    const output = typeof result.output === "string" ? result.output : JSON.stringify(result.output);
    const clipped = output && output.length > 8000 ? `${output.slice(0, 8000)}\n...` : output || "";
    if (clipped.trim()) entry.io.appendChild(element("pre", `output${result.isError ? " error" : ""}`, markSecrets(escapeHtml(clipped))));
    else entry.io.appendChild(element("div", "empty", escapeHtml(result.isError ? strings.failedNoOutput : strings.noOutput)));
    renderGroup(group);
    const images = resultImages(result);
    if (images.length) appendMedia(ref.turn, images.map((image) => ({ ...image, tool: entry.call && entry.call.name })));
    showThinking(ref.turn);
  }

  function resultImages(result) {
    const images = [];
    const add = (mime, data, name) => {
      if (typeof data !== "string" || !data || typeof mime !== "string" || !/^image\//.test(mime)) return;
      if (images.some((image) => image.data === data)) return;
      images.push({ mime, data, ...(name ? { name } : {}) });
    };
    for (const image of Array.isArray(result.images) ? result.images : []) add(image.mime, image.data, image.name);
    for (const part of Array.isArray(result.media) ? result.media : []) if (part && part.type === "image") add(part.mime, part.data, part.filename);
    for (const block of Array.isArray(result.content) ? result.content : []) if (block && block.type === "image") add(block.mimeType, block.data);
    return images;
  }

  function appendMedia(turn, images) {
    if (!gallery || !images.length) return;
    hideThinking();
    const node = gallery.strip(images);
    turn.container.appendChild(node);
    turn.blocks.push({ kind: "media", node });
    turn.segment = null;
    turn.reasoning = null;
    turn.group = null;
    if (environmentSide) environmentSide.refreshLibrary();
  }

  function formatDuration(ms) {
    const seconds = Math.max(1, Math.round(ms / 1000));
    return seconds >= 60 ? `${Math.floor(seconds / 60)}min ${seconds % 60}s` : `${seconds}s`;
  }

  function finalizeTurn(turn) {
    if (!turn) return;
    hideThinking();
    if (turn.segment) renderSegment(turn.segment);
    if (turn.finished) return;
    turn.finished = true;
    turn.container.classList.add("settled");
    for (const entry of turn.calls) {
      if (entry.state === "running") {
        entry.state = "done";
        entry.action.classList.remove("shimmer");
      }
    }
    for (const block of turn.blocks) if (block.kind === "work" && block.node.classList.contains("work")) {
      const ref = [...tools.values()].find((value) => value.group && value.group.node === block.node);
      if (ref) renderGroup(ref.group);
    }
    let lastWork = -1;
    turn.blocks.forEach((block, index) => {
      if (block.kind === "work") lastWork = index;
    });
    const result = turn.blocks.slice(lastWork + 1);
    const work = turn.blocks.slice(0, lastWork + 1);
    if (turn.calls.length && result.length && work.length) {
      const toggle = element("button", "work-summary status-line");
      toggle.setAttribute("aria-expanded", "false");
      toggle.title = `${strings.completedIn} ${formatDuration(Date.now() - turn.startedAt)}`;
      toggle.append(element("span", "work-label", escapeHtml(groupSummary(turn.calls))), element("span", "chev", ICON_CHEVRON));
      const foldable = work.filter((block) => block.kind !== "media");
      for (const block of foldable) block.node.classList.add("folded");
      toggle.addEventListener("click", () => {
        const open = toggle.getAttribute("aria-expanded") !== "true";
        toggle.setAttribute("aria-expanded", String(open));
        turn.container.classList.toggle("unfolded", open);
        for (const block of foldable) block.node.classList.toggle("folded", !open);
      });
      turn.container.insertBefore(toggle, turn.container.firstChild);
    }
    const text = result.filter((block) => block.kind === "text").map((block) => block.segment.text).join("\n\n").trim();
    if (text) {
      const foot = element("div", "turn-foot");
      foot.append(copyButton(() => text), element("span", "clock", escapeHtml(clock())));
      turn.container.appendChild(foot);
    }
  }

  function appendPermission(event) {
    hideThinking();
    const card = element("div", "permission");
    card.appendChild(element("div", "title", `${escapeHtml(strings.permission)}: ${escapeHtml(event.action)} \u00b7 ${escapeHtml(strings[`perm_${permissionMode}`] || "")}`));
    card.appendChild(element("div", "detail", escapeHtml(event.detail)));
    const buttons = element("div", "buttons");
    const answer = (allow, mode, label) => {
      vscode.postMessage({ type: "permission", requestId: event.requestId, allow, ...(mode ? { mode } : {}) });
      buttons.replaceChildren(element("span", "answer", escapeHtml(label)));
      input.focus();
    };
    const allow = element("button", "button", escapeHtml(strings.allowOnce));
    allow.addEventListener("click", () => answer(true, null, strings.allowed));
    buttons.appendChild(allow);
    if (!HOOK_ACTIONS.has(event.action)) {
      const choices = [];
      if (EDIT_ACTIONS.has(event.action)) choices.push(["acceptEdits", strings.permChoiceEdits]);
      choices.push(["auto", strings.permChoiceAuto], ["bypassPermissions", strings.permChoiceBypass]);
      for (const [mode, label] of choices) {
        const button = element("button", `button ghost tone-${permModeInfo(mode).tone}`, `<span class="icon">${permModeInfo(mode).icon}</span>${escapeHtml(label)}`);
        button.addEventListener("click", () => answer(true, mode, `${strings.allowed} \u00b7 ${strings[`perm_${mode}`]}`));
        buttons.appendChild(button);
      }
    }
    const deny = element("button", "button ghost", escapeHtml(strings.deny));
    deny.addEventListener("click", () => answer(false, null, strings.denied));
    buttons.appendChild(deny);
    card.appendChild(buttons);
    card.addEventListener("keydown", (keyEvent) => {
      if (keyEvent.key === "Escape") {
        keyEvent.preventDefault();
        if (buttons.contains(deny)) answer(false, null, strings.denied);
      }
    });
    document.body.classList.remove("is-empty");
    welcome.hidden = true;
    log.appendChild(card);
    scrollToEnd(true);
    allow.focus();
  }

  function appendNotice(text, level) {
    if (!text) return;
    document.body.classList.remove("is-empty");
    welcome.hidden = true;
    log.appendChild(element("div", `notice ${level || "error"}`, escapeHtml(text)));
    scrollToEnd();
  }

  function handleEvent(id, event) {
    switch (event.type) {
      case "text":
        appendText(turnFor(id), event.delta || "");
        return;
      case "reasoning":
        appendReasoning(turnFor(id), event.delta || "");
        return;
      case "tool_call":
        if (!event.parentId) appendTool(turnFor(id), event.call);
        return;
      case "tool_result":
        if (!event.parentId) appendToolResult(turnFor(id), event.result);
        return;
      case "status":
        if (event.category === "context") return;
        currentLabel = event.label || "";
        if (currentLabel) showThinking(turnFor(id));
        renderActivity();
        return;
      case "turn_start":
        currentLabel = strings.working;
        showThinking(turnFor(id));
        renderActivity();
        return;
      case "progress":
        applyProgress(id, event);
        return;
      case "advisor": {
        if (event.phase === "start") {
          currentLabel = `${strings.advising} \u00b7 ${event.model}`;
          showThinking(turnFor(id));
          renderActivity();
          return;
        }
        const line = advisorLine(event);
        if (line) inlineNotice(turnFor(id), line.text, line.level);
        return;
      }
      case "team_message":
        inlineNotice(turnFor(id), `${strings.teamInbox} ${event.from}`, "info");
        return;
      case "workspace_message":
        if (event.message && event.message.kind !== "agent") inlineNotice(turnFor(id), `${strings.sessionMessage} ${event.message.fromLabel}: ${event.message.text}`, "info");
        return;
      case "file_coordination":
        fileCoordination(turnFor(id), event);
        return;
      case "usage":
        if (event.record) {
          setModel(event.record.model);
          if (event.record.usage && Number.isFinite(event.record.usage.outputTokens)) outputTokens += event.record.usage.outputTokens;
        }
        renderActivity();
        return;
      case "next_steps":
        appendNextSteps(turnFor(id), event.steps);
        return;
      case "kingdom":
        handleKingdom(turnFor(id), event);
        return;
      case "turn_end":
        handleTurnEnd(event);
        return;
      case "command_output":
        appendCommandOutput(turnFor(id), event);
        return;
      case "compacting":
        currentLabel = strings.compacting;
        renderActivity();
        return;
      case "compaction_end":
        currentLabel = "";
        renderActivity();
        return;
      case "context_window":
        setContext(event.ledger);
        return;
      case "queued":
        currentLabel = `${strings.queued} ${event.position}`;
        renderActivity();
        return;
      case "permission_request":
        appendPermission(event);
        return;
      case "error":
        appendNotice(event.message, "error");
        return;
      case "done":
        finalizeTurn(turns.get(id));
        return;
      default:
        return;
    }
  }

  function autosize() {
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
    composer.classList.toggle("shell", Slash.isShell(input.value));
    document.body.classList.toggle("shell-mode", Slash.isShell(input.value));
    shellHint.hidden = !Slash.isShell(input.value);
    updateSend();
  }

  function submit() {
    const text = input.value.trim();
    if (!text) return;
    const command = Slash.parseCommand(text);
    if (command && CLIENT_COMMANDS.some((entry) => entry.name === command.name) && runClientCommand(command.name, command.args)) {
      input.value = "";
      autosize();
      return;
    }
    if (busy) return;
    vscode.postMessage({ type: "prompt", text });
    input.value = "";
    autosize();
  }

  function applyMeta() {
    placeLabel.textContent = meta.workspace || "";
    document.getElementById("place").hidden = !meta.workspace;
    setPermissions(meta.mode);
    modelName.textContent = meta.model || "talos";
  }

  window.addEventListener("message", (message) => {
    const data = message.data || {};
    switch (data.type) {
      case "turn":
        activeTurn = appendUser(data.id, data.text);
        scrollToEnd(true);
        return;
      case "event":
        handleEvent(data.id, data.event || {});
        return;
      case "events":
        for (const item of Array.isArray(data.items) ? data.items : []) handleEvent(item.id, item.event || {});
        return;
      case "busy":
        setBusy(Boolean(data.busy));
        return;
      case "environment":
        if (environmentSide) environmentSide.update(data);
        return;
      case "library":
        if (environmentSide) environmentSide.updateLibrary(data.library || null);
        return;
      case "computerUse":
        if (environmentSide) environmentSide.setComputerUse(data.value);
        return;
      case "notice":
        appendNotice(data.text, data.level);
        return;
      case "exited":
        if (environmentSide) environmentSide.setConnected(false);
        appendNotice(`${strings.exited}${data.detail ? `: ${data.detail}` : ""}`, "error");
        return;
      case "cleared":
        log.replaceChildren(welcome);
        welcome.hidden = false;
        document.body.classList.add("is-empty");
        turns.clear();
        tools.clear();
        activeTurn = null;
        hideThinking();
        currentSessionId = data.sessionId || null;
        setTitle("");
        renderPlan([]);
        context.hidden = true;
        if (data.sessionId) appendNotice(`${strings.resumed}: ${data.sessionId}`, "info");
        return;
      case "insert":
        input.value = input.value ? `${input.value}\n${data.text}` : data.text;
        autosize();
        input.focus();
        return;
      case "focus":
        input.focus();
        return;
      case "model_state":
        modelState = data.state || null;
        renderModelChip();
        renderModelMenu();
        return;
      case "permissions":
        setPermissions(data.mode);
        return;
      case "history":
        replayHistory(data);
        return;
      case "plan":
        renderPlan(data.groups);
        return;
      case "ui":
        if (data.event) handleUi(data.event);
        return;
      case "usage":
        setUsage(data.report);
        return;
      case "sessions":
        sessionList = Array.isArray(data.sessions) ? data.sessions : [];
        if (!historyMenu.hidden) {
          const list = historyMenu.querySelector(".menu-scroll");
          const search = historyMenu.querySelector(".menu-search");
          if (list) renderHistoryList(list, search ? search.value : "");
        }
        return;
      case "renamed":
        setTitle(data.name);
        return;
      case "mention":
        if (typeof data.text === "string" && data.text) insertAtCursor(data.text);
        return;
      case "commands":
        serverCommands = Array.isArray(data.commands) ? data.commands.filter((command) => command && typeof command.name === "string") : [];
        renderSlash();
        return;
      default:
        return;
    }
  });

  input.addEventListener("keydown", (event) => {
    if (handleSlashKey(event)) return;
    if (event.key === "Tab" && event.shiftKey && !event.isComposing) {
      event.preventDefault();
      cyclePermissionMode();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    } else if (event.key === "Escape") {
      if (anyMenuOpen()) closeMenus(true);
      else vscode.postMessage({ type: "abort" });
    } else if (!modelMenu.hidden && modelView === "main" && /^[1-9]$/.test(event.key) && !input.value) {
      const model = featuredModels()[Number(event.key) - 1];
      if (model) {
        event.preventDefault();
        chooseModel(model);
      }
    }
  });
  for (const entry of menus) {
    entry.button.addEventListener("click", () => {
      if (!entry.menu.hidden) closeMenus(true);
      else if (entry.menu === historyMenu) openHistory();
      else openMenu(entry);
    });
  }
  renameButton.addEventListener("click", askRename);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && anyMenuOpen() && event.target !== input) {
      event.preventDefault();
      closeMenus(true);
    } else if (!modelMenu.hidden && modelView === "main" && /^[1-9]$/.test(event.key) && event.target !== input) {
      const model = featuredModels()[Number(event.key) - 1];
      if (model) chooseModel(model);
    }
  });
  document.addEventListener("mousedown", (event) => {
    for (const entry of menus) {
      if (entry.menu.hidden) continue;
      if (entry.menu.contains(event.target) || entry.button.contains(event.target)) continue;
      entry.menu.hidden = true;
      entry.button.setAttribute("aria-expanded", "false");
    }
  });
  input.addEventListener("input", () => {
    slashIndex = 0;
    autosize();
    updateComposerMode();
  });
  input.addEventListener("blur", () => setTimeout(() => {
    if (document.activeElement !== input) hideSlash();
  }, 120));
  send.addEventListener("click", submit);
  stop.addEventListener("click", () => vscode.postMessage({ type: "abort" }));
  newChat.addEventListener("click", () => vscode.postMessage({ type: "new" }));
  for (const suggestion of document.querySelectorAll(".suggestion")) {
    suggestion.addEventListener("click", () => {
      input.value = suggestion.dataset.prompt || "";
      autosize();
      input.focus();
    });
  }
  drawLogo();
  applyMeta();
  updateSend();
  input.focus();
  vscode.postMessage({ type: "ready" });
  if (environmentSide) environmentSide.start();
})();
