#!/usr/bin/env bash
# Builds the app, starts it with a small fixture profile and opens every page (see ui-smoke.js).
# usage: NODE_PATH=<dir with jsdom> tools/run-ui-smoke.sh
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf /tmp/uh && mkdir -p /tmp/uh/data /tmp/uh/root/c
cp tools/fixture/config.json tools/fixture/state.json /tmp/uh/data/
go build -o /tmp/uh/unihub .
UNIHUB_DATA=/tmp/uh/data UNIHUB_ROOT=/tmp/uh/root /tmp/uh/unihub --background --port 47822 >/tmp/uh/app.log 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null || true' EXIT
sleep 3
UNIHUB_URL=http://127.0.0.1:47822 node tools/ui-smoke.js || { cat /tmp/uh/app.log; exit 1; }
