import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readCodexCreds } from "../providers/oauth-store.js";

const MAX_ACCOUNT_FILE_BYTES = 64 * 1024 * 1024;

export function accountFingerprint(providerId: string, accountId: string | undefined): string | undefined {
  const id = accountId?.trim();
  return id ? createHash("sha256").update(`talos-account\n${providerId}\n${id}`).digest("hex") : undefined;
}

function claudeAccountId(env: NodeJS.ProcessEnv): string | undefined {
  if (env["CLAUDE_CODE_OAUTH_TOKEN"]) return undefined;
  const dir = env["CLAUDE_CONFIG_DIR"];
  let fd: number | undefined;
  try {
    fd = openSync(join(dir || homedir(), ".claude.json"), "r");
    if (fstatSync(fd).size > MAX_ACCOUNT_FILE_BYTES) return undefined;
    const account = (JSON.parse(readFileSync(fd, "utf8")) as { oauthAccount?: Record<string, unknown> }).oauthAccount;
    const ids = [account?.["accountUuid"], account?.["organizationUuid"]];
    return typeof ids[0] === "string" && ids[0] ? ids.map((id) => typeof id === "string" ? id : "").join("/") : undefined;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function providerAccount(providerId: string, env: NodeJS.ProcessEnv): string | undefined {
  if (providerId === "chatgpt") return accountFingerprint(providerId, readCodexCreds(env)?.accountId);
  if (providerId === "claude-code") return accountFingerprint(providerId, claudeAccountId(env));
  return undefined;
}
