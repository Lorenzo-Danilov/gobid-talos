"use strict";

const { spawn } = require("node:child_process");

class TalosRpcClient {
  constructor(options) {
    this.command = options.command;
    this.args = options.args || [];
    this.cwd = options.cwd;
    this.env = options.env || process.env;
    this.spawnProcess = options.spawn || spawn;
    this.child = null;
    this.buffer = "";
    this.counter = 0;
    this.listeners = new Set();
    this.exitListeners = new Set();
    this.stderrTail = "";
  }

  get running() {
    return this.child !== null;
  }

  start() {
    if (this.child) return;
    const child = this.spawnProcess(this.command, this.args, {
      cwd: this.cwd,
      env: this.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child = child;
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => this.consume(chunk));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-4000);
    });
    const finish = (code, reason) => {
      if (this.child !== child) return;
      this.child = null;
      this.flush();
      for (const listener of this.exitListeners) listener({ code, reason, stderr: this.stderrTail.trim() });
    };
    child.on("error", (error) => finish(null, error.message));
    child.on("exit", (code, signal) => finish(code, signal || undefined));
  }

  stop() {
    const child = this.child;
    if (!child) return;
    this.child = null;
    try {
      child.stdin.end();
    } catch {}
    child.kill();
  }

  onEvent(listener) {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  onExit(listener) {
    this.exitListeners.add(listener);
    return { dispose: () => this.exitListeners.delete(listener) };
  }

  request(type, payload) {
    if (!this.child) this.start();
    this.counter += 1;
    const id = `${type}-${this.counter}`;
    this.child.stdin.write(JSON.stringify({ ...(payload || {}), id, type }) + "\n");
    return id;
  }

  consume(chunk) {
    this.buffer += chunk;
    let newline = this.buffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      this.dispatch(line);
      newline = this.buffer.indexOf("\n");
    }
  }

  flush() {
    if (this.buffer.trim()) this.dispatch(this.buffer);
    this.buffer = "";
  }

  dispatch(line) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) return;
    let message;
    try {
      message = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!message || typeof message !== "object" || !message.event) return;
    for (const listener of this.listeners) listener(message.id ?? null, message.event);
  }
}

function collectRequest(client, type, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const events = [];
    let id = null;
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`timeout ${type}`));
    }, timeoutMs);
    const eventSub = client.onEvent((eventId, event) => {
      if (eventId !== id) return;
      if (event.type === "error") {
        cleanup();
        reject(new Error(event.message || type));
        return;
      }
      if (event.type === "done") {
        cleanup();
        resolve(events);
        return;
      }
      events.push(event);
    });
    const exitSub = client.onExit((exit) => {
      cleanup();
      reject(new Error(exit.stderr || exit.reason || `talos exit ${exit.code}`));
    });
    function cleanup() {
      clearTimeout(timer);
      eventSub.dispose();
      exitSub.dispose();
    }
    id = client.request(type, payload);
  });
}

module.exports = { TalosRpcClient, collectRequest };
