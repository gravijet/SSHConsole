'use strict';
const http = require('http');
const path = require('path');
const fs = require('fs');
const express = require('express');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');
const net = require('net');

const { Store } = require('./lib/store');
const sec = require('./lib/security');
const { SshManager } = require('./lib/ssh');
const sftpRouter = require('./lib/sftp');
const { Shares } = require('./lib/shares');
const { Inbox } = require('./lib/inbox');

const PORT = Number(process.env.PORT || 3099);
const HOST = process.env.HOST || '127.0.0.1';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const ALLOWED_EMAIL = String(process.env.ALLOWED_EMAIL || '').trim().toLowerCase();
const PUBLIC_ORIGIN = String(process.env.PUBLIC_ORIGIN || `http://127.0.0.1:${PORT}`).replace(/\/$/, '');
const SECURE = PUBLIC_ORIGIN.startsWith('https://');
const COOKIE = (SECURE ? '__Host-' : '') + 'wcsid';
const SESSION_IDLE = 12 * 3600 * 1000, SESSION_MAX = 7 * 24 * 3600 * 1000;
const ISSUER = 'Benjamin Console';

if (!ALLOWED_EMAIL) { console.error('ALLOWED_EMAIL is required'); process.exit(1); }

const store = new Store(DATA_DIR);
const manager = new SshManager(store);
const shares = new Shares(store, DATA_DIR, PUBLIC_ORIGIN);
const inbox = new Inbox(store, DATA_DIR, PUBLIC_ORIGIN);
const SETUP_FILE = path.join(DATA_DIR, 'setup-code.txt');

let setupCode = null;
function ensureSetupCode() {
  if (store.data.user) { try { fs.unlinkSync(SETUP_FILE); } catch {} setupCode = null; return; }
  setupCode = sec.newSetupCode();
  fs.writeFileSync(SETUP_FILE, setupCode + '\n', { mode: 0o600 });
}
ensureSetupCode();

// ---------- web sessions ----------
const webSessions = new Map();
function newWebSession(req) {
  const token = sec.randomToken(32);
  const s = { csrf: sec.randomToken(24), created: Date.now(), last: Date.now(), ip: clientIp(req), ua: String(req.headers['user-agent'] || '').slice(0, 160) };
  webSessions.set(token, s);
  return { token, s };
}
function parseCookies(h) {
  const out = {};
  for (const part of String(h || '').split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim(); }
  return out;
}
function getWebSession(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return null;
  const s = webSessions.get(token);
  if (!s) return null;
  const now = Date.now();
  if (now - s.last > SESSION_IDLE || now - s.created > SESSION_MAX) { webSessions.delete(token); return null; }
  s.last = now;
  return { token, s };
}
function setCookie(res, token) {
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MAX / 1000}${SECURE ? '; Secure' : ''}`);
}
function clearCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${SECURE ? '; Secure' : ''}`);
}
function clientIp(req) {
  const remote = req.socket.remoteAddress || '';
  const loop = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  return (loop && (req.headers['x-real-ip'] || '').toString().trim()) || remote;
}
// Country as reported by Cloudflare (nginx forwards CF-IPCountry as X-Country; only trusted from loopback).
const HOME_COUNTRY = (process.env.HOME_COUNTRY || 'AT').toUpperCase();
function clientCountry(req) {
  const remote = req.socket.remoteAddress || '';
  const loop = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  return String((loop && req.headers['x-country']) || '').trim().toUpperCase();
}
// Fail safe: anything that is not positively Austria (missing header, XX, T1 = Tor, ...) needs the second factor.
const needTotp = (req) => clientCountry(req) !== HOME_COUNTRY;

setInterval(() => {
  const now = Date.now();
  for (const [t, s] of webSessions) if (now - s.last > SESSION_IDLE || now - s.created > SESSION_MAX) webSessions.delete(t);
  loginLimiter.sweep(); tunnelLimiter.sweep(); shareLimiter.sweep(); pwLimiter.sweep(); pendingSetup.forEach((v, k) => { if (now - v.created > 10 * 60 * 1000) pendingSetup.delete(k); });
}, 60000).unref();

