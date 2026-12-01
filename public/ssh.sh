#!/bin/sh
# Einrichtung: curl -fsSL https://ssh.benjaminberger.at/ssh.sh | sh   danach: ssh bb
# SSH läuft dann über HTTPS (Port 443), funktioniert auch in Netzen, die Port 22 sperren.
set -e
command -v python3 >/dev/null || { echo "python3 fehlt" >&2; exit 1; }
mkdir -p ~/.ssh && chmod 700 ~/.ssh
curl -fsSL https://ssh.benjaminberger.at/tunnel.py -o ~/.ssh/bb-tunnel.py
touch ~/.ssh/config && chmod 600 ~/.ssh/config
if ! grep -q '^Host bb$' ~/.ssh/config; then
  printf '\nHost bb\n    HostName ssh.benjaminberger.at\n    User benj\n    ProxyCommand python3 ~/.ssh/bb-tunnel.py\n    ServerAliveInterval 30\n' >> ~/.ssh/config
fi
echo "Fertig. Verbinden mit:  ssh bb"
