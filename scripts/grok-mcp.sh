#!/bin/sh
# Starts the MCP server that lets your own AI agent work as your bots. Your agent runs this.
cd "$(dirname "$0")/.." || exit 1
exec bridge/.venv/bin/python -m bridge.agent_mcp
