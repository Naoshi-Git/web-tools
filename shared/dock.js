/* PDF ツール共通の右と下のパネル（欄をパネルの間で移す・高さを変える） v3.4.0 */
/*
 *   const dock = WebToolsDock.create({ drawer, bottom, panes: { pages: el, … }, home: { bottom: 'pages', right: 'files' }, prefs, save, onChange });
 * bottom の中には [data-dock-grip]、[data-dock-close]、各欄のタブ（置いていない欄は hidden）を書いておく。
 */
(function (global) {
  'use strict';

  function create({ drawer, bottom, panes, home, toggleButton, prefs, save, onChange }) {
    const names = Object.keys(panes), grip = bottom.querySelector('[data-dock-grip]');
    const hostOf = (name) => (bottom.contains(panes[name]) ? bottom : drawer);
    const isOpen = (name) => !hostOf(name).classList.contains('collapsed') && panes[name].classList.contains('active');
    const tab = (host, name) => host.querySelector(`[data-tab-target="${panes[name].id}"]`);
    const activeIn = (host) => names.find((n) => hostOf(n) === host && panes[n].classList.contains('active'));

    function show(on) {
      // 欄をすべて右へ移してあるときは、決めておいた欄を下に戻して開く
      if (on && !bottom.querySelector('.t3-tab-pane')) move(home.bottom, bottom);
      bottom.classList.toggle('collapsed', !on);
      bottom.inert = !on;
      toggleButton.setAttribute('aria-pressed', String(on));
      onChange();
    }
    const toggle = (host) => (host === bottom ? show(bottom.classList.contains('collapsed')) : document.querySelector(`[data-t3-drawer-toggle="${drawer.id}"]`).click());

    /** 欄を右と下のパネルの間で移す。それぞれのパネルには、置いてある欄のタブだけを出す */
    function move(name, host) {
      const from = hostOf(name);
      if (from === host) return;
      host.querySelector('.t3-right-drawer-body').append(panes[name]);
      for (const x of [drawer, bottom]) tab(x, name).hidden = x !== host;
      const next = from.querySelector('.t3-panel-tab:not([hidden])');
      if (next) { if (!from.querySelector('.t3-tab-pane.active')) next.click(); } else if (!from.classList.contains('collapsed')) toggle(from);
      tab(host, name).click();
    }
    function openTab(name) {
      const host = hostOf(name);
      tab(host, name).click();
      if (host.classList.contains('collapsed')) toggle(host);
    }
    function setHeight(px, keep) {
      const full = bottom.parentNode.clientHeight || 800, v = Math.min(Math.max(140, full - 180), Math.max(120, Math.round(px)));
      bottom.style.setProperty('--h', v + 'px');
      grip.setAttribute('aria-valuenow', v);
      if (keep) save({ bottomH: v });
    }

    document.querySelectorAll('[data-dock]').forEach((b) => b.addEventListener('click', () => {
      const down = b.dataset.dock === 'bottom', name = activeIn(down ? drawer : bottom);
      if (!name) return;
      move(name, down ? bottom : drawer);
      save({ dock: Object.fromEntries(names.map((n) => [n, hostOf(n) === bottom ? 'bottom' : 'right'])) });
      if (hostOf(name).classList.contains('collapsed')) toggle(hostOf(name)); else onChange();
    }));
    toggleButton.addEventListener('click', () => toggle(bottom));
    bottom.querySelector('[data-dock-close]').addEventListener('click', () => show(false));
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      const y = e.clientY, h0 = bottom.offsetHeight;
      const drag = (m) => setHeight(h0 + y - m.clientY);
      const end = () => { ['pointermove', 'pointerup', 'pointercancel'].forEach((t, i) => grip.removeEventListener(t, i ? end : drag)); setHeight(bottom.offsetHeight, true); };
      grip.addEventListener('pointermove', drag);
      grip.addEventListener('pointerup', end);
      grip.addEventListener('pointercancel', end);
    });
    grip.addEventListener('keydown', (e) => { const d = { ArrowUp: 24, ArrowDown: -24 }[e.key]; if (d) { e.preventDefault(); setHeight(bottom.offsetHeight + d, true); } });
    grip.addEventListener('dblclick', () => setHeight(220, true));

    setHeight(prefs.bottomH || 220);
    for (const [n, at] of Object.entries(prefs.dock || {})) if (panes[n]) move(n, at === 'bottom' ? bottom : drawer);
    // 欄が 1 つもない右のパネルを開いたときは、決めておいた欄を戻す
    new MutationObserver(() => { if (!drawer.classList.contains('collapsed') && !drawer.querySelector('.t3-tab-pane')) move(home.right, drawer); onChange(); }).observe(drawer, { attributes: true, attributeFilter: ['class'] });
    [drawer, bottom].forEach((x) => x.addEventListener('t3:tabchange', () => onChange()));
    return { hostOf, isOpen, openTab, show };
  }

  global.WebToolsDock = { create };
})(window);
