export function untilStopped(withParent: boolean): Promise<void> {
  return new Promise(resolve => {
    for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(name, () => resolve());
    if (withParent) process.stdin.once("end", resolve).once("close", resolve).once("error", () => resolve()).resume();
  });
}
