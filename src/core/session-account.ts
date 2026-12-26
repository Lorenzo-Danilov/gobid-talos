import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { providerAccount } from "./account-fingerprint.js";
import { ensureSessionDataDir, sessionDataDir } from "./session-log.js";

const ACCOUNT_FILE = "account.json";
const FINGERPRINT = /^[a-f0-9]{64}$/;

function savedAccounts(sessionDir: string, sessionId: string): Readonly<Record<string, string>> {
  try {
    const raw: unknown = JSON.parse(readFileSync(join(sessionDataDir(sessionDir, sessionId), ACCOUNT_FILE), "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).filter((row): row is [string, string] => typeof row[1] === "string" && FINGERPRINT.test(row[1])));
  } catch {
    return {};
  }
}

export function sessionAccountChanged(sessionDir: string, sessionId: string, providerId: string, env: NodeJS.ProcessEnv): boolean {
  const before = savedAccounts(sessionDir, sessionId)[providerId];
  if (!before) return false;
  const now = providerAccount(providerId, env);
  return now !== undefined && now !== before;
}

export function rememberSessionAccount(sessionDir: string, sessionId: string, providerId: string, env: NodeJS.ProcessEnv): void {
  const now = providerAccount(providerId, env);
  if (!now) return;
  const saved = savedAccounts(sessionDir, sessionId);
  if (saved[providerId] === now) return;
  let temporary: string | undefined;
  try {
    const file = join(ensureSessionDataDir(sessionDir, sessionId), ACCOUNT_FILE);
    temporary = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify({ ...saved, [providerId]: now }), { mode: 0o600, flag: "wx" });
    renameSync(temporary, file);
  } catch {
    if (temporary) rmSync(temporary, { force: true });
  }
}
