'use strict';
// Share links: a file (or a folder as .tar.gz) is copied out of the SSH session into DATA_DIR/shares,
// so the link keeps working after the session ends. Each link has a download limit and an expiry.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');

const MAX_SHARE = 4 * 1024 ** 3;        // per link
const MAX_TOTAL = 12 * 1024 ** 3;       // all stored links together
const KEEP_ENDED = 14 * 24 * 3600 * 1000;
const tok = () => crypto.randomBytes(18).toString('base64url');

class Shares {
  constructor(store, dataDir, origin) {
    this.store = store; this.origin = origin;
    this.dir = path.join(dataDir, 'shares');
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (!Array.isArray(store.data.shares)) store.data.shares = [];
    this.active = new Map();            // id -> running downloads (file is removed only when they finish)
    this.sweep();
    setInterval(() => this.sweep(), 60000).unref();
  }

  get list() { return this.store.data.shares; }
  find(id) { return this.list.find(s => s.id === id); }
  file(s) { return path.join(this.dir, s.id); }
  status(s, now = Date.now()) {
    if (s.revoked) return 'revoked';
    if (s.expires && now >= s.expires) return 'expired';
    if (s.max && s.downloads >= s.max) return 'used';
    return 'open';
  }
  usedBytes() { return this.list.filter(s => s.stored).reduce((a, s) => a + s.size, 0); }

  view(s) {
    return { id: s.id, url: `${this.origin}/s/${s.id}`, name: s.name, size: s.size, folder: !!s.folder, source: s.source,
      created: s.created, expires: s.expires, max: s.max, downloads: s.downloads, last: s.last || null, status: this.status(s) };
  }

  /** Copies `readable` into a new share. `knownSize` (files) is checked up front, archives while streaming. */
  async create({ readable, name, source, folder, knownSize, max, hours }) {
    const room = Math.min(MAX_SHARE, MAX_TOTAL - this.usedBytes());
    if (knownSize != null && knownSize > room) throw new Error(knownSize > MAX_SHARE ? 'Datei ist größer als 4 GB' : 'Speicher für Freigaben ist voll, alte Links löschen');
    const id = tok(), tmp = path.join(this.dir, id + '.part');
    let size = 0;
    const meter = new Transform({ transform(chunk, enc, cb) { size += chunk.length; cb(size > room ? new Error('Zu groß für eine Freigabe (max. 4 GB, Speicher frei: ' + Math.floor(room / 1048576) + ' MB)') : null, chunk); } });
    try { await pipeline(readable, meter, fs.createWriteStream(tmp, { mode: 0o600 })); }
    catch (e) { fs.rm(tmp, { force: true }, () => {}); throw e; }
    fs.renameSync(tmp, path.join(this.dir, id));
    const s = { id, name: String(name).slice(0, 255), source: String(source).slice(0, 1024), folder: !!folder, size, stored: true,
      created: Date.now(), expires: hours ? Date.now() + hours * 3600 * 1000 : null, max: max || null, downloads: 0 };
    this.list.unshift(s); this.store.save();
    return s;
  }

  /** Claims one download. Returns the share or null; the caller must call `done(s)` when the stream ends. */
  claim(id) {
    const s = this.find(id);
    if (!s || !s.stored || this.status(s) !== 'open') return null;
    s.downloads++; s.last = Date.now(); this.store.save();
    this.active.set(id, (this.active.get(id) || 0) + 1);
    return s;
  }
  done(s) {
    const n = (this.active.get(s.id) || 1) - 1;
    if (n > 0) this.active.set(s.id, n); else this.active.delete(s.id);
    if (this.status(s) !== 'open') this.drop(s);
  }
  drop(s) {
    if (this.active.has(s.id) || !s.stored) return;
    s.stored = false; this.store.save();
    fs.rm(this.file(s), { force: true }, () => {});
  }
  revoke(id) { const s = this.find(id); if (!s) return false; s.revoked = true; this.drop(s); return true; }
  remove(id) {
    const s = this.find(id); if (!s) return false;
    s.revoked = true; this.drop(s);
    if (!s.stored) this.store.data.shares = this.list.filter(x => x !== s);
    this.store.save(); return true;
  }
  sweep() {
    const now = Date.now();
    for (const s of [...this.list]) {
      if (this.status(s, now) !== 'open') this.drop(s);
      const end = s.revoked ? s.last || s.created : s.expires;
      if (!s.stored && end && now - end > KEEP_ENDED) this.store.data.shares = this.list.filter(x => x !== s);
    }
    // files without a record (crash during create, record removed by hand)
    const known = new Set(this.list.filter(s => s.stored).map(s => s.id));
    for (const f of fs.readdirSync(this.dir)) {
      const full = path.join(this.dir, f);
      if (f.endsWith('.part') ? now - fs.statSync(full).mtimeMs > 6 * 3600 * 1000 : !known.has(f)) fs.rm(full, { force: true }, () => {});
    }
  }
}

module.exports = { Shares, MAX_SHARE };
