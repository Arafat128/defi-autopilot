#!/bin/bash
# Watchdog for the Autopilot worker (official WaaP 24/7 pattern: PID file, not pgrep).
# Crontab: */5 * * * * /path/to/repo/scripts/watchdog.sh >> /path/to/repo/watchdog.log 2>&1
set -u

AGENT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PID_FILE="$AGENT_DIR/agent.pid"
LOG="$AGENT_DIR/worker.log"

if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  exit 0  # worker alive
fi

echo "$(date -Is) worker down — restarting"
rm -f "$PID_FILE"
pkill -f "tsx src/index.ts" 2>/dev/null
sleep 1
cd "$AGENT_DIR" && nohup npm run worker >> "$LOG" 2>&1 &
# the worker writes its own PID into agent.pid on startup
