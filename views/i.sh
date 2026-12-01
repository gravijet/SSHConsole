#!/bin/sh
# SSH über Port 443: curl -fsSL https://ssh.benjaminberger.at/i | sh
set -e
H=ssh.benjaminberger.at
case "$(uname -s)" in Linux) os=linux;; Darwin) os=darwin;; *) echo "System nicht unterstützt: $(uname -s)" >&2; exit 1;; esac
case "$(uname -m)" in x86_64|amd64) a=amd64;; aarch64|arm64) a=arm64;; *) echo "CPU nicht unterstützt: $(uname -m)" >&2; exit 1;; esac
if [ -w /usr/local/bin ]; then D=/usr/local/bin; else D="$HOME/.local/bin"; fi
mkdir -p "$D"
if command -v curl >/dev/null; then curl -fsSL "https://$H/dl/bb-$os-$a" -o "$D/bb.new"; else wget -qO "$D/bb.new" "https://$H/dl/bb-$os-$a"; fi
chmod +x "$D/bb.new" && mv -f "$D/bb.new" "$D/bb"
case ":$PATH:" in *":$D:"*) ;; *)
  for f in "$HOME/.profile" "$HOME/.bashrc" "$HOME/.zshrc"; do
    { [ -e "$f" ] || [ "$f" = "$HOME/.profile" ]; } && ! grep -qs "$D" "$f" && echo "export PATH=\"$D:\$PATH\"" >> "$f"
  done;;
esac
# Auch normales ssh/scp/sftp/git: ssh bb
mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"
grep -qs "^$H {{HOSTKEY}}" "$HOME/.ssh/known_hosts" || echo "$H {{HOSTKEY}}" >> "$HOME/.ssh/known_hosts"
grep -qs '^Host bb$' "$HOME/.ssh/config" || printf '\nHost bb\n    HostName %s\n    User benj\n    HostKeyAlias %s\n    ProxyCommand "%s/bb" proxy\n    ServerAliveInterval 30\n' "$H" "$H" "$D" >> "$HOME/.ssh/config"
chmod 600 "$HOME/.ssh/config"
echo "bb installiert ($D/bb). Später einfach: bb   (oder ssh bb, scp datei bb:)"
exec "$D/bb" {{CODE}} </dev/tty
