'use strict';
const express = require('express');

const S_IFMT = 0o170000, S_IFDIR = 0o040000, S_IFLNK = 0o120000, S_IFREG = 0o100000;
const MAX_UPLOAD_CHUNK = 9 * 1024 * 1024;

const p = (fn) => new Promise((resolve, reject) => fn((err, r) => err ? reject(err) : resolve(r)));
const kind = (mode) => ((mode & S_IFMT) === S_IFDIR ? 'dir' : (mode & S_IFMT) === S_IFLNK ? 'link' : (mode & S_IFMT) === S_IFREG ? 'file' : 'other');
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const parentOf = (path) => path.replace(/\/+$/, '').replace(/\/[^/]*$/, '') || '/';
const baseOf = (path) => path.split('/').filter(Boolean).pop() || '';
const validName = (n) => typeof n === 'string' && n && n !== '.' && n !== '..' && !n.includes('/') && !n.includes('\0');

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

module.exports = function sftpRouter(manager, shares) {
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
      if (req.query.names) { try { names = JSON.parse(String(req.query.names)); } catch {} if (!Array.isArray(names) || !names.length || !names.every(validName)) throw new Error('Ungültige Auswahl'); }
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
      default: throw new Error('Unbekannte Aktion');
    }
    res.json({ ok: true });
  }));

  r.post('/:sid/share', express.json({ limit: '8kb' }), wrap(async (req, res, sftp) => {
    const { path } = req.body || {};
    const max = Math.max(0, Math.min(1000, Number(req.body.max) | 0));
    const hours = Math.max(0, Math.min(24 * 90, Number(req.body.hours) || 0));
    if (typeof path !== 'string' || !path) throw new Error('Pfad fehlt');
    const real = await p(cb => sftp.realpath(path, cb));
    const st = await p(cb => sftp.stat(real, cb));
    const folder = kind(st.mode) === 'dir';
    if (!folder && kind(st.mode) !== 'file') throw new Error('Nur Dateien und Ordner können geteilt werden');
    const name = baseOf(real) || 'root';
    const readable = folder ? await tarStream(req.sess, parentOf(real), [name]) : sftp.createReadStream(real, { highWaterMark: 256 * 1024 });
    const s = await shares.create({ readable, name: folder ? name + '.tar.gz' : name, source: `${req.sess.username}@${req.sess.host}:${real}`, folder, knownSize: folder ? null : st.size, max, hours });
    res.json(shares.view(s));
  }));

  return r;
};
