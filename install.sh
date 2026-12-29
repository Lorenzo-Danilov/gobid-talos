#!/bin/sh
set -eu

repo="VascendTechnologies/vascend-talos"
dir="${TALOS_INSTALL_DIR:-$HOME/.local/bin}"
npm_hint="npm install -g @vascend/talos"

case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) echo "Unsupported processor: $(uname -m). Use: $npm_hint" >&2; exit 1 ;;
esac

libc=""
case "$(uname -s)" in
  Linux)
    platform=linux
    if ldd --version 2>&1 | grep -qi musl || [ -f /etc/alpine-release ]; then libc="-musl"; fi
    ;;
  Darwin)
    platform=darwin
    if [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then arch=arm64; fi
    ;;
  *) echo "This installer is for Linux and macOS. On this system run: $npm_hint" >&2; exit 1 ;;
esac

if command -v sha256sum >/dev/null 2>&1; then checksum="sha256sum -c -"
elif command -v shasum >/dev/null 2>&1; then checksum="shasum -a 256 -c -"
else echo "sha256sum or shasum is needed to check the download. Or use: $npm_hint" >&2; exit 1
fi

version="${TALOS_VERSION:-$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$repo/releases/latest" | sed 's#.*/v##')}"
target="$platform-$arch$libc"
archive="talos-v$version-$target.tar.gz"
base="https://github.com/$repo/releases/download/v$version"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT INT TERM

echo "Downloading Talos $version for $target..."
if ! curl -fsSL "$base/$archive" -o "$tmp/$archive"; then
  echo "Talos $version has no download for $target. Use: $npm_hint" >&2
  exit 1
fi
curl -fsSL "$base/SHA256SUMS" -o "$tmp/SHA256SUMS"
if ! (cd "$tmp" && grep "  $archive\$" SHA256SUMS > expected && $checksum < expected >/dev/null); then
  echo "The download does not match its checksum: nothing was installed." >&2
  exit 1
fi
tar -xzf "$tmp/$archive" -C "$tmp"

if ! "$tmp/talos" --version 2>"$tmp/error"; then
  head -n 3 "$tmp/error" >&2
  echo "Talos does not start on this system: nothing was installed." >&2
  if [ -n "$libc" ]; then echo "On Alpine run first: apk add libstdc++ libgcc" >&2; fi
  exit 1
fi
mkdir -p "$dir"
install -m 755 "$tmp/talos" "$dir/talos"
echo "Installed in $dir/talos"

case ":$PATH:" in
  *":$dir:"*) echo "Run: talos" ;;
  *)
    case "${SHELL:-}" in */zsh) rc="~/.zshrc" ;; *) rc="~/.bashrc" ;; esac
    if [ -n "$libc" ]; then rc="~/.profile"; fi
    echo "$dir is not in your PATH. Add it with:"
    echo "  echo 'export PATH=\"$dir:\$PATH\"' >> $rc && . $rc"
    ;;
esac
