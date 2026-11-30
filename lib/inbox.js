'use strict';
// Upload links: other people send files to DATA_DIR/inbox/<link id>/<file id> without logging in.
// Uploads arrive in chunks (Cloudflare caps a request at 100 MB), append-only, with a byte budget per link.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { diskFree, MIN_FREE } = require('./shares');

const MAX_LINK = 4 * 1024 ** 3;
const MAX_TOTAL = 12 * 1024 ** 3;
const MAX_FILES = 500;
const KEEP_ENDED = 30 * 24 * 3600 * 1000;
const tok = (n = 18) => crypto.randomBytes(n).toString('base64url');
const cleanName = (n) => String(n || '').normalize('NFC').replace(/[\x00-\x1f\x7f/\\]/g, '_').replace(/^\.+/, '_').trim().slice(0, 200) || 'datei';

class Inbox {
  constructor(store, dataDir, origin) {
    this.store = store; this.origin = origin;
    this.dir = path.join(dataDir, 'inbox');
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (!Array.isArray(store.data.inbox)) store.data.inbox = [];
    this.writing = new Set();           // file ids with a chunk in flight (no concurrent appends)
    this.sweep();
    setInterval(() => this.sweep(), 60000).unref();
  }
  get list() { return this.store.data.inbox; }
  find(id) { return this.list.find(l => l.id === id); }
  open(l, now = Date.now()) { return !l.closed && !(l.expires && now >= l.expires); }
  used(l) { return l.files.reduce((a, f) => a + f.size, 0); }
  usedAll() { return this.list.reduce((a, l) => a + this.used(l), 0); }
  path(l, f) { return path.join(this.dir, l.id, f.id); }
  view(l) {
    return { id: l.id, url: `${this.origin}/u/${l.id}`, label: l.label, created: l.created, expires: l.expires, max: l.max, used: this.used(l),
      open: this.open(l), files: l.files.map(f => ({ id: f.id, name: f.name, size: f.size, done: f.done, t: f.t, ip: f.ip })) };
  }
  create({ label, mb, hours }) {
    const l = { id: tok(), label: String(label || '').slice(0, 120), created: Date.now(), expires: hours ? Date.now() + hours * 3600 * 1000 : null,
      max: Math.max(1, Math.min(MAX_LINK, (mb || 1024) * 1048576)), files: [], closed: false };
    fs.mkdirSync(path.join(this.dir, l.id), { mode: 0o700 });
    this.list.unshift(l); this.store.save(); return l;
  }
  close(id) { const l = this.find(id); if (!l) return false; l.closed = true; this.store.save(); return true; }
  remove(id) {
    const l = this.find(id); if (!l) return false;
    this.store.data.inbox = this.list.filter(x => x !== l); this.store.save();
    fs.rm(path.join(this.dir, l.id), { recursive: true, force: true }, () => {}); return true;
  }
  removeFile(id, fid) {
    const l = this.find(id), f = l && l.files.find(x => x.id === fid); if (!f) return false;
    l.files = l.files.filter(x => x !== f); this.store.save(); fs.rm(this.path(l, f), { force: true }, () => {}); return true;
  }

  /**
   * Appends one chunk. `fid` empty = new file (returns its id). `off` must equal the bytes stored so far.
   * `body` is a Buffer (<= 9 MB, enforced by the router).
   */
  async put(l, { fid, name, off, last, body, ip }) {
    if (!this.open(l)) throw Object.assign(new Error('Dieser Upload-Link ist geschlossen'), { status: 410 });
    let f;
    if (!fid) {
      if (l.files.length >= MAX_FILES) throw new Error('Zu viele Dateien für diesen Link');
      f = { id: tok(12), name: cleanName(name), size: 0, done: false, t: Date.now(), ip: String(ip || '').slice(0, 64) };
    } else {
      f = l.files.find(x => x.id === fid);
      if (!f || f.done) throw new Error('Unbekannte oder schon fertige Datei');
    }
    if ((Number(off) || 0) !== f.size) throw Object.assign(new Error('Falsche Position'), { status: 409, have: f.size });
    if (this.used(l) + body.length > l.max) throw Object.assign(new Error(`Limit des Links erreicht (${Math.round(l.max / 1048576)} MB)`), { status: 413 });
    if (this.usedAll() + body.length > MAX_TOTAL || diskFree(this.dir) - body.length < MIN_FREE) throw Object.assign(new Error('Kein Speicherplatz mehr frei'), { status: 507 });
    if (this.writing.has(f.id)) throw Object.assign(new Error('Gleichzeitiger Upload'), { status: 409 });
    this.writing.add(f.id);
    try {
      if (!fid) l.files.push(f);
      await fs.promises.appendFile(this.path(l, f), body, { mode: 0o600 });
      f.size += body.length; f.t = Date.now();
      if (last) f.done = true;
      this.store.save();
    } finally { this.writing.delete(f.id); }
    return f;
  }

  sweep() {
    const now = Date.now();
    for (const l of [...this.list]) {
      const end = l.expires && l.expires < now ? l.expires : null;
      if (end && now - end > KEEP_ENDED) this.remove(l.id);
      // unfinished uploads untouched for a day are discarded
      for (const f of [...l.files]) if (!f.done && now - f.t > 24 * 3600 * 1000) this.removeFile(l.id, f.id);
    }
  }
}

module.exports = { Inbox, cleanName };
