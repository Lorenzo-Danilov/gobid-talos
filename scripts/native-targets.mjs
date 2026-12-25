export const NATIVE_TARGETS = ["linux-x64", "linux-arm64", "linux-x64-musl", "linux-arm64-musl", "darwin-x64", "darwin-arm64", "windows-x64", "windows-arm64"];

export function nativeTarget(platform, arch, musl = false) {
  return `${platform === "win32" ? "windows" : platform}-${arch}${platform === "linux" && musl ? "-musl" : ""}`;
}

export function hostUsesMusl() {
  return process.platform === "linux" && !process.report?.getReport?.()?.header?.glibcVersionRuntime;
}

export function archiveName(version, target) {
  return `talos-v${version}-${target}.tar.gz`;
}
