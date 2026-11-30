'use strict';
// Public share page: draws one stub per remaining download and tears one off when a download starts.
(() => {
  const b = document.body, max = +b.dataset.max;
  let left = +b.dataset.left;
  const stubs = document.getElementById('stubs'), num = document.getElementById('left'), label = document.getElementById('left-label');
  const setLabel = () => {
    if (left < 0) { num.textContent = '∞'; label.textContent = 'Downloads möglich'; }
    else { num.textContent = left; label.textContent = left === 1 ? 'Download übrig' : 'Downloads übrig'; }
  };
  setLabel();
  if (max > 0 && max <= 40) {
    for (let i = 0; i < max; i++) { const s = document.createElement('span'); s.className = 'stub' + (i >= left ? ' gone' : ''); stubs.appendChild(s); }
  }
  const go = document.getElementById('go');
  if (!go) return;
  go.addEventListener('click', () => {
    if (left < 0) return;               // unlimited: nothing to tear
    left = Math.max(0, left - 1);
    const live = stubs.querySelectorAll('.stub:not(.gone):not(.tear)');
    const s = live[live.length - 1];
    if (s) { s.classList.add('tear'); s.addEventListener('animationend', () => { s.classList.remove('tear'); s.classList.add('gone'); }, { once: true }); }
    setLabel();
    if (left === 0) setTimeout(() => { b.dataset.state = 'closed'; }, 900);
  });
})();