// ---------- limits ----------
const loginLimiter = new sec.FailureLimiter({ max: 5, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 });
const globalLimiter = new sec.FailureLimiter({ max: 60, windowMs: 60 * 60 * 1000, blockMs: 10 * 60 * 1000 });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const pendingSetup = new Map();

// ---------- app ----------
const app = express();
app.disable('x-powered-by');
app.set('etag', false);

app.use((req, res, next) => {
  const wsOrigin = PUBLIC_ORIGIN.replace(/^http/, 'ws');
  res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' ${wsOrigin}; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), clipboard-read=(self), clipboard-write=(self)');
  if (SECURE) res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
});

const json = express.json({ limit: '64kb' });

function originOk(req) {
  const o = req.headers.origin;
  return !!o && o === PUBLIC_ORIGIN;
}
function requireAuth(req, res, next) {
  const ws = getWebSession(req);
  if (!ws) return res.status(401).json({ error: 'Not logged in' });
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    if (!originOk(req) || !sec.safeEqual(req.headers['x-csrf'] || '', ws.s.csrf)) return res.status(403).json({ error: 'CSRF check failed' });
  }
  req.web = ws; next();
}
function requireOrigin(req, res, next) { if (!originOk(req)) return res.status(403).json({ error: 'Invalid origin' }); next(); }

const emailMatches = (e) => String(e || '').trim().toLowerCase() === ALLOWED_EMAIL;
const passwordPolicy = (pw) => typeof pw === 'string' && pw.length >= 12 && pw.length <= 256;

async function guard(req, res, key) {
  const ip = clientIp(req);
  const wait = Math.max(loginLimiter.blockedFor(ip), globalLimiter.blockedFor('*'));
  if (wait > 0) { res.status(429).json({ error: `Too many failed attempts. Try again in ${Math.ceil(wait / 60000)} min.` }); return false; }
  // global slow-down proportional to recent failures
  const g = globalLimiter.count('*');
  if (g > 5) await sleep(Math.min(g * 100, 3000));
  return true;
}
function failed(req, what) {
  const ip = clientIp(req);
  loginLimiter.fail(ip); globalLimiter.fail('*');
  store.audit('auth-fail', ip, what);
}

// ----- state -----
app.get('/api/state', (req, res) => {
  const ws = getWebSession(req);
  res.json({ setup: !store.data.user, loggedIn: !!ws, csrf: ws ? ws.s.csrf : undefined, email: ws ? ALLOWED_EMAIL : undefined, needTotp: needTotp(req), country: clientCountry(req) || '??' });
});

// ----- first-time setup: email + one-time setup code + new password -> TOTP enrolment -----
app.post('/api/setup/start', requireOrigin, json, async (req, res) => {
  if (store.data.user) return res.status(409).json({ error: 'Already set up' });
  if (!(await guard(req, res))) return;
  const { email, code, password } = req.body || {};
  const ok = emailMatches(email) && setupCode && sec.safeEqual(String(code || '').trim().toUpperCase(), setupCode);
  if (!ok) { failed(req, 'setup'); return res.status(401).json({ error: 'Wrong email or setup code' }); }
  if (!passwordPolicy(password)) return res.status(400).json({ error: 'Password must be at least 12 characters long' });
  const secret = sec.newTotpSecret();
  const uri = `otpauth://totp/${encodeURIComponent(ISSUER)}:${encodeURIComponent(ALLOWED_EMAIL)}?secret=${secret}&issuer=${encodeURIComponent(ISSUER)}&period=30&digits=6`;
  const token = sec.randomToken(24);
  pendingSetup.set(token, { pw: await sec.hashPassword(password), secret, created: Date.now(), tries: 0 });
  const qr = await QRCode.toDataURL(uri, { margin: 2, width: 220, errorCorrectionLevel: 'M' });
  res.json({ token, secret, uri, qr });
});

