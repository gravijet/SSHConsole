'use strict';
// Public upload page: sends each file in 8 MB chunks; a failed chunk is retried, then the position is re-synced.
(() => {
  const CHUNK = 8 * 1024 * 1024;
  const base = location.pathname.replace(/\/+$/, '');
  const $ = (s) => document.querySelector(s), log = (m) => { $('#log').textContent += m + '\n'; };
  const send = async (q, body) => {
    const r = await fetch(`${base}/put?${new URLSearchParams(q)}`, { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream' } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `Fehler ${r.status}`), { status: r.status, have: j.have });
    return j;
  };
  $('#go').onclick = async () => {
    const files = [...$('#f').files]; if (!files.length) return $('#f').click();
    $('#go').disabled = true; const p = $('#p'); p.hidden = false;
    const total = files.reduce((a, f) => a + f.size, 0) || 1; let done = 0;
    for (const file of files) {
      let fid = '', off = 0, tries = 0;
      try {
        do {
          const blob = file.slice(off, off + CHUNK), last = off + blob.size >= file.size;
          try {
            const r = await send({ fid, name: file.name, off, last: last ? 1 : 0 }, blob);
            fid = r.fid; off = r.size; done += blob.size; tries = 0; p.value = done / total;
          } catch (e) {
            if (e.status === 409 && e.have != null && fid) { done += e.have - off; off = e.have; continue; }
            if (e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429 || ++tries > 5) throw e;
            await new Promise(r => setTimeout(r, 1500 * tries));
          }
        } while (off < file.size);
        log(`OK  ${file.name}`);
      } catch (e) { log(`FEHLER  ${file.name}: ${e.message}`); }
    }
    $('#go').disabled = false; $('#f').value = '';
  };
})();
