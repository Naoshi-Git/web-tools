/* N-in-1 PDF と A3 版で共用する紙面の表示（送り・拡大・手のひら・拡大時の描き直し） v3.4.2 */
(function (global) {
  'use strict';

  const Vp = global.WebToolsViewport;
  const { clamp } = global.N1PdfShared;
  const MM = 96 / 25.4;                     // 実寸（100%）での 1 mm の px
  const AUTO_W = 640;                       // 開いたときのシートの幅の上限
  const MIN_W = 90, MAX_W = 6400;
  const BASE_W = 800;                       // 元のプレビュー画像の幅の目安。これより大きく見せるときだけ描き直す
  const TIERS = [800, 1200, 1800, 2700, 4000];

  /**
   * view: 送りのある枠 / container: シートを並べる要素
   * active(): PDF があるか / cols(): 1 か 2 / setCols(n) / sourceOf(id): 元の PDF / baseOf(doc, index): 元の軽い画像
   * menu(x, y, target): 右クリック / onScroll(): 送ったあと（1 回の描画に 1 度） / keepDock(): PDF がなくても下の道具を出すか
   */
  function create({ view, container, active, cols, setCols, sourceOf, baseOf, menu, onScroll, keepDock = () => false }) {
    const $ = (id) => document.getElementById(id);
    const ui = { bar: $('n1-zoom'), out: $('btn-preview-zoom-out'), val: $('preview-zoom-level'), in: $('btn-preview-zoom-in'), width: $('n1-fit-width'), page: $('n1-fit-page'), cols: $('n1-cols'), dock: $('n1-dock') };
    const tools = [...document.querySelectorAll('[data-n1-tool]')];
    let paper = { w: 210, h: 297 }, fit = 'auto', width = AUTO_W, tool = 'select', shown = false, size = [view.clientWidth, view.clientHeight];

    const sheets = () => container.querySelectorAll('.sheet-wrapper');
    const actualW = () => paper.w * MM;

    /* ---------- 大きさ ---------- */
    function fitW() {
      const n = cols(), cw = view.clientWidth, wide = (cw - (cw < 700 ? 20 : 56) - (n - 1) * 24) / n;
      if (fit === 'width') return wide;
      // 全体表示では、下の道具に隠れない高さに収める
      if (fit === 'page') return Math.min(wide, Math.max(120, view.clientHeight - 118) * paper.w / paper.h);
      return Math.min(AUTO_W, wide);
    }
    function apply() {
      width = clamp(width, MIN_W, MAX_W);
      Vp.room(view, shown);
      container.style.setProperty('--sheet-w', width.toFixed(2) + 'px');
      container.style.setProperty('--sheet-h', (width * paper.h / paper.w).toFixed(2) + 'px');
      container.classList.toggle('is-2col', shown && cols() === 2);
      container.classList.toggle('has-sheets', shown);
      ui.val.textContent = Math.round(width / actualW() * 100) + '%';
      ui.width.setAttribute('aria-pressed', String(fit === 'width'));
      ui.page.setAttribute('aria-pressed', String(fit === 'page'));
      ui.cols.setAttribute('aria-pressed', String(cols() === 2));
    }
    /** 画面の点に、いちばん近いシート */
    function sheetAt(x, y) {
      let best = null, dist = Infinity;
      for (const s of sheets()) {
        const b = s.getBoundingClientRect(), d = Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom));
        if (d < dist) { dist = d; best = s; if (!d) break; } else if (b.top - y > dist) break;
      }
      return best;
    }
    /** 画面の点 (x, y) にあった場所が、変えたあとも (tx, ty) に来るようにする */
    function keep(x, y, change, tx = x, ty = y) {
      const near = sheetAt(x, y), s = near && near.querySelector('.sheet'), b = s && s.getBoundingClientRect();
      change();
      if (!s || !s.isConnected) return;
      const n = s.getBoundingClientRect();
      view.scrollLeft += n.left + (x - b.left) / b.width * n.width - tx;
      view.scrollTop += n.top + (y - b.top) / b.height * n.height - ty;
    }
    const middle = () => { const r = view.getBoundingClientRect(); return [r.left + view.clientWidth / 2, r.top + view.clientHeight / 2]; };
    function zoomTo(w, x, y) {
      if (!shown) return;
      if (x === undefined) [x, y] = middle();
      fit = '';
      keep(x, y, () => { width = w; apply(); });
      later();
    }
    function toTop(s) {
      if (!s) return;
      const v = view.getBoundingClientRect(), b = s.getBoundingClientRect();
      view.scrollTop += b.top - v.top - (fit === 'page' ? 24 : 28);
      if (b.left < v.left || b.right > v.right) view.scrollLeft += cols() === 2 ? b.left - v.left - 16 : (b.left + b.right) / 2 - v.left - view.clientWidth / 2;
    }
    function home() { Vp.centerX(view); view.scrollTop = parseFloat(view.style.getPropertyValue('--vy')) || 0; }
    function setFit(next) {
      if (!shown) return;
      const s = sheetAt(...middle());
      fit = fit === next ? 'auto' : next;
      width = fitW();
      apply();
      Vp.centerX(view);
      toTop(s);
      later();
    }
    const actual = () => zoomTo(actualW());
    /** 要素が画面の中央に大きく出るようにする */
    function focus(el) {
      if (!el || !el.isConnected) { fit = ''; setFit('page'); return; }
      const b = el.getBoundingClientRect(), k = Math.min(view.clientWidth * 0.8 / b.width, view.clientHeight * 0.72 / b.height);
      zoomTo(width * k, b.left + b.width / 2, b.top + b.height / 2);
      reveal(el, true);
    }
    /** 要素が見えるところまで送る */
    function reveal(el, center) {
      if (!el) return;
      const v = view.getBoundingClientRect(), b = el.getBoundingClientRect(), pad = 24;
      if (center || b.top < v.top + pad || b.bottom > v.bottom - 90) view.scrollTop += b.height > v.height - 120 && !center ? b.top - v.top - pad : (b.top + b.bottom) / 2 - v.top - v.height * 0.47;
      if (center || b.left < v.left || b.right > v.right) view.scrollLeft += (b.left + b.right) / 2 - v.left - view.clientWidth / 2;
    }

    /** 中身や用紙が変わったあとに呼ぶ */
    function sync(next) {
      const was = shown;
      if (next) paper = next;
      shown = active();
      ui.bar.hidden = !shown;
      ui.dock.hidden = !shown && !keepDock();
      if (fit) width = fitW();
      apply();
      if (shown && !was) home();
      vp.sync();
      later();
    }
    // 窓やパネルの大きさが変わっても、見ている場所と合わせ方を保つ
    new ResizeObserver(() => {
      const [w0, h0] = size, w = view.clientWidth, h = view.clientHeight;
      if (w === w0 && h === h0 || !w || !h) return;
      size = [w, h];
      const r = view.getBoundingClientRect();
      if (shown) keep(r.left + w0 / 2, r.top + h0 / 4, () => { if (fit) width = fitW(); apply(); }, r.left + w / 2, r.top + h / 4);
      later();
    }).observe(view);

    /* ---------- 拡大したときだけ、見えているページを細かく描き直す ---------- */
    const fine = global.N1PdfShared.createPageRenderer({ resolveSource: (id) => !!sourceOf(id), maxScale: 8, maxEntries: 16 });
    const sharp = new Set();
    let timer = 0, turn = 0;
    function later() { clearTimeout(timer); timer = setTimeout(sharpen, 220); }
    async function lighten(img) {
      const doc = sourceOf(img.dataset.docId), got = doc && await baseOf(doc, Number(img.dataset.pageIndex)).catch(() => null);
      if (got && !img._tier) img.src = got.url;
    }
    async function sharpen() {
      const mine = ++turn, v = view.getBoundingClientRect(), jobs = [], near = new Set();
      if (!shown) return;
      const scale = parseFloat(container.style.getPropertyValue('--page-scale')) || 1;
      for (const s of sheets()) {
        const b = s.getBoundingClientRect();
        if (b.bottom < v.top || b.right < v.left || b.left > v.right) continue;
        if (b.top > v.bottom) break;
        for (const img of s.querySelectorAll('.page-preview-img[data-loaded="1"]')) {
          const q = img.parentElement.getBoundingClientRect();
          if (q.bottom < v.top || q.top > v.bottom || q.right < v.left || q.left > v.right) continue;
          const need = img.offsetWidth * scale * Math.min(global.devicePixelRatio || 1, 3);
          const base = img._tier ? img._base : (img._base = img.naturalWidth || BASE_W);
          if (need <= base * 1.15) continue;
          near.add(img);
          jobs.push([img, TIERS.find((t) => t >= need * 0.9) || TIERS[TIERS.length - 1]]);
        }
      }
      // 画面から離れた画像は元の軽い画像へ戻し、大きな画像を持ち続けない
      for (const img of sharp) if (!near.has(img) || !img.isConnected) { sharp.delete(img); img._tier = 0; if (img.isConnected) lighten(img); }
      for (const [img, tier] of jobs) {
        if (mine !== turn) return;
        if (img._tier >= tier) continue;
        const doc = sourceOf(img.dataset.docId);
        if (!doc) continue;
        try {
          const got = await fine.get(doc, Number(img.dataset.pageIndex), 'w' + tier, tier);
          if (!got || !img.isConnected) continue;
          const ready = new Image();
          ready.src = got.url;
          await ready.decode();
          if (!img.isConnected || mine !== turn) continue;
          img._tier = tier;
          img.src = got.url;
          sharp.add(img);
        } catch (_) { /* 元の画像のまま見せる */ }
      }
    }

    /* ---------- 道具と操作 ---------- */
    function setTool(next) {
      tool = next;
      tools.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.n1Tool === tool)));
      vp.sync();
    }
    const vp = Vp.attach(view, { active: () => shown, hand: () => tool === 'hand', zoom: () => width, zoomTo, menu });
    tools.forEach((b) => b.addEventListener('click', () => setTool(b.dataset.n1Tool)));
    const zoomIn = () => zoomTo(width * 1.25), zoomOut = () => zoomTo(width / 1.25);
    ui.in.addEventListener('click', zoomIn);
    ui.out.addEventListener('click', zoomOut);
    ui.val.addEventListener('click', actual);
    ui.width.addEventListener('click', () => setFit('width'));
    ui.page.addEventListener('click', () => setFit('page'));
    ui.cols.addEventListener('click', () => {
      const s = sheetAt(...middle());
      setCols(cols() === 2 ? 1 : 2);
      if (!fit) fit = 'auto';
      width = fitW();
      apply();
      Vp.centerX(view);
      toTop(s);
      later();
    });
    Vp.release(ui.bar, ui.dock);

    let raf = 0;
    view.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; later(); if (onScroll) onScroll(); }); }, { passive: true });

    // 2 本の指での拡大と送り
    let pinch = null, frame = 0;
    const two = (t) => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2, Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)];
    view.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 2 || !shown) { pinch = null; return; }
      e.preventDefault();
      const [x, y, d] = two(e.touches);
      pinch = { x, y, d, w: width, at: null };
    }, { passive: false });
    view.addEventListener('touchmove', (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      pinch.at = two(e.touches);
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        if (!pinch) return;
        const [x, y, d] = pinch.at;
        view.scrollLeft -= x - pinch.x;
        view.scrollTop -= y - pinch.y;
        pinch.x = x;
        pinch.y = y;
        zoomTo(pinch.w * d / Math.max(1, pinch.d), x, y);
      });
    }, { passive: false });
    ['touchend', 'touchcancel'].forEach((t) => view.addEventListener(t, (e) => { if (e.touches.length < 2) pinch = null; }));

    /** 文字を打つ欄や一覧の中、窓が開いているときは、紙面のキーを効かせない */
    const busy = (e) => e.defaultPrevented || e.isComposing || !shown || !!document.querySelector('dialog[open], .loading-overlay:not(.hidden), .n1-exp-context-menu') || !!e.target.closest?.('input, textarea, select, [contenteditable="true"], [role="menu"]');
    let target = () => null;
    document.addEventListener('keydown', (e) => {
      if (busy(e)) return;
      if (Vp.zoomKey(e, { in: zoomIn, out: zoomOut, actual, fit: () => { fit = ''; setFit('page'); }, focus: () => focus(target()) })) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const k = e.key.toLowerCase();
      if (k === 'h' || k === 'v') { e.preventDefault(); setTool(k === 'h' ? 'hand' : 'select'); }
    });

    return {
      sync, home, reveal, focus, sheetAt, middle, busy, setTool, actual, zoomIn, zoomOut,
      fitPage: () => { fit = ''; setFit('page'); },
      clear: () => { turn++; sharp.clear(); fine.clear(); },
      forget: (id) => fine.clearDocument(id),
      set focusTarget(fn) { target = fn; },
      get tool() { return tool; }, get width() { return width; }, get fit() { return fit; }, get panning() { return vp.panning; }
    };
  }

  global.N1Viewer = { create };
})(window);