app.post('/api/setup/finish', requireOrigin, json, async (req, res) => {
  if (store.data.user) return res.status(409).json({ error: 'Already set up' });
  if (!(await guard(req, res))) return;
  const p = pendingSetup.get(String((req.body || {}).token));
  if (!p) return res.status(400).json({ error: 'Setup expired, please start again' });
  const step = sec.totpCheck(p.secret, (req.body || {}).totp);
  if (step < 0) {
    if (++p.tries >= 5) pendingSetup.delete(String(req.body.token));
    failed(req, 'setup-totp'); return res.status(401).json({ error: 'Wrong code' });
  }
  pendingSetup.delete(String(req.body.token));
  store.data.user = { email: ALLOWED_EMAIL, pw: p.pw, totp: { secret: p.secret, lastStep: step }, createdAt: Date.now() };
  store.flush(); ensureSetupCode();
  store.audit('setup-done', clientIp(req));
  const { token, s } = newWebSession(req); setCookie(res, token);
  res.json({ ok: true, csrf: s.csrf });
});

// ----- login -----
let dummyHash = null;
sec.hashPassword('dummy-password-for-timing').then(h => { dummyHash = h; });

app.post('/api/login', requireOrigin, json, async (req, res) => {
  if (!store.data.user) return res.status(409).json({ error: 'Not set up yet' });
  if (!(await guard(req, res))) return;
  const { email, password, totp } = req.body || {};
  const u = store.data.user;
  const emailOk = emailMatches(email);
  const pwOk = await sec.verifyPassword(String(password || ''), emailOk ? u.pw : dummyHash);
  const wantTotp = needTotp(req);
  const step = sec.totpCheck(u.totp.secret, totp, u.totp.lastStep);
  if (!(emailOk && pwOk && (!wantTotp || step >= 0))) {
    failed(req, 'login' + (wantTotp ? ' (2FA required, country ' + (clientCountry(req) || '??') + ')' : ''));
    return res.status(401).json({ error: 'Login failed' });
  }
  if (step >= 0) u.totp.lastStep = step;
  store.save();
  loginLimiter.reset(clientIp(req));
  const { token, s } = newWebSession(req); setCookie(res, token);
  store.audit('login', clientIp(req), `${clientCountry(req) || '??'}${wantTotp ? ' +2FA' : ''} ${s.ua}`);
  res.json({ ok: true, csrf: s.csrf });
});

app.post('/api/logout', requireAuth, (req, res) => {
  webSessions.delete(req.web.token); clearCookie(res); res.json({ ok: true });
});

app.post('/api/logout-all', requireAuth, (req, res) => {
  webSessions.clear(); manager.closeAll('Abmeldung aller Sitzungen'); clearCookie(res);
  store.audit('logout-all', clientIp(req)); res.json({ ok: true });
});

app.post('/api/password', requireAuth, json, async (req, res) => {
  if (!(await guard(req, res))) return;
  const { current, next, totp } = req.body || {};
  const u = store.data.user;
  const wantTotp = needTotp(req);
  const step = sec.totpCheck(u.totp.secret, totp, u.totp.lastStep);
  if (!(await sec.verifyPassword(String(current || ''), u.pw)) || (wantTotp && step < 0)) { failed(req, 'password-change'); return res.status(401).json({ error: 'Current password or code wrong' }); }
  if (!passwordPolicy(next)) return res.status(400).json({ error: 'New password must be at least 12 characters long' });
  u.pw = await sec.hashPassword(next); if (step >= 0) u.totp.lastStep = step; store.save();
  for (const t of [...webSessions.keys()]) if (t !== req.web.token) webSessions.delete(t);
  store.audit('password-change', clientIp(req)); res.json({ ok: true });
});

