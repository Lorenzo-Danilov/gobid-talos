import { scryptSync, randomBytes, timingSafeEqual, createHmac, randomUUID } from "node:crypto";
import type { AuthTokenPayload } from "./types.js";

const SCRYPT_KEYLEN = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(password, salt, expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
}


function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function sign(data: string, secret: string): string {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

export function signToken(
  payload: Omit<AuthTokenPayload, "iat" | "exp">,
  secret: string,
  ttlSeconds: number,
): { token: string; expiresAt: number } {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + ttlSeconds;
  const full: AuthTokenPayload = { ...payload, iat, exp };
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64url(JSON.stringify(full));
  const signature = sign(`${header}.${body}`, secret);
  return { token: `${header}.${body}.${signature}`, expiresAt: exp * 1000 };
}

export function verifyToken(token: string, secret: string): AuthTokenPayload | null {
  if (token.length > 8192 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, body, signature] = parts as [string, string, string];
  const expected = sign(`${header}.${body}`, secret);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const metadata = JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
    if (metadata?.alg !== "HS256" || metadata?.typ !== "JWT") return null;
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as AuthTokenPayload;
    if (!payload || typeof payload.exp !== "number" || !Number.isFinite(payload.exp)
      || payload.exp * 1000 <= Date.now() || typeof payload.sub !== "string" || !payload.sub
      || typeof payload.iat !== "number" || !Number.isFinite(payload.iat)) return null;
    return payload;
  } catch {
    return null;
  }
}
