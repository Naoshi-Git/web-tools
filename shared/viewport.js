/* PDF ツール共通の画面の送りと拡大（Figma と同じ操作） v3.4.0 */
/*
 * 中ボタン・右ボタンのドラッグ、Space ＋ ドラッグ、手のひらツールで画面を送る。
 * ホイールは「送る」と「拡大する」を選べる。選択は端末に残り、開いているほかのツールにもすぐ効く。
 *   const vp = WebToolsViewport.attach(view, { active, hand, zoom, zoomTo, menu });
 */
(function (global) {
  'use strict';

  const KEY = 'web-tools-wheel';
  const COARSE = global.matchMedia('(pointer: coarse)');
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const views = new Set();
  let mode = 'scroll', space = false;
  try { if (localStorage.getItem(KEY) === 'zoom') mode = 'zoom'; } catch (_) { /* 既定のまま */ }

  /* ---------- ホイールの動き ---------- */
  function syncMode() {
    document.querySelectorAll('[data-wheel-toggle]').forEach((b) => {
      const on = mode === 'zoom', t = on ? 'ホイールで拡大縮小（押すと、ホイールで送る動きに戻す）' : 'ホイールで送る（押すと、ホイールだけで拡大縮小する）';
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', 'ホイールだけで拡大縮小する');
      b.title = t;
    });
    document.querySelectorAll('[data-wheel-select]').forEach((s) => { s.value = mode; });
  }
  function setWheel(next) {
    mode = next === 'zoom' ? 'zoom' : 'scroll';
    try { localStorage.setItem(KEY, mode); } catch (_) { /* 残せなくても、この画面では効く */ }
    syncMode();
  }
  global.addEventListener('storage', (e) => { if (e.key === KEY) { mode = e.newValue === 'zoom' ? 'zoom' : 'scroll'; syncMode(); } });
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-wheel-toggle]')) setWheel(mode === 'zoom' ? 'scroll' : 'zoom'); });
  document.addEventListener('change', (e) => { if (e.target.matches && e.target.matches('[data-wheel-select]')) setWheel(e.target.value); });

  /* ---------- Space を押しているあいだは手のひら ---------- */
  const typing = (t) => !!t && !!t.closest && !!t.closest('input, textarea, select, button, a, summary, [contenteditable="true"], [role="tree"], [role="separator"]');
  function setSpace(on) {
    if (space === on) return;
    space = on;
    views.forEach((v) => v.sync());
  }
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || document.querySelector('dialog[open]')) return;
    if (![...views].some((v) => v.active())) return;
    e.preventDefault();
    setSpace(true);
  });
  document.addEventListener('keyup', (e) => { if (e.code === 'Space') setSpace(false); });
  global.addEventListener('blur', () => setSpace(false));

  /**
   * view: 送りのある要素。
   * active(): 中身があるか / hand(): 左ドラッグでも送るか / zoom(): いまの倍率 / zoomTo(z, x, y): 画面の点を保って拡大
   * menu(x, y, target): 右ボタンを動かさずに離したとき
   */
  function attach(view, opts) {
    const o = { active: () => true, hand: () => false, menu: null, ...opts };
    let pan = null;
    const self = {
      active: () => o.active(),
      sync() {
        const on = o.active();
        view.classList.toggle('is-grab', on && (space || o.hand()));
        view.classList.toggle('is-panning', !!pan && pan.moved);
      },
      get panning() { return !!pan; }
    };
    const end = () => { pan = null; self.sync(); };

    view.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || !o.active()) return;
      if (pan) { e.stopPropagation(); return; }
      const left = e.button === 0 && (space || o.hand());
      if (!left && e.button !== 1 && e.button !== 2) return;
      const r = view.getBoundingClientRect();
      if (e.clientX - r.left > view.clientLeft + view.clientWidth || e.clientY - r.top > view.clientTop + view.clientHeight) return;   // スクロールバー
      pan = { id: e.pointerId, button: e.button, x: e.clientX, y: e.clientY, left: view.scrollLeft, top: view.scrollTop, moved: false, target: e.target };
      e.stopPropagation();
      if (left) e.preventDefault();
      try { view.setPointerCapture(e.pointerId); } catch (_) { /* すでに離れている */ }
      self.sync();
    }, true);
    view.addEventListener('pointermove', (e) => {
      if (!pan || e.pointerId !== pan.id) return;
      const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
      if (!pan.moved) { if (Math.hypot(dx, dy) < (pan.button === 2 ? 5 : 2)) return; pan.moved = true; self.sync(); }
      view.scrollLeft = pan.left - dx;
      view.scrollTop = pan.top - dy;
    });
    view.addEventListener('pointerup', (e) => {
      if (!pan || e.pointerId !== pan.id) return;
      const p = pan;
      end();
      if (p.button === 2 && !p.moved && o.menu) o.menu(e.clientX, e.clientY, p.target);
    });
    view.addEventListener('pointercancel', end);
    view.addEventListener('lostpointercapture', () => { if (pan) end(); });
    // 中ボタンの自動スクロールと貼り付け、右ボタンのブラウザのメニューを止める
    view.addEventListener('mousedown', (e) => { if (e.button === 1 && o.active()) e.preventDefault(); }, true);
    ['mouseup', 'auxclick'].forEach((t) => view.addEventListener(t, (e) => { if (e.button === 1 && o.active()) e.preventDefault(); }, true));
    view.addEventListener('contextmenu', (e) => { if (o.active() && e.pointerType !== 'touch') e.preventDefault(); });

    /* ---------- ホイール ---------- */
    let sum = 0, at = null, raf = 0;
    view.addEventListener('wheel', (e) => {
      if (!o.active()) return;
      const pinch = e.ctrlKey || e.metaKey;
      if (!pinch && mode !== 'zoom') return;
      e.preventDefault();
      if (pan) return;
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? view.clientHeight : 1, dx = e.deltaX * k, dy = e.deltaY * k;
      if (!pinch && e.shiftKey) { view.scrollTop += dy || dx; return; }
      if (!pinch && Math.abs(dx) > Math.abs(dy)) { view.scrollLeft += dx; return; }
      // 1 回の描画につき 1 度だけ組み直す
      sum += clamp(dy, -40, 40);
      at = [e.clientX, e.clientY];
      if (!raf) raf = requestAnimationFrame(() => { const d = sum; raf = sum = 0; if (o.active()) o.zoomTo(o.zoom() * Math.exp(-d * 0.006), at[0], at[1]); });
    }, { passive: false });

    views.add(self);
    self.sync();
    return self;
  }

  /** ページのまわりの余白。端のページも画面の中央まで動かせるようにする。指で触る画面では付けない */
  function room(view, on = true) {
    const free = on && !COARSE.matches;
    view.style.setProperty('--vx', (free ? Math.round(view.clientWidth * 0.5) : 0) + 'px');
    view.style.setProperty('--vy', (free ? Math.round(view.clientHeight * 0.4) : 0) + 'px');
  }
  const centerX = (view) => { view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2; };

  /** 拡大まわりのキー。使ったら true（＋／−、Shift+0 実寸、Shift+1 全体、Shift+2 選んだところ） */
  function zoomKey(e, on) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false;
    const digit = e.shiftKey && /^Digit[012]$/.test(e.code) ? e.code[5] : '';
    const fn = e.key === '+' || e.key === '=' ? on.in : e.key === '-' ? on.out : { 0: on.actual, 1: on.fit, 2: on.focus }[digit];
    if (!fn) return false;
    e.preventDefault();
    fn();
    return true;
  }
  /** 道具のボタンをマウスで押したあと、Space や Enter がそのボタンに効かないようにする */
  function release(...bars) {
    bars.forEach((b) => b && b.addEventListener('click', (e) => { const t = e.detail && e.target.closest('button'); if (t && document.activeElement === t) t.blur(); }));
  }

  global.WebToolsViewport = { attach, room, centerX, zoomKey, release, get wheel() { return mode; }, setWheel };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', syncMode); else syncMode();
})(window);
