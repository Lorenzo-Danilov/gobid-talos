export function shellEnvironment(env: NodeJS.ProcessEnv = process.env, platform = process.platform): NodeJS.ProcessEnv {
  if (platform !== "win32" || env["PYTHONUTF8"] !== undefined) return env;
  return { ...env, PYTHONUTF8: "1" };
}
