'use strict';
const express = require('express');
const fs = require('fs');
const { hashPassword } = require('./security');

const S_IFMT = 0o170000, S_IFDIR = 0o040000, S_IFLNK = 0o120000, S_IFREG = 0o100000;
const MAX_UPLOAD_CHUNK = 9 * 1024 * 1024;

const p = (fn) => new Promise((resolve, reject) => fn((err, r) => err ? reject(err) : resolve(r)));
const kind = (mode) => ((mode & S_IFMT) === S_IFDIR ? 'dir' : (mode & S_IFMT) === S_IFLNK ? 'link' : (mode & S_IFMT) === S_IFREG ? 'file' : 'other');
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const parentOf = (path) => path.replace(/\/+$/, '').replace(/\/[^/]*$/, '') || '/';
const baseOf = (path) => path.split('/').filter(Boolean).pop() || '';
const validName = (n) => typeof n === 'string' && n && n !== '.' && n !== '..' && !n.includes('/') && !n.includes('\0');
// relative path inside a folder (search results): no absolute paths, no "..", no empty parts
const validRel = (n) => typeof n === 'string' && n.length < 4096 && !n.startsWith('/') && n.split('/').every(validName);

function errMsg(e) {
  if (e && e.code === 2) return 'Nicht gefunden';
  if (e && e.code === 3) return 'Zugriff verweigert';
  if (e && e.code === 4 && /exist/i.test(e.message || '')) return 'Existiert bereits';
  return (e && e.message) || 'Fehler';
}

async function rmrf(sftp, path) {
  const st = await p(cb => sftp.lstat(path, cb));
  if (kind(st.mode) !== 'dir') return p(cb => sftp.unlink(path, cb));
  const list = await p(cb => sftp.readdir(path, cb));
  for (const e of list) if (e.filename !== '.' && e.filename !== '..') await rmrf(sftp, path.replace(/\/$/, '') + '/' + e.filename);
  return p(cb => sftp.rmdir(path, cb));
}

/** Runs a command over the session's SSH connection; resolves with its exit code and stderr. */
async function run(sess, cmd) {
  const stream = await sess.exec(cmd);
  let err = '';
  stream.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
  stream.resume();
  const code = await new Promise((resolve) => stream.on('exit', (c) => resolve(c)).on('close', () => resolve(-1)));
  if (code !== 0) throw new Error(err.trim().split('\n').pop() || `Befehl fehlgeschlagen (${code})`);
}

/** Runs a command and returns its stdout (capped at `max` bytes). */
async function runOut(sess, cmd, { max = 2 * 1024 * 1024, ok = [0] } = {}) {
  const stream = await sess.exec(cmd);
  const out = []; let len = 0, err = '';
  stream.on('data', (d) => { if (len < max) { out.push(d); len += d.length; } });
  stream.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
  const code = await new Promise((resolve) => stream.on('exit', (c) => resolve(c)).on('close', () => resolve(-1)));
  if (!ok.includes(code)) throw new Error(err.trim().split('\n').pop() || `Befehl fehlgeschlagen (${code})`);
  return Buffer.concat(out).toString('utf8').slice(0, max);
}

/** tar.gz of `names` inside `dir`, as a readable stream that errors when tar fails. */
async function tarStream(sess, dir, names) {
  const stream = await sess.exec(`tar -czf - -C ${shq(dir)} -- ${names.map(shq).join(' ')}`);
  let err = '';
  stream.stderr.on('data', (d) => { if (err.length < 2000) err += d; });
  stream.on('exit', (code) => { if (code && code !== 1) stream.destroy(new Error(err.trim().split('\n').pop() || 'Archiv fehlgeschlagen')); });
  return stream;
}

const EXTRACT = [
  [/\.(tar\.gz|tgz|tar\.bz2|tbz2?|tar\.xz|txz|tar\.zst|tar)$/i, (f) => `tar -xf ${shq(f)}`],
  [/\.zip$/i, (f) => `unzip -q -n ${shq(f)}`],
];

