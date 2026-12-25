const VARIABLE = "OSC7577_TOKEN";
let held: string | undefined;

export function holdResumeToken(env: NodeJS.ProcessEnv): void {
  const token = env[VARIABLE];
  delete env[VARIABLE];
  if (token !== undefined) held = /^[A-Za-z0-9_-]{22,64}$/.test(token) ? token : undefined;
}

export const resumeToken = (): string | undefined => held;

export function withResumeToken(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return held ? { ...env, [VARIABLE]: held } : env;
}
