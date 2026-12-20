#!/usr/bin/env bash
# Installation du relais marazuliptv sur une VM Ubuntu (Oracle Cloud ARM).
# Usage : curl -fsSL https://raw.githubusercontent.com/edjoulie/marazuliptv/main/relay/install.sh | bash
set -euo pipefail

echo "==> Paquets (Docker, git)"
sudo DEBIAN_FRONTEND=noninteractive apt-get update -y
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y docker.io docker-compose-v2 git iptables-persistent

echo "==> Pare-feu de la VM : ouverture du port 80"
if ! sudo iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null; then
  sudo iptables -I INPUT 1 -p tcp --dport 80 -j ACCEPT
  sudo netfilter-persistent save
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

sleep 3
echo "==> Test local :"
curl -fsS http://127.0.0.1/health && echo
echo "Relais prêt. Adresse publique : http://$(curl -fsS https://ifconfig.me 2>/dev/null || echo '<IP>')/health"
