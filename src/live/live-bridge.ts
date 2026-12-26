import type { LiveRequest } from "./live-protocol.js";

const PREFIX = "live:";
const METHODS: readonly string[] = ["side", "panel", "commands", "keys", "models", "memories", "saved", "view", "new_chat", "resume", "close", "limit"];
const CLOSING_KEY = /^(?:enter|alt\+enter|escape|click@.*)$/i;

function bridgeParams(json: string): Readonly<Record<string, unknown>> {
  let value: unknown;
  try { value = JSON.parse(json); } catch { throw new Error("live bridge: parameters are not valid JSON"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("live bridge: parameters must be a JSON object");
  return value as Record<string, unknown>;
}

function requirePanelKeys(keys: unknown, panelOpen: boolean): void {
  if (!panelOpen) throw new Error("live bridge: keys only reach an open panel");
  if (Array.isArray(keys) && keys.slice(0, -1).some(key => typeof key === "string" && CLOSING_KEY.test(key))) {
    throw new Error("live bridge: a key that can close the panel must be the last one");
  }
}

export function liveBridgeRequest(id: LiveRequest["id"], line: string, tab: string, panelOpen: boolean): LiveRequest | undefined {
  if (!line.startsWith(PREFIX)) return undefined;
  const body = line.slice(PREFIX.length);
  const method = /^[^\s{]*/.exec(body)![0];
  if (!METHODS.includes(method)) throw new Error(`live bridge: method not allowed: ${method || "(none)"} (allowed: ${METHODS.join(", ")})`);
  const json = body.slice(method.length).trim();
  const params = json ? bridgeParams(json) : {};
  if (method === "keys") requirePanelKeys(params["keys"], panelOpen);
  return { id, method, params: params["tab"] === undefined ? { ...params, tab } : params };
}