// ----- profiles / known hosts / audit -----
app.get('/api/profiles', requireAuth, (req, res) => res.json(store.data.profiles));
app.post('/api/profiles', requireAuth, json, (req, res) => {
  const b = req.body || {};
  const prof = {
    id: String(b.id || sec.randomToken(8)).slice(0, 32),
    name: String(b.name || '').slice(0, 80) || `${b.username}@${b.host}`,
    host: String(b.host || '').slice(0, 255), port: Number(b.port) || 22, username: String(b.username || '').slice(0, 128),
    legacy: !!b.legacy, startup: String(b.startup || '').slice(0, 500),
  };
  if (!prof.host || !prof.username) return res.status(400).json({ error: 'Host and user required' });
  const i = store.data.profiles.findIndex(x => x.id === prof.id);
  if (i >= 0) store.data.profiles[i] = prof; else { if (store.data.profiles.length >= 200) return res.status(400).json({ error: 'Too many profiles' }); store.data.profiles.push(prof); }
  store.save(); res.json(prof);
});
app.delete('/api/profiles/:id', requireAuth, (req, res) => {
  store.data.profiles = store.data.profiles.filter(x => x.id !== req.params.id); store.save(); res.json({ ok: true });
});
app.get('/api/snippets', requireAuth, (req, res) => res.json(store.data.snippets || []));
app.post('/api/snippets', requireAuth, json, (req, res) => {
  const b = req.body || {};
  const sn = { id: String(b.id || sec.randomToken(8)).slice(0, 32), name: String(b.name || '').trim().slice(0, 60), cmd: String(b.cmd || '').slice(0, 4000), enter: b.enter !== false };
  if (!sn.name || !sn.cmd.trim()) return res.status(400).json({ error: 'Name and command required' });
  const list = store.data.snippets = store.data.snippets || [];
  const i = list.findIndex(x => x.id === sn.id);
  if (i >= 0) list[i] = sn; else { if (list.length >= 100) return res.status(400).json({ error: 'Too many snippets' }); list.push(sn); }
  store.save(); res.json(sn);
});
app.delete('/api/snippets/:id', requireAuth, (req, res) => {
  store.data.snippets = (store.data.snippets || []).filter(x => x.id !== req.params.id); store.save(); res.json({ ok: true });
});
app.get('/api/knownhosts', requireAuth, (req, res) => res.json(store.data.knownHosts));
app.delete('/api/knownhosts', requireAuth, json, (req, res) => {
  delete store.data.knownHosts[String((req.body || {}).host)]; store.save(); res.json({ ok: true });
});
app.get('/api/audit', requireAuth, (req, res) => res.json(store.data.audit.slice(-100).reverse()));
app.get('/api/sessions', requireAuth, (req, res) => res.json(manager.list()));
app.delete('/api/sessions/:id', requireAuth, (req, res) => { const s = manager.get(req.params.id); if (s) s.close('Ended from the account dialog'); res.json({ ok: true }); });

