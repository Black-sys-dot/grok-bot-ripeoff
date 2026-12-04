#!/usr/bin/env bash
set -euo pipefail

# Fallback repo root is baked in so launching from ~/.local/bin never falls back to ~/.local
BAKED_REPO="__REPO__"  # filled in by install-desktop-entry.sh
if [[ -d "$HOME/.local/share/grok-ripeoff/current" ]]; then
  APP_ROOT="$HOME/.local/share/grok-ripeoff/current"
elif [[ -d "$BAKED_REPO" ]]; then
  APP_ROOT="$BAKED_REPO"
else
  APP_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
fi

USER_DATA="${GROK_USER_DATA:-$HOME/.local/share/grok-ripeoff/user-data}"
LOG_DIR="$USER_DATA/logs"
umask 077  # logs and user data are private
mkdir -p "$LOG_DIR"

LOG_FILE="$LOG_DIR/app.log"
exec >> "$LOG_FILE" 2>&1

notify_fail() {
  local msg="$1"
  echo "[$(date -Iseconds)] ERROR: $msg" >&2
  if command -v notify-send >/dev/null 2>&1; then
    notify-send -u critical "Grok Ripeoff" "$msg (see $LOG_FILE)" 2>/dev/null || true
  fi
}

echo "========================================="
echo "[$(date -Iseconds)] Starting Grok Ripeoff"
echo "APP_ROOT=$APP_ROOT"
echo "USER_DATA=$USER_DATA"

BRIDGE_PORT=8787
BRIDGE_PID=""
ELECTRON_BIN="$APP_ROOT/app/node_modules/electron/dist/electron"

# Verify Electron binary exists
if [[ ! -x "$ELECTRON_BIN" ]]; then
  echo "[$(date -Iseconds)] Electron binary missing at $ELECTRON_BIN, fixing..."
  bash "$APP_ROOT/scripts/fix-electron.sh" || {
    notify_fail "Failed to prepare Electron runtime"
    exit 1
  }
fi

# Ensure Python virtual environment exists
if [[ ! -x "$APP_ROOT/bridge/.venv/bin/python" ]]; then
  echo "[$(date -Iseconds)] Bridge venv missing, creating..."
  python3 -m venv "$APP_ROOT/bridge/.venv"
  "$APP_ROOT/bridge/.venv/bin/pip" install -q -r "$APP_ROOT/bridge/requirements.txt" || {
    notify_fail "Failed to install Python dependencies"
    exit 1
  }
fi

cleanup() {
  local exit_code=$?
  echo "[$(date -Iseconds)] Cleaning up launcher processes (exit $exit_code)..."
  if [[ -n "${BRIDGE_PID:-}" ]] && kill -0 "$BRIDGE_PID" 2>/dev/null; then
    echo "[$(date -Iseconds)] Stopping bridge process (PID $BRIDGE_PID)..."
    kill "$BRIDGE_PID" 2>/dev/null || true
    wait "$BRIDGE_PID" 2>/dev/null || true
  fi
  exit "$exit_code"
}
trap cleanup EXIT INT TERM

# Earlier versions left their SSH tunnels running after the app closed, with the
# cloud desktop open to every website on this machine.
pkill -u "$(id -u)" -f '^ssh -f -N .*-L (8765:127\.0\.0\.1:8765|6080:127\.0\.0\.1:6080) ' || true

# 1. Start bridge server (it also keeps the SSH tunnels up) if not already running
if curl -sf --max-time 1 "http://127.0.0.1:${BRIDGE_PORT}/api/health" >/dev/null 2>&1; then
  echo "Bridge already running on :$BRIDGE_PORT"
else
  echo "Starting bridge on :$BRIDGE_PORT"
  (
    cd "$APP_ROOT"
    export GROK_USER_DATA="$USER_DATA"
    exec "$APP_ROOT/bridge/.venv/bin/python" -m uvicorn bridge.main:app \
      --host 127.0.0.1 --port "$BRIDGE_PORT" --log-level warning
  ) >> "$LOG_DIR/bridge.log" 2>&1 &
  BRIDGE_PID=$!

  # Wait for bridge with active health verification
  bridge_ready=false
  for _ in $(seq 1 40); do
    if curl -sf --max-time 1 "http://127.0.0.1:${BRIDGE_PORT}/api/health" >/dev/null 2>&1; then
      bridge_ready=true
      echo "Bridge is ready"
      break
    fi
    kill -0 "$BRIDGE_PID" 2>/dev/null || {
      notify_fail "Bridge server terminated unexpectedly"
      exit 1
    }
    sleep 0.2
  done

  if [[ "$bridge_ready" != "true" ]]; then
    notify_fail "Bridge server did not become ready on port $BRIDGE_PORT"
    exit 1
  fi
fi

# 2. Build UI if dist is missing
if [[ ! -f "$APP_ROOT/app/dist/index.html" ]]; then
  echo "Building app dist..."
  (cd "$APP_ROOT/app" && npm run build) >> "$LOG_FILE" 2>&1
fi

# 3. Launch Electron with proper Wayland window decorations and app IDs
flags=()
# Chromium's sandbox needs user namespaces; only go without it where they are off.
unshare -Ur true 2>/dev/null || flags+=(--no-sandbox)
if [[ "${XDG_SESSION_TYPE:-}" == "wayland" || -n "${WAYLAND_DISPLAY:-}" ]]; then
  flags+=(--ozone-platform=wayland --enable-features=WaylandWindowDecorations)
fi

export CHROME_DESKTOP="grok-ripeoff.desktop"
export GROK_USER_DATA="$USER_DATA"
export ELECTRON_START_URL="http://127.0.0.1:${BRIDGE_PORT}"

echo "[$(date -Iseconds)] Opening Electron window"
cd "$APP_ROOT/app"

# DO NOT use 'exec': running as a child allows 'trap cleanup' to terminate the bridge on window close!
env -u ELECTRON_RUN_AS_NODE "$ELECTRON_BIN" . "${flags[@]}" --class="grok-ripeoff-app" "$@"
