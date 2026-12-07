#!/usr/bin/env bash
# Install or update the bot server on any Linux VPS, in Docker.
# Usage: scripts/deploy-docker.sh <ssh-host> [--install-docker]
set -euo pipefail

HOST_ALIAS=""
INSTALL=""
for arg in "$@"; do
  case "$arg" in
    --install-docker) INSTALL="$arg" ;;
    -*) echo "Unknown option: $arg" >&2; exit 2 ;;
    *) HOST_ALIAS="$arg" ;;
  esac
done
[[ -n "$HOST_ALIAS" ]] || { echo "Usage: $0 <ssh-host> [--install-docker]" >&2; exit 2; }
cd "$(dirname "$0")/.."

echo "Deploying to ${HOST_ALIAS}..."
# Only these files ever leave this machine.
tar -czf - .dockerignore agent/*.py agent/requirements.lock server/*.py server/requirements.lock \
  bridge/__init__.py bridge/sanitize.py deploy/docker \
  | ssh -o ServerAliveInterval=15 -o ServerAliveCountMax=8 -- "$HOST_ALIAS" "$(cat <<EOF
set -e
d=\$(mktemp -d)
tar -xzf - -C "\$d"
log="\$d/install.log"
: >"\$log"
# Runs on by itself, so a dropped connection can't stop it halfway. This side only follows its log.
setsid sh -c 'sh "\$1/deploy/docker/install.sh" $INSTALL </dev/null >>"\$1/install.log" 2>&1; echo "grok-install-exit=\$?" >>"\$1/install.log"' _ "\$d" &
shown=0
while sleep 1; do
  lines=\$(wc -l <"\$log")
  [ "\$lines" -gt "\$shown" ] && sed -n "\$((shown + 1)),\${lines}p" "\$log" | grep -v '^grok-install-exit=' || true
  shown=\$lines
  code=\$(sed -n 's/^grok-install-exit=//p' "\$log")
  if [ -n "\$code" ]; then rm -rf "\$d"; exit "\$code"; fi
done
EOF
)"
