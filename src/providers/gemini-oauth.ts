import { retryAfter } from "./retry-after.js";
import { liveOAuthCredentials } from "./live-oauth-credentials.js";
import {GeminiContentCollector,nativeGeminiReplay} from "./gemini-native-content.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {explicitModelBlocks,messagesWithModelBlocks} from '../core/model-text-blocks.js';
import {forkRequestParts} from '../core/model-fork-context.js';
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { messaggioErroreTurno } from "../core/image-limits.js";
import { imageMimeOf } from "../core/image-mime.js";
import type { CompletionRequest, Message, ModelTurn, Provider, ToolCallPart, Usage } from "../core/types.js";

const CLIENT_ID = "681255809395-oo8ft2oprdrnp9e3aqf6av3hmdib135j.apps.googleusercontent.com";
const CLIENT_SECRET = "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";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ENDPOINT = "https://cloudcode-pa.googleapis.com/v1internal";
export const GEMINI_SKIP_SIGNATURE = "skip_thought_signature_validator";

export const GEMINI_OAUTH_MODELS = [
  "gemini-3.1-pro-preview",
  "gemini-3-pro-preview",
  "gemini-3.8-flash",
  "gemini-3.5-flash",
  "gemini-3-flash-preview",
  "gemini-2.5-pro",
  "gemini-2.5-flash",
] as const;

