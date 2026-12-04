#!/usr/bin/env bash
# Installs the Electron binary, which npm install no longer does by itself.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/app"

[[ -d node_modules/electron ]] || npm install
node node_modules/electron/install.js
node_modules/electron/dist/electron --version
