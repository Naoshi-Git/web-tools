/* N-in-1 PDF の作業面（紙面での選択と並べ替え・下のページ一覧・右クリック・キー） v3.4.1 */
(function () {
  'use strict';

  const App = window.N1App, Model = window.N1ExplorerModel, UI = window.N1ExplorerUI;
  if (!App) return;
  const { bus, viewer } = App;
  const $ = (id) => document.getElementById(id);
  const view = $('preview-scroll-area'), container = $('preview-container'), strip = $('n1-strip'), tree = $('explorer-tree');
  const COARSE = window.matchMedia('(pointer: coarse)');
  const PREFS = 'n1pdf-panels';
  const prefs = (() => { try { return JSON.parse(localStorage.getItem(PREFS)) || {}; } catch (_) { return {}; } })();
  const save = (part) => { Object.assign(prefs, part); try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch (_) { /* 残せなくても使える */ } };

  const CELL = '.slot[data-item-uid], .n1-thumb[data-item-uid]';
  const slotOf = (uid) => container.querySelector(`.slot[data-item-uid="${CSS.escape(uid)}"]`);
  const docOf = (uid) => App.documents.find((d) => d.items.some((it) => it.uid === uid));
  /** 紙面に出ているページの並び。all を付けると、除外したページも含む */
  const order = (all) => (all
    ? App.documents.flatMap((d) => d.items.map((it) => it.uid))
    : [...container.querySelectorAll('.slot[data-item-uid]')].map((s) => s.dataset.itemUid));

  /* ================= 選択 ================= */
  function pick(uid, e, all) {
    const now = App.selected;
    if (e.shiftKey && App.anchor) {
      const list = order(all), a = list.indexOf(App.anchor), b = list.indexOf(uid);
      if (a >= 0 && b >= 0) {
        const range = list.slice(Math.min(a, b), Math.max(a, b) + 1);
        App.select(new Set(e.ctrlKey || e.metaKey ? [...now, ...range] : range), App.anchor);
        return;
      }
    }
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      const next = new Set(now);
      if (!next.delete(uid)) next.add(uid);
      App.select(next, uid);
    } else App.select(new Set([uid]), uid);
  }
  const clear = () => { if (App.selected.size) App.select(new Set(), null); };
  const firstPicked = () => order(true).find((uid) => App.selected.has(uid));
  viewer.focusTarget = () => { const uid = order().find((u) => App.selected.has(u)); return uid ? slotOf(uid) : null; };

  const bar = $('n1-selbar'), count = $('n1-sel-count');
  const act = Object.fromEntries([...bar.querySelectorAll('[data-n1-act]')].map((b) => [b.dataset.n1Act, b]));
  function markSelection() {
    const on = App.selected;
    for (const cell of document.querySelectorAll('.slot[data-item-uid], .n1-thumb')) {
      const picked = on.has(cell.dataset.itemUid);
      cell.classList.toggle('is-picked', picked);
      if (cell.classList.contains('n1-thumb')) cell.setAttribute('aria-selected', String(picked));
    }
    let pages = 0, hidden = 0, shown = 0;
    for (const d of App.documents) for (const it of d.items) if (on.has(it.uid)) { if (it.type === 'page') pages++; if (it.isHidden) hidden++; else shown++; }
    bar.hidden = !on.size;
    count.textContent = `${on.size} ページ`;
    act.rotate.disabled = act.duplicate.disabled = !pages;
    act.restore.hidden = !hidden;
    act.delete.hidden = !shown;
  }
  function run(name) {
    if (name === 'clear') { clear(); return; }
    if (!App.selected.size) return;
    // 除外したあとも続けて操作できるよう、次のページを選ぶ
    const list = order(), last = Math.max(...[...App.selected].map((u) => list.indexOf(u)));
    App.act(name);
    if (name === 'delete' && last >= 0) {
      const next = list.slice(last + 1).find((u) => !App.selected.has(u));
      if (next) App.select(new Set([next]), next); else clear();
    }
    if (name === 'prev' || name === 'next') { const uid = firstPicked(); bus.addEventListener('render', () => { const s = slotOf(uid); if (s) viewer.reveal(s); }, { once: true }); }
  }
  bar.addEventListener('click', (e) => { const b = e.target.closest('[data-n1-act]'); if (b) run(b.dataset.n1Act); });

  /* ================= ドラッグ（並べ替え・囲み選択） ================= */
  const line = document.createElement('div'), ghost = document.createElement('div'), box = document.createElement('div');
  line.className = 'n1-drop-line';
  ghost.className = 'n1-drag-ghost';
  box.className = 'n1-marquee';
  line.hidden = ghost.hidden = box.hidden = true;
  document.body.append(line, ghost, box);

  /** ドロップ先。点に最も近いページと、その前後 */
  function dropAt(x, y) {
    const inStrip = dock.isOpen('pages') && inside(strip, x, y), inView = !inStrip && inside(view, x, y);
    if (!inStrip && !inView) return null;
    let cell = document.elementFromPoint(x, y)?.closest(CELL), dist = Infinity;
    if (!cell) {
      const host = inStrip ? strip : viewer.sheetAt(x, y);
      for (const c of host ? host.querySelectorAll(CELL) : []) {
        const b = c.getBoundingClientRect(), d = Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom));
        if (d < dist) { dist = d; cell = c; }
      }
    }
    if (!cell) return null;
    const b = cell.getBoundingClientRect(), g = App.grid;
    const across = inStrip || (g.cols * g.rows === 1 ? g.previewCols === 2 : g.flow === 'row' ? g.cols > 1 : g.rows === 1);
    const after = across ? x > b.left + b.width / 2 : y > b.top + b.height / 2;
    return { uid: cell.dataset.itemUid, after, across, b };
  }
  const inside = (el, x, y) => { const r = el.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
  function showDrop(t) {
    line.hidden = !t;
    if (!t) return;
    const { b, after, across } = t;
    Object.assign(line.style, across
      ? { left: `${(after ? b.right : b.left) - 1.5}px`, top: `${b.top}px`, width: '3px', height: `${b.height}px` }
      : { left: `${b.left}px`, top: `${(after ? b.bottom : b.top) - 1.5}px`, width: `${b.width}px`, height: '3px' });
  }

  let drag = null;
  function onDown(e, host) {
    if (e.button !== 0 || !e.isPrimary || drag || viewer.panning || !App.documents.length || e.target.closest('button, a, input')) return;
    if (host === view) {
      const r = view.getBoundingClientRect();
      if (e.clientX > r.left + view.clientWidth || e.clientY > r.top + view.clientHeight) return;     // スクロールバー
      if (viewer.tool === 'hand') return;
    }
    const cell = e.target.closest(CELL);
    drag = { id: e.pointerId, host, cell, touch: e.pointerType === 'touch', uid: cell && cell.dataset.itemUid, x: e.clientX, y: e.clientY, at: [e.clientX, e.clientY], sx: host.scrollLeft, sy: host.scrollTop, on: false, base: new Set(e.shiftKey || e.ctrlKey || e.metaKey ? App.selected : []) };
    // 指では、なぞると画面が送られる。動かさずに離したときだけ選ぶ
    if (!drag.touch) { e.preventDefault(); host.setPointerCapture(e.pointerId); if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); }
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    drag.at = [e.clientX, e.clientY];
    if (!drag.on) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < (drag.touch ? 10 : 5)) return;
      if (drag.touch || (!drag.uid && drag.host !== view)) { drag = null; return; }
      drag.on = true;
      if (drag.uid) {
        if (!App.selected.has(drag.uid)) App.select(new Set([drag.uid]), drag.uid);
        ghost.textContent = App.selected.size > 1 ? `${App.selected.size} ページを移動` : '1 ページを移動';
        ghost.hidden = false;
        document.body.classList.add('n1-dragging');
      }
      tick();
    }
  }
  /** 1 回の描画に 1 度だけ、線や囲みを描き直す。端では自動で送る */
  function tick() {
    if (!drag || !drag.on) return;
    const [x, y] = drag.at, edge = (el) => {
      const r = el.getBoundingClientRect(), k = (v, a, b) => (v < a + 44 ? Math.max(-1, (v - a - 44) / 44) : v > b - 44 ? Math.min(1, (v - b + 44) / 44) : 0) * 16;
      el.scrollLeft += k(x, r.left, r.right);
      el.scrollTop += k(y, r.top, r.bottom);
    };
    if (drag.uid) {
      if (dock.isOpen('pages') && inside(strip, x, y)) edge(strip); else if (inside(view, x, y)) edge(view);
      drag.drop = dropAt(x, y);
      showDrop(drag.drop);
      ghost.style.transform = `translate(${x + 14}px, ${y + 14}px)`;
    } else {
      edge(view);
      const x0 = drag.x + drag.sx - view.scrollLeft, y0 = drag.y + drag.sy - view.scrollTop, v = view.getBoundingClientRect();
      const a = [Math.min(x, x0), Math.min(y, y0), Math.max(x, x0), Math.max(y, y0)];
      const clip = [Math.max(a[0], v.left), Math.max(a[1], v.top), Math.min(a[2], v.right), Math.min(a[3], v.bottom)];
      box.hidden = false;
      Object.assign(box.style, { left: clip[0] + 'px', top: clip[1] + 'px', width: Math.max(0, clip[2] - clip[0]) + 'px', height: Math.max(0, clip[3] - clip[1]) + 'px' });
      const next = new Set(drag.base);
      for (const s of container.querySelectorAll('.sheet-wrapper')) {
        const b = s.getBoundingClientRect();
        if (b.bottom < a[1] || b.right < a[0] || b.left > a[2]) continue;
        if (b.top > a[3]) break;
        for (const c of s.querySelectorAll('.slot[data-item-uid]')) { const q = c.getBoundingClientRect(); if (q.left < a[2] && q.right > a[0] && q.top < a[3] && q.bottom > a[1]) next.add(c.dataset.itemUid); }
      }
      if (next.size !== App.selected.size || [...next].some((u) => !App.selected.has(u))) App.select(next, next.size ? [...next][0] : null);
    }
    requestAnimationFrame(tick);
  }
  function stop() {
    drag = null;
    line.hidden = ghost.hidden = box.hidden = true;
    document.body.classList.remove('n1-dragging');
  }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag, drop = d.on && d.uid ? dropAt(e.clientX, e.clientY) : null;
    stop();
    if (!d.on) {
      if (!d.uid) { if (!d.base.size) clear(); return; }
      // 指では、押すたびに足し引きできるようにする（すでに何か選んでいるとき）
      pick(d.uid, d.touch && App.selected.size ? { ctrlKey: true } : e, d.host === strip);
      if (d.host === strip) { const s = slotOf(d.uid); if (s) viewer.reveal(s); }
    } else if (drop) {
      const to = docOf(drop.uid);
      if (to) App.move(App.selected, to.id, drop.uid, drop.after ? 'after' : 'before');
    }
  }
  for (const host of [view, strip]) {
    host.addEventListener('pointerdown', (e) => onDown(e, host));
    host.addEventListener('pointermove', onMove);
    host.addEventListener('pointerup', onUp);
    host.addEventListener('pointercancel', stop);
    host.addEventListener('lostpointercapture', (e) => { if (drag && drag.id === e.pointerId && !drag.touch) stop(); });
  }
  // 押している間は紙面の枠が受け取るので、点から探し直す
  view.addEventListener('dblclick', (e) => { const s = document.elementFromPoint(e.clientX, e.clientY)?.closest('.slot[data-item-uid]'); if (s && viewer.tool !== 'hand' && !e.shiftKey && !e.ctrlKey) viewer.focus(s); });

  /* ================= 右クリック ================= */
  function openMenu(x, y, target) {
    const cell = target.closest?.(CELL);
    if (cell) {
      const uid = cell.dataset.itemUid;
      if (!App.selected.has(uid)) App.select(new Set([uid]), uid);
      UI.openSelectionMenu(tree, view, x, y, App.selected);
      return;
    }
    UI.openMenu(view, x, y, '', [
      [null, 'すべて選ぶ', null, all],
      [null, 'シート全体を表示', null, viewer.fitPage],
      [null, '実寸で表示', null, viewer.actual],
      null,
      App.canUndo && [null, '元に戻す', null, App.undo],
      App.canRedo && [null, 'やり直す', null, App.redo],
      [null, 'PDFを追加', null, App.openFiles]
    ]);
  }
  App.onMenu = openMenu;
  strip.addEventListener('contextmenu', (e) => { if (e.target.closest(CELL)) { e.preventDefault(); openMenu(e.clientX, e.clientY, e.target); } });
  // 指での長押し
  view.addEventListener('contextmenu', (e) => { if (e.pointerType === 'touch' && e.target.closest(CELL)) { e.preventDefault(); stop(); openMenu(e.clientX, e.clientY, e.target); } });

  /* ================= キー ================= */
  const all = () => { const list = order(); App.select(new Set(list), list[0]); };
  document.addEventListener('keydown', (e) => {
    const cmd = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (cmd && !e.altKey && (k === 'z' || k === 'y')) {
      // 文字や数値の欄では、その欄の取り消しを優先する
      if (e.isComposing || document.querySelector('dialog[open]') || e.target.closest?.('input:not([type="checkbox"]), textarea')) return;
      e.preventDefault();
      if (k === 'y' || e.shiftKey) App.redo(); else App.undo();
      return;
    }
    if (viewer.busy(e)) return;
    if (e.key === 'Escape') { if (drag) stop(); else clear(); return; }
    if (cmd && k === 'a') { e.preventDefault(); all(); return; }
    if (cmd && k === 'd') { if (App.selected.size) { e.preventDefault(); run('duplicate'); } return; }
    if (cmd) return;
    const arrow = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (arrow && App.selected.size && !e.target.closest?.('[role="separator"], [role="tablist"]')) {
      e.preventDefault();
      if (e.altKey) { run(arrow < 0 ? 'prev' : 'next'); return; }
      const list = order(), ends = [...App.selected].map((u) => list.indexOf(u)).filter((i) => i >= 0);
      if (!ends.length) return;
      const uid = list[(arrow < 0 ? Math.min(...ends) : Math.max(...ends)) + arrow];
      if (!uid) return;
      App.select(new Set(e.shiftKey ? [...App.selected, uid] : [uid]), e.shiftKey ? App.anchor : uid);
      viewer.reveal(slotOf(uid));
      return;
    }
    if (e.altKey || e.shiftKey) return;
    const name = { delete: 'delete', backspace: 'delete', r: 'rotate', b: 'blank' }[k];
    // 一覧の行を矢印で移ったあとは、枠のある行を対象にする
    const row = name && e.target.closest?.('.n1-exp-row.is-item[data-item-uid]');
    if (row && !App.selected.has(row.dataset.itemUid)) App.select(new Set([row.dataset.itemUid]), row.dataset.itemUid);
    if (!name || !App.selected.size) return;
    e.preventDefault();
    run(name);
    if (row && name === 'delete' && App.selected.size) {
      // 続けて押せるよう、枠も次のページの行へ移す
      const uid = firstPicked(), go = () => tree.querySelector(`.n1-exp-row.is-item[data-item-uid="${CSS.escape(uid)}"]`)?.focus();
      go();
      bus.addEventListener('render', () => requestAnimationFrame(go), { once: true });
    }
  });
  const undo = $('n1-undo'), redo = $('n1-redo');
  undo.addEventListener('click', App.undo);
  redo.addEventListener('click', App.redo);

  /* ================= 下のパネルとページの一覧 ================= */
  const small = window.N1PdfShared.createPageRenderer({ resolveSource: (id) => !!App.getSourceDoc(id), maxWidth: 220, maxEntries: 900 });
  App.onForget = (id) => small.clearDocument(id);
  const queue = window.N1PdfShared.createLazyQueue(2, async (img) => {
    const src = App.getSourceDoc(img.dataset.docId);
    if (!src) return;
    const got = await small.get(src, Number(img.dataset.pageIndex), 'thumb');
    if (got) { img.src = got.url; img.style.aspectRatio = `${got.width} / ${got.height}`; }
  }, { isValid: (img) => img.isConnected && !img.src });
  const seen = new IntersectionObserver((list) => list.forEach((e) => { if (e.isIntersecting) { seen.unobserve(e.target); queue.enqueue(e.target, { priority: true }); } }), { root: strip, rootMargin: '400px' });
  let cells = new Map();
  let stale = true;

  function drawStrip() {
    if (!dock.isOpen('pages')) { stale = true; return; }
    stale = false;
    const old = cells;
    cells = new Map();
    if (!App.documents.length) { strip.innerHTML = '<div class="n1-drawer-empty">PDFを読み込むと、すべてのページがここに並びます</div>'; return; }
    const shown = new Set(order());
    const groups = App.documents.map((doc) => {
      const group = document.createElement('section'), head = document.createElement('h3'), row = document.createElement('div');
      group.className = 'n1-thumb-group';
      row.className = 'n1-thumbs';
      row.setAttribute('role', 'listbox');
      row.setAttribute('aria-multiselectable', 'true');
      row.setAttribute('aria-label', doc.name);
      head.textContent = doc.name;
      const meta = document.createElement('small');
      meta.textContent = `${doc.items.filter((it) => shown.has(it.uid)).length} / ${doc.items.length}`;
      head.append(meta);
      for (const it of doc.items) {
        let cell = old.get(it.uid);
        if (!cell) {
          cell = document.createElement('div');
          cell.className = 'n1-thumb';
          cell.dataset.itemUid = it.uid;
          cell.setAttribute('role', 'option');
          const sheet = document.createElement('span'), label = document.createElement('small');
          sheet.className = 'n1-thumb-page';
          if (it.type === 'page') {
            const img = new Image();
            img.alt = '';
            img.draggable = false;
            img.dataset.docId = it.sourceDocId || doc.id;
            img.dataset.pageIndex = it.pageIndex;
            sheet.append(img);
            seen.observe(img);
          } else sheet.textContent = '空白';
          cell.append(sheet, label);
        }
        cell.firstChild.style.setProperty('--turn', `${it.rotation || 0}deg`);
        cell.classList.toggle('is-out', !shown.has(it.uid));
        cell.classList.toggle('is-side', (it.rotation || 0) % 180 !== 0);
        const name = it.type === 'page' ? `${it.pageIndex + 1}${it.isDuplicate ? ' 複製' : ''}` : '空白';
        cell.lastChild.textContent = shown.has(it.uid) ? name : `${name} 除外`;
        cell.title = it.type === 'page' && it.sourceDocId && it.sourceDocId !== doc.id ? `元PDF: ${it.sourceDocName}` : '';
        cells.set(it.uid, cell);
        row.append(cell);
      }
      group.append(head, row);
      return group;
    });
    const at = [strip.scrollLeft, strip.scrollTop];
    strip.replaceChildren(...groups);
    [strip.scrollLeft, strip.scrollTop] = at;
    markHere();
  }
  let here = null;
  function markHere() {
    if (!dock.isOpen('pages')) return;
    const sheet = App.documents.length ? viewer.sheetAt(...viewer.middle()) : null, first = sheet && sheet.querySelector('.slot[data-item-uid]');
    const now = new Set(sheet ? [...sheet.querySelectorAll('.slot[data-item-uid]')].map((s) => s.dataset.itemUid) : []);
    strip.querySelectorAll('.n1-thumb.is-here').forEach((c) => { if (!now.has(c.dataset.itemUid)) c.classList.remove('is-here'); });
    now.forEach((u) => cells.get(u)?.classList.add('is-here'));
    const uid = first && first.dataset.itemUid;
    if (uid === here || drag) return;
    here = uid;
    const cell = cells.get(uid);
    if (!cell) return;
    const r = cell.getBoundingClientRect(), v = strip.getBoundingClientRect();
    if (r.left < v.left || r.right > v.right) strip.scrollLeft += r.left - v.left - (v.width - r.width) / 2;
    if (r.top < v.top || r.bottom > v.bottom) strip.scrollTop += r.top - v.top - (v.height - r.height) / 2;
  }
  // 下のパネルでは、ホイールで横に送る
  strip.addEventListener('wheel', (e) => {
    if (dock.hostOf('pages') !== $('n1Bottom') || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || strip.scrollWidth <= strip.clientWidth) return;
    e.preventDefault();
    strip.scrollLeft += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  }, { passive: false });

  let dock = { isOpen: () => false, hostOf: () => null };
  dock = window.WebToolsDock.create({
    drawer: $('pdfRightDrawer'), bottom: $('n1Bottom'), toggleButton: $('n1-bottom-toggle'),
    panes: { pages: $('tabPages'), explorer: $('tabExplorer'), summary: $('tabExportSummary') },
    home: { bottom: 'pages', right: 'explorer' }, prefs, save,
    onChange: () => { if (stale) { drawStrip(); markSelection(); } else markHere(); }
  });
  $('n1-bottom-toggle').addEventListener('click', () => save({ open: !$('n1Bottom').classList.contains('collapsed') }));
  if (prefs.open && !COARSE.matches) dock.show(true);

  bus.addEventListener('render', () => {
    if (drag && drag.on) stop();
    drawStrip();
    markSelection();
  });
  bus.addEventListener('selection', markSelection);
  bus.addEventListener('scroll', markHere);
  bus.addEventListener('history', () => { undo.disabled = !App.canUndo; redo.disabled = !App.canRedo; });
  drawStrip();
  markSelection();
})();
