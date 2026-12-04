#!/usr/bin/env bash
# Build the downloadable app: release/Grok-Ripeoff-x86_64.AppImage
set -euo pipefail
cd "$(dirname "$0")/.."

PY_TAG=20261201
PY_FILE="cpython-3.13.18+${PY_TAG}-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz"
PY_SHA256=6b9a3ca15bd1a14613d89ad374d7bd2e020e7a5ac7df2ad0159fd10d8605a182

(cd app && npm run build)

STAGE=release/stage
rm -rf "$STAGE"
mkdir -p "$STAGE/app" "$STAGE/deploy" "$STAGE/scripts" "$STAGE/bridge" "$STAGE/plugins" "$STAGE/agent" "$STAGE/server"
# Only these files go into the download.
cp bridge/*.py "$STAGE/bridge/"
cp plugins/*.py "$STAGE/plugins/"
cp agent/*.py agent/requirements.lock "$STAGE/agent/"
cp server/*.py server/requirements.lock "$STAGE/server/"
cp -r deploy/docker "$STAGE/deploy/"
cp scripts/deploy-docker.sh "$STAGE/scripts/"
cp .dockerignore "$STAGE/"
cp -r app/dist "$STAGE/app/"

mkdir -p release/cache
[[ -f "release/cache/$PY_FILE" ]] || curl -fsSL -o "release/cache/$PY_FILE" \
  "https://github.com/astral-sh/python-build-standalone/releases/download/${PY_TAG}/${PY_FILE}"
echo "$PY_SHA256  release/cache/$PY_FILE" | sha256sum -c -
tar -xzf "release/cache/$PY_FILE" -C "$STAGE"
"$STAGE/python/bin/python3" -m pip install -q --no-cache-dir --disable-pip-version-check \
  --require-hashes --only-binary :all: -r bridge/requirements.lock
find "$STAGE/python" -name __pycache__ -type d -prune -exec rm -rf {} +
# pip's launcher scripts are unused here and contain the build folder's path.
find "$STAGE/python/bin" -type f ! -name 'python3*' -delete
if grep -rlF -- "$PWD" "$STAGE"; then
  echo "Error: the files above contain this machine's folder path." >&2
  exit 1
fi

(cd app && npx electron-builder --linux AppImage --x64 --publish never)
(cd release && sha256sum Grok-Ripeoff-x86_64.AppImage | tee SHA256SUMS)