// ----- share links (management) -----
app.get('/api/shares', requireAuth, (req, res) => res.json(shares.list.map(s => shares.view(s))));
app.post('/api/shares/:id/revoke', requireAuth, (req, res) => { if (!shares.revoke(req.params.id)) return res.status(404).json({ error: 'Link nicht gefunden' }); store.audit('share-revoke', clientIp(req), req.params.id.slice(0, 6)); res.json(shares.view(shares.find(req.params.id))); });
app.patch('/api/shares/:id', requireAuth, json, async (req, res) => {
  try {
    const b = req.body || {}, ch = {};
    if (b.max !== undefined) ch.max = Math.max(0, Math.min(100000, Number(b.max) | 0));
    if (b.hours !== undefined) ch.hours = Math.max(0, Math.min(24 * 3650, Number(b.hours) || 0));
    if (b.password !== undefined) ch.pw = b.password ? await sec.hashPassword(String(b.password).slice(0, 256)) : null;
    const s = shares.update(req.params.id, ch); if (!s) return res.status(404).json({ error: 'Link nicht gefunden' });
    store.audit('share-edit', clientIp(req), s.name); res.json(shares.view(s));
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.delete('/api/shares/:id', requireAuth, (req, res) => { shares.remove(req.params.id); res.json({ ok: true }); });

app.get('/api/inbox', requireAuth, (req, res) => res.json(inbox.list.map(l => inbox.view(l))));
app.post('/api/inbox', requireAuth, json, (req, res) => {
  const b = req.body || {};
  const l = inbox.create({ label: b.label, mb: Math.max(1, Math.min(4096, Number(b.mb) | 0 || 1024)), hours: Math.max(0, Math.min(24 * 3650, Number(b.hours) || 0)) });
  store.audit('inbox-create', clientIp(req), l.label); res.json(inbox.view(l));
});
app.post('/api/inbox/:id/close', requireAuth, (req, res) => { if (!inbox.close(req.params.id)) return res.status(404).json({ error: 'Link nicht gefunden' }); res.json(inbox.view(inbox.find(req.params.id))); });
app.delete('/api/inbox/:id', requireAuth, (req, res) => { inbox.remove(req.params.id); res.json({ ok: true }); });
app.delete('/api/inbox/:id/:fid', requireAuth, (req, res) => { inbox.removeFile(req.params.id, req.params.fid); res.json({ ok: true }); });
app.get('/api/inbox/:id/:fid', requireAuth, (req, res) => {
  const l = inbox.find(req.params.id), f = l && l.files.find(x => x.id === req.params.fid);
  if (!f) return res.status(404).json({ error: 'Datei nicht gefunden' });
  res.setHeader('Content-Type', 'application/octet-stream'); res.setHeader('Content-Disposition', disposition(f.name)); res.setHeader('Content-Length', f.size);
  fs.createReadStream(inbox.path(l, f)).on('error', () => res.destroy()).pipe(res);
});

app.use('/api/sftp', requireAuth, (req, res, next) => { if (req.method === 'POST' && /\/share$/.test(req.path)) store.audit('share-create', clientIp(req)); next(); }, sftpRouter(manager, shares, inbox));
// ----- Terminal-Zugang über 443 (client/ = bb, views/i.sh + i.ps1) -----
const ONETIME = process.env.ONETIME_FILE || '/etc/ssh/onetime/benj';   // gelesen von /usr/local/sbin/ssh-code-check (PAM)
const HOSTKEY = String(process.env.TUNNEL_HOSTKEY || 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGXZVhIDrMlJTgQ+RLu4xMTEVMFXy6IeEUVRaPG1QFVQ').trim();   // = client/main.go
const CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const INSTALL = { sh: fs.readFileSync(path.join(__dirname, 'views/i.sh'), 'utf8'), ps1: fs.readFileSync(path.join(__dirname, 'views/i.ps1'), 'utf8') };
function codeStatus() {
  try { const exp = Number(fs.readFileSync(ONETIME, 'utf8').split(' ')[0]) * 1000; return exp > Date.now() ? { expires: exp } : { expires: 0 }; } catch { return { expires: 0 }; }
}
app.get('/api/ssh-code', requireAuth, (req, res) => res.json(codeStatus()));
app.post('/api/ssh-code', requireAuth, json, (req, res) => {
  const min = Math.min(60, Math.max(1, Number(req.body && req.body.minutes) || 10));
  let code = ''; const rnd = require('crypto').randomBytes(64);
  for (const b of rnd) { if (b < 248) code += CODE_ABC[b % 31]; if (code.length === 12) break; }   // 248 = 8*31: ohne Verzerrung
  const exp = Math.floor(Date.now() / 1000) + min * 60;
  const hash = require('crypto').createHash('sha256').update(code).digest('hex');
  try { fs.writeFileSync(ONETIME + '.tmp', `${exp} ${hash}\n`, { mode: 0o600 }); fs.renameSync(ONETIME + '.tmp', ONETIME); }
  catch (e) { console.error('ssh-code', e.message); return res.status(500).json({ error: 'Code konnte nicht gespeichert werden' }); }
  store.audit('ssh-code', clientIp(req), `${min} Min`);
  res.json({ code: code.replace(/(....)(....)(....)/, '$1-$2-$3'), expires: exp * 1000 });
});
app.delete('/api/ssh-code', requireAuth, (req, res) => { try { fs.unlinkSync(ONETIME); } catch {} store.audit('ssh-code-off', clientIp(req), ''); res.json({ expires: 0 }); });
// curl … | sh  bzw. irm … | iex: dieselbe Adresse, PowerShell bekommt das .ps1
app.get(['/i', '/i/:code'], (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  if (code && !/^[A-Z0-9]{4}-?[A-Z0-9]{4}-?[A-Z0-9]{4}$/.test(code)) return res.status(404).type('text/plain').send('echo "Ungültiger Code" >&2; exit 1\n');
  const ps = /PowerShell/i.test(req.headers['user-agent'] || '');
  res.setHeader('Cache-Control', 'no-store');
  res.type('text/plain; charset=utf-8').send(INSTALL[ps ? 'ps1' : 'sh'].replaceAll('{{HOSTKEY}}', HOSTKEY).replaceAll('{{CODE}}', code ? (ps ? `'${code}'` : code) : ''));
});
app.get('/dl/:f', (req, res) => {
  if (!/^bb-(linux|darwin|windows)-(amd64|arm64)(\.exe)?$/.test(req.params.f)) return res.status(404).end();
  res.setHeader('Cache-Control', 'no-cache');
  res.download(path.join(__dirname, 'public/dl', req.params.f));
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// ----- public links (no login) -----
const shareLimiter = new sec.FailureLimiter({ max: 30, windowMs: 10 * 60 * 1000, blockMs: 30 * 60 * 1000 });   // unknown tokens
const pwLimiter = new sec.FailureLimiter({ max: 8, windowMs: 15 * 60 * 1000, blockMs: 30 * 60 * 1000 });       // wrong link passwords
// Link previews (messengers, social sites, crawlers) must not use up a download.
const PREVIEW_BOT = /bot\b|bot\/|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|slack|discord|skypeuripreview|linkedin|embedly|vkshare|pinterest|iframely|mattermost|nextcloud|redditbot|bingpreview|quora|outbrain|google-safety/i;
const ENDED = { used: 'Alle Downloads dieses Links sind aufgebraucht.', expired: 'Dieser Link ist abgelaufen.', revoked: 'Dieser Link wurde zurückgezogen.', open: 'Die Datei ist nicht mehr verfügbar.' };
const htmlEsc = (v) => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const disposition = (n) => `attachment; filename="${n.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(n)}`;
function plain(res, status, msg) {
  res.status(status).setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.end(msg + '\n');
}
function basicPassword(req) {
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(String(req.headers.authorization || '')); if (!m) return null;
  const s = Buffer.from(m[1], 'base64').toString('utf8'); const i = s.indexOf(':');
  return (i < 0 ? s : s.slice(i + 1)).slice(0, 256);
}
function parseRange(h, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(h || '').trim()); if (!m || (!m[1] && !m[2]) || !size) return { start: 0, end: size - 1, partial: false };
  let start, end = size - 1;
  if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], size - 1); } else start = Math.max(0, size - +m[2]);
  if (start > end) return null;
  return { start, end, partial: start > 0 || end < size - 1 };
}

// GET /s/<id>[/<name>] downloads immediately. HEAD and link previews never count; a broken download resumes via Range.
async function serveShare(req, res) {
  const ip = clientIp(req);
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (shareLimiter.blockedFor(ip) > 0) return plain(res, 429, 'Zu viele Anfragen, bitte später erneut versuchen.');
  const s = shares.find(String(req.params.id));
  if (!s) { shareLimiter.fail(ip); return plain(res, 404, 'Diesen Link gibt es nicht.'); }
  if (PREVIEW_BOT.test(String(req.headers['user-agent'] || ''))) return plain(res, 403, 'Download-Link. Zum Herunterladen im Browser öffnen.');
  const range = parseRange(req.headers.range, s.size);
  if (!range) { res.setHeader('Content-Range', `bytes */${s.size}`); return plain(res, 416, 'Ungültiger Bereich'); }
  const resume = range.start > 0 && shares.mayResume(s, ip);
  const st = shares.status(s);
  if (!s.stored || (st !== 'open' && !resume)) return plain(res, 410, ENDED[st]);
  if (s.pw) {
    const key = ip + ' ' + s.id;
    if (pwLimiter.blockedFor(key) > 0) return plain(res, 429, 'Zu viele falsche Passwörter, bitte später erneut versuchen.');
    const pw = basicPassword(req);
    if (pw == null || !await sec.verifyPassword(pw, s.pw)) {
      if (pw != null) { pwLimiter.fail(key); store.audit('share-pw-fail', ip, s.name); }
      res.setHeader('WWW-Authenticate', 'Basic realm="Passwort fuer diesen Download (Benutzername egal)", charset="UTF-8"');
      return plain(res, 401, 'Für diesen Download ist ein Passwort nötig.');
    }
  }
  res.setHeader('Content-Type', s.folder ? 'application/gzip' : 'application/octet-stream');
  res.setHeader('Content-Disposition', disposition(s.name));
  res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Content-Length', range.end - range.start + 1);
  if (range.partial) { res.status(206); res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${s.size}`); }
  if (req.method === 'HEAD') return res.end();
  const held = resume ? shares.hold(s) : shares.claim(s.id, ip);
  if (!held) { res.removeHeader('Content-Disposition'); res.removeHeader('Content-Range'); res.removeHeader('Content-Length'); return plain(res, 410, ENDED[shares.status(s)]); }
  if (!resume) store.audit('share-download', ip, `${s.name} (${s.downloads}${s.max ? '/' + s.max : ''})`);
  const rs = fs.createReadStream(shares.file(s), { start: range.start, end: range.end });
  let ended = false; const end = () => { if (!ended) { ended = true; shares.done(s); } };
  rs.on('error', () => { res.destroy(); end(); }); res.on('close', () => { rs.destroy(); end(); });
  rs.pipe(res);
}
app.get('/s/:id', serveShare);
app.get('/s/:id/:name', serveShare);

// Upload links: a bare page with a file picker; chunks go to /u/<id>/put.
const UPLOAD_PAGE = fs.readFileSync(path.join(__dirname, 'views', 'upload.html'), 'utf8');
function inboxGuard(req, res) {
  const ip = clientIp(req);
  if (shareLimiter.blockedFor(ip) > 0) { plain(res, 429, 'Zu viele Anfragen, bitte später erneut versuchen.'); return null; }
  const l = inbox.find(String(req.params.id));
  if (!l) { shareLimiter.fail(ip); plain(res, 404, 'Diesen Link gibt es nicht.'); return null; }
  if (!inbox.open(l)) { plain(res, 410, 'Dieser Upload-Link ist geschlossen oder abgelaufen.'); return null; }
  return l;
}
app.get('/u/:id', (req, res) => {
  const l = inboxGuard(req, res); if (!l) return;
  const left = l.max - inbox.used(l);
  const vars = { LABEL: htmlEsc(l.label || 'Dateien hochladen'), LEFT: Math.floor(left / 1048576), UNTIL: l.expires ? 'bis ' + htmlEsc(new Date(l.expires).toLocaleString('de-AT', { timeZone: 'Europe/Vienna', dateStyle: 'medium', timeStyle: 'short' })) : 'ohne Ablaufdatum' };
  res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.end(UPLOAD_PAGE.replace(/\{\{(\w+)\}\}/g, (m, k) => k in vars ? String(vars[k]) : m));
});
app.post('/u/:id/put', requireOrigin, express.raw({ type: () => true, limit: 9 * 1024 * 1024 }), async (req, res) => {
  const l = inboxGuard(req, res); if (!l) return;
  try {
    const f = await inbox.put(l, { fid: String(req.query.fid || ''), name: req.query.name, off: req.query.off, last: req.query.last === '1', body: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), ip: clientIp(req) });
    if (f.done) store.audit('inbox-upload', clientIp(req), `${f.name} (${f.size} B)`);
    res.json({ fid: f.id, size: f.size });
  } catch (e) { res.status(e.status || 400).json({ error: e.message, have: e.have }); }
});

// ----- static -----
const vendor = (rel) => path.join(__dirname, 'node_modules', rel);
const VENDOR = {
  '/vendor/xterm.js': vendor('@xterm/xterm/lib/xterm.js'),
  '/vendor/xterm.css': vendor('@xterm/xterm/css/xterm.css'),
  '/vendor/addon-fit.js': vendor('@xterm/addon-fit/lib/addon-fit.js'),
  '/vendor/addon-webgl.js': vendor('@xterm/addon-webgl/lib/addon-webgl.js'),
  '/vendor/addon-web-links.js': vendor('@xterm/addon-web-links/lib/addon-web-links.js'),
  '/vendor/addon-search.js': vendor('@xterm/addon-search/lib/addon-search.js'),
  '/vendor/addon-unicode11.js': vendor('@xterm/addon-unicode11/lib/addon-unicode11.js'),
  '/vendor/addon-clipboard.js': vendor('@xterm/addon-clipboard/lib/addon-clipboard.js'),
  '/vendor/addon-image.js': vendor('@xterm/addon-image/lib/addon-image.js'),
};
for (const [url, file] of Object.entries(VENDOR)) {
  app.get(url, (req, res) => { res.setHeader('Cache-Control', 'public, max-age=86400'); res.sendFile(file); });
}
app.use(express.static(path.join(__dirname, 'public'), { etag: true, maxAge: 0, index: 'index.html', dotfiles: 'ignore' }));

app.use((err, req, res, next) => {
  if (res.headersSent) return res.destroy();
  res.status(err.status || 500).json({ error: err.status && err.status < 500 ? err.message : 'Internal error' });
});

// ---------- http + websocket ----------
const server = http.createServer(app);
server.keepAliveTimeout = 65000;
server.on('connection', (sock) => sock.setNoDelay(true));

const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 4 * 1024 * 1024 });
server.on('upgrade', (req, socket, head) => {
  const reject = (code) => { socket.write(`HTTP/1.1 ${code}\r\nConnection: close\r\n\r\n`); socket.destroy(); };
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/tunnel') return tunnel(req, socket, head, reject);
  if (url.pathname !== '/ws') return reject('404 Not Found');
  if (req.headers.origin !== PUBLIC_ORIGIN) return reject('403 Forbidden');
  if (!getWebSession(req)) return reject('401 Unauthorized');
  wss.handleUpgrade(req, socket, head, (ws) => manager.handleSocket(ws, { ip: clientIp(req), sid: url.searchParams.get('sid') || null }));
});
// SSH über WebSocket (ProxyCommand public/tunnel.py) für Netze, die nur 443 erlauben. Keine Web-Anmeldung:
// sshd prüft selbst. Quelle 127.0.0.2, damit sshd/PAM das nicht als localhost (Passwort erlaubt) behandeln.
const TUNNEL_TO = { host: process.env.TUNNEL_HOST || '127.0.0.1', port: Number(process.env.TUNNEL_PORT || 22), localAddress: process.env.TUNNEL_FROM || '127.0.0.2' };
const tunnelLimiter = new sec.FailureLimiter({ max: 30, windowMs: 10 * 60 * 1000, blockMs: 30 * 60 * 1000 });
function tunnel(req, socket, head, reject) {
  const ip = clientIp(req);
  if (tunnelLimiter.blockedFor(ip)) return reject('429 Too Many Requests');
  tunnelLimiter.fail(ip); // zählt jede Verbindung, nicht nur Fehler
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; });
    const tcp = net.connect(TUNNEL_TO);
    tcp.setNoDelay(true);
    tcp.on('connect', () => console.log(`tunnel ${ip} -> sshd (lokaler Port ${tcp.localPort})`));
    tcp.on('data', (d) => { ws.send(d); if (ws.bufferedAmount > 4 << 20) tcp.pause(); });
    ws.on('message', (d) => { if (!tcp.write(d)) ws._socket.pause(); });
    tcp.on('drain', () => ws._socket.resume());
    const iv = setInterval(() => { if (ws.bufferedAmount < 1 << 20) tcp.resume(); }, 50);
    const end = () => { clearInterval(iv); tcp.destroy(); ws.terminate(); };
    tcp.on('close', end); tcp.on('error', end); ws.on('close', end); ws.on('error', end);
  });
}

setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false; try { ws.ping(); } catch {}
  }
}, 20000).unref();

server.listen(PORT, HOST, () => console.log(`Benjamin Console listening on ${HOST}:${PORT} (${PUBLIC_ORIGIN}) setup=${!store.data.user}`));

function shutdown() { try { store.flush(); } catch {} process.exit(0); }
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
