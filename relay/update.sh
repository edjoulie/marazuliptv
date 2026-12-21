#!/usr/bin/env bash
# Met le relais à jour s'il y a du nouveau sur GitHub (à lancer à la main ou par cron).
# Usage : RELAY_PORT=8081 bash ~/marazuliptv/relay/update.sh
set -euo pipefail
cd "$(dirname "$0")/.."
git fetch -q origin main
if [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] && [ "${1:-}" != "--force" ]; then
  exit 0
fi
git pull -q --ff-only
cd relay
RELAY_PORT="${RELAY_PORT:-80}" docker compose up -d --build
echo "$(date -Is) relais mis à jour : $(git rev-parse --short HEAD)"
