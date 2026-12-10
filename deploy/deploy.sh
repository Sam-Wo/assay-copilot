#!/usr/bin/env bash
# Usage: ./deploy/deploy.sh <ssh-host>     e.g. ./deploy/deploy.sh user@192.168.1.180
set -euo pipefail
HOST="${1:?usage: deploy.sh <ssh-host>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
node "$ROOT/build.mjs"
ssh "$HOST" 'mkdir -p ~/assay-copilot/site'
scp "$ROOT/deploy/Caddyfile" "$HOST:~/assay-copilot/Caddyfile"
scp "$ROOT/deploy/docker-compose.box.yml" "$HOST:~/assay-copilot/docker-compose.yml"
scp "$ROOT/dist/assay-copilot.html" "$HOST:~/assay-copilot/site/index.html"
ssh "$HOST" 'cd ~/assay-copilot && docker compose up -d && sleep 1 && curl -fsS -o /dev/null -w "local check: HTTP %{http_code}\n" http://localhost:8092/'
