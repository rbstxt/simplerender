#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
# Usage: setup.sh <target-dir>. Fetches a pinned FastWarp release and checks its SHA-256.
set -euo pipefail
target=$1
release=engine-2026.12.26-5a9a7fb
sha=6430fd5392bf009b8a92cd93b2e81b0c1a97ee34570cb56c0351123c4383753e
if [[ -f $target/$release ]]; then exit 0; fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo "[simplerender] Downloading FastWarp $release..." >&2
curl -fsSL --retry 3 -o "$tmp/engine.tar.gz" \
  "https://github.com/rbstxt/fastwarp/releases/download/$release/fastwarp-engine.tar.gz"
actual=$(python3 -I -c 'import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest())' "$tmp/engine.tar.gz")
if [[ $actual != "$sha" ]]; then
  echo "Error: FastWarp checksum mismatch ($actual)" >&2
  exit 1
fi
tar -xzf "$tmp/engine.tar.gz" -C "$tmp"
src=$tmp/fastwarp-engine
rm -rf "$target"
mkdir -p "$target/dist"
cp -R "$src/web" "$src/LICENSE" "$src/LICENSES" "$src/COMMIT" "$target/"
cp "$src/dist/rt.wasm" "$src/dist/bwc.wasm" "$target/dist/"
touch "$target/$release"