export interface GeminiCreds {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

function credsFile(env: NodeJS.ProcessEnv): string {
  return join(env["GEMINI_CLI_HOME"] || homedir(), ".gemini", "oauth_creds.json");
}

function readCreds(env: NodeJS.ProcessEnv): Record<string, unknown> | null {
  try {
    const path = credsFile(env);
    if (!existsSync(path)) return null;
    const json = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return json && typeof json === "object" ? json as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export function readGeminiCreds(env: NodeJS.ProcessEnv): GeminiCreds | null {
  const json = readCreds(env);
  const accessToken = String(json?.["access_token"] ?? "");
  const refreshToken = String(json?.["refresh_token"] ?? "");
  if (!accessToken && !refreshToken) return null;
  return { accessToken, refreshToken, expiresAt: Number(json?.["expiry_date"] ?? 0) };
}

function writeGeminiCreds(env: NodeJS.ProcessEnv, creds: GeminiCreds): void {
  try {
    const json = readCreds(env) ?? {};
    json["access_token"] = creds.accessToken;
    json["expiry_date"] = creds.expiresAt;
    if (creds.refreshToken) json["refresh_token"] = creds.refreshToken;
    writeFileSync(credsFile(env), JSON.stringify(json, null, 2), { encoding: "utf8", mode: 0o600 });
  } catch {
  }
}

type GeminiPart = Record<string, unknown>;
interface GeminiContent { role: "user" | "model"; parts: GeminiPart[] }

export function toGeminiContents(messages: readonly Message[],model?:string): GeminiContent[] {
  const names = new Map<string, string>();
  const out: GeminiContent[] = [];
  const nativeRows=new WeakSet<GeminiContent>();
  const push = (role: GeminiContent["role"], parts: GeminiPart[]): void => {
    if (!parts.length) return;
    const last = out[out.length - 1];
    if (last && last.role === role && !nativeRows.has(last)) last.parts.push(...parts);
    else out.push({ role, parts });
  };
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "assistant") {
      for(const part of m.content)if(part.type==='tool_call')names.set(part.id,part.name);
      const native=nativeGeminiReplay(m,model);if(native){const row:GeminiContent={role:'model',parts:[...native]};nativeRows.add(row);out.push(row);continue;}
      const parts: GeminiPart[] = [];
      let first = true;
      for (const p of m.content) {
        if (p.type === "text" && p.text) parts.push({ text: p.text });
        if (p.type === "tool_call") {
          names.set(p.id, p.name);
          const signature = (m.nativeContent ? undefined : p.thoughtSignature) ?? (first ? GEMINI_SKIP_SIGNATURE : undefined);
          parts.push({ functionCall: { name: p.name, args: p.input ?? {} }, ...(signature ? { thoughtSignature: signature } : {}) });
          first = false;
        }
      }
      push("model", parts);
      continue;
    }
    const parts: GeminiPart[] = [];
    const media: GeminiPart[] = [];
    for (const p of m.content) {
      if (p.type === "text" && p.text) parts.push({ text: p.text });
      if (p.type === "attachment") parts.push({inlineData:{mimeType:p.mime,data:p.data}});
      if (p.type === "image") parts.push({ inlineData: { mimeType: imageMimeOf(p.data, p.mime), data: p.data } });
      if (p.type === "tool_result") {
        parts.push({ functionResponse: { name: names.get(p.callId) ?? "tool", response: p.isError ? { error: p.output } : { output: p.output } } });
        for (const image of p.media ?? []) media.push({ inlineData: { mimeType: imageMimeOf(image.data, image.mime), data: image.data } });
      }
    }
    push("user", [...parts, ...media]);
  }
  return out;
}

export function geminiRequestBody(req: CompletionRequest, project: string): Record<string, unknown> {
  const fork=forkRequestParts(req),source=fork?.prefix??req,blocks=explicitModelBlocks(source);
  const system = [req.system, req.turnContext ? `[TALOS_LIVE_TURN_CONTEXT]\n${req.turnContext}\n[/TALOS_LIVE_TURN_CONTEXT]` : ""]
    .filter(Boolean).join("\n\n");
  return {
    model: req.model,
    project,
    user_prompt_id: randomUUID(),
    request: {
      contents: toGeminiContents(fork?[...messagesWithModelBlocks(source,blocks),...fork.suffix.messages]:messagesWithModelBlocks(req,blocks),req.model),
      ...(system ? { systemInstruction: { role: "user", parts: blocks?[
        ...blocks.system.map(block=>({text:block.text})),
        ...(req.turnContext?[{text:`[TALOS_LIVE_TURN_CONTEXT]\n${req.turnContext}\n[/TALOS_LIVE_TURN_CONTEXT]`}]:[]),
      ]:[{ text: system }] } } : {}),
      ...(req.tools.length ? { tools: [{ functionDeclarations: req.tools.map((tool) => ({
        name: tool.name, description: tool.description,
        parametersJsonSchema: tool.inputSchema ?? tool.schema ?? { type: "object", properties: {} },
      })) }] } : req.webSearch ? { tools: [{ googleSearch: {} }] } : {}),
      ...(req.toolChoice==='none'?{toolConfig:{functionCallingConfig:{mode:'NONE'}}}:{}),
      generationConfig: {
        ...(req.maxTokens > 0 ? { maxOutputTokens: req.maxTokens } : {}),
        thinkingConfig: { includeThoughts: true },
      },
      ...(req.sessionId ? { session_id: req.sessionId } : {}),
    },
  };
}

export async function parseGeminiStream(body: ReadableStream<Uint8Array>, req: CompletionRequest): Promise<ModelTurn> {
  const nativeCollector=new GeminiContentCollector();
  let streamError=false;
  const decoder = new TextDecoder();
  req.onTransport?.({ phase: "connected" });
  const reader = body.getReader();
  let buffer = "";
  let text = "";
  let finish = "";
  let usage: Usage | undefined;
  let grounding: Record<string, unknown> | undefined;
  const calls: ToolCallPart[] = [];
  const handle = (line: string): void => {
    if (streamError||!line.startsWith("data:")) return;
    let chunk: Record<string, any>;
    const data=line.slice(5).trim();if(!data||data==="[DONE]")return;
    try { chunk = JSON.parse(data); } catch { streamError=true;return; }
    const response = chunk["response"] ?? chunk;
    if(response?.error||chunk?.error){streamError=true;return;}
    const candidate = response?.candidates?.[0];
    if(candidate?.content?.parts!==undefined&&!Array.isArray(candidate.content.parts)){streamError=true;return;}
    if(finish&&candidate?.content?.parts?.length){streamError=true;return;}
    for (const part of candidate?.content?.parts ?? []) {
      if(!part||typeof part!=="object"||Array.isArray(part)){streamError=true;return;}
      nativeCollector.push(part);
      if (typeof part.text === "string" && part.text) {
        if (part.thought) req.onReasoning?.(part.text);
        else { text += part.text; req.onDelta?.(part.text); }
      }
      if (part.functionCall?.name) {
        calls.push({
          type: "tool_call", id: String(part.functionCall.id || `gemini-${randomUUID()}`), name: String(part.functionCall.name),
          input: (part.functionCall.args ?? {}) as Record<string, unknown>,
          ...(typeof part.thoughtSignature === "string" && part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {}),
        });
      }
    }
    if (candidate?.groundingMetadata && typeof candidate.groundingMetadata === "object" && !Array.isArray(candidate.groundingMetadata)) grounding = structuredClone(candidate.groundingMetadata);
    if (candidate?.finishReason) finish = String(candidate.finishReason);
    const meta = response?.usageMetadata;
    if (meta) {
      const cached = Number(meta.cachedContentTokenCount ?? 0);
      usage = {
        inputTokens: Math.max(0, Number(meta.promptTokenCount ?? 0) - cached),
        outputTokens: Number(meta.candidatesTokenCount ?? 0) + Number(meta.thoughtsTokenCount ?? 0),
        ...(cached ? { cacheReadTokens: cached } : {}),
      };
    }
  };
  try {
  for (;;) {
    req.signal.throwIfAborted();
    const { done, value } = await reader.read();
    if (done) break;
    if (value.byteLength) req.onTransport?.({ phase: "data", bytes: value.byteLength });
    buffer += decoder.decode(value, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      handle(buffer.slice(0, newline).replace(/\r$/, ""));
      buffer = buffer.slice(newline + 1);
    }
  }
  buffer += decoder.decode();
  if (buffer) handle(buffer.trim());
  }catch{if(req.signal.aborted)req.signal.throwIfAborted();streamError=true;}finally{reader.releaseLock();}
  req.signal.throwIfAborted();
  if(streamError||!['STOP','MAX_TOKENS'].includes(finish))return {text:'Stream Gemini incompleto o non valido; nessuna chiamata tool eseguita.',toolCalls:[],stopReason:'error',...(usage?{usage}:{})};
  const stopReason: ModelTurn["stopReason"] = finish === "MAX_TOKENS" ? "max_tokens" : calls.length ? "tool_use" : "end";
  const normalized:import("../core/types.js").ContentPart[]=[...(text?[{type:'text' as const,text}]:[]),...calls];
  const nativeContent=finish==='STOP'?nativeCollector.finish(req.model,normalized):undefined;
  return { ...(nativeContent?{nativeContent}:{}),text, toolCalls: calls, stopReason, ...(usage ? { usage } : {}), ...(grounding ? { webSearchRaw: { format: "gemini" as const, grounding } } : {}) };
}

export class GeminiOAuthProvider implements Provider {
  readonly id = "gemini-cli";
  readonly label = "Gemini (account Google)";
  readonly models: readonly string[] = GEMINI_OAUTH_MODELS;
  private project: string | null = null;

