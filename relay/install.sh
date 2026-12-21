#!/usr/bin/env bash
# Installation du relais marazuliptv sur une VM Ubuntu (Oracle Cloud ARM).
# Usage : curl -fsSL https://raw.githubusercontent.com/edjoulie/marazuliptv/main/relay/install.sh | bash
set -euo pipefail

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

echo "==> Port 80 libre ?"
if sudo ss -ltnH 'sport = :80' | grep -q . && ! sudo docker ps --format '{{.Ports}}' | grep -q ':80->'; then
  echo "ERREUR : le port 80 est déjà utilisé par un autre programme :"; sudo ss -ltnp 'sport = :80'; exit 1
fi

echo "==> Pare-feu : ouverture du port 80"
if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q "Status: active"; then
  sudo ufw allow 80/tcp
elif ! sudo iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null; then
  sudo iptables -I INPUT 1 -p tcp --dport 80 -j ACCEPT
  command -v netfilter-persistent >/dev/null 2>&1 && sudo netfilter-persistent save || true
fi

echo "==> Code"
if [ -d "$HOME/marazuliptv" ]; then
  git -C "$HOME/marazuliptv" pull --ff-only
else
  git clone --depth 1 https://github.com/edjoulie/marazuliptv "$HOME/marazuliptv"
fi

echo "==> Démarrage du relais"
cd "$HOME/marazuliptv/relay"
sudo docker compose up -d --build

sleep 5
echo "==> Test local :"
curl -fsS http://127.0.0.1/health && echo
echo "Relais prêt. Adresse publique : http://$(curl -fsS https://ifconfig.me 2>/dev/null || echo '<IP>')/health"
