"use strict";

const { EventBatcher, FRAME_MS } = require("./event-batcher");

const TURN_END = new Set(["done", "error"]);
const PERMISSION_MODES = new Set(["normal", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"]);
const LEGACY_PERMISSION_MODES = { interactive: "normal", bypass: "bypassPermissions", allow: "bypassPermissions" };

function permissionModeFor(setting) {
  if (PERMISSION_MODES.has(setting)) return setting;
  return LEGACY_PERMISSION_MODES[setting] || "normal";
}

function computerUseFor(setting) {
  return setting === "always" ? "always" : "ask";
}

class ChatSession {
  constructor(options) {
    this.createClient = options.createClient;
    this.batcher = new EventBatcher(options.post, Number.isFinite(options.batchDelayMs) ? options.batchDelayMs : FRAME_MS);
    this.post = (message) => {
      this.batcher.flush();
      options.post(message);
    };
    this.permissionMode = permissionModeFor(options.permissionMode);
    this.computerUse = computerUseFor(options.computerUse);
    this.scratchpad = null;
    this.libraryPaths = new Set();
    this.sessionId = options.sessionId || null;
    this.client = null;
    this.turns = new Set();
    this.subscriptions = [];
    this.restarted = false;
    this.modelChoice = {};
  }

  get busy() {
    return this.turns.size > 0;
  }

  ensureClient() {
    if (this.client && this.client.running) return this.client;
    this.disposeClient();
    const client = this.createClient(this.restarted ? null : this.sessionId, this.restarted);
    this.client = client;
    this.subscriptions = [
      client.onEvent((id, event) => this.handleEvent(id, event)),
      client.onExit((exit) => this.handleExit(client, exit)),
    ];
    client.start();
    client.request("configure", { permMode: this.permissionMode, computerUse: this.computerUse });
    if (Object.keys(this.modelChoice).length) client.request("model", this.modelChoice);
    else client.request("model", {});
    client.request("model", { refresh: true });
    client.request("commands", {});
    if (this.sessionId || this.restarted) client.request("history", {});
    client.request("plan", {});
    client.request("usage", {});
    return client;
  }

  connect() {
    this.ensureClient();
  }

  handleMessage(message) {
    if (!message || typeof message !== "object") return;
    switch (message.type) {
      case "prompt": {
        const text = typeof message.text === "string" ? message.text.trim() : "";
        if (!text) return;
        const id = this.ensureClient().request("prompt", { text });
        this.turns.add(id);
        this.post({ type: "turn", id, text });
        this.postBusy();
        return;
      }
      case "abort":
        if (this.client && this.busy) this.client.request("abort", {});
        return;
      case "permission":
        if (this.client && typeof message.requestId === "string") {
          const mode = message.allow === true && PERMISSION_MODES.has(message.mode) ? { mode: message.mode } : {};
          this.client.request("permission", { requestId: message.requestId, allow: message.allow === true, ...mode });
        }
        return;
      case "model": {
        const change = {};
        if (typeof message.model === "string" && message.model) change.model = message.model;
        if (typeof message.effort === "string") change.effort = message.effort;
        if (!Object.keys(change).length) return;
        if (change.model) delete this.modelChoice.effort;
        this.modelChoice = { ...this.modelChoice, ...change };
        const client = this.client && this.client.running ? this.client : null;
        if (client) client.request("model", change);
        else this.ensureClient();
        return;
      }
      case "permissions":
        if (!PERMISSION_MODES.has(message.mode)) return;
        this.permissionMode = message.mode;
        if (this.client && this.client.running) this.client.request("configure", { permMode: message.mode });
        this.postPermissions();
        return;
      case "computerUse":
        if (message.value !== "always" && message.value !== "ask") return;
        this.computerUse = message.value;
        if (this.client && this.client.running) this.client.request("configure", { computerUse: message.value });
        this.postComputerUse();
        return;
      case "library":
        this.ensureClient().request("library", {});
        return;
      case "new":
        this.reset(null);
        return;
      case "sessions":
        this.ensureClient().request("sessions", {});
        return;
      case "resume":
        if (typeof message.sessionId !== "string" || !message.sessionId) return;
        this.reset(message.sessionId);
        this.ensureClient();
        return;
      case "ui_pane_event":
        if (this.client && this.client.running && typeof message.paneId === "string" && ["press", "input", "select", "close"].includes(message.kind)) {
          this.client.request("ui_pane_event", { paneId: message.paneId, kind: message.kind, key: typeof message.key === "string" ? message.key : "", value: message.value });
        }
        return;
      case "ui_response":
        if (this.client && this.client.running && typeof message.requestId === "string") {
          this.client.request("ui_response", { requestId: message.requestId, value: message.value === undefined ? null : message.value });
        }
        return;
      case "rename": {
        const name = typeof message.name === "string" ? message.name.trim() : "";
        if (name) this.ensureClient().request("rename", { name });
        return;
      }
      default:
        return;
    }
  }

  handleEvent(id, event) {
    if (event && event.type === "library") {
      const items = Array.isArray(event.items) ? event.items : [];
      this.scratchpad = typeof event.scratchpad === "string" ? event.scratchpad : null;
      this.libraryPaths = new Set(items.flatMap((item) => (typeof item.path === "string" ? [item.path] : [])));
      this.post({ type: "library", library: { scratchpad: this.scratchpad, items, omitted: Number(event.omitted) || 0 } });
      return;
    }
    if (event && typeof event.type === "string" && event.type.startsWith("ui_") && event.type !== "ui_answered") {
      this.post({ type: "ui", event });
      return;
    }
    if (event && event.type === "plan") {
      this.post({ type: "plan", groups: Array.isArray(event.groups) ? event.groups : [] });
      return;
    }
    if (event && event.type === "perm_mode") {
      if (PERMISSION_MODES.has(event.mode)) this.permissionMode = event.mode;
      this.postPermissions();
      return;
    }
    if (event && event.type === "usage_report") {
      this.post({ type: "usage", report: event });
      return;
    }
    if (id && this.turns.has(id)) {
      this.batcher.push(id, event);
      if (TURN_END.has(event.type)) {
        this.batcher.flush();
        this.turns.delete(id);
        this.postBusy();
      }
      return;
    }
    if (event.type === "permission_request") {
      this.post({ type: "event", id, event });
      return;
    }
    if (event.type === "model_state") {
      this.post({ type: "model_state", state: event.state });
      return;
    }
    if (event.type === "history") {
      this.post({ type: "history", sessionId: event.sessionId, name: event.name || null, entries: Array.isArray(event.entries) ? event.entries : [], truncated: event.truncated === true });
      return;
    }
    if (event.type === "sessions") {
      this.post({ type: "sessions", sessions: Array.isArray(event.sessions) ? event.sessions : [] });
      return;
    }
    if (event.type === "renamed") {
      this.post({ type: "renamed", name: event.name });
      return;
    }
    if (event.type === "commands") {
      this.post({ type: "commands", commands: Array.isArray(event.commands) ? event.commands : [] });
      return;
    }
    if (event.type === "configured") {
      if (PERMISSION_MODES.has(event.permMode)) this.permissionMode = event.permMode;
      if (event.computerUse === "always" || event.computerUse === "ask") this.computerUse = event.computerUse;
      this.postPermissions();
      this.postComputerUse();
      return;
    }
    if (event.type === "error" && !(id && id.startsWith("permission-"))) {
      this.post({ type: "notice", level: "error", text: event.message || "" });
    }
  }

  handleExit(client, exit) {
    if (client !== this.client) return;
    this.client = null;
    for (const id of this.turns) this.post({ type: "event", id, event: { type: "error", message: exit.stderr || exit.reason || `exit ${exit.code}` } });
    this.turns.clear();
    this.restarted = true;
    this.post({ type: "exited", code: exit.code, detail: exit.stderr || exit.reason || "" });
    this.postBusy();
  }

  reset(sessionId) {
    this.disposeClient();
    this.turns.clear();
    this.sessionId = sessionId;
    this.restarted = false;
    this.post({ type: "cleared", sessionId });
    this.postBusy();
  }

  postBusy() {
    this.post({ type: "busy", busy: this.busy });
  }

  postPermissions() {
    this.post({ type: "permissions", mode: this.permissionMode });
  }

  postComputerUse() {
    this.post({ type: "computerUse", value: this.computerUse });
  }

  ownsLibraryPath(path) {
    return typeof path === "string" && this.libraryPaths.has(path);
  }

  disposeClient() {
    for (const subscription of this.subscriptions) subscription.dispose();
    this.subscriptions = [];
    if (this.client) this.client.stop();
    this.client = null;
  }

  dispose() {
    this.batcher.dispose();
    this.disposeClient();
    this.turns.clear();
  }
}

module.exports = { ChatSession, permissionModeFor, computerUseFor };
