#!/usr/bin/env bash
# The service the harness and the demo talk to.
#
#   scripts/serve.sh            # foreground
#   scripts/serve.sh --detach   # as a systemd user unit, which survives the shell
#
# A `nohup … &` started from an agent's tool call is killed with the process group
# when the call returns, and the run looks like a crash. systemd keeps it.
set -euo pipefail
cd "$(dirname "$0")/.."

export ENGRAM_ROOT="${ENGRAM_ROOT:-$PWD/../cfna/players}"
export ENGRAM_PORT="${ENGRAM_PORT:-4319}"
export ENGRAM_HOST="${ENGRAM_HOST:-127.0.0.1}"
export ENGRAM_EMBED="${ENGRAM_EMBED:-local}"
export ENGRAM_LLM_URL="${ENGRAM_LLM_URL:-https://opencode.ai/zen/go/v1}"
export ENGRAM_LLM_MODEL="${ENGRAM_LLM_MODEL:-glm-5.3-flash}"
export ENGRAM_LLM_KEY_FILE="${ENGRAM_LLM_KEY_FILE:-$HOME/.config/engram/key}"
export ENGRAM_LLM_HEADERS="${ENGRAM_LLM_HEADERS:-{\"x-opencode-session\":\"engram\"\}}"
export ENGRAM_DEMO_RECORDS="${ENGRAM_DEMO_RECORDS:-$PWD/stores/records}"

if [ "${1:-}" = "--detach" ]; then
  unit="engram-${ENGRAM_PORT}"
  systemctl --user stop "$unit" 2>/dev/null || true
  exec systemd-run --user --unit="$unit" --collect --working-directory="$PWD" \
    --setenv=ENGRAM_ROOT --setenv=ENGRAM_PORT --setenv=ENGRAM_HOST --setenv=ENGRAM_EMBED \
    --setenv=ENGRAM_LLM_URL --setenv=ENGRAM_LLM_MODEL --setenv=ENGRAM_LLM_KEY_FILE \
    --setenv=ENGRAM_LLM_HEADERS --setenv=ENGRAM_DEMO_RECORDS \
    /bin/bash -c "node src/server.ts > /tmp/engram-${ENGRAM_PORT}.log 2>&1"
fi

exec node src/server.ts
