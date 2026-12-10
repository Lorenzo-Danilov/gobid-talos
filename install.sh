#!/bin/sh
set -eu

repo="Lorenzo-Danilov/gobid-talos"
dir="${TALOS_INSTALL_DIR:-$HOME/.local/bin}"

if [ "$(uname -s)" != "Linux" ]; then
  echo "This installer is for Linux. On this system run: npm install -g gobidgroup-talos" >&2
  exit 1
fi

case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) echo "Unsupported processor: $(uname -m). Use: npm install -g gobidgroup-talos" >&2; exit 1 ;;
esac

version="${TALOS_VERSION:-$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$repo/releases/latest" | sed 's#.*/v##')}"
archive="talos-v$version-linux-$arch.tar.gz"
base="https://github.com/$repo/releases/download/v$version"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT INT TERM

echo "Downloading Talos $version for linux-$arch..."
curl -fsSL "$base/$archive" -o "$tmp/$archive"
curl -fsSL "$base/SHA256SUMS" -o "$tmp/SHA256SUMS"
(cd "$tmp" && grep "  $archive\$" SHA256SUMS | sha256sum -c - >/dev/null)
tar -xzf "$tmp/$archive" -C "$tmp"

mkdir -p "$dir"
install -m 755 "$tmp/talos" "$dir/talos"
"$dir/talos" --version
echo "Installed in $dir/talos"

case ":$PATH:" in
  *":$dir:"*) echo "Run: talos" ;;
  *)
    echo "$dir is not in your PATH. Add it with:"
    echo "  echo 'export PATH=\"$dir:\$PATH\"' >> ~/.bashrc && . ~/.bashrc"
    ;;
esac
