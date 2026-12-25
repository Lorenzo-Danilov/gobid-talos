import { containsSecret } from "./secrets.js";

const SECRET_NAME = /(?:^|_)(?:API_?KEY|KEY|KEYS|TOKEN|TOKENS|PAT|SECRET|SECRETS|PASSWORD|PASSWD|PASSPHRASE|CREDENTIAL|CREDENTIALS|DSN|AUTH)(?:_|$)/i;
const GIT_NAME = /^(?:GIT_ASKPASS|GIT_SSH|GIT_SSH_(?:COMMAND|VARIANT)|GIT_(?:CONFIG|AUTHOR|COMMITTER)_\w+|SSH_AUTH_SOCK|SSH_ASKPASS|SSH_ASKPASS_REQUIRE|GCM_\w+|(?:HTTPS?|ALL|NO)_PROXY)$/i;
const FORGE_TOKEN = /^GIT_(?:TOKEN|PASSWORD|USERNAME)$|^(?:GH|GITHUB|GITLAB|GL|GITEA|BITBUCKET|AZURE_DEVOPS)_(?:ENTERPRISE_|EXT_)?(?:TOKEN|PAT)$|^GITLAB_ACCESS_TOKEN$|^GH_HOST$|^CI_JOB_TOKEN$/i;
const URL_PASSWORD = /^[a-z][a-z0-9+.-]*:\/\/[^/\s:@]*:[^/\s@]+@/i;

const KEEP_VARIABLE = "TALOS_GIT_KEEP_ENV";

export interface InternalEnvironmentOptions { readonly remote?: boolean }

export function isSecretVariable(name: string, value: string | undefined): boolean {
  if (GIT_NAME.test(name)) return false;
  return SECRET_NAME.test(name) || value !== undefined && (URL_PASSWORD.test(value) || containsSecret(value));
}

export function internalEnvironment(env: NodeJS.ProcessEnv = process.env, extra: Readonly<Record<string, string>> = {}, options: InternalEnvironmentOptions = {}): NodeJS.ProcessEnv {
  const chosen = new Set((env[KEEP_VARIABLE] ?? "").split(/[,;\s]+/).filter(Boolean));
  const kept = Object.entries(env).filter(([name, value]) => !isSecretVariable(name, value) || chosen.has(name) || options.remote === true && FORGE_TOKEN.test(name));
  return { ...Object.fromEntries(kept), ...extra };
}
