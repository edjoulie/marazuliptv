#!/bin/bash
# À coller dans Oracle : Create instance > Show advanced options > Management > "Paste cloud-init script".
# Installe et démarre le relais marazuliptv automatiquement au premier démarrage.
curl -fsSL https://raw.githubusercontent.com/edjoulie/marazuliptv/main/relay/install.sh -o /tmp/install.sh
sudo -u ubuntu -H bash /tmp/install.sh > /var/log/marazul-install.log 2>&1
