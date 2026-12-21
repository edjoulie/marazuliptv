#!/usr/bin/env bash
# Installation du relais marazuliptv sur une VM Ubuntu (Oracle Cloud ARM).
# Usage : curl -fsSL https://raw.githubusercontent.com/edjoulie/marazuliptv/main/relay/install.sh | bash
set -euo pipefail
RELAY_PORT="${RELAY_PORT:-80}"   # port local ; ex. : curl ... | RELAY_PORT=8081 bash

echo "==> Accès au serveur IPTV depuis cette connexion"
if curl -m 10 -s -o /dev/null http://1.888000.eu/; then echo "OK, joignable"; else echo "ATTENTION : 1.888000.eu ne répond pas depuis ici (code $?)"; fi

echo "==> Paquets (Docker, git)"
sudo DEBIAN_FRONTEND=noninteractive apt-get update -y
if command -v docker >/dev/null 2>&1 && sudo docker compose version >/dev/null 2>&1; then
  echo "Docker déjà installé : $(docker --version)"
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y git
else
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y docker.io docker-compose-v2 git
fi

echo "==> Port $RELAY_PORT libre ?"
if sudo ss -ltnH "sport = :$RELAY_PORT" | grep -q . && ! sudo docker ps --filter name=relay -q | grep -q .; then
  echo "ERREUR : le port $RELAY_PORT est déjà utilisé :"; sudo ss -ltnp "sport = :$RELAY_PORT"
  echo "Relance avec un autre port, par ex. : curl ... | RELAY_PORT=8081 bash"; exit 1
fi

echo "==> Pare-feu : ouverture du port $RELAY_PORT"
if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q "Status: active"; then
  sudo ufw allow "$RELAY_PORT"/tcp
elif ! sudo iptables -C INPUT -p tcp --dport "$RELAY_PORT" -j ACCEPT 2>/dev/null; then
  sudo iptables -I INPUT 1 -p tcp --dport "$RELAY_PORT" -j ACCEPT
  command -v netfilter-persistent >/dev/null 2>&1 && sudo netfilter-persistent save || true
fi

echo "==> Docker au démarrage de la machine"
sudo systemctl enable docker >/dev/null 2>&1 && echo "Docker démarrera automatiquement." || echo "(impossible d'activer Docker au démarrage, à faire à la main)"

echo "==> Code"
if [ -d "$HOME/marazuliptv" ]; then
  git -C "$HOME/marazuliptv" pull --ff-only
else
  git clone --depth 1 https://github.com/edjoulie/marazuliptv "$HOME/marazuliptv"
fi

echo "==> Démarrage du relais"
cd "$HOME/marazuliptv/relay"
sudo RELAY_PORT="$RELAY_PORT" docker compose up -d --build

sleep 5
echo "==> Test local :"
curl -fsS "http://127.0.0.1:$RELAY_PORT/health" && echo
echo "Relais prêt sur le port local $RELAY_PORT."
echo "IP locale de ce PC : $(hostname -I | awk '{print $1}')"
echo "IP publique (box)  : $(curl -4 -fsS https://ifconfig.me 2>/dev/null || echo '?')"
