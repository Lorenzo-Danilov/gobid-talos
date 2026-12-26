import { sha256Hex } from "../core/sha256.js";
import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { homeDirFromEnv } from "../core/env-paths.js";

export interface AwsCredentials { readonly accessKeyId: string; readonly secretAccessKey: string; readonly sessionToken?: string; readonly expiresAt?: number }
export interface SignableRequest { readonly method: string; readonly url: string; readonly headers: Readonly<Record<string, string>>; readonly body: string; readonly region: string; readonly service: string }
export type RunCommand = (command: string, args: readonly string[], env: NodeJS.ProcessEnv) => Promise<string>;

const REFRESH_MARGIN_MS = 60_000;
const COMMAND_TIMEOUT_MS = 30_000;

export const runCommand: RunCommand = async (command, args, env) =>
  (await promisify(execFile)(command, [...args], { env, timeout: COMMAND_TIMEOUT_MS, windowsHide: true, maxBuffer: 1024 * 1024 })).stdout;

const sha256 = (text: string): string => sha256Hex(text);
const hmac = (key: string | Buffer, text: string): Buffer => createHmac("sha256", key).update(text).digest();
const encode = (text: string): string => encodeURIComponent(text).replace(/[!'()*]/g, char => "%" + char.charCodeAt(0).toString(16).toUpperCase());

export function signAwsRequest(request: SignableRequest, credentials: AwsCredentials, now = new Date()): Record<string, string> {
  const url = new URL(request.url), stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, ""), day = stamp.slice(0, 8);
  const headers: Record<string, string> = { ...Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name.toLowerCase(), value.trim()])),
    host: url.host, "x-amz-date": stamp, ...(credentials.sessionToken ? { "x-amz-security-token": credentials.sessionToken } : {}) };
  const names = Object.keys(headers).sort(), signed = names.join(";");
  const query = [...url.searchParams].map(([name, value]) => `${encode(name)}=${encode(value)}`).sort().join("&");
  const canonical = [request.method, url.pathname.split("/").map(encode).join("/"), query, ...names.map(name => `${name}:${headers[name]}`), "", signed, sha256(request.body)].join("\n");
  const scope = `${day}/${request.region}/${request.service}/aws4_request`;
  const key = [request.region, request.service, "aws4_request"].reduce(hmac, hmac("AWS4" + credentials.secretAccessKey, day));
  const signature = hmac(key, ["AWS4-HMAC-SHA256", stamp, scope, sha256(canonical)].join("\n")).toString("hex");
  const { host: _host, ...sent } = headers;
  return { ...sent, authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}` };
}

function profileValues(file: string, profile: string): Readonly<Record<string, string>> {
  let text: string;
  try { text = readFileSync(file, "utf8"); } catch { return {}; }
  const values: Record<string, string> = {};
  let current = "";
  for (const line of text.split(/\r?\n/)) {
    const section = /^\s*\[\s*(?:profile\s+)?(.+?)\s*\]/.exec(line), pair = /^\s*([\w-]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (section) current = section[1]!;
    else if (pair && current === profile) values[pair[1]!] = pair[2]!;
  }
  return values;
}

const profileOf = (env: NodeJS.ProcessEnv): string => env["AWS_PROFILE"] || "default";
const awsFile = (env: NodeJS.ProcessEnv, variable: string, name: string): string => env[variable] || join(homeDirFromEnv(env), ".aws", name);

export function awsRegion(env: NodeJS.ProcessEnv): string {
  return env["AWS_REGION"] || env["AWS_DEFAULT_REGION"] || profileValues(awsFile(env, "AWS_CONFIG_FILE", "config"), profileOf(env))["region"] || "us-east-1";
}

export class AwsCredentialSource {
  private cached: AwsCredentials | undefined;
  constructor(private readonly env: NodeJS.ProcessEnv, private readonly run: RunCommand = runCommand) {}

  async get(fresh = false): Promise<AwsCredentials> {
    if (!fresh && this.cached && (this.cached.expiresAt === undefined || this.cached.expiresAt - REFRESH_MARGIN_MS > Date.now())) return this.cached;
    this.cached = this.fromEnvironment() ?? this.fromProfile() ?? await this.fromCli();
    return this.cached;
  }

  private fromEnvironment(): AwsCredentials | undefined {
    const accessKeyId = this.env["AWS_ACCESS_KEY_ID"], secretAccessKey = this.env["AWS_SECRET_ACCESS_KEY"], sessionToken = this.env["AWS_SESSION_TOKEN"];
    return accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) } : undefined;
  }

  private fromProfile(): AwsCredentials | undefined {
    const values = profileValues(awsFile(this.env, "AWS_SHARED_CREDENTIALS_FILE", "credentials"), profileOf(this.env));
    const accessKeyId = values["aws_access_key_id"], secretAccessKey = values["aws_secret_access_key"], sessionToken = values["aws_session_token"];
    return accessKeyId && secretAccessKey && !sessionToken ? { accessKeyId, secretAccessKey } : undefined;
  }

  private async fromCli(): Promise<AwsCredentials> {
    const profile = this.env["AWS_PROFILE"];
    try {
      const raw = JSON.parse(await this.run("aws", ["configure", "export-credentials", "--format", "process", ...(profile ? ["--profile", profile] : [])], this.env)) as Record<string, string | undefined>;
      const expiresAt = Date.parse(raw["Expiration"] ?? "");
      if (!raw["AccessKeyId"] || !raw["SecretAccessKey"]) throw new Error("incomplete");
      return { accessKeyId: raw["AccessKeyId"], secretAccessKey: raw["SecretAccessKey"], ...(raw["SessionToken"] ? { sessionToken: raw["SessionToken"] } : {}), ...(Number.isFinite(expiresAt) ? { expiresAt } : {}) };
    } catch {
      throw new Error(`Accesso ad AWS non trovato o scaduto: esegui "aws sso login${profile ? ` --profile ${profile}` : ""}", oppure imposta AWS_BEARER_TOKEN_BEDROCK`);
    }
  }
}
