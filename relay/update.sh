#!/usr/bin/env bash
# Met le relais à jour s'il y a du nouveau sur GitHub (à lancer à la main ou par cron).
# Usage : RELAY_PORT=8081 bash ~/marazuliptv/relay/update.sh
set -euo pipefail
cd "$(dirname "$0")/.."
# Les commandes git tournent sous le propriétaire du dossier (pas root), pour ne pas lui retirer ses droits.
OWNER="$(stat -c %U .)"
g() { if [ "$(id -un)" = "$OWNER" ]; then git "$@"; else sudo -u "$OWNER" git "$@"; fi; }
g fetch -q origin main
if [ "$(g rev-parse HEAD)" = "$(g rev-parse origin/main)" ] && [ "${1:-}" != "--force" ]; then
  exit 0
fi
g pull -q --ff-only
cd relay
RELAY_PORT="${RELAY_PORT:-80}" docker compose up -d --build
echo "$(date -Is) relais mis à jour : $(g rev-parse --short HEAD)"
