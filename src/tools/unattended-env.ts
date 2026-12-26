const UNATTENDED_DEFAULTS: Readonly<Record<string, string>> = {
  GIT_TERMINAL_PROMPT: "0",
  GCM_INTERACTIVE: "never",
  GIT_EDITOR: "true",
  GIT_SEQUENCE_EDITOR: "true",
  GIT_PAGER: "cat",
  GH_PAGER: "cat",
  GH_PROMPT_DISABLED: "1",
  PAGER: "cat",
  DEBIAN_FRONTEND: "noninteractive",
};

export function unattendedEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const missing = Object.entries(UNATTENDED_DEFAULTS).filter(([name]) => env[name] === undefined);
  return missing.length ? { ...env, ...Object.fromEntries(missing) } : env;
}
