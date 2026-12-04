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
  | ssh -- "$HOST_ALIAS" "set -e; d=\$(mktemp -d); trap 'rm -rf \"\$d\"' EXIT; tar -xzf - -C \"\$d\"; sh \"\$d/deploy/docker/install.sh\" $INSTALL </dev/null"
