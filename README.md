# SSH Console

Web SSH gateway: https://ssh.benjaminberger.at - SSH in the browser (port 443), for networks that block outgoing port 22.

- Node 22, `express`, `ws`, `ssh2`; frontend: xterm.js (served locally, no CDN), plain HTML/CSS/JS, German UI. Fonts Archivo + Red Hat Mono (OFL, self-hosted in `public/fonts`).
- File explorer (SFTP): single click opens folders, text files open in the editor, images in a preview; context menu, multi-select, cut/copy/paste, drag to move, upload by drag and drop, multi-selection download as one tar.gz, extract archives, keyboard navigation.
- Download links: `POST /api/sftp/:sid/share` copies a file (folder or selection as .tar.gz) to `$DATA_DIR/shares`. `/s/<token>/<name>` downloads immediately, without a page. Limit, expiry and an optional password (HTTP Basic, any user name) can be changed later (`PATCH /api/shares/:id`). HEAD requests and messenger/crawler previews do not count; a broken download can be resumed with Range from the same address for 6 hours. Limits: 4 GB per link, 12 GB in total, 5 GB disk always kept free.
- Upload links: `/u/<token>` is a bare upload page; files arrive in 8 MB chunks in `$DATA_DIR/inbox` (per-link MB limit, expiry, 12 GB total). From the Links dialog they can be downloaded or copied straight into the open SFTP folder.
- File panel extras: recursive search (`GET /api/sftp/:sid/search`, GNU find), properties with owner, folder size and SHA-256, pack selection as .tar.gz/.zip, download a URL on the server (curl/wget), recursive chmod.
- Terminal-SSH over 443 (no browser): `wss://…/tunnel` pipes raw bytes to sshd (source 127.0.0.2, so sshd/PAM do not treat it as localhost: key or one-time code only). Client `bb` (Go, `client/`, static, no Python/OpenSSH needed): `bb` connects (keys from ~/.ssh, else asks for a code), `bb CODE` uses a one-time code, `bb proxy` is the OpenSSH ProxyCommand (`ssh bb`, `scp x bb:`). Host key is pinned in `client/main.go` and `server.js`.
  - Install + connect: `curl -fsSL https://ssh.benjaminberger.at/i | sh` (Linux/macOS) or `powershell -c "irm https://ssh.benjaminberger.at/i | iex"` (Windows, also from cmd); same URL, PowerShell user agent gets `views/i.ps1`. `/i/<CODE>` embeds a one-time code.
  - Menu -> Terminal-Zugang creates one-time codes (`POST /api/ssh-code`), written to `/etc/ssh/onetime/benj` (dir root:webconsole 2770, `ReadWritePaths` in the unit), checked by `/usr/local/sbin/ssh-code-check`.
  - Build binaries after changes: `client/build.sh` (needs Go) -> `public/dl/` (not in git).
  - Max 30 tunnel connections per IP per 10 min (fail2ban ignores 127.0.0.0/8).
- First login: email + setup code (`/var/lib/webconsole/setup-code.txt`) + password, then set up 2FA (TOTP).
- Login: password; the **2FA code is only required if the request does not come from Austria** (Cloudflare `CF-IPCountry` -> nginx -> `X-Country`; if the header is missing, 2FA is required).
- SSH passwords/keys are never stored; host keys are remembered per host:port (TOFU, warning on change).

## Operation
    systemctl status webconsole        journalctl -u webconsole -f
    sudo systemctl restart webconsole  # logs out all browsers, ends SSH sessions
    sudo cat /var/lib/webconsole/setup-code.txt   # only while no account exists

Data: `/var/lib/webconsole/data.json` (0600, user `webconsole`).
Forgot password/2FA: stop the service, delete `data.json` (or set `"user": null`), start it -> new setup code.
Configuration: `deploy/webconsole.service` (environment variables), `deploy/ssh.benjaminberger.at.nginx` + `deploy/console-proxy-headers.conf` (to `/etc/nginx/sites-enabled/` and `/etc/nginx/snippets/`).

## Test
    node test/e2e.js <baseUrl> <setup-code-file> <ssh-port> <private-key>   # against a fresh instance with its own DATA_DIR/PORT/PUBLIC_ORIGIN and ALLOWED_EMAIL=demo@example.com (or set TEST_EMAIL)
