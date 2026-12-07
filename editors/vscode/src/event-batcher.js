"use strict";

const MERGEABLE = new Set(["text", "reasoning"]);
const FRAME_MS = 16;

class EventBatcher {
  constructor(post, delayMs = FRAME_MS) {
    this.post = post;
    this.delayMs = delayMs;
    this.items = [];
    this.timer = null;
  }

  push(id, event) {
    const last = this.items[this.items.length - 1];
    if (last && last.id === id && MERGEABLE.has(event.type) && last.event.type === event.type && typeof event.delta === "string") {
      last.event = { ...last.event, delta: `${last.event.delta || ""}${event.delta}` };
    } else {
      this.items.push({ id, event });
    }
    if (!this.timer) this.timer = setTimeout(() => this.flush(), this.delayMs);
  }

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const items = this.items;
    this.items = [];
    if (items.length === 1) this.post({ type: "event", id: items[0].id, event: items[0].event });
    else if (items.length > 1) this.post({ type: "events", items });
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.items = [];
  }
}

module.exports = { EventBatcher, FRAME_MS };
