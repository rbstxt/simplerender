#!/usr/bin/env bash
# Install or update simplerender:
#   curl -fsSL https://raw.githubusercontent.com/rbstxt/simplerender/main/install.sh | bash
set -euo pipefail

main() {
  local dest="${SIMPLERENDER_HOME:-$HOME/.local/share/simplerender}" bin="${SIMPLERENDER_BIN:-$HOME/.local/bin}"
  local url="${SIMPLERENDER_TARBALL:-https://github.com/rbstxt/simplerender/archive/refs/heads/main.tar.gz}"
  local missing=() tool

  case "$(uname -s)" in
    Darwin|Linux) ;;
    *) echo "simplerender runs on macOS and Linux (on Windows, use WSL)." >&2; exit 1 ;;
  esac
  if [ -e "$dest" ] && [ ! -f "$dest/packages/cli/bin/simplerender" ]; then
    echo "Error: $dest exists but is not a SimpleRender install; not touching it." >&2
    exit 1
  fi

  for tool in node ffmpeg python3 zip unzip; do
    command -v "$tool" >/dev/null || missing+=("$tool")
  done
  if [ ${#missing[@]} -gt 0 ]; then
    if [ "$(uname -s)" = Darwin ] && command -v brew >/dev/null; then
      echo "Installing with Homebrew: ${missing[*]}"
      brew install "${missing[@]/python3/python}" </dev/null
    else
      echo "Error: install these first, then run this again: ${missing[*]}" >&2
      if [ "$(uname -s)" = Darwin ]; then
        echo "Homebrew (https://brew.sh) lets this script install them for you." >&2
      fi
      exit 1
    fi
  fi
  if ! node -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)'; then
    echo "Error: Node.js 20 or newer is needed (found $(node -v))." >&2
    exit 1
  fi

  mkdir -p "$(dirname "$dest")" "$bin"
  TMP_DIR="$(mktemp -d "$(dirname "$dest")/.simplerender.XXXXXX")"
  trap 'rm -rf "$TMP_DIR"' EXIT
  echo "Downloading simplerender..."
  curl -fsSL --retry 3 "$url" | tar -xz --strip-components=1 -C "$TMP_DIR"
  echo "Installing dependencies and Chromium..."
  (cd "$TMP_DIR" && npm ci -w packages/cli --omit=dev --no-audit --no-fund --loglevel=error </dev/null \
    && node node_modules/playwright/cli.js install chromium --no-shell </dev/null)
  chmod 755 "$TMP_DIR"
  rm -rf "$dest"
  mv "$TMP_DIR" "$dest"
  ln -sfn "$dest/packages/cli/bin/simplerender" "$bin/simplerender"

  echo "Installed: $bin/simplerender"
  case ":$PATH:" in
    *":$bin:"*) ;;
    *) echo "Add it to your PATH:  export PATH=\"$bin:\$PATH\"" ;;
  esac
  if [ "$(uname -s)" = Linux ]; then
    echo "If Chromium does not start:  sudo npx playwright@1.66.1 install-deps chromium"
  fi
  echo "Try:  simplerender https://scratch.mit.edu/projects/<id>/"
}

main
