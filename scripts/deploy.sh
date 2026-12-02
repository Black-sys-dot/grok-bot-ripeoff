#!/usr/bin/env bash
set -euo pipefail

HOST_ALIAS="${1:-webeye-vps}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARBALL="/tmp/grok-agent-src.tgz"

# Never ship local secrets, user data, or heavy build trees to the VPS.
tar -czf "$TARBALL" -C "$ROOT" \
  --exclude='./.git' --exclude='./app/node_modules' --exclude='./app/dist' \
  --exclude='*/.venv' --exclude='__pycache__' --exclude='.env*' --exclude='*.pem' \
  --exclude='*.key' --exclude='*.token' --exclude='mcp_servers.json' --exclude='notes' \
  --exclude='user-data' --exclude='dev-data' --exclude='.claude' --exclude='.commandcode' \
  .
echo "Uploading to ${HOST_ALIAS}..."
scp "$TARBALL" "${HOST_ALIAS}:/tmp/grok-agent-src.tgz"
ssh "$HOST_ALIAS" 'rm -rf /tmp/grok-agent-src && mkdir -p /tmp/grok-agent-src && tar -xzf /tmp/grok-agent-src.tgz -C /tmp/grok-agent-src && bash /tmp/grok-agent-src/deploy/install.sh; rm -rf /tmp/grok-agent-src /tmp/grok-agent-src.tgz'
rm -f "$TARBALL"