module.exports = function sftpRouter(manager, shares, inbox) {
  const r = express.Router({ mergeParams: true });

  r.use('/:sid', (req, res, next) => {
    const s = manager.get(req.params.sid);
    if (!s) return res.status(404).json({ error: 'Sitzung nicht gefunden' });
    req.sess = s; next();
  });

  const wrap = (fn) => async (req, res) => {
    try { await fn(req, res, await req.sess.sftp()); }
    catch (e) { if (!res.headersSent) res.status(400).json({ error: errMsg(e) }); else res.destroy(); }
  };

  r.get('/:sid/list', wrap(async (req, res, sftp) => {
    let path = String(req.query.path || '.');
    path = await p(cb => sftp.realpath(path, cb));
    const list = await p(cb => sftp.readdir(path, cb));
    const entries = await Promise.all(list.filter(e => e.filename !== '.' && e.filename !== '..').map(async (e) => {
      const a = e.attrs; let type = kind(a.mode), target = null;
      if (type === 'link') {
        try { const st = await p(cb => sftp.stat(path.replace(/\/$/, '') + '/' + e.filename, cb)); target = kind(st.mode); } catch { target = 'broken'; }
      }
      return { name: e.filename, type, target, size: a.size, mtime: a.mtime, mode: a.mode & 0o7777, uid: a.uid, gid: a.gid };
    }));
    res.json({ path, entries });
  }));

  // ?path=<file>  |  ?path=<folder>&archive=1  |  ?path=<parent folder>&names=["a","b"] (several entries as one tar.gz)
  r.get('/:sid/download', async (req, res) => {
    try {
      const path = String(req.query.path || '');
      if (!path) throw new Error('Pfad fehlt');
      const disp = (n) => `attachment; filename="${n.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(n)}`;
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/octet-stream');
      let names = null;
      if (req.query.names) { try { names = JSON.parse(String(req.query.names)); } catch {} if (!Array.isArray(names) || !names.length || !names.every(validRel)) throw new Error('Ungültige Auswahl'); }
      if (req.query.archive || names) {
        const dir = names ? path : parentOf(path);
        const stream = await tarStream(req.sess, dir, names || [baseOf(path)]);
        res.setHeader('Content-Disposition', disp((names ? (names.length === 1 ? names[0] : (baseOf(dir) || 'auswahl')) : baseOf(path)) + '.tar.gz'));
        stream.on('error', () => res.destroy());
        stream.pipe(res); res.on('close', () => stream.close());
        return;
      }
      const name = baseOf(path) || 'download';
      const sftp = await req.sess.sftp();
      const st = await p(cb => sftp.stat(path, cb));
      if (kind(st.mode) === 'dir') throw new Error('Das ist ein Ordner (als Archiv herunterladen)');
      res.setHeader('Content-Length', st.size);
      res.setHeader('Content-Disposition', disp(name));
      const rs = sftp.createReadStream(path, { highWaterMark: 256 * 1024 });
      rs.on('error', () => res.destroy());
      rs.pipe(res); res.on('close', () => rs.destroy());
    } catch (e) { if (!res.headersSent) res.status(400).json({ error: errMsg(e) }); else res.destroy(); }
  });

  r.post('/:sid/upload', express.raw({ type: () => true, limit: MAX_UPLOAD_CHUNK }), wrap(async (req, res, sftp) => {
    const path = String(req.query.path || ''); const offset = Number(req.query.offset) || 0;
    if (!path || path.endsWith('/')) throw new Error('Pfad fehlt');
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    // offset 0 + excl=1: create only, never overwrite (used by "new file")
    const flags = offset !== 0 ? 'r+' : req.query.excl ? 'wx' : 'w';
    const handle = await p(cb => sftp.open(path, flags, 0o644, cb));
    try {
      let written = 0;
      while (written < body.length) {
        const len = Math.min(body.length - written, 256 * 1024);
        await p(cb => sftp.write(handle, body, written, len, offset + written, cb));
        written += len;
      }
    } finally { await p(cb => sftp.close(handle, cb)).catch(() => {}); }
    res.json({ ok: true, written: body.length });
  }));

  r.post('/:sid/op', express.json({ limit: '64kb' }), wrap(async (req, res, sftp) => {
    const { op, path, to, mode } = req.body || {};
    if (typeof path !== 'string' || !path) throw new Error('Pfad fehlt');
    const needTo = () => { if (typeof to !== 'string' || !to) throw new Error('Ziel fehlt'); };
    switch (op) {
      case 'mkdir': await p(cb => sftp.mkdir(path, cb)); break;
      case 'rename': needTo(); await p(cb => sftp.rename(path, to, cb)); break;
      case 'copy': needTo(); await run(req.sess, `cp -a -n -- ${shq(path)} ${shq(to)}`); break;
      case 'delete': await rmrf(sftp, path); break;
      case 'chmod': { const m = parseInt(String(mode), 8); if (!(m >= 0 && m <= 0o7777)) throw new Error('Ungültige Rechte'); await p(cb => sftp.chmod(path, m, cb)); break; }
      case 'symlink': needTo(); await p(cb => sftp.symlink(to, path, cb)); break;
      case 'extract': {
        const rule = EXTRACT.find(([re]) => re.test(path));
        if (!rule) throw new Error('Unbekanntes Archivformat');
        await run(req.sess, `cd ${shq(parentOf(path))} && ${rule[1](baseOf(path))}`);
        break;
      }
      case 'archive': {   // pack `names` (inside folder `path`) into `to` (.tar.gz or .zip) in the same folder
        const names = req.body.names;
        if (!Array.isArray(names) || !names.length || !names.every(validRel) || !validName(to)) throw new Error('Ungültige Auswahl');
        const zip = /\.zip$/i.test(to);
        await run(req.sess, `cd ${shq(path)} && ${zip ? `zip -q -r -y ${shq(to)}` : `tar -czf ${shq(to)} --`} ${names.map(shq).join(' ')}`);
        break;
      }
      case 'fetch': {     // the server downloads a URL into folder `path`
        let u; try { u = new URL(String(req.body.url || '')); } catch { throw new Error('Ungültige Adresse'); }
        if (!/^https?:$/.test(u.protocol)) throw new Error('Nur http und https');
        const name = validName(to) ? to : (decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '') || 'download').replace(/[\/\0]/g, '_');
        if (!validName(name)) throw new Error('Ungültiger Dateiname');
        const dest = shq(path.replace(/\/$/, '') + '/' + name);
        await run(req.sess, `if command -v curl >/dev/null; then curl -fsSL --max-time 580 --proto =http,https -o ${dest} -- ${shq(u.href)}; else wget -q -T 580 -O ${dest} -- ${shq(u.href)}; fi`);
        return res.json({ ok: true, name });
      }
      case 'info': {      // owner, group, size (folders: recursive), sha256 on request
        const out = await runOut(req.sess, `stat -c '%U:%G' -- ${shq(path)}; ${req.body.size ? `du -sb -- ${shq(path)} 2>/dev/null | cut -f1` : 'echo'}; ${req.body.hash ? `sha256sum -- ${shq(path)} | cut -d' ' -f1` : 'echo'}`, { ok: [0, 1] });
        const [owner, size, hash] = out.split('\n');
        return res.json({ owner, size: size ? Number(size) : null, sha256: hash || null });
      }
      case 'chmodr': { const m = String(mode); if (!/^[0-7]{3,4}$/.test(m)) throw new Error('Ungültige Rechte'); await run(req.sess, `chmod -R ${m} -- ${shq(path)}`); break; }
      case 'touch': await run(req.sess, `touch -- ${shq(path)}`); break;
      default: throw new Error('Unbekannte Aktion');
    }
    res.json({ ok: true });
  }));

  // recursive name search below `path` (GNU find), max 1000 hits
  r.get('/:sid/search', wrap(async (req, res, sftp) => {
    const q = String(req.query.q || '').trim();
    if (!q || q.length > 200) throw new Error('Suchbegriff fehlt');
    const path = await p(cb => sftp.realpath(String(req.query.path || '.'), cb));
    const glob = /[*?[]/.test(q) ? q : `*${q}*`;
    const out = await runOut(req.sess, `timeout 20 find ${shq(path)} -mindepth 1 -xdev -iname ${shq(glob)} -printf '%y\\t%s\\t%T@\\t%m\\t%P\\0' 2>/dev/null | head -z -n 1000`, { ok: [0, 1, 124] });
    const T = { d: 'dir', f: 'file', l: 'link' };
    const entries = out.split('\0').filter(Boolean).map(line => {
      const [y, size, mt, mode, name] = line.split('\t');
      return { name, type: T[y] || 'other', target: null, size: +size, mtime: Math.floor(+mt), mode: parseInt(mode, 8) };
    }).filter(e => e.name && validRel(e.name));
    res.json({ path, q, entries, capped: entries.length >= 1000 });
  }));

  // file from an upload link into folder `path` of this session
  r.post('/:sid/import', express.json({ limit: '8kb' }), wrap(async (req, res, sftp) => {
    const { id, fid, path } = req.body || {};
    const l = inbox.find(String(id)), f = l && l.files.find(x => x.id === fid);
    if (!f) throw new Error('Datei nicht gefunden');
    if (!f.done) throw new Error('Upload ist noch nicht fertig');
    const dir = await p(cb => sftp.realpath(String(path || '.'), cb));
    let name = f.name, n = 1;
    const exists = async (nm) => { try { await p(cb => sftp.stat(dir.replace(/\/$/, '') + '/' + nm, cb)); return true; } catch { return false; } };
    while (await exists(name)) { const m = f.name.match(/^(.*?)(\.[^.]+)?$/); name = `${m[1]} (${++n})${m[2] || ''}`; }
    const target = dir.replace(/\/$/, '') + '/' + name;
    await new Promise((resolve, reject) => {
      const ws = sftp.createWriteStream(target, { flags: 'wx', mode: 0o644 });
      ws.on('error', reject).on('close', resolve);
      fs.createReadStream(inbox.path(l, f)).on('error', reject).pipe(ws);
    });
    res.json({ ok: true, name });
  }));

  r.post('/:sid/share', express.json({ limit: '8kb' }), wrap(async (req, res, sftp) => {
    const { path, names } = req.body || {};
    const max = Math.max(0, Math.min(100000, Number(req.body.max) | 0));
    const hours = Math.max(0, Math.min(24 * 3650, Number(req.body.hours) || 0));
    const pw = req.body.password ? await hashPassword(String(req.body.password).slice(0, 256)) : null;
    if (typeof path !== 'string' || !path) throw new Error('Pfad fehlt');
    if (names) {   // several entries of folder `path` as one archive
      if (!Array.isArray(names) || !names.length || !names.every(validRel)) throw new Error('Ungültige Auswahl');
      const dir = await p(cb => sftp.realpath(path, cb));
      const label = names.length === 1 ? baseOf(names[0]) : (baseOf(dir) || 'auswahl');
      const s = await shares.create({ readable: await tarStream(req.sess, dir, names), name: label + '.tar.gz', source: `${req.sess.username}@${req.sess.host}:${dir}/{${names.join(',')}}`, folder: true, knownSize: null, max, hours, pw });
      return res.json(shares.view(s));
    }
    const real = await p(cb => sftp.realpath(path, cb));
    const st = await p(cb => sftp.stat(real, cb));
    const folder = kind(st.mode) === 'dir';
    if (!folder && kind(st.mode) !== 'file') throw new Error('Nur Dateien und Ordner können geteilt werden');
    const name = baseOf(real) || 'root';
    const readable = folder ? await tarStream(req.sess, parentOf(real), [name]) : sftp.createReadStream(real, { highWaterMark: 256 * 1024 });
    const s = await shares.create({ readable, name: folder ? name + '.tar.gz' : name, source: `${req.sess.username}@${req.sess.host}:${real}`, folder, knownSize: folder ? null : st.size, max, hours, pw });
    res.json(shares.view(s));
  }));

  return r;
};
