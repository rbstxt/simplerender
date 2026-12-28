#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
# Usage: setup.sh <target-dir>. Fetches a pinned TurboTurboWarp and builds its SVG loader.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
target=$1
rev=86d152c414aac5869c6b9aea6c3dbe2b4548dda5
if [[ -f $target/$rev ]]; then exit 0; fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo "[simplerender] Downloading and building TurboTurboWarp..." >&2
git init -q "$tmp/repo"
git -C "$tmp/repo" fetch -q --depth 1 https://github.com/TurboTurboWarp/1.git "$rev"
git -C "$tmp/repo" archive "$rev" | tar -xf - -C "$tmp"
cp "$here"/package*.json "$tmp/"
(cd "$tmp" && npm ci --ignore-scripts --no-audit --no-fund >&2 && node tools/build-svg.mjs >&2)
rm -rf "$target"
mkdir -p "$target"
cp -R "$tmp/web" "$tmp/dist" "$tmp/LICENSE" "$target/"
touch "$target/$rev"