  private readonly liveCredentials: ReturnType<typeof liveOAuthCredentials>;

  constructor(
    private creds: GeminiCreds,
    private readonly env: NodeJS.ProcessEnv,
    private readonly now: () => number = () => Date.now(),
  ) { this.liveCredentials = liveOAuthCredentials(() => readGeminiCreds(this.env)); }

  private async token(signal: AbortSignal): Promise<string | null> {
    const external = this.liveCredentials.changed();
    if (external !== undefined) { this.creds = external ?? { accessToken: "", refreshToken: "", expiresAt: 0 }; this.project = null; }
    if (!this.creds.accessToken && !this.creds.refreshToken) return null;
    if (this.creds.accessToken && (!this.creds.expiresAt || this.creds.expiresAt - 60_000 > this.now())) return this.creds.accessToken;
    if (!this.creds.refreshToken) return this.creds.accessToken || null;
    try {
      const res = await fetch(TOKEN_URL, {
        method: "POST", signal,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: this.creds.refreshToken,
          client_id: CLIENT_ID, client_secret: CLIENT_SECRET }).toString(),
      });
      if (!res.ok) return null;
      const j = (await res.json()) as Record<string, unknown>;
      const signedInMeanwhile = this.liveCredentials.changed();
      if (signedInMeanwhile !== undefined) {
        this.creds = signedInMeanwhile ?? { accessToken: "", refreshToken: "", expiresAt: 0 };
        return this.creds.accessToken || null;
      }
      this.creds = {
        accessToken: String(j["access_token"] ?? ""),
        refreshToken: String(j["refresh_token"] ?? this.creds.refreshToken),
        expiresAt: this.now() + Number(j["expires_in"] ?? 0) * 1000,
      };
      writeGeminiCreds(this.env, this.creds);
      this.liveCredentials.acknowledge();
      return this.creds.accessToken || null;
    } catch {
      return null;
    }
  }

  private async resolveProject(token: string, signal: AbortSignal): Promise<string | null> {
    const configured = String(this.env["GOOGLE_CLOUD_PROJECT"] || this.env["GOOGLE_CLOUD_PROJECT_ID"] || "").trim();
    if (this.project) return this.project;
    const metadata = { ideType: "IDE_UNSPECIFIED", platform: "PLATFORM_UNSPECIFIED", pluginType: "GEMINI",
      ...(configured ? { duetProject: configured } : {}) };
    const res = await fetch(`${ENDPOINT}:loadCodeAssist`, {
      method: "POST", signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...(configured ? { cloudaicompanionProject: configured } : {}), metadata }),
    });
    if (!res.ok) return configured || null;
    const j = (await res.json()) as Record<string, unknown>;
    const project = String(j["cloudaicompanionProject"] ?? "") || configured;
    this.project = project || null;
    return this.project;
  }

  async complete(req: CompletionRequest): Promise<ModelTurn> {
    const token = await this.token(req.signal);
    if (!token) {
      return { text: "Accesso Gemini non valido o scaduto. Apri `gemini` e accedi con il tuo account Google.", toolCalls: [], stopReason: "error" };
    }
    const project = await this.resolveProject(token, req.signal).catch(() => null);
    if (!project) {
      return { text: "Gemini non ha un progetto attivo per questo account. Apri `gemini` una volta per completare l'attivazione, oppure imposta GOOGLE_CLOUD_PROJECT.", toolCalls: [], stopReason: "error" };
    }
    const res = await fetch(`${ENDPOINT}:streamGenerateContent?alt=sse`, {
      method: "POST", signal: req.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(geminiRequestBody(req, project)),
    });
    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => res.statusText);
      return { text: messaggioErroreTurno("Gemini OAuth", res.status, detail), toolCalls: [], stopReason: "error", ...retryAfter(res.headers) };
    }
    return parseGeminiStream(res.body, req);
  }
}
