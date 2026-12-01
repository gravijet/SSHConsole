'use strict';
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const enc = new TextEncoder();
  const isTouch = matchMedia('(hover: none) and (pointer: coarse)').matches;
  const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id) => `<svg class="icon" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  let csrf = null, appState = {}, profiles = [];

  // ---------------------------------------------------------------- API
  async function api(method, url, body) {
    const res = await fetch(url, {
      method, credentials: 'same-origin',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(csrf ? { 'X-CSRF': csrf } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let data = null; try { data = await res.json(); } catch {}
    if (res.status === 401 && csrf && !url.includes('/login')) { location.reload(); throw new Error('Sitzung abgelaufen'); }
    if (!res.ok) throw new Error((data && data.error) || `Fehler ${res.status}`);
    return data;
  }

  // ---------------------------------------------------------------- Toasts
  function toast(msg, { err = false, ms = 2600 } = {}) {
    const t = document.createElement('div'); t.className = 'toast' + (err ? ' err' : '');
    t.innerHTML = icon(err ? 'x' : 'check') + `<span>${esc(msg)}</span>`;
    $('#toasts').appendChild(t);
    setTimeout(() => { t.classList.add('out'); t.addEventListener('animationend', () => t.remove(), { once: true }); setTimeout(() => t.remove(), 400); }, ms);
  }

  // ---------------------------------------------------------------- Settings
  const THEMES = {
    classic: { name: 'Klassisch (schwarz)', t: { background: '#000000', foreground: '#c0c0c0', cursor: '#c0c0c0', selectionBackground: '#4a6fa5', black: '#000000', red: '#aa0000', green: '#00aa00', yellow: '#aa5500', blue: '#0000aa', magenta: '#aa00aa', cyan: '#00aaaa', white: '#aaaaaa', brightBlack: '#555555', brightRed: '#ff5555', brightGreen: '#55ff55', brightYellow: '#ffff55', brightBlue: '#5555ff', brightMagenta: '#ff55ff', brightCyan: '#55ffff', brightWhite: '#ffffff' } },
    phosphor: { name: 'Grüner Phosphor', t: { background: '#001000', foreground: '#33ff33', cursor: '#33ff33', selectionBackground: '#146014', black: '#001000', red: '#1fa51f', green: '#33ff33', yellow: '#66ff66', blue: '#1fa51f', magenta: '#33cc33', cyan: '#66ff99', white: '#33ff33', brightBlack: '#1a5a1a', brightRed: '#55ff55', brightGreen: '#88ff88', brightYellow: '#aaffaa', brightBlue: '#55ff55', brightMagenta: '#77ff77', brightCyan: '#99ffbb', brightWhite: '#ccffcc' } },
    amber: { name: 'Bernstein', t: { background: '#140a00', foreground: '#ffb000', cursor: '#ffb000', selectionBackground: '#6a4600', black: '#140a00', red: '#cc6600', green: '#ffb000', yellow: '#ffcc33', blue: '#cc8800', magenta: '#ff9900', cyan: '#ffc266', white: '#ffb000', brightBlack: '#6a4600', brightRed: '#ff8800', brightGreen: '#ffc040', brightYellow: '#ffe080', brightBlue: '#ffaa33', brightMagenta: '#ffbb55', brightCyan: '#ffd9a0', brightWhite: '#fff0cc' } },
    dos: { name: 'Blau', t: { background: '#0000aa', foreground: '#c0c0c0', cursor: '#ffffff', selectionBackground: '#00aaaa', black: '#000000', red: '#aa0000', green: '#00aa00', yellow: '#aaaa00', blue: '#5555ff', magenta: '#aa00aa', cyan: '#00aaaa', white: '#aaaaaa', brightBlack: '#555555', brightRed: '#ff5555', brightGreen: '#55ff55', brightYellow: '#ffff55', brightBlue: '#8888ff', brightMagenta: '#ff55ff', brightCyan: '#55ffff', brightWhite: '#ffffff' } },
    paper: { name: 'Weiß', t: { background: '#ffffff', foreground: '#000000', cursor: '#000000', selectionBackground: '#b5d5ff', black: '#000000', red: '#c00000', green: '#008000', yellow: '#806000', blue: '#0000c0', magenta: '#a000a0', cyan: '#008080', white: '#808080', brightBlack: '#505050', brightRed: '#ff0000', brightGreen: '#00a000', brightYellow: '#a08000', brightBlue: '#4040ff', brightMagenta: '#d000d0', brightCyan: '#00a0a0', brightWhite: '#303030' } },
    nord: { name: 'Nord', t: { background: '#2e3440', foreground: '#d8dee9', cursor: '#d8dee9', selectionBackground: '#434c5e', black: '#3b4252', red: '#bf616a', green: '#a3be8c', yellow: '#ebcb8b', blue: '#81a1c1', magenta: '#b48ead', cyan: '#88c0d0', white: '#e5e9f0', brightBlack: '#4c566a', brightRed: '#bf616a', brightGreen: '#a3be8c', brightYellow: '#ebcb8b', brightBlue: '#81a1c1', brightMagenta: '#b48ead', brightCyan: '#8fbcbb', brightWhite: '#eceff4' } },
    gruvbox: { name: 'Gruvbox dunkel', t: { background: '#282828', foreground: '#ebdbb2', cursor: '#ebdbb2', selectionBackground: '#504945', black: '#282828', red: '#cc241d', green: '#98971a', yellow: '#d79921', blue: '#458588', magenta: '#b16286', cyan: '#689d6a', white: '#a89984', brightBlack: '#928374', brightRed: '#fb4934', brightGreen: '#b8bb26', brightYellow: '#fabd2f', brightBlue: '#83a598', brightMagenta: '#d3869b', brightCyan: '#8ec07c', brightWhite: '#ebdbb2' } },
    tango: { name: 'Tango (hell)', t: { background: '#fdf6e3', foreground: '#2e3436', cursor: '#2e3436', selectionBackground: '#cfe0f0', black: '#2e3436', red: '#cc0000', green: '#4e9a06', yellow: '#a07800', blue: '#3465a4', magenta: '#75507b', cyan: '#06989a', white: '#868a85', brightBlack: '#555753', brightRed: '#ef2929', brightGreen: '#4e9a06', brightYellow: '#8a6d00', brightBlue: '#3465a4', brightMagenta: '#75507b', brightCyan: '#06989a', brightWhite: '#2e3436' } },
    solar: { name: 'Solarized dunkel', t: { background: '#002b36', foreground: '#839496', cursor: '#93a1a1', selectionBackground: '#124b5a', black: '#073642', red: '#dc322f', green: '#859900', yellow: '#b58900', blue: '#268bd2', magenta: '#d33682', cyan: '#2aa198', white: '#eee8d5', brightBlack: '#586e75', brightRed: '#cb4b16', brightGreen: '#586e75', brightYellow: '#657b83', brightBlue: '#839496', brightMagenta: '#6c71c4', brightCyan: '#93a1a1', brightWhite: '#fdf6e3' } },
  };
  const FONTS = {
    redhat: ['Red Hat Mono', '"Red Hat Mono", "DejaVu Sans Mono", Menlo, Consolas, monospace'],
    mono: ['System-Monospace', '"Lucida Console", "DejaVu Sans Mono", Menlo, Consolas, "Liberation Mono", "Courier New", monospace'],
    courier: ['Courier New', '"Courier New", Courier, monospace'],
    consolas: ['Consolas / Menlo', 'Consolas, Menlo, monospace'],
    dejavu: ['DejaVu Sans Mono', '"DejaVu Sans Mono", "Liberation Mono", monospace'],
  };
  const DEFAULTS = { theme: 'classic', font: 'mono', size: isTouch ? 14 : 15, cursor: 'block', blink: true, webgl: true, scroll: 10000, autocopy: true, rclick: !isTouch, bell: false, optmeta: true, sftp: false, keys: isTouch, lh: 1, confirmpaste: true, sfHidden: false, sfWidth: 460, sfMax: false };
  let settings = { ...DEFAULTS };
  try { Object.assign(settings, JSON.parse(localStorage.getItem('wc-settings') || '{}')); } catch {}
  const applyUi = () => { $('#termwrap').style.background = (THEMES[settings.theme] || THEMES.classic).t.background; };
  const saveSettings = () => { try { localStorage.setItem('wc-settings', JSON.stringify(settings)); } catch {} };

  // ---------------------------------------------------------------- Dialogs
  function openDlg(d) { if (!d.open) d.showModal(); }
  /** Styled prompt / confirm. `value: null` = confirm only. Resolves with the value, true, or null. */
  function ask({ title, text = '', value = null, ok = 'OK', danger = false, select = null }) {
    return new Promise((resolve) => {
      const d = $('#dlg-prompt'), inp = $('#pr-input'), okb = $('#pr-ok');
      $('#pr-title').textContent = title; $('#pr-text').textContent = text; $('#pr-text').hidden = !text;
      inp.hidden = value === null; inp.value = value || '';
      okb.textContent = ok; okb.className = 'btn ' + (danger ? 'danger fill' : 'primary');
      let result = null;
      const done = () => { d.removeEventListener('close', done); $('#prompt-form').onsubmit = null; $('#pr-cancel').onclick = null; resolve(result); };
      d.addEventListener('close', done);
      $('#prompt-form').onsubmit = (e) => { e.preventDefault(); result = value === null ? true : inp.value; d.close(); };
      $('#pr-cancel').onclick = () => { result = null; d.close(); };
      openDlg(d);
      if (value !== null) { inp.focus(); if (select) inp.setSelectionRange(...select); else inp.select(); } else $('#pr-cancel').focus();
    });
  }
  const notice = (title, text) => ask({ title, text });

  // ---------------------------------------------------------------- Popover menu
  let menuState = null;
  function closeMenu(focusBack = true) {
    const m = $('#menu'); if (!menuState) return;
    const { anchor } = menuState; menuState = null;
    if (anchor) anchor.setAttribute('aria-expanded', 'false');
    m.classList.add('out');
    setTimeout(() => { if (!menuState) { m.hidden = true; m.classList.remove('out'); } }, 140);
    if (focusBack && anchor && document.contains(anchor)) anchor.focus({ preventScroll: true });
  }
  /** items: [{label, icon, kbd, run, danger, ticket} | '-' | {title}] ; at: element or {x, y} */
  function openMenu(items, at) {
    const m = $('#menu');
    if (menuState && menuState.anchor === at) return closeMenu();
    m.classList.remove('out'); m.innerHTML = '';
    for (const it of items) {
      if (!it) continue;
      if (it === '-') { m.appendChild(document.createElement('hr')); continue; }
      if (it.title) { const t = document.createElement('div'); t.className = 'm-title'; t.textContent = it.title; m.appendChild(t); continue; }
      const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitem');
      if (it.danger) b.className = 'danger'; if (it.ticket) b.className = 'ticket';
      b.innerHTML = (it.icon ? icon(it.icon) : '') + `<span>${esc(it.label)}</span>` + (it.kbd ? `<kbd>${esc(it.kbd)}</kbd>` : '');
      b.onclick = () => { closeMenu(false); it.run(); };
      m.appendChild(b);
    }
    m.hidden = false; m.style.left = m.style.top = '0px';
    const mw = m.offsetWidth, mh = m.offsetHeight, vw = innerWidth, vh = innerHeight;
    let x, y, ox;
    if (at instanceof Element) {
      const r = at.getBoundingClientRect(); at.setAttribute('aria-expanded', 'true');
      x = r.right - mw; y = r.bottom + 6; ox = 'top right';
      if (x < 8) { x = r.left; ox = 'top left'; }
      if (y + mh > vh - 8) { y = r.top - mh - 6; ox = ox.replace('top', 'bottom'); }
    } else { x = at.x; y = at.y; ox = 'top left'; if (x + mw > vw - 8) { x = at.x - mw; ox = 'top right'; } if (y + mh > vh - 8) { y = Math.max(8, at.y - mh); ox = ox.replace('top', 'bottom'); } }
    m.style.left = Math.max(8, Math.min(x, vw - mw - 8)) + 'px'; m.style.top = Math.max(8, y) + 'px'; m.style.setProperty('--ox', ox);
    menuState = { anchor: at instanceof Element ? at : null };
    const first = m.querySelector('button'); if (first) first.focus({ preventScroll: true });
  }
  document.addEventListener('pointerdown', (e) => { if (menuState && !e.target.closest('#menu') && e.target !== menuState.anchor && !(menuState.anchor && menuState.anchor.contains(e.target))) closeMenu(false); }, true);
  $('#menu').addEventListener('keydown', (e) => {
    const bs = $$('#menu button'), i = bs.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); bs[(i + 1) % bs.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length].focus(); }
    else if (e.key === 'Tab') closeMenu(false);
  });
  window.addEventListener('resize', () => closeMenu(false));

  // ---------------------------------------------------------------- Login
  const show = (id, on = true) => { $(id).hidden = !on; };
  const setErr = (id, m) => { $(id).textContent = m || ''; };

  async function boot() {
    try { appState = await (await fetch('/api/state', { credentials: 'same-origin' })).json(); }
    catch { show('#login-screen'); setErr('#l-err', 'Server nicht erreichbar.'); return; }
    if (appState.loggedIn) { csrf = appState.csrf; return startApp(); }
    show('#login-screen');
    if (appState.setup) {
      $('#login-title').textContent = 'Einrichten';
      show('#login-form', false); show('#setup-form'); $('#s-email').focus();
    } else {
      show('#l-totp-row', !!appState.needTotp);
      $('#l-geo').textContent = appState.needTotp ? 'Anmeldung von außerhalb Österreichs: Der Code aus der App ist nötig.' : '';
      $('#l-email').focus();
    }
  }

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault(); setErr('#l-err', ''); const b = $('#l-go'); b.classList.add('busy');
    try {
      const r = await api('POST', '/api/login', { email: $('#l-email').value, password: $('#l-pass').value, totp: $('#l-totp').value });
      csrf = r.csrf; $('#l-pass').value = ''; $('#l-totp').value = '';
      show('#login-screen', false); startApp();
    } catch (err) { setErr('#l-err', err.message === 'Login failed' ? 'Anmeldung fehlgeschlagen' : err.message); }
    b.classList.remove('busy');
  });

  let setupToken = null;
  $('#setup-form').addEventListener('submit', async (e) => {
    e.preventDefault(); setErr('#s-err', '');
    if ($('#s-pass').value !== $('#s-pass2').value) return setErr('#s-err', 'Die Passwörter stimmen nicht überein.');
    try {
      const r = await api('POST', '/api/setup/start', { email: $('#s-email').value, code: $('#s-code').value, password: $('#s-pass').value });
      setupToken = r.token; $('#s-qr').src = r.qr; $('#s-secret').textContent = r.secret;
      show('#setup-form', false); show('#setup2-form'); $('#s-totp').focus();
    } catch (err) { setErr('#s-err', err.message); }
  });
  $('#setup2-form').addEventListener('submit', async (e) => {
    e.preventDefault(); setErr('#s2-err', '');
    try {
      const r = await api('POST', '/api/setup/finish', { token: setupToken, totp: $('#s-totp').value });
      csrf = r.csrf; $('#s-pass').value = $('#s-pass2').value = '';
      show('#login-screen', false); startApp();
    } catch (err) { setErr('#s2-err', err.message); }
  });

  async function doLogout() { try { await api('POST', '/api/logout', {}); } catch {} location.reload(); }

  // ---------------------------------------------------------------- Tabs and terminals
  const HUES = ['var(--kabel)', 'var(--schluessel)', 'var(--stempel)', 'var(--marke)', 'var(--quittung)'];
  const hueFor = (host) => { let h = 0; for (const c of String(host)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return HUES[h % HUES.length]; };
  const tabs = []; let active = null, tabSeq = 0, dragTab = null;
  const mods = { ctrl: false, alt: false };
  const termOptions = () => ({
    fontFamily: FONTS[settings.font]?.[1] || FONTS.mono[1], fontSize: settings.size, cursorBlink: settings.blink, cursorStyle: settings.cursor,
    scrollback: settings.scroll, lineHeight: settings.lh, theme: THEMES[settings.theme]?.t || THEMES.classic.t, macOptionIsMeta: settings.optmeta,
    allowProposedApi: true, allowTransparency: false, drawBoldTextInBrightColors: true, scrollSensitivity: 1, fastScrollSensitivity: 5,
    smoothScrollDuration: 0, minimumContrastRatio: 1, windowOptions: {}, rightClickSelectsWord: false, ignoreBracketedPasteMode: false,
  });

  class Tab {
    constructor(label, host) {
      this.id = ++tabSeq; this.label = label || 'Neu'; this.state = 'wait'; this.sid = null; this.ws = null;
      this.info = null; this.closing = false; this.retry = 0; this.retryTimer = null; this.pingTimer = null;
      this.pending = 0; this.flowPaused = false; this.lat = null; this.hue = hueFor(host || label);
      this.sf = { path: null, entries: [], rows: [], sel: new Set(), cursor: -1, hist: [], anchor: null };
      this.el = document.createElement('div'); this.el.className = 'term'; $('#terms').appendChild(this.el);
      this.btn = document.createElement('div'); this.btn.className = 'tab wait'; this.btn.setAttribute('role', 'tab'); this.btn.tabIndex = 0;
      this.btn.style.setProperty('--hue', this.hue);
      this.btn.innerHTML = `<span class="st"></span><span class="tt"></span><button class="x" title="Sitzung beenden" aria-label="Sitzung beenden">${icon('x')}</button>`;
      this.btn.draggable = true; this.connectedAt = null; this.custom = null;
      this.btn.addEventListener('dblclick', (e) => { if (!e.target.closest('.x')) this.rename(); });
      this.btn.addEventListener('contextmenu', (e) => { e.preventDefault(); tabMenu(this, { x: e.clientX, y: e.clientY }); });
      this.btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(this); } if (e.key === 'F2') this.rename(); });
      this.btn.addEventListener('dragstart', (e) => { dragTab = this; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', this.label); } catch {} });
      this.btn.addEventListener('dragover', (e) => { if (dragTab && dragTab !== this) { e.preventDefault(); this.btn.classList.add('dragover'); } });
      this.btn.addEventListener('dragleave', () => this.btn.classList.remove('dragover'));
      this.btn.addEventListener('dragend', () => { dragTab = null; $$('.tab.dragover').forEach(b => b.classList.remove('dragover')); });
      this.btn.addEventListener('drop', (e) => {
        e.preventDefault(); this.btn.classList.remove('dragover'); const d = dragTab; dragTab = null; if (!d || d === this) return;
        const from = tabs.indexOf(d), to = tabs.indexOf(this); tabs.splice(from, 1); tabs.splice(to, 0, d);
        $('#tabs').insertBefore(d.btn, from < to ? this.btn.nextSibling : this.btn);
      });
      $('#tabs').insertBefore(this.btn, $('.tab-new'));
      this.btn.addEventListener('mousedown', (e) => { if (e.button === 1) { e.preventDefault(); this.close(); } });
      this.btn.addEventListener('click', (e) => { if (e.target.closest('.x')) this.close(); else activate(this); });
      tabs.push(this); this.render();
    }
    async rename() {
      const n = await ask({ title: 'Reiter umbenennen', text: 'Leer lassen für den Standardnamen.', value: this.custom || this.label, ok: 'Umbenennen' });
      if (n !== null) { this.custom = n.trim() || null; this.render(); updateStatus(); }
    }
    render() {
      $('.tt', this.btn).textContent = this.custom || this.label;
      this.btn.classList.toggle('live', this.state === 'live'); this.btn.classList.toggle('wait', this.state === 'wait');
      this.btn.classList.toggle('dead', this.state === 'dead'); this.btn.title = this.info ? `${this.info.username}@${this.info.host}:${this.info.port}` : this.label;
    }
    initTerm() {
      const t = this.term = new Terminal(termOptions());
      this.fit = new FitAddon.FitAddon(); t.loadAddon(this.fit);
      this.search = new SearchAddon.SearchAddon(); t.loadAddon(this.search);
      try { t.loadAddon(new WebLinksAddon.WebLinksAddon((e, uri) => { window.open(uri, '_blank', 'noopener,noreferrer'); })); } catch {}
      try { t.loadAddon(new ClipboardAddon.ClipboardAddon()); } catch {}
      try { const u = new Unicode11Addon.Unicode11Addon(); t.loadAddon(u); t.unicode.activeVersion = '11'; } catch {}
      try { t.loadAddon(new ImageAddon.ImageAddon()); } catch {}
      t.open(this.el);
      this.setWebgl(settings.webgl);
      t.onData((d) => this.input(d));
      t.onBinary((d) => { const b = new Uint8Array(d.length); for (let i = 0; i < d.length; i++) b[i] = d.charCodeAt(i) & 255; this.sendBytes(b); });
      t.onBell(() => { if (settings.bell) beep(); if (active !== this) this.btn.classList.add('activity'); });
      t.onTitleChange((title) => { this.remoteTitle = title; if (active === this) updateStatus(); });
      t.onResize(({ cols, rows }) => { this.sendJSON({ t: 'resize', cols, rows }); if (active === this) updateStatus(); });
      t.attachCustomKeyEventHandler((e) => keyHandler(e, this));
      this.el.addEventListener('paste', (e) => {
        const txt = e.clipboardData && e.clipboardData.getData('text'); if (!txt) return;
        if (settings.confirmpaste && /[\r\n]./.test(txt.replace(/\s+$/, ''))) { e.preventDefault(); e.stopImmediatePropagation(); safePaste(this, txt); }
      }, true);
      this.el.addEventListener('mouseup', () => { if (settings.autocopy && t.hasSelection()) copyText(t.getSelection()); });
      this.el.addEventListener('contextmenu', (e) => { if (settings.rclick) { e.preventDefault(); pasteInto(this); } });
      this.ro = new ResizeObserver(() => { if (active === this) this.refit(); });
      this.ro.observe(this.el);
    }
    setWebgl(on) {
      if (on && !this.gl) {
        try { const gl = new WebglAddon.WebglAddon(); gl.onContextLoss(() => { gl.dispose(); this.gl = null; }); this.term.loadAddon(gl); this.gl = gl; } catch { this.gl = null; }
      } else if (!on && this.gl) { try { this.gl.dispose(); } catch {} this.gl = null; }
    }
    refit() { try { if (this.el.offsetWidth > 0) this.fit.fit(); } catch {} }
    size() { return { cols: this.term.cols, rows: this.term.rows }; }

    // --- Network
    sendJSON(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
    sendBytes(b) { if (this.ws && this.ws.readyState === 1 && this.state === 'live') this.ws.send(b); }
    input(d) {
      if (mods.ctrl && d.length === 1) { const c = d.toUpperCase().charCodeAt(0); if (c >= 64 && c <= 95) d = String.fromCharCode(c - 64); else if (d === ' ') d = '\0'; }
      if (mods.alt) d = '\x1b' + d;
      if (mods.ctrl || mods.alt) { mods.ctrl = mods.alt = false; $$('#keybar .mod').forEach(b => b.classList.remove('on')); }
      this.sendBytes(enc.encode(d));
    }
    openWS(sid) {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${location.host}/ws${sid ? '?sid=' + encodeURIComponent(sid) : ''}`);
      ws.binaryType = 'arraybuffer'; this.ws = ws;
      ws.onmessage = (ev) => this.onMessage(ev);
      ws.onclose = (ev) => { if (this.ws === ws) this.onClose(ev); };
      return ws;
    }
    onMessage(ev) {
      if (typeof ev.data !== 'string') {
        const arr = new Uint8Array(ev.data); this.pending += arr.length;
        if (active !== this) this.btn.classList.add('activity');
        this.term.write(arr, () => { this.pending -= arr.length; if (this.flowPaused && this.pending < 512 * 1024) { this.flowPaused = false; this.sendJSON({ t: 'flow', pause: false }); } });
        if (!this.flowPaused && this.pending > 4 * 1024 * 1024) { this.flowPaused = true; this.sendJSON({ t: 'flow', pause: true }); }
        return;
      }
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      switch (m.t) {
        case 'status': this.onStatus && this.onStatus(m.msg); break;
        case 'hostkey': hostKeyPrompt(this, m); break;
        case 'kbd': kbdPrompt(this, m); break;
        case 'error': if (this.onError) this.onError(m.message); break;
        case 'ready':
          this.sid = m.sid; this.info = { host: m.host, port: m.port, username: m.username };
          this.state = 'live'; this.retry = 0; this.label = `${m.username}@${m.host}`; if (!this.connectedAt) this.connectedAt = Date.now(); this.render();
          if (active === this) setOverlay(null);
          if (m.replay) this.term.reset();
          this.flowPaused = false; this.pending = 0;
          this.sendJSON({ t: 'resize', ...this.size() });
          this.startPing();
          if (this.onReady) { const f = this.onReady; this.onReady = null; f(); }
          if (active === this) { updateStatus(); this.term.focus(); sfRefreshForTab(); }
          break;
        case 'pong': this.lat = Math.round(performance.now() - m.ts); if (active === this) updateStatus(); break;
        case 'exit': this.end('Sitzung beendet' + (m.reason ? ': ' + m.reason : '')); break;
        case 'gone': this.end('Die Sitzung gibt es auf dem Server nicht mehr.'); break;
      }
    }
    onClose() {
      clearInterval(this.pingTimer);
      if (this.closing || this.state === 'dead') return;
      if (!this.sid) return;                         // still connecting: handled via onError
      this.state = 'wait'; this.render(); if (active === this) { setOverlay('Verbindung unterbrochen, verbinde neu …'); updateStatus(); }
      const delay = Math.min(500 * 2 ** this.retry++, 5000);
      clearTimeout(this.retryTimer); this.retryTimer = setTimeout(() => this.reattach(), delay);
    }
    reattach() {
      if (this.closing || this.state === 'dead') return;
      if (this.ws && this.ws.readyState <= 1) return;
      this.openWS(this.sid);
    }
    startPing() { clearInterval(this.pingTimer); const p = () => this.sendJSON({ t: 'ping', ts: performance.now() }); p(); this.pingTimer = setInterval(p, 4000); }
    end(msg) {
      this.state = 'dead'; this.closing = true; clearInterval(this.pingTimer); clearTimeout(this.retryTimer);
      this.endMsg = msg;
      this.term && this.term.write(`\r\n\x1b[0m\x1b[7m ${msg} \x1b[0m\r\n`);
      this.render(); if (active === this) { setOverlay(msg, true); updateStatus(); sfRefreshForTab(); }
      try { this.ws.close(); } catch {}
    }
    close() {
      this.closing = true;
      if (this.sid && this.state !== 'dead') this.sendJSON({ t: 'close' });
      clearInterval(this.pingTimer); clearTimeout(this.retryTimer);
      try { this.ws && this.ws.close(); } catch {}
      try { this.ro && this.ro.disconnect(); this.term && this.term.dispose(); } catch {}
      this.el.remove(); this.btn.remove();
      const i = tabs.indexOf(this); if (i >= 0) tabs.splice(i, 1);
      if (active === this) { active = null; activate(tabs[Math.min(i, tabs.length - 1)] || null); }
    }
  }

  function tabMenu(tab, at) {
    openMenu([
      { label: 'Umbenennen', icon: 'edit', kbd: 'F2', run: () => tab.rename() },
      { label: 'Duplizieren', icon: 'copy', run: () => openConnect(tab.info || undefined) },
      { label: 'Neu verbinden', icon: 'refresh', run: () => reconnect(tab) },
      '-',
      { label: 'Sitzung beenden', icon: 'x', danger: true, run: () => tab.close() },
    ], at);
  }
  function reconnect(tab) { const info = tab && tab.info; if (tab && tab.state === 'dead') tab.close(); openConnect(info || undefined); }

  function activate(tab) {
    active = tab;
    if (tab) tab.btn.classList.remove('activity');
    for (const t of tabs) { t.el.classList.toggle('active', t === tab); t.btn.classList.toggle('active', t === tab); t.btn.setAttribute('aria-selected', t === tab); }
    show('#empty', !tab);
    const hue = tab ? tab.hue : null;
    for (const el of [$('#termwrap'), $('#sftp')]) hue ? el.style.setProperty('--hue', hue) : el.style.removeProperty('--hue');
    if (!tab) setOverlay(null);
    else if (tab.state === 'dead') setOverlay(tab.endMsg || 'Sitzung beendet', true);
    else setOverlay(tab.state === 'wait' && tab.sid ? 'Verbindung unterbrochen, verbinde neu …' : null);
    if (tab) { requestAnimationFrame(() => { tab.refit(); tab.term.focus(); }); tab.btn.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    updateStatus(); sfRefreshForTab();
  }
  const fmtUp = (ms) => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h} h ${String(m).padStart(2, '0')} min` : m ? `${m} min` : `${s} s`; };
  setInterval(() => { if (active && active.connectedAt) updateStatus(); }, 1000);
  function setOverlay(msg, withButton = false) {
    const o = $('#overlay'); o.hidden = !msg; $('#overlay-msg').textContent = msg || ''; $('#overlay-btn').hidden = !withButton;
  }
  $('#overlay-btn').onclick = () => reconnect(active);
  function updateStatus() {
    const t = active;
    $('#st-state').textContent = !t ? 'Keine Sitzung' : t.state === 'live' ? 'Verbunden' : t.state === 'wait' ? 'Verbinde …' : 'Getrennt';
    $('#st-dot').className = 'dot ' + (t ? t.state : '');
    $('#st-host').textContent = t && t.info ? `${t.info.username}@${t.info.host}:${t.info.port}` : '';
    $('#st-size').textContent = t && t.term ? `${t.term.cols}×${t.term.rows}` : '';
    $('#st-up').textContent = t && t.connectedAt && t.state !== 'dead' ? fmtUp(Date.now() - t.connectedAt) : '';
    const l = $('#st-lat'); l.textContent = t && t.lat != null && t.state === 'live' ? `${t.lat} ms` : '';
    l.className = 'mono ' + (t && t.lat != null && t.state === 'live' ? (t.lat >= 250 ? 'bad' : t.lat < 80 ? 'good' : '') : '');
    document.title = t && t.info ? `${t.custom || t.remoteTitle || t.label} · SSH` : 'SSH Console';
  }

  // ---------------------------------------------------------------- Keys, clipboard
  function beep() { try { const c = new (window.AudioContext || window.webkitAudioContext)(); const o = c.createOscillator(); const g = c.createGain(); o.frequency.value = 880; g.gain.value = .05; o.connect(g); g.connect(c.destination); o.start(); setTimeout(() => { o.stop(); c.close(); }, 80); } catch {} }
  async function copyText(text) { try { await navigator.clipboard.writeText(text); return true; } catch { const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = 0; document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch {} ta.remove(); return ok; } }
  // Multi-line pastes can run commands the moment they arrive: optionally ask first.
  async function safePaste(tab, txt) {
    if (!txt) return;
    if (settings.confirmpaste && /[\r\n]./.test(txt.replace(/\s+$/, ''))) {
      const n = txt.replace(/\s+$/, '').split(/\r\n|\r|\n/).length;
      if (!await ask({ title: `${n} Zeilen einfügen?`, text: 'Zeilen können sofort als Befehle ausgeführt werden.', ok: 'Einfügen' })) { tab.term.focus(); return; }
    }
    tab.term.paste(txt); tab.term.focus();
  }
  async function pasteInto(tab) {
    if (!tab) return;
    try { const txt = await navigator.clipboard.readText(); if (txt) await safePaste(tab, txt); }
    catch { toast('Der Browser erlaubt keinen Zugriff auf die Zwischenablage. Strg+Umschalt+V verwenden.', { err: true }); }
    tab.term.focus();
  }
  // Everything except Ctrl+Shift+<app shortcut> is passed through to the remote program untouched.
  function keyHandler(e, tab) {
    if (e.type !== 'keydown') return true;
    const k = e.key;
    if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) {
      if (k === 'C' || k === 'c') { e.preventDefault(); if (tab.term.hasSelection()) copyText(tab.term.getSelection()); return false; }
      if (k === 'V' || k === 'v') return false;                  // the native paste event does the rest
      if (k === 'F' || k === 'f') { e.preventDefault(); toggleSearch(true); return false; }
      if (k === 'N' || k === 'n') { e.preventDefault(); openConnect(); return false; }
      if (k === 'E' || k === 'e') { e.preventDefault(); toggleSftp(); return false; }
      if (k === 'ArrowLeft' || k === 'ArrowRight') { const i = tabs.indexOf(tab) + (k === 'ArrowLeft' ? -1 : 1); e.preventDefault(); if (tabs[i]) activate(tabs[i]); return false; }
      if (k === '+' || k === '_' || k === ')') { e.preventDefault(); zoom(k === '+' ? 1 : k === '_' ? -1 : 0); return false; }
      // Other Ctrl+Shift+<letter>: classic terminals send the same control code as Ctrl+<letter>.
      if (/^[a-zA-Z]$/.test(k)) { e.preventDefault(); tab.sendBytes(Uint8Array.of(k.toUpperCase().charCodeAt(0) - 64)); return false; }
    }
    // Ctrl+- and Ctrl+/ are ^_ (0x1f, "undo" in emacs/readline); xterm.js does not emit it, and the browser would zoom.
    if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && (k === '-' || k === '/')) { e.preventDefault(); tab.sendBytes(Uint8Array.of(0x1f)); return false; }
    if (e.ctrlKey && !e.altKey && !e.metaKey && (k === '=' || k === '+' || k === '0')) { e.preventDefault(); return false; }   // keep the browser from zooming the page
    return true;
  }
  function zoom(d) {
    settings.size = d === 0 ? DEFAULTS.size : Math.max(8, Math.min(40, settings.size + d)); saveSettings();
    for (const t of tabs) { t.term.options.fontSize = settings.size; } if (active) active.refit();
  }

  const CSI = { up: 'A', down: 'B', right: 'C', left: 'D' };
  function sendKey(name) {
    const t = active; if (!t) return;
    const app = t.term.modes.applicationCursorKeysMode;
    const map = { esc: '\x1b', tab: '\t', home: app ? '\x1bOH' : '\x1b[H', end: app ? '\x1bOF' : '\x1b[F', pgup: '\x1b[5~', pgdn: '\x1b[6~', del: '\x1b[3~', ins: '\x1b[2~', ctrlc: '\x03', ctrld: '\x04', ctrlz: '\x1a' };
    if (CSI[name]) t.input((app ? '\x1bO' : '\x1b[') + CSI[name]);
    else if (name in map) t.input(map[name]);
    else t.input(name);
    t.term.focus();
  }
  function buildFkeys() {
    const codes = ['\x1bOP', '\x1bOQ', '\x1bOR', '\x1bOS', '\x1b[15~', '\x1b[17~', '\x1b[18~', '\x1b[19~', '\x1b[20~', '\x1b[21~', '\x1b[23~', '\x1b[24~'];
    $('#fkeys').innerHTML = codes.map((c, i) => `<button data-f="${i}">F${i + 1}</button>`).join('');
    $('#fkeys').addEventListener('mousedown', e => e.preventDefault());
    $('#fkeys').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && active) { active.input(codes[+b.dataset.f]); active.term.focus(); } });
  }
  $('#keybar').addEventListener('mousedown', e => e.preventDefault());
  $('#keybar').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return; const k = b.dataset.k;
    if (k === 'ctrl' || k === 'alt') { mods[k] = !mods[k]; b.classList.toggle('on', mods[k]); active && active.term.focus(); return; }
    if (k === 'fkeys') { $('#fkeys').hidden = !$('#fkeys').hidden; refitSoon(); return; }
    if (k === 'paste') return pasteInto(active);
    sendKey(k);
  });

  // ---------------------------------------------------------------- Search
  function toggleSearch(on) {
    const bar = $('#searchbar'); bar.hidden = on === undefined ? !bar.hidden : !on;
    if (!bar.hidden) { $('#search-input').focus(); $('#search-input').select(); } else if (active) { active.search.clearDecorations(); active.term.focus(); }
  }
  function doSearch(dir) {
    if (!active) return; const q = $('#search-input').value; if (!q) return;
    const o = { caseSensitive: $('#search-case').checked, regex: $('#search-re').checked, decorations: { matchBackground: '#f2c23080', activeMatchBackground: '#e0531f', matchOverviewRuler: '#f2c230', activeMatchColorOverviewRuler: '#e0531f' } };
    dir > 0 ? active.search.findNext(q, o) : active.search.findPrevious(q, o);
  }
  $('#search-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') toggleSearch(false); });
  $('#search-next').onclick = () => doSearch(1); $('#search-prev').onclick = () => doSearch(-1); $('#search-close').onclick = () => toggleSearch(false);

  // ---------------------------------------------------------------- Connect
  const LOCAL_PROFILE = { id: '_local', name: 'Dieser Server', host: '127.0.0.1', port: 22, username: 'benj', builtin: true };
  let pickedProfile = null;
  function renderProfiles() {
    const all = [LOCAL_PROFILE, ...profiles];
    $('#c-profiles').innerHTML = all.map(p => `<span class="prof${p.id === pickedProfile ? ' on' : ''}" role="listitem" style="--hue:${hueFor(p.host)}"><button type="button" class="pick" data-pick="${esc(p.id)}" title="${esc(p.username)}@${esc(p.host)}${p.port !== 22 ? ':' + p.port : ''}">${esc(p.name)}</button>${p.builtin ? '' : `<button type="button" class="del" data-del="${esc(p.id)}" aria-label="Profil ${esc(p.name)} löschen">${icon('x')}</button>`}</span>`).join('');
  }
  function applyProfile(id) {
    const p = id === LOCAL_PROFILE.id ? LOCAL_PROFILE : profiles.find(x => x.id === id);
    pickedProfile = p ? p.id : null;
    if (p) { $('#c-host').value = p.host; $('#c-port').value = p.port; $('#c-user').value = p.username; $('#c-legacy').checked = !!p.legacy; $('#c-startup').value = p.startup || ''; $('#c-name').value = p.name; $('#c-save').checked = false; $('#c-name-row').hidden = true; }
    renderProfiles();
  }
  $('#c-profiles').addEventListener('click', async (e) => {
    const pk = e.target.closest('[data-pick]'), dl = e.target.closest('[data-del]');
    if (pk) { applyProfile(pk.dataset.pick); $('#c-pass').focus(); }
    if (dl) {
      const p = profiles.find(x => x.id === dl.dataset.del); if (!p) return;
      try { await api('DELETE', '/api/profiles/' + encodeURIComponent(p.id)); profiles = profiles.filter(x => x !== p); if (pickedProfile === p.id) pickedProfile = null; renderProfiles(); toast(`Profil „${p.name}“ gelöscht`); }
      catch (err) { toast(err.message, { err: true }); }
    }
  });
  ['#c-host', '#c-port', '#c-user'].forEach(s => $(s).addEventListener('input', () => { if (pickedProfile) { pickedProfile = null; renderProfiles(); } }));
  async function openConnect(prefill) {
    try { profiles = await api('GET', '/api/profiles'); } catch {}
    if (prefill) { pickedProfile = null; $('#c-host').value = prefill.host; $('#c-port').value = prefill.port; $('#c-user').value = prefill.username; $('#c-startup').value = ''; renderProfiles(); }
    else applyProfile(LOCAL_PROFILE.id);
    $('#c-pass').value = ''; $('#c-key').value = ''; $('#c-pp').value = '';
    setErr('#c-err', ''); $('#c-status').textContent = ''; setConnectBusy(false);
    openDlg($('#dlg-connect'));
    $('#c-pass').focus();
  }
  function setConnectBusy(b) { $$('#connect-form input, #connect-form textarea, #c-key-file, #c-profiles button').forEach(x => x.disabled = b); $('#c-go').classList.toggle('busy', b); }
  $$('input[name=auth]').forEach(r => r.addEventListener('change', () => { const key = $('input[name=auth]:checked').value === 'key'; show('#c-auth-pw', !key); show('#c-auth-key', key); (key ? $('#c-key') : $('#c-pass')).focus(); }));
  $('#c-save').onchange = (e) => { $('#c-name-row').hidden = !e.target.checked; if (e.target.checked && !$('#c-name').value) $('#c-name').value = `${$('#c-user').value}@${$('#c-host').value}`; };
  $('#c-key-file').onclick = () => $('#c-key-input').click();
  $('#c-key-input').onchange = async (e) => { const f = e.target.files[0]; if (f && f.size < 100000) $('#c-key').value = await f.text(); e.target.value = ''; };

  let connecting = null;
  $('#connect-form').addEventListener('submit', (e) => {
    e.preventDefault(); if (connecting) return;
    const useKey = $('input[name=auth]:checked').value === 'key';
    const params = {
      t: 'connect', host: $('#c-host').value.trim(), port: +$('#c-port').value || 22, username: $('#c-user').value.trim(),
      password: useKey ? undefined : $('#c-pass').value, privateKey: useKey ? $('#c-key').value : undefined, passphrase: useKey ? $('#c-pp').value : undefined,
      legacy: $('#c-legacy').checked,
    };
    const startup = $('#c-startup').value;
    setErr('#c-err', ''); setConnectBusy(true);
    const tab = new Tab(`${params.username}@${params.host}`, params.host); activate(tab); tab.initTerm(); connecting = tab;
    $('#c-status').textContent = 'Verbinde …';
    const cleanup = () => { connecting = null; setConnectBusy(false); };
    tab.onStatus = (m) => { $('#c-status').textContent = m.replace(/^Connecting to (.*)\.\.\.$/, 'Verbinde mit $1 …'); };
    tab.onError = (m) => { tab.sid = null; tab.close(); cleanup(); $('#c-status').textContent = ''; setErr('#c-err', m); $('#c-pass').select(); };
    tab.onReady = async () => {
      cleanup(); if (startup.trim()) setTimeout(() => tab.input(startup.trim() + '\r'), 350); $('#dlg-connect').close(); $('#c-pass').value = $('#c-key').value = $('#c-pp').value = '';
      if ($('#c-save').checked) { try { await api('POST', '/api/profiles', { name: $('#c-name').value, host: params.host, port: params.port, username: params.username, legacy: params.legacy, startup }); toast('Profil gespeichert'); } catch {} }
    };
    tab.closing = false;
    const ws = tab.openWS(null);
    ws.onopen = () => ws.send(JSON.stringify({ ...params, ...tab.size() }));
    ws.addEventListener('close', () => { if (connecting === tab) tab.onError('Verbindung zum Gateway verloren.'); });
  });
  const cancelConnect = () => {
    if (connecting) { const t = connecting; connecting = null; t.sendJSON({ t: 'abort' }); t.sid = null; t.close(); }
    setConnectBusy(false); $('#dlg-connect').close();
  };
  $('#c-cancel').onclick = cancelConnect;
  $('#dlg-connect').addEventListener('cancel', (e) => { e.preventDefault(); cancelConnect(); });

  function hostKeyPrompt(tab, m) {
    const d = $('#dlg-hostkey');
    $('#hk-title').textContent = m.changed ? 'Achtung: Der Serverschlüssel hat sich geändert' : 'Unbekannter Server';
    $('#hk-text').textContent = m.changed
      ? `Der Schlüssel von ${m.host}:${m.port} weicht vom gespeicherten ab. Das kann ein Angriff sein oder der Server wurde neu installiert. Nur fortfahren, wenn du das erwartest.`
      : `Erste Verbindung zu ${m.host}:${m.port}. Prüfe den Fingerabdruck, wenn du ihn kennst.`;
    $('#hk-alg').textContent = m.alg; $('#hk-fp').textContent = m.fp;
    show('#hk-old', !!m.changed); show('#hk-oldfp', !!m.changed); $('#hk-oldfp').textContent = m.oldFp || '';
    $('#hk-remember').checked = true;
    $('#hk-yes').className = 'btn ' + (m.changed ? 'danger fill' : 'primary');
    const answer = (accept) => { if (d.open) d.close(); tab.sendJSON({ t: 'hostkey-answer', accept, remember: $('#hk-remember').checked }); };
    $('#hk-yes').onclick = () => answer(true); $('#hk-no').onclick = () => answer(false);
    d.oncancel = (e) => { e.preventDefault(); answer(false); };
    openDlg(d); $('#hk-no').focus();
  }
  function kbdPrompt(tab, m) {
    const d = $('#dlg-kbd'); $('#kbd-title').textContent = m.name || 'Weitere Anmeldung'; $('#kbd-instr').textContent = m.instructions || '';
    const box = $('#kbd-fields'); box.innerHTML = '';
    m.prompts.forEach((p) => { const l = document.createElement('label'); l.className = 'field'; const s = document.createElement('span'); s.textContent = p.prompt; const i = document.createElement('input'); i.type = p.echo ? 'text' : 'password'; i.autocomplete = 'off'; l.append(s, i); box.appendChild(l); });
    const send = (resp) => { d.close(); tab.sendJSON({ t: 'kbd-answer', responses: resp }); };
    $('#kbd-form').onsubmit = (e) => { e.preventDefault(); send($$('input', box).map(i => i.value)); };
    $('#kbd-cancel').onclick = () => send(null);
    d.oncancel = (e) => { e.preventDefault(); send(null); };
    openDlg(d); const f = $('input', box); f && f.focus();
  }

  // ---------------------------------------------------------------- Settings dialog
  function openSettings() {
    $('#o-theme').innerHTML = Object.entries(THEMES).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join('');
    $('#o-font').innerHTML = Object.entries(FONTS).map(([k, v]) => `<option value="${k}">${esc(v[0])}</option>`).join('');
    $('#o-lh').value = settings.lh; $('#o-confirmpaste').checked = settings.confirmpaste; $('#o-theme').value = settings.theme; $('#o-font').value = settings.font; $('#o-size').value = settings.size; $('#o-cursor').value = settings.cursor;
    $('#o-blink').checked = settings.blink; $('#o-webgl').checked = settings.webgl; $('#o-scroll').value = settings.scroll;
    $('#o-autocopy').checked = settings.autocopy; $('#o-rclick').checked = settings.rclick; $('#o-bell').checked = settings.bell; $('#o-optmeta').checked = settings.optmeta;
    openDlg($('#dlg-settings'));
  }
  function applySettings() {
    for (const t of tabs) {
      const o = termOptions(); for (const k of ['fontFamily', 'lineHeight', 'fontSize', 'cursorBlink', 'cursorStyle', 'scrollback', 'theme', 'macOptionIsMeta']) t.term.options[k] = o[k];
      t.setWebgl(settings.webgl);
    }
    applyUi(); if (active) active.refit();
  }
  $('#o-ok').onclick = () => {
    Object.assign(settings, {
      theme: $('#o-theme').value, font: $('#o-font').value, size: Math.max(8, Math.min(40, +$('#o-size').value || 15)), cursor: $('#o-cursor').value,
      blink: $('#o-blink').checked, webgl: $('#o-webgl').checked, scroll: Math.max(500, Math.min(200000, +$('#o-scroll').value || 10000)),
      lh: Math.max(1, Math.min(1.6, +$('#o-lh').value || 1)), confirmpaste: $('#o-confirmpaste').checked, autocopy: $('#o-autocopy').checked, rclick: $('#o-rclick').checked, bell: $('#o-bell').checked, optmeta: $('#o-optmeta').checked,
    });
    saveSettings(); applySettings(); toast('Einstellungen übernommen');
  };
  $('#o-reset').onclick = () => { settings = { ...DEFAULTS, sftp: settings.sftp, keys: settings.keys, sfWidth: settings.sfWidth }; saveSettings(); applySettings(); $('#dlg-settings').close(); toast('Standard wiederhergestellt'); };

  // ---------------------------------------------------------------- Account
  const AUDIT = { login: 'Anmeldung', 'auth-fail': 'Fehlversuch', 'ssh-open': 'SSH geöffnet', 'ssh-close': 'SSH beendet', 'ssh-fail': 'SSH fehlgeschlagen', hostkey: 'Serverschlüssel', 'logout-all': 'Überall abgemeldet', 'password-change': 'Passwort geändert', 'setup-done': 'Eingerichtet', 'share-create': 'Link erstellt', 'share-download': 'Link-Download', 'share-revoke': 'Link zurückgezogen', 'ssh-code': 'Einmal-Code erzeugt', 'ssh-code-off': 'Einmal-Code gelöscht' };
  async function openAccount() {
    openDlg($('#dlg-account')); show('#pw-totp-row', !!appState.needTotp); $('#pw-msg').textContent = ''; $('#pw-msg').className = '';
    const when = (ts) => new Date(ts).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' });
    try {
      const [ss, kh, au] = await Promise.all([api('GET', '/api/sessions'), api('GET', '/api/knownhosts'), api('GET', '/api/audit')]);
      $('#acc-sessions').innerHTML = ss.length ? `<table>${ss.map(s => `<tr><td>${esc(s.username)}@${esc(s.host)}:${s.port}</td><td>seit ${when(s.created)}</td><td>${s.attached ? 'geöffnet' : 'im Hintergrund'}</td><td><button class="btn" data-kill="${esc(s.id)}">Beenden</button></td></tr>`).join('')}</table>` : '<div>Keine offenen Sitzungen.</div>';
      const hk = Object.entries(kh);
      $('#acc-hosts').innerHTML = hk.length ? `<table>${hk.map(([h, v]) => `<tr><td>${esc(h)}</td><td>${esc(v.alg)}</td><td class="mono">${esc(v.fp)}</td><td><button class="btn" data-forget="${esc(h)}">Vergessen</button></td></tr>`).join('')}</table>` : '<div>Noch keine Server gespeichert.</div>';
      $('#acc-audit').innerHTML = `<table>${au.map(a => `<tr><td>${when(a.ts)}</td><td>${esc(AUDIT[a.type] || a.type)}</td><td>${esc(a.ip)}</td><td style="text-align:left">${esc(a.detail)}</td></tr>`).join('')}</table>`;
    } catch (e) { $('#acc-sessions').textContent = e.message; }
  }
  $('#dlg-account').addEventListener('click', async (e) => {
    const k = e.target.closest('[data-kill]'), f = e.target.closest('[data-forget]');
    if (k) { await api('DELETE', '/api/sessions/' + k.dataset.kill); openAccount(); }
    if (f) { await api('DELETE', '/api/knownhosts', { host: f.dataset.forget }); openAccount(); }
  });
  $('#pw-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const m = $('#pw-msg');
    try { await api('POST', '/api/password', { current: $('#pw-cur').value, next: $('#pw-new').value, totp: $('#pw-totp').value }); m.className = 'ok'; m.textContent = 'Geändert. Andere Browser wurden abgemeldet.'; $('#pw-cur').value = $('#pw-new').value = $('#pw-totp').value = ''; }
    catch (err) { m.className = 'err'; m.textContent = err.message; }
  });
  $('#acc-logout-all').onclick = async () => { if (await ask({ title: 'Überall abmelden?', text: 'Alle Browser werden abgemeldet und alle offenen SSH-Sitzungen beendet.', ok: 'Abmelden und beenden', danger: true })) { try { await api('POST', '/api/logout-all', {}); } catch {} location.reload(); } };
  $('#acc-close').onclick = () => $('#dlg-account').close();
  $('#help-close').onclick = () => $('#dlg-help').close();

  // ---------------------------------------------------------------- Terminal-Zugang (bb über Port 443)
  const cmdRows = (code) => [['Linux / macOS', `curl -fsSL ${location.origin}/i${code ? '/' + code : ''} | sh`], ['Windows', `powershell -c "irm ${location.origin}/i${code ? '/' + code : ''} | iex"`]]
    .map(([l, c]) => `<div class="cmd"><span>${l}</span><code>${esc(c)}</code><button class="btn" data-copy="${esc(c)}"><svg class="icon"><use href="#i-copy"/></svg>Kopieren</button></div>`).join('');
  let termTimer = null, termExp = 0;
  function termTick() {
    const left = termExp - Date.now();
    if (left <= 0) { $('#term-status').textContent = 'Code abgelaufen oder benutzt.'; $('#term-once-cmds').classList.add('dead'); clearInterval(termTimer); return; }
    $('#term-status').textContent = `Gültig noch ${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')} (oder bis zur ersten Anmeldung).`;
  }
  async function openTermAccess() {
    $('#term-key').innerHTML = cmdRows(''); $('#term-err').textContent = '';
    openDlg($('#dlg-term'));
  }
  $('#term-gen').onclick = async () => {
    $('#term-err').textContent = '';
    try {
      const r = await api('POST', '/api/ssh-code', { minutes: +$('#term-min').value });
      termExp = r.expires; $('#term-once-cmds').innerHTML = cmdRows(r.code); $('#term-once-cmds').classList.remove('dead'); $('#term-once').hidden = false;
      clearInterval(termTimer); termTimer = setInterval(termTick, 1000); termTick();
    } catch (e) { $('#term-err').textContent = e.message; }
  };
  $('#term-off').onclick = async () => { try { await api('DELETE', '/api/ssh-code'); termExp = 0; termTick(); toast('Code ungültig'); } catch (e) { toast(e.message, { err: true }); } };
  $('#dlg-term').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy]'); if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.copy); toast('Kopiert'); } catch { toast('Kopieren nicht möglich', { err: true }); }
  });
  $('#term-close').onclick = () => $('#dlg-term').close();

  // ---------------------------------------------------------------- Files
  const fmtSize = (n) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1).replace('.', ',') + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : (n / 1073741824).toFixed(2).replace('.', ',') + ' GB';
  const fmtDate = (s) => {
    const d = new Date(s * 1000), now = new Date();
    if (d.toDateString() === now.toDateString()) return 'heute ' + d.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString('de-AT', d.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const fmtWhen = (ts) => new Date(ts).toLocaleString('de-AT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const modeStr = (m, type) => { let s = type === 'dir' ? 'd' : type === 'link' ? 'l' : '-'; for (let i = 8; i >= 0; i--) s += (m >> i) & 1 ? 'rwx'[(8 - i) % 3] : '-'; return s; };
  const join = (dir, name) => (dir === '/' ? '' : dir.replace(/\/$/, '')) + '/' + name;
  const parentOf = (p) => p.replace(/\/+$/, '').replace(/\/[^/]*$/, '') || '/';
  const sfBase = (tab = active) => `/api/sftp/${encodeURIComponent(tab.sid)}`;
  const sfMsg = (m, err) => { const f = $('#sf-foot'); f.textContent = m; f.classList.toggle('err', !!err); f.title = m; };
  const isDir = (e) => e.type === 'dir' || e.target === 'dir';
  const EXT = {
    image: /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i,
    archive: /\.(zip|tar|gz|tgz|bz2|tbz2?|xz|txz|zst|7z|rar)$/i,
    code: /(\.(m?[jt]sx?|cjs|json|py|sh|bash|zsh|fish|rb|go|rs|c|h|cc|cpp|hpp|java|kt|php|html?|css|scss|vue|svelte|sql|ya?ml|toml|ini|conf|cfg|env|xml|lua|pl|service|timer|socket|nginx|lock|gradle|properties)|^(Dockerfile|Makefile|Caddyfile|\.\w*rc|\.gitignore|\.env.*))$/i,
    text: /(\.(txt|md|markdown|log|csv|tsv|rst|tex|srt|diff|patch|pem|pub|crt|asc)|^(README|LICENSE|CHANGELOG|AUTHORS|TODO)[^/]*)$/i,
  };
  const EXTRACTABLE = /\.(tar\.gz|tgz|tar\.bz2|tbz2?|tar\.xz|txz|tar\.zst|tar|zip)$/i;
  const kindOf = (e) => isDir(e) ? 'dir' : EXT.image.test(e.name) ? 'image' : EXT.archive.test(e.name) ? 'archive' : EXT.code.test(e.name) ? 'code' : EXT.text.test(e.name) ? 'text' : 'file';
  const KIND_ICON = { dir: 'folder', image: 'image', archive: 'archive', code: 'code', text: 'text', file: 'file' };
  let sfSort = { key: 'name', dir: 1 };
  let clip = null;                 // { mode: 'cut'|'copy', sid, dir, names: [] }
  let sfLoadSeq = 0;

  const sfPanel = $('#sftp'), sfList = $('#sf-list');
  sfPanel.style.setProperty('--w', Math.max(320, Math.min(1200, settings.sfWidth)) + 'px');

  async function sfLoad(path, { push = true, back = false, focusName = null, quiet = false } = {}) {
    if (!active || !active.sid || active.state === 'dead') return;
    const tab = active, seq = ++sfLoadSeq;
    const target = path || tab.sf.path || '.';
    const skel = quiet ? null : setTimeout(() => { if (seq === sfLoadSeq) sfList.innerHTML = '<div class="f-skel"></div>'.repeat(6); }, 160);
    try {
      const r = await api('GET', `${sfBase(tab)}/list?path=${encodeURIComponent(target)}`);
      clearTimeout(skel); if (seq !== sfLoadSeq || tab !== active) return;
      const changed = r.path !== tab.sf.path;
      if (changed && push && tab.sf.path) tab.sf.hist.push(tab.sf.path);
      if (changed || tab.sf.search) { tab.sf.sel = new Set(); tab.sf.cursor = -1; $('#sf-filter').value = ''; }
      tab.sf.search = null; $('#sf-searchbar').hidden = true;
      tab.sf.path = r.path; tab.sf.entries = r.entries;
      sfRender({ animate: changed && !quiet, back });
      if (focusName) { const i = tab.sf.rows.findIndex(e => e.name === focusName); if (i >= 0) sfCursor(i); }
      else if (changed && back && tab.sf.prev) { const i = tab.sf.rows.findIndex(e => e.name === tab.sf.prev); if (i >= 0) sfCursor(i); }
    } catch (e) { clearTimeout(skel); if (seq === sfLoadSeq) { sfMsg(e.message, true); if (!tab.sf.path) sfList.innerHTML = `<div class="f-empty">${icon('folder')}<p>${esc(e.message)}</p></div>`; else sfRender(); } }
  }
  function sfGo(path) { const tab = active; if (!tab) return; tab.sf.prev = null; sfLoad(path); }
  function sfUp() { const tab = active; if (!tab || !tab.sf.path || tab.sf.path === '/') return; tab.sf.prev = tab.sf.path.split('/').pop(); sfLoad(parentOf(tab.sf.path), { back: true }); }
  function sfBack() { const tab = active; if (!tab || !tab.sf.hist.length) return; const p = tab.sf.hist.pop(); tab.sf.prev = tab.sf.path.split('/').pop(); sfLoad(p, { push: false, back: true }); }

  function sharedPaths() {
    const tab = active; if (!tab || !tab.info) return new Set();
    const pre = `${tab.info.username}@${tab.info.host}:`;
    return new Set(shares.filter(s => s.status === 'open' && s.source.startsWith(pre)).map(s => s.source.slice(pre.length)));
  }

  function sfRender({ animate = false, back = false } = {}) {
    const tab = active; if (!tab) return;
    const k = sfSort.key;
    const q = tab.sf.search ? '' : $('#sf-filter').value.trim().toLowerCase();
    const rows = tab.sf.entries.filter(e => tab.sf.search || (settings.sfHidden || !e.name.startsWith('.') || (q && e.name.toLowerCase().includes(q))) && (!q || e.name.toLowerCase().includes(q)))
      .sort((a, b) => (isDir(b) - isDir(a)) || (k === 'name' ? a.name.localeCompare(b.name, 'de', { numeric: true, sensitivity: 'base' }) : k === 'size' ? a.size - b.size : a.mtime - b.mtime) * sfSort.dir || a.name.localeCompare(b.name));
    tab.sf.rows = rows;
    $('#sf-searchbar').hidden = !tab.sf.search;
    renderCrumbs(tab.sf.path);
    const shared = sharedPaths();
    const cutSet = clip && clip.mode === 'cut' && clip.sid === tab.sid && clip.dir === tab.sf.path ? new Set(clip.names) : null;
    const sortAttr = (key) => sfSort.key === key ? ` aria-sort="${sfSort.dir > 0 ? 'ascending' : 'descending'}"` : '';
    const head = `<div class="f-row f-head-row" role="row"><span></span><span></span><span><button data-sort="name"${sortAttr('name')}>Name</button></span><span class="sz"><button data-sort="size"${sortAttr('size')}>Größe</button></span><span class="dt"><button data-sort="mtime"${sortAttr('mtime')}>Geändert</button></span><span></span></div>`;
    const body = rows.map((e, i) => {
      const kd = kindOf(e), dir = isDir(e), full = join(tab.sf.path, e.name);
      const meta = e.type === 'link' ? (e.target === 'broken' ? 'Verknüpfung ins Leere' : 'Verknüpfung') : '';
      const small = narrow ? [dir ? '' : fmtSize(e.size), fmtDate(e.mtime), meta].filter(Boolean).join(', ') : meta;
      return `<div class="f-row t-${kd}${tab.sf.sel.has(e.name) ? ' sel' : ''}${i === tab.sf.cursor ? ' cursor' : ''}${cutSet && cutSet.has(e.name) ? ' cut' : ''}" role="row" aria-selected="${tab.sf.sel.has(e.name)}" data-i="${i}" style="--i:${i}" draggable="true">
        <input type="checkbox" class="ck" tabindex="-1" aria-label="${esc(e.name)} auswählen"${tab.sf.sel.has(e.name) ? ' checked' : ''}>
        <span class="f-ico">${icon(KIND_ICON[kd])}</span>
        <span class="f-name"><b title="${esc(e.name)}">${esc(e.name)}${narrow && shared.has(full) ? ' ' + `<span class="shared" title="Hat einen aktiven Download-Link">${icon('ticket')}</span>` : ''}</b><small>${esc(small)}</small></span>
        <span class="sz">${shared.has(full) ? `<span class="shared" title="Hat einen aktiven Download-Link">${icon('ticket')}</span>` : ''}${dir ? '' : fmtSize(e.size)}</span>
        <span class="dt" title="${esc(new Date(e.mtime * 1000).toLocaleString('de-AT'))}  ${modeStr(e.mode, e.type)}">${fmtDate(e.mtime)}</span>
        <span class="f-acts">${dir ? '' : `<button class="btn ghost icon-only dl" data-row-act="download" tabindex="-1" aria-label="${esc(e.name)} herunterladen" title="Herunterladen">${icon('download')}</button>`}<button class="btn ghost icon-only" data-row-act="menu" tabindex="-1" aria-label="Aktionen für ${esc(e.name)}" title="Aktionen">${icon('more')}</button></span>
      </div>`;
    }).join('');
    const empty = rows.length ? '' : `<div class="f-empty">${icon('folder')}<p>${q ? `Nichts passt zu „${esc(q)}“.` : tab.sf.entries.length ? 'Nur versteckte Dateien.' : 'Dieser Ordner ist leer.'}</p>${!q && !tab.sf.entries.length ? '<button class="btn" data-empty-upload>' + icon('upload') + 'Dateien hochladen</button>' : ''}</div>`;
    sfList.innerHTML = head + body + empty;
    sfList.classList.toggle('selecting', tab.sf.sel.size > 0);
    if (animate && !reduced()) { sfList.classList.remove('enter', 'back'); void sfList.offsetWidth; sfList.classList.add('enter'); sfList.classList.toggle('back', back); clearTimeout(sfRender.t); sfRender.t = setTimeout(() => sfList.classList.remove('enter', 'back'), 600); }
    if (animate) sfList.scrollTop = 0;
    updateSelBar(); updateClipBar();
    const hidden = tab.sf.entries.length - rows.length;
    sfMsg(`${rows.length} ${rows.length === 1 ? 'Eintrag' : 'Einträge'}${hidden > 0 && !q ? `, ${hidden} versteckt` : ''}`);
  }

  function renderCrumbs(path) {
    const c = $('#sf-crumbs'); if (!path) { c.innerHTML = ''; return; }
    const parts = path.split('/').filter(Boolean);
    let acc = '';
    c.innerHTML = `<button data-path="/" title="/" aria-label="Wurzelverzeichnis">/</button>` + parts.map((p, i) => { acc += '/' + p; return (i ? '<span class="sep">/</span>' : '') + `<button data-path="${esc(acc)}">${esc(p)}</button>`; }).join('');
    requestAnimationFrame(() => { c.scrollLeft = c.scrollWidth; });
  }
  $('#sf-crumbs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-path]');
    if (b) { const tab = active; if (!tab) return; const target = b.dataset.path; if (target !== tab.sf.path) { tab.sf.prev = tab.sf.path.startsWith(target) ? tab.sf.path.slice(target.length).split('/').filter(Boolean)[0] : null; sfLoad(target, { back: true }); } return; }
    editPath();
  });
  function editPath() {
    if (!active || !active.sf.path) return;
    const inp = $('#sf-path'); inp.value = active.sf.path; inp.hidden = false; $('#sf-crumbs').hidden = true; inp.focus(); inp.select();
  }
  const endEditPath = () => { $('#sf-path').hidden = true; $('#sf-crumbs').hidden = false; };
  $('#sf-path').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const v = e.target.value.trim(); endEditPath(); if (v) sfGo(v); sfList.focus(); } else if (e.key === 'Escape') { e.preventDefault(); endEditPath(); sfList.focus(); } });
  $('#sf-path').addEventListener('blur', endEditPath);

  let narrow = false;
  new ResizeObserver(() => { const n = sfPanel.offsetWidth < 540; if (n !== narrow) { narrow = n; sfList.classList.toggle('narrow', n); if (active && active.sf.path) sfRender(); } }).observe(sfPanel);

  function sfCursor(i, { scroll = true } = {}) {
    const tab = active; if (!tab) return;
    i = Math.max(0, Math.min(tab.sf.rows.length - 1, i)); tab.sf.cursor = i;
    $$('.f-row.cursor', sfList).forEach(r => r.classList.remove('cursor'));
    const r = sfList.querySelector(`.f-row[data-i="${i}"]`); if (r) { r.classList.add('cursor'); if (scroll) r.scrollIntoView({ block: 'nearest' }); }
  }
  function setSel(names) {
    const tab = active; tab.sf.sel = new Set(names);
    $$('.f-row[data-i]', sfList).forEach(r => { const on = tab.sf.sel.has(tab.sf.rows[+r.dataset.i].name); r.classList.toggle('sel', on); r.setAttribute('aria-selected', on); r.querySelector('.ck').checked = on; });
    sfList.classList.toggle('selecting', tab.sf.sel.size > 0);
    updateSelBar();
  }
  function toggleSel(i, range) {
    const tab = active, e = tab.sf.rows[i]; if (!e) return;
    if (range && tab.sf.anchor != null) { const [a, b] = [tab.sf.anchor, i].sort((x, y) => x - y); setSel([...tab.sf.sel, ...tab.sf.rows.slice(a, b + 1).map(x => x.name)]); }
    else { const s = new Set(tab.sf.sel); s.has(e.name) ? s.delete(e.name) : s.add(e.name); tab.sf.anchor = i; setSel(s); }
    sfCursor(i, { scroll: false });
  }
  function updateSelBar() {
    const tab = active, n = tab ? tab.sf.sel.size : 0;
    $('#sf-selbar').hidden = !n;
    if (n) {
      const sel = selected(), bytes = sel.filter(e => !isDir(e)).reduce((a, e) => a + e.size, 0);
      $('#sf-sel-text').textContent = `${n} ausgewählt${bytes ? ', ' + fmtSize(bytes) : ''}`;
    }
  }
  function updateClipBar() {
    const on = !!(clip && active && clip.sid === active.sid);
    $('#sf-clipbar').hidden = !on;
    if (on) $('#sf-clip-text').textContent = `${clip.names.length === 1 ? '„' + clip.names[0] + '“' : clip.names.length + ' Einträge'} ${clip.mode === 'cut' ? 'verschieben' : 'kopieren'}`;
  }
  const selected = () => active ? active.sf.rows.filter(e => active.sf.sel.has(e.name)) : [];
  const targets = (ent) => { const s = selected(); return ent && !active.sf.sel.has(ent.name) ? [ent] : s.length ? s : ent ? [ent] : []; };

  function sfRefreshForTab() {
    if (sfPanel.hidden) return;
    $('#sf-hidden').setAttribute('aria-pressed', !!settings.sfHidden);
    if (!active || !active.sid || active.state === 'dead') {
      renderCrumbs(null); $('#sf-selbar').hidden = $('#sf-clipbar').hidden = true;
      sfList.innerHTML = `<div class="f-empty">${icon('folder')}<p>${active && active.state === 'dead' ? 'Die Sitzung ist beendet.' : 'Für Dateien zuerst verbinden.'}</p></div>`; sfMsg(''); return;
    }
    if (active.sf.path) sfRender(); else sfLoad('.');
  }
  function toggleSftp(on) {
    const p = sfPanel; p.hidden = on === undefined ? !p.hidden : !on; settings.sftp = !p.hidden; saveSettings();
    $('#sf-resizer').hidden = p.hidden || p.classList.contains('max');
    $('#tb-sftp').setAttribute('aria-pressed', !p.hidden);
    if (!p.hidden) { sfRefreshForTab(); setTimeout(() => sfList.focus({ preventScroll: true }), 50); } else if (active) active.term.focus();
    refitSoon();
  }
  function setMax(on) {
    settings.sfMax = on; saveSettings();
    sfPanel.classList.toggle('max', on); $('#sf-resizer').hidden = sfPanel.hidden || on;
    $('#sf-max').innerHTML = icon(on ? 'shrink' : 'expand'); $('#sf-max').title = on ? 'Neben dem Terminal anzeigen' : 'Groß anzeigen'; $('#sf-max').setAttribute('aria-label', $('#sf-max').title);
    refitSoon();
  }
  $('#sf-max').onclick = () => setMax(!sfPanel.classList.contains('max'));

  // resize handle
  (() => {
    const h = $('#sf-resizer'); let startX = 0, startW = 0;
    const move = (e) => { const w = Math.max(320, Math.min(innerWidth - 280, startW + (startX - e.clientX))); sfPanel.style.setProperty('--w', w + 'px'); };
    h.addEventListener('pointerdown', (e) => { h.setPointerCapture(e.pointerId); startX = e.clientX; startW = sfPanel.offsetWidth; h.classList.add('drag'); h.addEventListener('pointermove', move); });
    const up = () => { h.classList.remove('drag'); h.removeEventListener('pointermove', move); settings.sfWidth = sfPanel.offsetWidth; saveSettings(); refitSoon(); };
    h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
    h.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); const w = Math.max(320, Math.min(innerWidth - 280, sfPanel.offsetWidth + (e.key === 'ArrowLeft' ? 40 : -40))); sfPanel.style.setProperty('--w', w + 'px'); settings.sfWidth = w; saveSettings(); refitSoon(); } });
  })();

  // list interaction
  sfList.addEventListener('click', (e) => {
    const tab = active; if (!tab) return;
    const sortB = e.target.closest('[data-sort]');
    if (sortB) { const key = sortB.dataset.sort; sfSort = { key, dir: sfSort.key === key ? -sfSort.dir : (key === 'name' ? 1 : -1) }; return sfRender(); }
    if (e.target.closest('[data-empty-upload]')) return $('#sf-file').click();
    const row = e.target.closest('.f-row[data-i]'); if (!row) return;
    const i = +row.dataset.i, ent = tab.sf.rows[i];
    const act = e.target.closest('[data-row-act]');
    if (act) { e.stopPropagation(); sfCursor(i, { scroll: false }); if (act.dataset.rowAct === 'download') sfDownload([ent]); else entryMenu(ent, act); return; }
    if (e.target.classList.contains('ck')) { toggleSel(i, e.shiftKey); return; }
    if (e.shiftKey) { toggleSel(i, true); return; }
    if (e.ctrlKey || e.metaKey || tab.sf.sel.size) { toggleSel(i, false); return; }
    sfCursor(i, { scroll: false }); openEntry(ent);
  });
  sfList.addEventListener('contextmenu', (e) => {
    const tab = active; if (!tab || !tab.sf.path) return;
    e.preventDefault();
    const row = e.target.closest('.f-row[data-i]');
    if (row) { const i = +row.dataset.i; sfCursor(i, { scroll: false }); entryMenu(tab.sf.rows[i], { x: e.clientX, y: e.clientY }); }
    else folderMenu({ x: e.clientX, y: e.clientY });
  });
  let typeAhead = '', typeTimer = null;
  sfList.addEventListener('keydown', (e) => {
    const tab = active; if (!tab || !tab.sf.path || e.target !== sfList) return;
    const rows = tab.sf.rows, cur = tab.sf.cursor, ent = rows[cur];
    const k = e.key;
    if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); const n = cur < 0 ? 0 : cur + (k === 'ArrowDown' ? 1 : -1); if (e.shiftKey && ent) { tab.sf.anchor ??= cur; sfCursor(n); toggleSel(tab.sf.cursor, true); } else sfCursor(n); }
    else if (k === 'Home' || k === 'End') { e.preventDefault(); sfCursor(k === 'Home' ? 0 : rows.length - 1); }
    else if (k === 'Enter' && ent) { e.preventDefault(); openEntry(ent); }
    else if (k === 'Backspace' || (k === 'ArrowLeft' && e.altKey)) { e.preventDefault(); k === 'Backspace' ? sfUp() : sfBack(); }
    else if (k === ' ' && ent) { e.preventDefault(); toggleSel(cur, e.shiftKey); }
    else if (k === 'Delete' && (ent || tab.sf.sel.size)) { e.preventDefault(); sfDelete(targets(ent)); }
    else if (k === 'F2' && ent) { e.preventDefault(); sfRename(ent); }
    else if ((e.ctrlKey || e.metaKey) && (k === 'a' || k === 'A')) { e.preventDefault(); setSel(rows.map(r => r.name)); }
    else if ((e.ctrlKey || e.metaKey) && (k === 'c' || k === 'x') && (ent || tab.sf.sel.size)) { e.preventDefault(); setClip(k === 'x' ? 'cut' : 'copy', targets(ent)); }
    else if ((e.ctrlKey || e.metaKey) && k === 'v' && clip) { e.preventDefault(); sfPaste(); }
    else if (k === 'Escape' && tab.sf.sel.size) { e.preventDefault(); setSel([]); }
    else if (k === 'Escape' && tab.sf.search) { e.preventDefault(); $('#sf-search-close').click(); }
    else if ((e.shiftKey && k === 'F10') || k === 'ContextMenu') { e.preventDefault(); if (ent) { const r = sfList.querySelector(`.f-row[data-i="${cur}"] [data-row-act=menu]`); entryMenu(ent, r || { x: 100, y: 100 }); } }
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      typeAhead += k.toLowerCase(); clearTimeout(typeTimer); typeTimer = setTimeout(() => { typeAhead = ''; }, 700);
      const i = rows.findIndex(r => r.name.toLowerCase().startsWith(typeAhead)); if (i >= 0) sfCursor(i);
    }
  });
  sfList.addEventListener('focus', () => { if (active && active.sf.cursor < 0 && active.sf.rows.length) sfCursor(0, { scroll: false }); });

  function openEntry(ent) {
    const tab = active, full = join(tab.sf.path, ent.name), kd = kindOf(ent);
    if (isDir(ent)) return sfGo(full);
    if (ent.type === 'link' && ent.target === 'broken') return sfMsg('Die Verknüpfung zeigt ins Leere', true);
    if (kd === 'image' && ent.size <= 30 * 1024 * 1024) return sfView(ent);
    if ((kd === 'code' || kd === 'text' || (kd === 'file' && ent.size <= 256 * 1024)) && ent.size <= 2 * 1024 * 1024) return sfEdit(ent);
    const row = sfList.querySelector(`.f-row[data-i="${tab.sf.rows.indexOf(ent)}"] [data-row-act=menu]`);
    entryMenu(ent, row || { x: innerWidth / 2, y: innerHeight / 2 });
  }

  function entryMenu(ent, at) {
    const tab = active, full = join(tab.sf.path, ent.name), dir = isDir(ent), kd = kindOf(ent);
    const multi = tab.sf.sel.size > 1 && tab.sf.sel.has(ent.name);
    if (multi) {
      const list = selected();
      return openMenu([
        { title: `${list.length} ausgewählt` },
        { label: 'Als Archiv herunterladen', icon: 'download', run: () => sfDownload(list) },
        { label: 'Download-Link erstellen', icon: 'link', run: () => openShare(list) },
        { label: 'Als Archiv packen', icon: 'archive', run: () => sfArchive(list) },
        { label: 'Ausschneiden', icon: 'cut', kbd: 'Strg+X', run: () => setClip('cut', list) },
        { label: 'Kopieren', icon: 'copy', kbd: 'Strg+C', run: () => setClip('copy', list) },
        '-',
        { label: 'Löschen', icon: 'trash', kbd: 'Entf', danger: true, run: () => sfDelete(list) },
      ], at);
    }
    openMenu([
      { title: ent.name },
      dir ? { label: 'Öffnen', icon: 'folder', run: () => sfGo(full) } : null,
      kd === 'image' ? { label: 'Vorschau', icon: 'eye', run: () => sfView(ent) } : null,
      !dir && kd !== 'image' && kd !== 'archive' && ent.size <= 2 * 1024 * 1024 ? { label: 'Bearbeiten', icon: 'edit', run: () => sfEdit(ent) } : null,
      { label: dir ? 'Als Archiv herunterladen' : 'Herunterladen', icon: 'download', run: () => sfDownload([ent]) },
      { label: 'Download-Link erstellen', icon: 'link', run: () => openShare([ent]) },
      EXTRACTABLE.test(ent.name) && !dir ? { label: 'Hier entpacken', icon: 'unpack', run: () => sfExtract(ent) } : null,
      '-',
      { label: 'Umbenennen', icon: 'edit', kbd: 'F2', run: () => sfRename(ent) },
      { label: 'Ausschneiden', icon: 'cut', kbd: 'Strg+X', run: () => setClip('cut', [ent]) },
      { label: 'Kopieren', icon: 'copy', kbd: 'Strg+C', run: () => setClip('copy', [ent]) },
      { label: 'Als Archiv packen', icon: 'archive', run: () => sfArchive([ent]) },
      { label: 'Rechte ändern', icon: 'lock', run: () => sfChmod(ent) },
      { label: 'Eigenschaften', icon: 'eye', run: () => openInfo(ent) },
      { label: 'Pfad kopieren', icon: 'link', run: async () => { await copyText(full); toast('Pfad kopiert'); } },
      { label: 'Im Terminal öffnen', icon: 'terminal', run: () => cdHere(dir ? full : tab.sf.path) },
      '-',
      { label: 'Löschen', icon: 'trash', kbd: 'Entf', danger: true, run: () => sfDelete([ent]) },
    ], at);
  }
  function folderMenu(at) {
    openMenu([
      { label: 'Neuer Ordner', icon: 'folder', run: sfMkdir },
      { label: 'Neue Datei', icon: 'file', run: sfNewFile },
      { label: 'Dateien hochladen', icon: 'upload', run: () => $('#sf-file').click() },
      { label: 'Von URL herunterladen', icon: 'download', run: sfFetchUrl },
      clip ? { label: 'Hier einfügen', icon: 'paste', kbd: 'Strg+V', run: sfPaste } : null,
      '-',
      { label: 'Aktualisieren', icon: 'refresh', run: () => sfLoad(null, { quiet: true }) },
      { label: 'Im Terminal öffnen', icon: 'terminal', run: () => cdHere(active.sf.path) },
      { label: 'Pfad kopieren', icon: 'link', run: async () => { await copyText(active.sf.path); toast('Pfad kopiert'); } },
    ], at);
  }
  $('#sf-new').onclick = (e) => openMenu([
    { label: 'Neuer Ordner', icon: 'folder', run: sfMkdir },
    { label: 'Neue Datei', icon: 'file', run: sfNewFile },
    { label: 'Von URL herunterladen', icon: 'download', run: sfFetchUrl },
  ], e.currentTarget);
  $('#sf-hidden').onclick = () => { settings.sfHidden = !settings.sfHidden; saveSettings(); $('#sf-hidden').setAttribute('aria-pressed', settings.sfHidden); if (active && active.sf.path) sfRender(); };
  $('#sf-filter').addEventListener('input', () => { if (active && active.sf.path) { active.sf.cursor = -1; sfRender(); } });
  $('#sf-filter').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.target.value = ''; sfRender(); sfList.focus(); }
    if (e.key === 'Enter' && e.target.value.trim() && !(active.sf.rows.length === 1 && !active.sf.search)) { e.preventDefault(); return sfSearch(e.target.value); }
    if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); sfList.focus(); sfCursor(0); if (e.key === 'Enter' && active.sf.rows.length === 1) openEntry(active.sf.rows[0]); }
  });
  $('#sf-up').onclick = sfUp; $('#sf-back').onclick = sfBack;
  $('#sf-sel-clear').onclick = () => setSel([]);
  $('#sf-selbar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-bulk]'); if (!b) return; const list = selected(); if (!list.length) return;
    ({ download: () => sfDownload(list), share: () => openShare(list), archive: () => sfArchive(list), cut: () => setClip('cut', list), copy: () => setClip('copy', list), delete: () => sfDelete(list) })[b.dataset.bulk]();
  });
  const cdHere = (dir) => { if (active && active.state === 'live') { active.input(`cd '${dir.replace(/'/g, `'\\''`)}'\r`); if (settings.sfMax) setMax(false); active.term.focus(); } };

  async function op(body, tab = active) { return api('POST', `${sfBase(tab)}/op`, body); }
  async function sfMkdir() {
    const n = await ask({ title: 'Neuer Ordner', value: '', ok: 'Anlegen' }); if (!n) return;
    try { await op({ op: 'mkdir', path: join(active.sf.path, n.trim()) }); await sfLoad(null, { quiet: true, focusName: n.trim() }); toast(`Ordner „${n.trim()}“ angelegt`); } catch (e) { toast(e.message, { err: true }); }
  }
  async function sfNewFile() {
    const n = await ask({ title: 'Neue Datei', value: '', ok: 'Anlegen und öffnen' }); if (!n) return;
    const name = n.trim();
    try {
      const r = await fetch(`${sfBase()}/upload?path=${encodeURIComponent(join(active.sf.path, name))}&offset=0&excl=1`, { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF': csrf, 'Content-Type': 'application/octet-stream' }, body: new Blob([]) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Fehler');
      await sfLoad(null, { quiet: true, focusName: name });
      const ent = active.sf.rows.find(e => e.name === name); if (ent) sfEdit(ent);
    } catch (e) { toast(e.message === 'Failure' ? `„${name}“ gibt es schon` : e.message, { err: true }); }
  }
  async function sfRename(ent) {
    const dot = ent.name.lastIndexOf('.');
    const n = await ask({ title: 'Umbenennen', value: ent.name, ok: 'Umbenennen', select: [0, dot > 0 && !isDir(ent) ? dot : ent.name.length] });
    if (!n || n === ent.name) return;
    const to = n.startsWith('/') ? n : join(active.sf.path, n);
    try { await op({ op: 'rename', path: join(active.sf.path, ent.name), to }); await sfLoad(null, { quiet: true, focusName: n }); } catch (e) { toast(e.message, { err: true }); }
  }
  async function sfChmod(ent) {
    const m = await ask({ title: 'Rechte ändern', text: `${ent.name}: ${modeStr(ent.mode, ent.type)}. Oktal, z. B. 644 oder 755.${isDir(ent) ? ' Mit R davor für den ganzen Inhalt, z. B. R755.' : ''}`, value: (ent.mode & 0o7777).toString(8), ok: 'Ändern' });
    if (!m) return;
    const rec = /^r/i.test(m.trim());
    try { await op({ op: rec ? 'chmodr' : 'chmod', path: join(active.sf.path, ent.name), mode: m.trim().replace(/^r/i, '') }); await sfLoad(null, { quiet: true, focusName: ent.name }); toast('Rechte geändert'); } catch (e) { toast(e.message, { err: true }); }
  }
  async function sfDelete(list) {
    if (!list.length) return;
    const dirs = list.filter(isDir).length;
    const ok = await ask({ title: list.length === 1 ? `„${list[0].name}“ löschen?` : `${list.length} Einträge löschen?`, text: dirs ? 'Ordner werden mit ihrem ganzen Inhalt gelöscht. Das lässt sich nicht rückgängig machen.' : 'Das lässt sich nicht rückgängig machen.', ok: 'Löschen', danger: true });
    if (!ok) return;
    const tab = active, base = tab.sf.path;
    $$('.f-row[data-i]', sfList).forEach(r => { if (list.includes(tab.sf.rows[+r.dataset.i])) r.style.opacity = '.4'; });
    let done = 0;
    try { for (const e of list) { await op({ op: 'delete', path: join(base, e.name) }, tab); done++; } toast(done === 1 ? `„${list[0].name}“ gelöscht` : `${done} Einträge gelöscht`); }
    catch (e) { toast(e.message, { err: true }); }
    if (tab === active) { tab.sf.sel = new Set(); sfLoad(null, { quiet: true }); }
  }
  async function sfExtract(ent) {
    sfMsg(`Entpacke ${ent.name} …`);
    try { await op({ op: 'extract', path: join(active.sf.path, ent.name) }); toast(`${ent.name} entpackt`); sfLoad(null, { quiet: true }); } catch (e) { toast(e.message, { err: true }); sfMsg(e.message, true); }
  }

  // clipboard: cut/copy here, paste in another folder of the same session
  function setClip(mode, list) {
    clip = { mode, sid: active.sid, dir: active.sf.path, names: list.map(e => e.name) };
    setSel([]); sfRender();
    toast(`${list.length === 1 ? '„' + list[0].name + '“' : list.length + ' Einträge'} ${mode === 'cut' ? 'ausgeschnitten' : 'kopiert'}. In einem Ordner „Hier einfügen“ wählen.`);
  }
  $('#sf-clip-cancel').onclick = () => { clip = null; sfRender(); };
  $('#sf-paste').onclick = () => sfPaste();
  const uniqueName = (name, taken) => {
    if (!taken.has(name)) return name;
    const m = name.match(/^(.*?)(\.[^.]+)?$/); for (let i = 1; ; i++) { const n = `${m[1]} (Kopie${i > 1 ? ' ' + i : ''})${m[2] || ''}`; if (!taken.has(n)) return n; }
  };
  async function sfPaste(destDir) {
    const tab = active; if (!clip || !tab || clip.sid !== tab.sid) return;
    const dest = destDir || tab.sf.path;
    if (clip.mode === 'cut' && clip.dir === dest) { clip = null; sfRender(); return; }
    const taken = new Set(dest === tab.sf.path ? tab.sf.entries.map(e => e.name) : []);
    const { mode, dir, names } = clip; let n = 0;
    sfMsg(mode === 'cut' ? 'Verschiebe …' : 'Kopiere …');
    try {
      for (const name of names) {
        if (mode === 'cut' && dest.startsWith(join(dir, name) + '/')) throw new Error(`„${name}“ kann nicht in sich selbst verschoben werden`);
        const bn = name.split('/').pop(), target = join(dest, mode === 'copy' ? uniqueName(bn, taken) : bn); taken.add(target.split('/').pop());
        await op({ op: mode === 'cut' ? 'rename' : 'copy', path: join(dir, name), to: target }, tab); n++;
      }
      toast(`${n === 1 ? '„' + names[0] + '“' : n + ' Einträge'} ${mode === 'cut' ? 'verschoben' : 'kopiert'}`);
      if (mode === 'cut') clip = null;
    } catch (e) { toast(e.message, { err: true }); }
    if (tab === active) sfLoad(null, { quiet: true, focusName: names[0] });
  }
  async function moveInto(names, fromDir, destDir) {
    const tab = active; let n = 0;
    try { for (const name of names) { if (join(fromDir, name) === destDir) continue; await op({ op: 'rename', path: join(fromDir, name), to: join(destDir, name.split('/').pop()) }, tab); n++; } if (n) toast(`${n === 1 ? '„' + names[0] + '“' : n + ' Einträge'} nach ${destDir.split('/').pop() || '/'} verschoben`); }
    catch (e) { toast(e.message, { err: true }); }
    if (tab === active) { tab.sf.sel = new Set(); sfLoad(null, { quiet: true }); }
  }

  // drag rows onto folders (or the path) to move; drag files from the computer anywhere to upload
  let dragNames = null;
  sfList.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.f-row[data-i]'); if (!row || !active) return;
    const ent = active.sf.rows[+row.dataset.i]; dragNames = targets(ent).map(x => x.name);
    e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', dragNames.join('\n')); } catch {}
  });
  sfList.addEventListener('dragend', () => { dragNames = null; $$('.drop').forEach(x => x.classList.remove('drop')); });
  const dropTarget = (e) => {
    if (!dragNames || !active) return null;
    const row = e.target.closest('.f-row[data-i]'), crumb = e.target.closest('#sf-crumbs button[data-path]');
    if (crumb) return { el: crumb, dir: crumb.dataset.path };
    if (row) { const ent = active.sf.rows[+row.dataset.i]; if (isDir(ent) && !dragNames.includes(ent.name)) return { el: row, dir: join(active.sf.path, ent.name) }; }
    return null;
  };
  ['dragover', 'dragenter'].forEach(n => sfPanel.addEventListener(n, (e) => {
    const t = dropTarget(e);
    $$('.drop').forEach(x => { if (!t || x !== t.el) x.classList.remove('drop'); });
    if (t) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; t.el.classList.add('drop'); return; }
    if (!dragNames && [...(e.dataTransfer?.types || [])].includes('Files') && active && active.sf.path) { e.preventDefault(); sfPanel.classList.add('drag'); }
  }));
  sfPanel.addEventListener('dragleave', (e) => { if (!sfPanel.contains(e.relatedTarget)) { sfPanel.classList.remove('drag'); $$('.drop').forEach(x => x.classList.remove('drop')); } });
  sfPanel.addEventListener('drop', async (e) => {
    sfPanel.classList.remove('drag');
    const t = dropTarget(e); $$('.drop').forEach(x => x.classList.remove('drop'));
    if (t) { e.preventDefault(); const names = dragNames; dragNames = null; return moveInto(names, active.sf.path, t.dir); }
    if (dragNames || !active || !active.sf.path) return;
    e.preventDefault();
    const items = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    let list = []; if (items.length) { for (const en of items) list.push(...await readEntries(en)); } else list = [...e.dataTransfer.files].map(file => ({ file, rel: file.name }));
    sfUpload(list);
  });

  function sfDownload(list) {
    if (!active || !list.length) return;
    const dir = active.sf.path, base = sfBase();
    const go = (href) => { const a = document.createElement('a'); a.href = href; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); };
    if (list.length > 1) { go(`${base}/download?path=${encodeURIComponent(dir)}&names=${encodeURIComponent(JSON.stringify(list.map(e => e.name)))}`); toast(`${list.length} Einträge werden als Archiv geladen`); return; }
    const ent = list[0];
    go(`${base}/download?path=${encodeURIComponent(join(dir, ent.name))}${isDir(ent) ? '&archive=1' : ''}`);
    toast(isDir(ent) ? `„${ent.name}“ wird als Archiv geladen` : `„${ent.name}“ wird geladen`);
  }

  // image viewer
  let viewUrl = null, viewEnt = null;
  async function sfView(ent) {
    const path = join(active.sf.path, ent.name);
    try {
      sfMsg('Lade Vorschau …');
      const res = await fetch(`${sfBase()}/download?path=${encodeURIComponent(path)}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Fehler ${res.status}`);
      const blob = await res.blob();
      if (viewUrl) URL.revokeObjectURL(viewUrl);
      viewUrl = URL.createObjectURL(/\.svg$/i.test(ent.name) ? new Blob([blob], { type: 'image/svg+xml' }) : blob);
      viewEnt = ent; $('#vw-title').textContent = ent.name; $('#vw-img').src = viewUrl; $('#vw-img').alt = ent.name;
      openDlg($('#dlg-view')); sfMsg(`${fmtSize(ent.size)}, ${fmtDate(ent.mtime)}`);
    } catch (e) { toast(e.message, { err: true }); }
  }
  $('#vw-close').onclick = () => $('#dlg-view').close();
  $('#vw-dl').onclick = () => viewEnt && sfDownload([viewEnt]);
  $('#vw-share').onclick = () => { if (viewEnt) { $('#dlg-view').close(); openShare([viewEnt]); } };
  $('#dlg-view').addEventListener('close', () => { if (viewUrl) { URL.revokeObjectURL(viewUrl); viewUrl = null; } });

  // text editor for small remote files
  let edit = null;
  async function sfEdit(ent) {
    if (ent.size > 2 * 1024 * 1024) return toast('Datei ist größer als 2 MB, bitte herunterladen', { err: true });
    const path = join(active.sf.path, ent.name), base = sfBase();
    try {
      const res = await fetch(`${base}/download?path=${encodeURIComponent(path)}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Fehler ${res.status}`);
      const buf = await res.arrayBuffer();
      if (new Uint8Array(buf.slice(0, 8192)).includes(0)) { const row = sfList.querySelector(`.f-row[data-i="${active.sf.rows.indexOf(ent)}"] [data-row-act=menu]`); toast('Binärdatei, nicht im Editor geöffnet'); return entryMenu(ent, row || { x: innerWidth / 2, y: 200 }); }
      const text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
      edit = { path, base, dirty: false, name: ent.name };
      $('#ed-title').textContent = path; $('#ed-text').value = text; $('#ed-msg').textContent = ''; $('#ed-msg').className = 'hint';
      openDlg($('#dlg-edit')); $('#ed-text').focus(); $('#ed-text').setSelectionRange(0, 0); $('#ed-text').scrollTop = 0;
    } catch (e) { toast(e.message, { err: true }); }
  }
  async function edSave() {
    if (!edit) return; const m = $('#ed-msg'), b = $('#ed-save'); b.classList.add('busy');
    try {
      const res = await fetch(`${edit.base}/upload?path=${encodeURIComponent(edit.path)}&offset=0`, { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF': csrf, 'Content-Type': 'application/octet-stream' }, body: new Blob([$('#ed-text').value]) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Speichern fehlgeschlagen');
      edit.dirty = false; m.className = 'ok'; m.textContent = 'Gespeichert ' + new Date().toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (e) { m.className = 'err'; m.textContent = e.message; }
    b.classList.remove('busy');
  }
  $('#ed-save').onclick = edSave;
  $('#ed-text').addEventListener('input', () => { if (edit && !edit.dirty) { edit.dirty = true; $('#ed-msg').className = 'hint'; $('#ed-msg').textContent = 'Nicht gespeichert'; } });
  $('#ed-text').addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) { e.preventDefault(); edSave(); }
    else if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.shiftKey) { e.preventDefault(); document.execCommand('insertText', false, '\t'); }
  });
  const closeEditor = async () => { if (edit && edit.dirty && !await ask({ title: 'Änderungen verwerfen?', text: `${edit.name} hat ungespeicherte Änderungen.`, ok: 'Verwerfen', danger: true })) return; const name = edit && edit.name; edit = null; $('#dlg-edit').close(); sfLoad(null, { quiet: true, focusName: name }); };
  $('#ed-close').onclick = closeEditor;
  $('#dlg-edit').addEventListener('cancel', (e) => { e.preventDefault(); closeEditor(); });

  // upload (in 4 MB chunks so large files pass the proxy)
  const CHUNK = 4 * 1024 * 1024;
  async function sfUpload(items) {
    const tab = active; if (!tab || !tab.sid || !items.length) return;
    const dest = tab.sf.path;
    const tops = [...new Set(items.map(i => i.rel.split('/')[0]))], existing = new Set(tab.sf.entries.map(e => e.name));
    const clash = tops.filter(n => existing.has(n));
    if (clash.length && !await ask({ title: clash.length === 1 ? `„${clash[0]}“ ersetzen?` : `${clash.length} Einträge ersetzen?`, text: 'Im Ordner gibt es schon Einträge mit diesem Namen. Dateien werden überschrieben.', ok: 'Ersetzen', danger: true })) return;
    const total = items.reduce((a, i) => a + i.file.size, 0); let done = 0;
    show('#sf-prog'); $('#sf-bar').style.setProperty('--p', 0); $('#sf-prog-text').textContent = '';
    const made = new Set(); let ok = 0;
    try {
      for (const { file, rel } of items) {
        const target = join(dest, rel);
        const dirs = rel.split('/').slice(0, -1); let cur = dest;
        for (const d of dirs) { cur = join(cur, d); if (!made.has(cur)) { made.add(cur); try { await op({ op: 'mkdir', path: cur }, tab); } catch {} } }
        let off = 0;
        do {
          const blob = file.slice(off, off + CHUNK);
          const res = await fetch(`${sfBase(tab)}/upload?path=${encodeURIComponent(target)}&offset=${off}`, { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF': csrf, 'Content-Type': 'application/octet-stream' }, body: blob });
          if (!res.ok) { let m = 'Hochladen fehlgeschlagen'; try { m = (await res.json()).error || m; } catch {} throw new Error(`${rel}: ${m}`); }
          off += blob.size; done += blob.size;
          $('#sf-bar').style.setProperty('--p', total ? done / total : 1); $('#sf-prog-text').textContent = `${fmtSize(done)} von ${fmtSize(total)}`;
        } while (off < file.size);
        ok++;
      }
      toast(ok === 1 ? `„${items[0].rel}“ hochgeladen` : `${ok} Dateien hochgeladen`);
    } catch (e) { toast(e.message, { err: true }); }
    setTimeout(() => show('#sf-prog', false), 900);
    if (tab === active && tab.sf.path === dest) sfLoad(null, { quiet: true, focusName: tops[0] });
  }
  $('#sf-upload').onclick = () => $('#sf-file').click();
  $('#sf-file').onchange = (e) => { sfUpload([...e.target.files].map(file => ({ file, rel: file.name }))); e.target.value = ''; };
  async function readEntries(entry, base = '') {
    if (entry.isFile) return [await new Promise((res, rej) => entry.file(res, rej))].map(file => ({ file, rel: base + entry.name }));
    const reader = entry.createReader(); const out = []; let batch;
    do { batch = await new Promise((res, rej) => reader.readEntries(res, rej)); for (const c of batch) out.push(...await readEntries(c, base + entry.name + '/')); } while (batch.length);
    return out;
  }

  // ---------------------------------------------------------------- Links (download and upload)
  let shares = [], inboxes = [];
  async function loadShares() {
    try { shares = await api('GET', '/api/shares'); } catch { return; }
    const open = shares.filter(s => s.status === 'open').length;
    const c = $('#shares-count'); c.hidden = !open; c.textContent = open;
  }
  const STATUS = { open: 'aktiv', used: 'aufgebraucht', expired: 'abgelaufen', revoked: 'zurückgezogen' };
  const openLog = new Set();
  function renderShares() {
    $('#shs-list').innerHTML = !shares.length ? '<p class="hint">Noch keine. Im Dateibereich Rechtsklick › „Download-Link erstellen“.</p>' : `<table class="ltab"><thead><tr><th>Datei</th><th>Downloads</th><th>Gültig bis</th><th>Status</th><th>Link</th><th></th></tr></thead><tbody>${shares.map(s => {
      const ended = s.status !== 'open';
      return `<tr data-share="${esc(s.id)}" class="${ended ? 'ended' : ''}">
        <td title="${esc(s.source)}">${esc(s.name)}<br><small class="hint">${fmtSize(s.size)}${s.password ? ', mit Passwort' : ''}</small></td>
        <td>${s.downloads}${s.max ? ' / ' + s.max : ' / ∞'}</td>
        <td>${s.expires ? esc(fmtWhen(s.expires)) : 'unbegrenzt'}</td>
        <td>${STATUS[s.status]}${s.status === 'used' && s.stored ? ' (Fortsetzen noch möglich)' : ''}</td>
        <td class="url">${s.stored ? `<input readonly value="${esc(s.url)}" aria-label="Link">` : ''}</td>
        <td class="acts">${s.stored ? '<button class="btn" data-tk="copy">Kopieren</button> <button class="btn" data-tk="edit">Ändern</button> ' : ''}${s.log.length ? `<button class="btn" data-tk="log">Verlauf</button> ` : ''}${s.status === 'open' ? '<button class="btn danger" data-tk="revoke">Zurückziehen</button>' : '<button class="btn" data-tk="remove">Entfernen</button>'}</td>
      </tr>${openLog.has(s.id) ? `<tr class="sub"><td colspan="6">${s.log.slice().reverse().map(l => `${esc(fmtWhen(l.t))}  ${esc(l.ip)}`).join('<br>')}</td></tr>` : ''}`;
    }).join('')}</tbody></table>`;
  }
  function renderInbox() {
    const tab = active, canImport = !!(tab && tab.sid && tab.state === 'live' && tab.sf.path);
    $('#in-list').innerHTML = !inboxes.length ? '' : `<table class="ltab"><thead><tr><th>Titel</th><th>Belegt</th><th>Gültig bis</th><th>Link</th><th></th></tr></thead><tbody>${inboxes.map(l => `
      <tr data-inbox="${esc(l.id)}" class="${l.open ? '' : 'ended'}">
        <td>${esc(l.label || 'Dateien hochladen')}${l.open ? '' : ' (geschlossen)'}</td>
        <td>${fmtSize(l.used)} / ${fmtSize(l.max)}</td>
        <td>${l.expires ? esc(fmtWhen(l.expires)) : 'unbegrenzt'}</td>
        <td class="url">${l.open ? `<input readonly value="${esc(l.url)}" aria-label="Upload-Link">` : ''}</td>
        <td class="acts">${l.open ? '<button class="btn" data-in="copy">Kopieren</button> <button class="btn" data-in="close">Schließen</button> ' : ''}<button class="btn danger" data-in="remove">Löschen</button></td>
      </tr>${l.files.map(f => `<tr class="sub" data-inbox="${esc(l.id)}" data-fid="${esc(f.id)}"><td colspan="3">${esc(f.name)} <span class="hint">${fmtSize(f.size)}, ${esc(fmtWhen(f.t))}, ${esc(f.ip)}${f.done ? '' : ', unvollständig'}</span></td>
        <td colspan="2" class="acts">${f.done ? `<button class="btn" data-in="dl">Herunterladen</button> ${canImport ? `<button class="btn" data-in="import" title="${esc(tab.sf.path)}">In offenen Ordner</button> ` : ''}` : ''}<button class="btn danger" data-in="rmfile">Löschen</button></td></tr>`).join('')}`).join('')}</tbody></table>`;
  }
  async function openShares() {
    openDlg($('#dlg-shares'));
    await Promise.all([loadShares(), api('GET', '/api/inbox').then(r => { inboxes = r; }).catch(() => {})]);
    renderShares(); renderInbox();
  }
  $('#shs-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-tk]'); if (!b) return;
    const id = b.closest('[data-share]').dataset.share, s = shares.find(x => x.id === id);
    const k = b.dataset.tk;
    if (k === 'copy') { await copyText(s.url); return toast('Link kopiert'); }
    if (k === 'log') { openLog.has(id) ? openLog.delete(id) : openLog.add(id); return renderShares(); }
    if (k === 'edit') return openShareEdit(s);
    try {
      if (k === 'revoke') { if (!await ask({ title: `Link für „${s.name}“ zurückziehen?`, text: 'Der Link funktioniert danach nicht mehr, die Kopie wird gelöscht.', ok: 'Zurückziehen', danger: true })) return; await api('POST', `/api/shares/${encodeURIComponent(id)}/revoke`); }
      if (k === 'remove') await api('DELETE', `/api/shares/${encodeURIComponent(id)}`);
    } catch (err) { return toast(err.message, { err: true }); }
    await loadShares(); renderShares(); if (active && active.sf.path) sfRender();
  });
  $('#in-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-in]'); if (!b) return;
    const tr = b.closest('[data-inbox]'), id = tr.dataset.inbox, fid = tr.dataset.fid, l = inboxes.find(x => x.id === id), f = fid && l.files.find(x => x.id === fid);
    const k = b.dataset.in, u = `/api/inbox/${encodeURIComponent(id)}`;
    try {
      if (k === 'copy') { await copyText(l.url); return toast('Upload-Link kopiert'); }
      if (k === 'dl') { const a = document.createElement('a'); a.href = `${u}/${encodeURIComponent(fid)}`; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); return; }
      if (k === 'import') {
        b.classList.add('busy'); const r = await api('POST', `${sfBase()}/import`, { id, fid, path: active.sf.path });
        toast(`„${r.name}“ nach ${active.sf.path} übernommen`); sfLoad(null, { quiet: true, focusName: r.name }); b.classList.remove('busy'); return;
      }
      if (k === 'close') await api('POST', `${u}/close`);
      if (k === 'remove') { if (!await ask({ title: 'Upload-Link löschen?', text: l.files.length ? `Auch die ${l.files.length} empfangenen Dateien werden gelöscht.` : '', ok: 'Löschen', danger: true })) return; await api('DELETE', u); }
      if (k === 'rmfile') { if (!await ask({ title: `„${f.name}“ löschen?`, ok: 'Löschen', danger: true })) return; await api('DELETE', `${u}/${encodeURIComponent(fid)}`); }
    } catch (err) { b.classList.remove('busy'); return toast(err.message, { err: true }); }
    inboxes = await api('GET', '/api/inbox').catch(() => inboxes); renderInbox();
  });
  $('#in-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const l = await api('POST', '/api/inbox', { label: $('#in-label').value.trim(), mb: +$('#in-mb').value, hours: +$('#in-hours').value });
      inboxes.unshift(l); renderInbox(); $('#in-label').value = '';
      toast(await copyText(l.url) ? 'Upload-Link erstellt und kopiert' : 'Upload-Link erstellt');
    } catch (err) { toast(err.message, { err: true }); }
  });
  $('#shs-close').onclick = () => $('#dlg-shares').close();

  // create (from file list) or edit (from the links table)
  let shareJob = null;
  function shareForm(edit) {
    $('#share-form').hidden = false; $('#sh-result').hidden = true; setErr('#sh-err', '');
    $('#sh-go').classList.remove('busy'); $('#sh-go').disabled = false;
    $('#sh-title').textContent = edit ? 'Download-Link ändern' : 'Download-Link erstellen';
    $('#sh-go').textContent = edit ? 'Speichern' : 'Link erstellen';
    $('#sh-hours option[value=keep]').hidden = !edit;
    $('#sh-pw').value = ''; $('#sh-pw-del').checked = false;
    $('#sh-pw-label').textContent = edit && edit.password ? 'Neues Passwort (leer = unverändert)' : 'Passwort (optional)';
    $('#sh-pw-del-row').hidden = !(edit && edit.password);
  }
  function openShare(list) {
    if (!active || !list.length) return;
    const dir = active.sf.path, one = list.length === 1 ? list[0] : null;
    shareJob = { tab: active, body: one ? { path: join(dir, one.name) } : { path: dir, names: list.map(e => e.name) } };
    shareForm(null);
    $('#sh-name').textContent = one ? one.name + (isDir(one) ? '/' : '') : `${list.length} Einträge`;
    $('#sh-size').textContent = one && !isDir(one) ? fmtSize(one.size) : '(wird als .tar.gz verpackt)';
    $('#sh-max').value = 3; $('#sh-hours').value = '168';
    openDlg($('#dlg-share')); $('#sh-max').focus(); $('#sh-max').select();
  }
  function openShareEdit(s) {
    shareJob = { edit: s };
    shareForm(s);
    $('#sh-name').textContent = s.name; $('#sh-size').textContent = `${s.downloads} Mal geladen`;
    $('#sh-max').value = s.max || 0; $('#sh-hours').value = 'keep';
    openDlg($('#dlg-share')); $('#sh-max').focus();
  }
  $('#sh-cancel').onclick = () => $('#dlg-share').close();
  $('#sh-done').onclick = () => $('#dlg-share').close();
  $('#sh-copy').onclick = async () => { await copyText($('#sh-url').value); toast('Link kopiert'); };
  $('#share-form').addEventListener('submit', async (e) => {
    e.preventDefault(); if (!shareJob) return;
    const b = $('#sh-go'); b.classList.add('busy'); b.disabled = true; setErr('#sh-err', '');
    const hv = $('#sh-hours').value, pw = $('#sh-pw').value;
    try {
      if (shareJob.edit) {
        const body = { max: +$('#sh-max').value || 0 };
        if (hv !== 'keep') body.hours = +hv;
        if ($('#sh-pw-del').checked) body.password = ''; else if (pw) body.password = pw;
        await api('PATCH', `/api/shares/${encodeURIComponent(shareJob.edit.id)}`, body);
        $('#dlg-share').close(); toast('Link geändert'); await loadShares(); renderShares();
      } else {
        const s = await api('POST', `${sfBase(shareJob.tab)}/share`, { ...shareJob.body, max: +$('#sh-max').value || 0, hours: +hv, password: pw || undefined });
        loadShares();
        $('#sh-copied').textContent = await copyText(s.url) ? 'In die Zwischenablage kopiert.' : '';
        $('#share-form').hidden = true; $('#sh-result').hidden = false; $('#sh-url').value = s.url; $('#sh-url').select(); $('#sh-done').focus();
        if (active && active.sf.path) sfRender();
      }
    } catch (err) { setErr('#sh-err', err.message); }
    b.classList.remove('busy'); b.disabled = false;
  });

  // properties
  let infoEnt = null;
  async function openInfo(ent) {
    const tab = active, full = join(tab.sf.path, ent.name);
    infoEnt = { ent, full, tab };
    const rows = [['Pfad', full], ['Typ', isDir(ent) ? 'Ordner' : ent.type === 'link' ? `Verknüpfung (${ent.target === 'broken' ? 'ins Leere' : ent.target === 'dir' ? 'Ordner' : 'Datei'})` : 'Datei'],
      ['Größe', isDir(ent) ? '–' : `${fmtSize(ent.size)} (${ent.size.toLocaleString('de-AT')} Bytes)`], ['Rechte', `${modeStr(ent.mode, ent.type)}  ${(ent.mode & 0o7777).toString(8)}`],
      ['Geändert', new Date(ent.mtime * 1000).toLocaleString('de-AT')], ['Besitzer', '…'], ['SHA-256', '–']];
    $('#info-title').textContent = ent.name;
    $('#info-tbl').innerHTML = rows.map(([k, v]) => `<tr><td>${k}</td><td data-k="${k}">${esc(v)}</td></tr>`).join('');
    $('#info-size').hidden = !isDir(ent); $('#info-hash').hidden = isDir(ent);
    openDlg($('#dlg-info'));
    infoFetch({});
  }
  async function infoFetch(opts, btn) {
    const j = infoEnt; if (!j) return; btn && btn.classList.add('busy');
    try {
      const r = await api('POST', `${sfBase(j.tab)}/op`, { op: 'info', path: j.full, ...opts });
      if (infoEnt !== j) return;
      $('#info-tbl [data-k=Besitzer]').textContent = r.owner || '?';
      if (r.size != null) $('#info-tbl [data-k=Größe]').textContent = `${fmtSize(r.size)} (${r.size.toLocaleString('de-AT')} Bytes, mit Inhalt)`;
      if (r.sha256) { $('#info-tbl [data-k=SHA-256]').textContent = r.sha256; copyText(r.sha256); toast('Prüfsumme kopiert'); }
    } catch (e) { toast(e.message, { err: true }); }
    btn && btn.classList.remove('busy');
  }
  $('#info-size').onclick = (e) => infoFetch({ size: true }, e.currentTarget);
  $('#info-hash').onclick = (e) => infoFetch({ hash: true }, e.currentTarget);
  $('#info-close').onclick = () => $('#dlg-info').close();

  // pack selection into an archive next to it
  async function sfArchive(list) {
    if (!active || !list.length) return;
    const base = list.length === 1 ? list[0].name.split('/').pop() : (active.sf.path.split('/').pop() || 'archiv');
    const to = await ask({ title: 'Als Archiv packen', text: 'Endung .tar.gz oder .zip', value: base + '.tar.gz', ok: 'Packen', select: [0, base.length] });
    if (!to) return;
    sfMsg('Packe …');
    try { await op({ op: 'archive', path: active.sf.path, names: list.map(e => e.name), to: to.trim() }); toast(`${to.trim()} erstellt`); sfLoad(null, { quiet: true, focusName: to.trim() }); }
    catch (e) { toast(e.message, { err: true }); sfMsg(e.message, true); }
  }
  // the server downloads a URL into the open folder
  async function sfFetchUrl() {
    if (!active || !active.sf.path) return;
    const url = await ask({ title: 'Von URL herunterladen', text: `Der Server lädt die Datei direkt nach ${active.sf.path}.`, value: '', ok: 'Herunterladen' });
    if (!url) return;
    const tab = active; sfMsg('Lade von URL …'); toast('Download auf dem Server gestartet');
    try { const r = await op({ op: 'fetch', path: tab.sf.path, url: url.trim() }, tab); toast(`„${r.name}“ geladen`); if (tab === active) sfLoad(null, { quiet: true, focusName: r.name }); }
    catch (e) { toast(e.message, { err: true }); sfMsg(e.message, true); }
  }
  // recursive search below the open folder
  async function sfSearch(q) {
    const tab = active; q = (q || '').trim(); if (!tab || !tab.sf.path || !q) return;
    sfMsg('Suche …'); $('#sf-search').classList.add('busy');
    try {
      const r = await api('GET', `${sfBase(tab)}/search?path=${encodeURIComponent(tab.sf.path)}&q=${encodeURIComponent(q)}`);
      if (tab !== active) return;
      tab.sf.search = q; tab.sf.entries = r.entries; tab.sf.sel = new Set(); tab.sf.cursor = -1;
      $('#sf-search-text').textContent = `${r.entries.length}${r.capped ? '+' : ''} Treffer für „${q}“ in ${r.path}`;
      $('#sf-searchbar').hidden = false;
      sfRender(); sfList.focus(); if (r.entries.length) sfCursor(0);
    } catch (e) { toast(e.message, { err: true }); }
    $('#sf-search').classList.remove('busy');
  }
  $('#sf-search').onclick = () => sfSearch($('#sf-filter').value);
  $('#sf-search-close').onclick = () => { $('#sf-filter').value = ''; sfLoad(null, { quiet: true }); };

  // ---------------------------------------------------------------- Snippets
  let snippets = [], snSel = null;
  async function openSnippets() {
    try { snippets = await api('GET', '/api/snippets'); } catch (e) { snippets = []; }
    snSel = null; snForm(null); snRender(); openDlg($('#dlg-snippets'));
  }
  function snRender() {
    $('#sn-list').innerHTML = snippets.length ? `<table><tbody>${snippets.map(x => `<tr data-id="${esc(x.id)}" class="${x.id === snSel ? 'sel' : ''}"><td>${esc(x.name)}</td><td class="cmd">${esc(x.cmd.split('\n')[0])}${x.cmd.includes('\n') ? ' …' : ''}</td></tr>`).join('')}</tbody></table>` : '<div>Noch keine gespeicherten Befehle.</div>';
    $('#sn-run').disabled = $('#sn-delete').disabled = !snSel;
  }
  function snForm(x) {
    $('#sn-name').value = x ? x.name : ''; $('#sn-cmd').value = x ? x.cmd : ''; $('#sn-enter').checked = x ? x.enter : true;
    $('#sn-legend').textContent = x ? 'Name' : 'Neuer Befehl: Name';
  }
  const snPick = () => snippets.find(x => x.id === snSel);
  $('#sn-list').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (!tr) return; snSel = tr.dataset.id; snForm(snPick()); snRender(); });
  $('#sn-list').addEventListener('dblclick', () => $('#sn-run').click());
  $('#sn-clear').onclick = () => { snSel = null; snForm(null); snRender(); $('#sn-name').focus(); };
  $('#sn-save').onclick = async () => {
    const name = $('#sn-name').value.trim(), cmd = $('#sn-cmd').value; if (!name || !cmd.trim()) return toast('Name und Befehl ausfüllen', { err: true });
    try { const r = await api('POST', '/api/snippets', { id: snSel || undefined, name, cmd, enter: $('#sn-enter').checked }); const i = snippets.findIndex(x => x.id === r.id); if (i >= 0) snippets[i] = r; else snippets.push(r); snSel = r.id; snRender(); toast('Befehl gespeichert'); } catch (e) { toast(e.message, { err: true }); }
  };
  $('#sn-delete').onclick = async () => { if (!snSel) return; try { await api('DELETE', '/api/snippets/' + encodeURIComponent(snSel)); snippets = snippets.filter(x => x.id !== snSel); snSel = null; snForm(null); snRender(); } catch (e) { toast(e.message, { err: true }); } };
  $('#sn-run').onclick = () => {
    const x = snPick(); if (!x || !active || active.state !== 'live') return toast('Keine aktive Sitzung', { err: true });
    active.input(x.cmd.replace(/\r?\n/g, '\r') + (x.enter ? '\r' : '')); $('#dlg-snippets').close(); active.term.focus();
  };
  $('#sn-close').onclick = () => $('#dlg-snippets').close();

  // ---------------------------------------------------------------- Quick connect: [user@]host[:port], IPv6 as [::1]:22
  $('#quick').addEventListener('submit', (e) => {
    e.preventDefault(); const v = $('#quick-input').value.trim(); if (!v) return openConnect();
    const m = v.match(/^(?:([^@\s]+)@)?(\[[0-9a-fA-F:.]+\]|[^:\s@]+)(?::(\d{1,5}))?$/);
    if (!m) return toast('Format: benutzer@host oder benutzer@host:port', { err: true });
    $('#quick-input').value = '';
    openConnect({ username: m[1] || 'benj', host: m[2].replace(/^\[|\]$/g, ''), port: +m[3] || 22 });
  });

  // Refit terminal after layout changes
  let refitTimer = null; function refitSoon() { clearTimeout(refitTimer); refitTimer = setTimeout(() => { active && active.refit(); }, 30); }
  window.addEventListener('resize', refitSoon);

  // ---------------------------------------------------------------- Actions
  document.addEventListener('click', (e) => { const a = e.target.closest('[data-act]'); if (a) act(a.dataset.act); });
  $('#tb-menu').onclick = (e) => {
    const t = active;
    openMenu([
      { label: 'Im Terminal suchen', icon: 'search', kbd: 'Strg+⇧+F', run: () => toggleSearch(true) },
      { label: 'Gespeicherte Befehle', icon: 'terminal', run: openSnippets },
      t ? { label: 'Verlauf speichern', icon: 'download', run: () => act('savelog') } : null,
      t ? { label: 'Bildschirm leeren', icon: 'refresh', run: () => act('clear') } : null,
      { label: $('#keybar').hidden ? 'Tastenleiste zeigen' : 'Tastenleiste ausblenden', icon: 'key', run: () => act('keys') },
      { label: document.fullscreenElement ? 'Vollbild beenden' : 'Vollbild', icon: 'expand', run: () => act('fullscreen') },
      '-',
      { label: 'Einstellungen', icon: 'edit', run: openSettings },
      { label: 'Terminal-Zugang (ohne Browser)', icon: 'terminal', run: openTermAccess },
      { label: 'Konto und Sicherheit', icon: 'lock', run: openAccount },
      { label: 'Hilfe', icon: 'eye', run: () => openDlg($('#dlg-help')) },
      '-',
      { label: 'Abmelden', icon: 'back', run: doLogout },
    ], e.currentTarget);
  };

  async function act(name) {
    const t = active;
    switch (name) {
      case 'new': return openConnect();
      case 'shares': return openShares();
      case 'clear': return t && (t.term.clear(), t.term.focus());
      case 'savelog': {
        if (!t) return; const b = t.term.buffer.active; const lines = [];
        for (let i = 0; i < b.length; i++) lines.push(b.getLine(i).translateToString(true));
        while (lines.length && !lines[lines.length - 1]) lines.pop();
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'text/plain' })); a.download = `${t.label.replace(/[^\w@.-]/g, '_')}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.log`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); return;
      }
      case 'sftp': return toggleSftp();
      case 'keys': { const k = $('#keybar'); k.hidden = !k.hidden; if (k.hidden) $('#fkeys').hidden = true; settings.keys = !k.hidden; saveSettings(); refitSoon(); return; }
      case 'fullscreen': if (document.fullscreenElement) document.exitFullscreen(); else await document.documentElement.requestFullscreen().catch(() => {}); return;
    }
  }
  // In fullscreen (Chrome/Edge) the Keyboard Lock API hands over *every* key, including Ctrl+W/T/N/Tab, Esc (hold to leave), F11.
  document.addEventListener('fullscreenchange', () => {
    try { if (document.fullscreenElement) navigator.keyboard && navigator.keyboard.lock && navigator.keyboard.lock(); else navigator.keyboard && navigator.keyboard.unlock && navigator.keyboard.unlock(); } catch {}
    refitSoon();
  });
  // Ctrl+W (reserved by the browser outside fullscreen) must not drop the page by accident.
  window.addEventListener('beforeunload', (e) => { if (tabs.some(t => t.state === 'live')) { e.preventDefault(); e.returnValue = ''; } });
  // After any dialog closes, keyboard focus goes back to the terminal (or the file list it came from).
  $$('dialog').forEach(d => d.addEventListener('close', () => {
    if ($$('dialog').some(x => x.open)) return;
    setTimeout(() => { if (!sfPanel.hidden && (settings.sfMax || sfPanel.contains(lastFocus))) sfList.focus({ preventScroll: true }); else if (active) active.term.focus(); }, 0);
  }));
  let lastFocus = null; document.addEventListener('focusin', (e) => { if (!e.target.closest('dialog, #menu')) lastFocus = e.target; });
  // Clicking anywhere on the terminal area keeps keyboard focus in the terminal.
  $('#termwrap').addEventListener('mousedown', (e) => { if (e.target.closest('#searchbar, #overlay-btn')) return; if (active && !window.getSelection().toString()) setTimeout(() => active && active.term.focus(), 0); });
  // Network back / tab visible again: reconnect immediately
  const kick = () => tabs.forEach(t => { if (t.state === 'wait' && t.sid) { clearTimeout(t.retryTimer); t.retry = 0; t.reattach(); } });
  window.addEventListener('online', kick);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { kick(); loadShares(); if (active && sfPanel.hidden) active.term.focus(); } });
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, dialog, .xterm')) return;
    if (e.ctrlKey && e.shiftKey && (e.key === 'E' || e.key === 'e')) { e.preventDefault(); toggleSftp(); }
  });

  // ---------------------------------------------------------------- Start
  async function startApp() {
    show('#login-screen', false); show('#app'); applyUi();
    show('#keybar', settings.keys); buildFkeys();
    if (settings.sfMax) setMax(true);
    if (settings.sftp) toggleSftp(true);
    loadShares();
    try {
      const live = await api('GET', '/api/sessions');
      for (const s of live) { const tab = new Tab(`${s.username}@${s.host}`, s.host); tab.sid = s.id; tab.info = { host: s.host, port: s.port, username: s.username }; activate(tab); tab.initTerm(); tab.openWS(s.id); }
    } catch {}
    if (!tabs.length) { activate(null); openConnect(); }
    updateStatus();
  }

  boot();
})();
