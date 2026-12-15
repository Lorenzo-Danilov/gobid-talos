import { Router, readJsonBody, readBinary, sendJson, sendBinary } from "./http.js";
import type { AuthService } from "./auth.js";
import type { ConversationStore } from "./conversations.js";
import type { AssetStore } from "./assets.js";
import type { EngineBridge } from "./engine.js";
import type { BackendConfig } from "./config.js";
import { HttpError, toPublicAsset, type AssetKind } from "./types.js";
import type { AgentEvent } from "../core/types.js";
import type { IncomingMessage } from "node:http";
import { timingSafeEqual } from "node:crypto";

export interface RouteDeps {
  readonly auth: AuthService;
  readonly conversations: ConversationStore;
  readonly assets: AssetStore;
  readonly engine: EngineBridge;
  readonly config: BackendConfig;
}

function requiredField(body: Record<string, unknown>, key: string): string {
  const v = body[key];
  if (typeof v !== "string" || !v.trim()) {
    throw new HttpError(400, `campo "${key}" mancante o non valido`, "invalid_field");
  }
  return v;
}

function headerValue(req: IncomingMessage, name: string): string | undefined {
  const v = req.headers[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
}

const ASSET_KINDS: readonly AssetKind[] = ["image", "file", "snippet"];

function parseKind(raw: string | undefined, fallback: AssetKind): AssetKind {
  if (raw && (ASSET_KINDS as readonly string[]).includes(raw)) return raw as AssetKind;
  return fallback;
}

export function buildRouter(deps: RouteDeps): Router {
  const { auth, conversations, assets, engine, config } = deps;
  const r = new Router();

  r.get("/api/health", (_req, res) => {
    sendJson(res, 200, { status: "ok", model: config.model, ts: Date.now() });
  });

  r.post("/api/auth/register", async (req, res) => {
    const supplied = Buffer.from(headerValue(req, "x-talos-registration-token") ?? "");
    const expected = Buffer.from(config.registrationToken);
    if (!expected.length || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      throw new HttpError(403, "registration requires the server owner's token", "registration_disabled");
    }
    const body = await readJsonBody<Record<string, unknown>>(req);
    const result = auth.register(
      requiredField(body, "email"),
      requiredField(body, "password"),
      typeof body["displayName"] === "string" ? body["displayName"] : undefined,
    );
    sendJson(res, 201, result);
  });

  r.post("/api/auth/login", async (req, res) => {
    const body = await readJsonBody<Record<string, unknown>>(req);
    const result = auth.login(requiredField(body, "email"), requiredField(body, "password"));
    sendJson(res, 200, result);
  });

  r.get("/api/auth/me", (req, res) => {
    const user = auth.requireUser(req);
    sendJson(res, 200, { id: user.id, email: user.email, displayName: user.displayName, createdAt: user.createdAt });
  });

  r.get("/api/conversations", (req, res) => {
    const user = auth.requireUser(req);
    sendJson(res, 200, { conversations: conversations.listFor(user.id) });
  });

  r.post("/api/conversations", async (req, res) => {
    const user = auth.requireUser(req);
    const body = await readJsonBody<Record<string, unknown>>(req);
    const conv = conversations.create(user.id, {
      title: typeof body["title"] === "string" ? body["title"] : undefined,
      model: typeof body["model"] === "string" && body["model"] ? body["model"] : config.model,
    });
    sendJson(res, 201, conv);
  });

  r.get("/api/conversations/:id", (req, res, m) => {
    const user = auth.requireUser(req);
    const conv = conversations.require(m.params["id"]!, user.id);
    const messages = conversations.messages(conv.id, user.id);
    sendJson(res, 200, { conversation: conv, messages });
  });

  r.patch("/api/conversations/:id", async (req, res, m) => {
    const user = auth.requireUser(req);
    const body = await readJsonBody<Record<string, unknown>>(req);
    const conv = conversations.rename(m.params["id"]!, user.id, requiredField(body, "title"));
    sendJson(res, 200, conv);
  });

  r.delete("/api/conversations/:id", (req, res, m) => {
    const user = auth.requireUser(req);
    const id = m.params["id"]!;
    conversations.delete(id, user.id);
    engine.evict(id);
    sendJson(res, 200, { deleted: id });
  });

  r.post("/api/conversations/:id/messages", async (req, res, m) => {
    const user = auth.requireUser(req);
    const id = m.params["id"]!;
    const conv = conversations.require(id, user.id);
    const body = await readJsonBody<Record<string, unknown>>(req);
    const text = requiredField(body, "text");
    if (engine.isBusy(id)) throw new HttpError(409, "giro gia' in corso", "busy");

    const events: AgentEvent[] = await engine.promptCollect(id, conv.model, text);
    conversations.touch(id);
    const messages = conversations.messages(id, user.id);
    sendJson(res, 200, { events, messages });
  });


  r.get("/api/visions/:visionId/assets", (req, res, m) => {
    const user = auth.requireUser(req);
    const visionId = m.params["visionId"]!;
    const list = assets.listFor(visionId, user.id).map(toPublicAsset);
    sendJson(res, 200, { assets: list });
  });

  r.post("/api/visions/:visionId/assets", async (req, res, m) => {
    const user = auth.requireUser(req);
    const visionId = m.params["visionId"]!;
    const contentType = (headerValue(req, "content-type") ?? "").split(";")[0]!.trim();

    if (contentType === "application/json") {
      const body = await readJsonBody<Record<string, unknown>>(req);
      const kind = parseKind(typeof body["kind"] === "string" ? body["kind"] : undefined, "snippet");
      const asset = assets.create(visionId, user.id, {
        kind,
        name: requiredField(body, "name"),
        ...(typeof body["snippet"] === "string" ? { snippet: body["snippet"] } : {}),
        ...(typeof body["mime"] === "string" ? { mime: body["mime"] } : {}),
        ...(typeof body["description"] === "string" ? { description: body["description"] } : {}),
      });
      sendJson(res, 201, toPublicAsset(asset));
      return;
    }

    const kind = parseKind(headerValue(req, "x-asset-kind"), "file");
    if (kind === "snippet") {
      throw new HttpError(400, "uno snippet va caricato come application/json", "invalid_field");
    }
    const name = headerValue(req, "x-asset-name");
    if (!name) throw new HttpError(400, 'header "X-Asset-Name" mancante', "invalid_field");
    const data = await readBinary(req);
    const asset = assets.create(visionId, user.id, {
      kind,
      name,
      data,
      ...(contentType ? { mime: contentType } : {}),
      ...(headerValue(req, "x-asset-description") ? { description: headerValue(req, "x-asset-description")! } : {}),
    });
    sendJson(res, 201, toPublicAsset(asset));
  });

  r.get("/api/assets/:id", (req, res, m) => {
    const user = auth.requireUser(req);
    const asset = assets.require(m.params["id"]!, user.id);
    sendJson(res, 200, toPublicAsset(asset));
  });

  r.get("/api/assets/:id/blob", (req, res, m) => {
    const user = auth.requireUser(req);
    const asset = assets.require(m.params["id"]!, user.id);
    const data = assets.readBlob(asset.id, user.id);
    sendBinary(res, 200, data, asset.mime, asset.name);
  });

  r.delete("/api/assets/:id", (req, res, m) => {
    const user = auth.requireUser(req);
    const id = m.params["id"]!;
    assets.delete(id, user.id);
    sendJson(res, 200, { deleted: id });
  });

  return r;
}
