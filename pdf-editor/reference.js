/* PDF 注釈エディター 参照（模範解答・過去の答案・ほかの添削を横に出す） v3.3.1 */
/*
 * 参照する資料も、編集する PDF と同じ「区分」で扱う。つながった PDF でも 1 人 1 ファイルでも、
 * 編集中の生徒・ページに合わせて出したり、同じページを全員分並べたりできる。
 */
(() => {
  'use strict';

  const PE = window.PdfEditor, U = PE.units;
  const { app, bus, emit, toast, clamp } = PE, { h, isOpen } = PE.panel;
  const $ = (id) => document.getElementById(id);
  const ROLES = { key: '模範解答', past: '過去の答案', other: 'ほかの添削', '': 'そのほか' };
  const view = $('pe-ref-view'), srcSel = $('pe-ref-select'), unitSel = $('pe-ref-unit'), roleSel = $('pe-ref-role'), follow = $('pe-ref-follow');
  const refs = [];
  let seq = 0, fit = 'width', zoom = 1, items = [], shown = '', turn = 0;

  /* ---------- 資料 ---------- */
  function add(r) {
    // 編集する文書と同じ形を持たせ、区分の計算をそのまま使う
    const ref = { id: 'r' + (++seq), infos: [], sections: null, marks: null, type: 'application/pdf', role: '', closed: false, ...r };
    ref.role = ref.role || '';
    ref.size = ref.size || (ref.bytes ? ref.bytes.length : ref.file.size);
    if (ref.type !== 'application/pdf') ref.count = 1;
    refs.push(ref);
    return ref;
  }
  function remove(ref) {
    ref.closed = true;
    refs.splice(refs.indexOf(ref), 1);
    drop(ref);
    if (srcSel.value === ref.id) srcSel.value = '';
    renderList();
    show();
    emit('refs');
  }
  // 開いたままにする PDF は 4 件まで。古いものから手放す
  const opened = [];
  function drop(d) {
    const k = opened.findIndex((o) => o.d === d);
    if (k < 0) return;
    opened.splice(k, 1)[0].pdf.then((p) => p.destroy()).catch(() => {});
  }
  function pdfOf(d) {
    const state = d.state, k = opened.findIndex((o) => o.d === d);
    if (k >= 0) { opened.push(opened.splice(k, 1)[0]); return opened[opened.length - 1].pdf; }
    const pdf = (async () => PE.openInPdfjs((d.viewPdf !== undefined ? await PE.prepare(d) : await U.rawBytes(d)).slice()))();
    opened.push({ d, state, pdf });
    pdf.catch(() => drop(d));
    while (opened.length > 4) drop(opened[0].d);
    return pdf;
  }
  /** 選択肢 1 つに対応する PDF の並び。役割ごとのまとめや「編集中のすべて」は、複数の PDF をまとめて 1 つの資料にみなす */
  function docsOf(value) {
    if (!value) return [];
    if (value === 'docs') return app.docs;
    if (value.startsWith('role:')) return refs.filter((r) => r.role === value.slice(5));
    const one = refs.find((r) => r.id === value) || app.docs.find((d) => 'd' + d.id === value);
    return one ? [one] : [];
  }
  function renderList() {
    const now = srcSel.value, groups = Object.keys(ROLES).map((role) => [role, refs.filter((r) => r.role === role)]).filter(([, l]) => l.length);
    srcSel.replaceChildren(h('option', { value: '' }, '資料を選ぶ'),
      ...groups.map(([role, l]) => h('optgroup', { label: ROLES[role] }, l.length > 1 ? h('option', { value: 'role:' + role }, `${ROLES[role]}すべて（${l.length} 件）`) : null, l.map((r) => h('option', { value: r.id }, r.name)))),
      app.docs.length ? h('optgroup', { label: '編集中のファイル' }, app.docs.length > 1 ? h('option', { value: 'docs' }, `編集中のすべて（${app.docs.length} 件）`) : null, app.docs.map((d) => h('option', { value: 'd' + d.id }, d.name))) : null);
    srcSel.value = [...srcSel.options].some((o) => o.value === now) ? now : '';
    const one = refs.find((r) => r.id === srcSel.value);
    roleSel.hidden = $('pe-ref-remove').hidden = $('pe-ref-edit').hidden = !one;
    if (one) { roleSel.value = one.role; $('pe-ref-units').hidden = one.type !== 'application/pdf'; }
    $('pe-ref-units').hidden = !one || one.type !== 'application/pdf';
    renderUnits();
  }
  function renderUnits() {
    const list = docsOf(srcSel.value).flatMap(U.of), now = unitSel.value;
    unitSel.replaceChildren(h('option', { value: 'auto' }, '編集中の生徒に合わせる'), h('option', { value: 'slot' }, '同じページを全員分'), h('option', { value: 'all' }, 'すべてのページ'),
      ...(list.length > 1 ? list.map((u, k) => h('option', { value: 'u' + k }, u.name)) : []));
    unitSel.hidden = list.length < 2;
    unitSel.value = [...unitSel.options].some((o) => o.value === now) ? now : 'auto';
    follow.parentNode.hidden = !list.length || (!unitSel.hidden && unitSel.value === 'slot');
  }

  /* ---------- 表示 ---------- */
  /** いま出すべきページの並び。[{ d, k, label }] */
  function wanted() {
    const docs = docsOf(srcSel.value), list = docs.flatMap(U.of), here = U.here(), mode = unitSel.hidden ? 'all' : unitSel.value;
    const pick = (u) => u.pages.map((k, i) => ({ d: u.doc, k, slot: u.slots[i], label: U.slotLabel(u.slots[i]) }));
    if (mode === 'slot') return { title: '', pages: list.map((u) => { const k = U.pageAt(u, here ? here.slot : '1'); return k < 0 ? null : { d: u.doc, k, slot: here ? here.slot : '1', label: u.name }; }).filter(Boolean) };
    if (mode === 'all') return { title: '', pages: list.flatMap((u) => pick(u).map((p) => (list.length > 1 ? { ...p, label: `${u.name}　${p.label}` } : p))) };
    if (mode === 'auto') { const u = here && U.match(here.unit, list); return u ? { title: u.name, pages: pick(u) } : { title: '', pages: [], none: here ? `「${here.unit.name}」にあたる生徒が、この資料に見つかりません。上の欄で生徒を選んでください。` : '' }; }
    const u = list[+mode.slice(1)];
    return { title: '', pages: u ? pick(u) : [] };
  }
  async function show(force) {
    const my = ++turn, docs = docsOf(srcSel.value);
    if (!docs.length) {
      clear();
      view.replaceChildren(h('p', { class: 'pe-note' }, '模範解答、過去の答案、ほかの先生の添削などを、見ながら作業できます。何人分もつながった PDF でも、1 人ずつのファイルでも開けます。ここに出したものは編集も保存もされません。'));
      shown = '';
      return;
    }
    if (docs.some((d) => !U.countOf(d))) {
      view.replaceChildren(h('p', { class: 'pe-note' }, '読み込んでいます…'));
      shown = '';
      for (const d of docs) { try { await U.pageCount(d); } catch (_) { d.count = 0; d.broken = true; } }
      if (my !== turn) return;
      renderUnits();
    }
    const { pages, none } = wanted(), key = pages.map((p) => `${p.d.id}:${p.k}`).join() + '|' + (none || '') + srcSel.value;
    if (key === shown && !force) { align(); return; }
    clear();
    shown = key;
    if (!pages.length) { view.replaceChildren(h('p', { class: 'pe-note' }, docs.some((d) => d.broken) ? 'この PDF は開けませんでした。' : none || '該当するページがありません。')); return; }
    items = pages.map((p) => {
      const img = h('img', { alt: p.label, class: 'pe-ref-page', draggable: false }), box = h('figure', { class: 'pe-ref-item' }, h('figcaption', {}, p.label), img);
      return { ...p, img, box, w: 595, h: 842, scale: 0, url: null, visible: false };
    });
    items.forEach((q) => { q.box.item = q; });
    view.replaceChildren(...items.map((q) => q.box));
    // 最初のページの大きさで場所を取り、描いたときに合わせ直す
    try { const q = items[0]; if (q.d.type === undefined || q.d.type === 'application/pdf') { const v = (await (await pdfOf(q.d)).getPage(q.k + 1)).getViewport({ scale: 1 }); items.forEach((x) => { x.w = v.width; x.h = v.height; }); } } catch (e) { console.warn(e); }
    if (my !== turn) return;
    resize();
    items.forEach((q) => seen.observe(q.box));
    align(true);
  }
  function clear() { seen.disconnect(); items.forEach((q) => { if (q.url) URL.revokeObjectURL(q.url); }); items = []; }

  const seen = new IntersectionObserver((es) => es.forEach((e) => { const q = e.target.item; q.visible = e.isIntersecting; if (q.visible) draw(q); }), { root: view, rootMargin: '300px 0px' });
  let queue = Promise.resolve();
  function draw(q) {
    if (!q.visible || !q.px) return;
    queue = queue.then(async () => {
      if (!q.visible || !items.includes(q)) return;
      const want = Math.min(5, q.px / q.w * Math.min(2, window.devicePixelRatio || 1));
      if (q.scale >= want * 0.85) return;
      let blob;
      if (q.d.type && q.d.type !== 'application/pdf') { blob = q.d.file || new Blob([q.d.bytes], { type: q.d.type }); q.scale = 99; } else {
        const pdf = await pdfOf(q.d), v = (await pdf.getPage(q.k + 1)).getViewport({ scale: 1 });
        if (Math.abs(v.width - q.w) > 0.5 || Math.abs(v.height - q.h) > 0.5) { q.w = v.width; q.h = v.height; resize(q); }
        q.scale = want;
        blob = await PE.renderPage(pdf, q.k + 1, want, 0.88);
      }
      if (!items.includes(q)) return;
      if (q.url) URL.revokeObjectURL(q.url);
      q.img.src = q.url = URL.createObjectURL(blob);
      if (q.scale === 99) q.img.onload = () => { q.w = q.img.naturalWidth || 595; q.h = q.img.naturalHeight || 842; q.img.onload = null; resize(q); };
      q.img.classList.add('is-ready');
    }).catch((e) => { q.scale = 0; console.warn('参照の描画に失敗', e.message); });
  }
  /** 幅・全体に合わせた大きさ × 拡大率。パネルの幅が変わったときも、同じ合わせ方で組み直す */
  function resize(only) {
    const cw = view.clientWidth - 2, ch = view.clientHeight - 30;
    if (cw < 40) return;
    // 横に広いところで全体を出すときは、ページを横に並べる
    view.classList.toggle('is-row', fit === 'page' && cw > 1.2 * ch);
    for (const q of only ? [only] : items) {
      const base = fit === 'page' ? Math.min(cw, Math.max(80, ch) * q.w / q.h) : cw;
      q.px = base * zoom;
      q.img.style.width = q.px + 'px';
      q.img.style.height = q.px * q.h / q.w + 'px';
      if (q.visible) draw(q);
    }
    $('pe-ref-zoom').textContent = Math.round(zoom * 100) + '%';
    [['width', 'pe-ref-width'], ['page', 'pe-ref-whole']].forEach(([f, id]) => $(id).setAttribute('aria-pressed', String(fit === f && Math.abs(zoom - 1) < 0.005)));
  }
  /** 見ている点（cx, cy は画面の座標）を保って大きさを変える */
  function rescale(fn, cx, cy) {
    const r = view.getBoundingClientRect(), x = cx === undefined ? r.left + r.width / 2 : cx, y = cy === undefined ? r.top + Math.min(r.height / 2, 60) : cy;
    let q = null, best = Infinity;
    for (const i of items) { const b = i.img.getBoundingClientRect(), d = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0; if (d < best) { best = d; q = i; } }
    const b = q && q.img.getBoundingClientRect(), fx = b && (x - b.left) / (b.width || 1), fy = b && (y - b.top) / (b.height || 1);
    fn();
    resize();
    if (!q || !b.width) return;
    const n = q.img.getBoundingClientRect();
    view.scrollLeft += n.left + fx * n.width - x;
    view.scrollTop += n.top + fy * n.height - y;
  }
  const zoomTo = (z, x, y) => rescale(() => { zoom = clamp(z, 0.4, 8); }, x, y);
  const setFit = (f) => { rescale(() => { fit = f; zoom = 1; }); view.scrollLeft = 0; PE.savePrefs({ refFit: fit }); align(true); };

  /* ---------- 編集中のページに付いていく ---------- */
  let at = '';
  function align(force) {
    if (!isOpen('ref') || !items.length || (!unitSel.hidden && unitSel.value === 'slot')) return;
    const here = U.here();
    if (!here || !follow.checked) return;
    const key = `${here.unit.doc.id}:${here.page}`;
    if (key === at && !force) return;
    at = key;
    const own = items.find((q) => q.d === here.unit.doc && q.k === here.page);
    const same = own || items.find((q) => q.slot === here.slot) || (here.slot[0] === 'x' ? null : items[Math.min(+here.slot - 1, items.length - 1)]);
    if (same) { const b = same.box.getBoundingClientRect(), v = view.getBoundingClientRect(); view.scrollTop += b.top - v.top; if (view.classList.contains('is-row')) view.scrollLeft += b.left - v.left - 4; }
  }
  const moving = () => { if (!isOpen('ref') || !srcSel.value) return; if (!unitSel.hidden && ['auto', 'slot'].includes(unitSel.value)) show(); else align(); };
  let raf = 0;
  const later = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; moving(); }); };

  /* ---------- 操作 ---------- */
  async function openRefs(files) {
    let last = null, many = 0;
    for (const f of files) {
      const pdf = PE.isPdf(f);
      if (!pdf && !f.type.startsWith('image/')) { toast(`${f.name} は表示できません`, 'warn'); continue; }
      const role = /模範|解答例|採点基準|正解|配点|answer|key/i.test(f.name) ? 'key' : '';
      last = add({ name: f.name, file: f, role, type: pdf ? 'application/pdf' : f.type });
      many++;
    }
    if (!last) return;
    renderList();
    srcSel.value = many > 1 && refs.filter((r) => r.role === last.role).length > 1 ? 'role:' + last.role : last.id;
    renderList();
    await show();
    emit('refs');
    for (const r of refs.slice()) if (r.type === 'application/pdf') { try { await U.detect(r); } catch (_) { /* 区切れなければ 1 つの資料として出す */ } }
  }
  srcSel.addEventListener('change', () => { at = ''; renderList(); show(); emit('refs'); });
  unitSel.addEventListener('change', () => { at = ''; renderUnits(); show(); });
  roleSel.addEventListener('change', () => { const r = refs.find((x) => x.id === srcSel.value); if (r) { r.role = roleSel.value; renderList(); emit('refs'); } });
  $('pe-ref-open').addEventListener('click', () => $('pe-ref-file').click());
  $('pe-ref-file').addEventListener('change', async (e) => { const files = [...e.target.files]; e.target.value = ''; await openRefs(files); });
  $('pe-ref-units').addEventListener('click', () => { const r = refs.find((x) => x.id === srcSel.value); if (r) U.edit(r); });
  $('pe-ref-remove').addEventListener('click', () => { const r = refs.find((x) => x.id === srcSel.value); if (r) remove(r); });
  $('pe-ref-edit').addEventListener('click', async () => {
    const r = refs.find((x) => x.id === srcSel.value);
    if (!r || r.type !== 'application/pdf') { toast('画像は編集できません。部品として読み込むと、ページに置けます', 'warn'); return; }
    if (!await window.PdfRichEditor.settle()) return;
    const doc = PE.addDoc({ bytes: (await U.rawBytes(r)).slice(), name: r.name });
    Object.assign(doc, { sections: r.sections, marks: r.marks, probed: r.probed });
    remove(r);
    await PE.activate(doc);
  });
  $('pe-ref-in').addEventListener('click', () => zoomTo(zoom * 1.25));
  $('pe-ref-out').addEventListener('click', () => zoomTo(zoom / 1.25));
  $('pe-ref-zoom').addEventListener('click', () => zoomTo(1));
  $('pe-ref-width').addEventListener('click', () => setFit('width'));
  $('pe-ref-whole').addEventListener('click', () => setFit('page'));
  follow.addEventListener('change', () => { at = ''; align(); });
  $('pe-ref-reload').addEventListener('click', () => { docsOf(srcSel.value).forEach(drop); show(true); });
  view.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    zoomTo(zoom * Math.exp(-clamp(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY, -80, 80) * 0.006), e.clientX, e.clientY);
  }, { passive: false });
  // 2 本指の拡大と、マウスで掴んでの移動
  let pinch = null, grab = null;
  const two = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2, d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) });
  view.addEventListener('touchstart', (e) => { if (e.touches.length === 2) { e.preventDefault(); pinch = { ...two(e.touches), zoom }; } }, { passive: false });
  view.addEventListener('touchmove', (e) => { if (!pinch || e.touches.length < 2) return; e.preventDefault(); const m = two(e.touches); zoomTo(pinch.zoom * m.d / pinch.d, m.x, m.y); view.scrollLeft -= m.x - pinch.x; view.scrollTop -= m.y - pinch.y; pinch.x = m.x; pinch.y = m.y; }, { passive: false });
  ['touchend', 'touchcancel'].forEach((t) => view.addEventListener(t, (e) => { if (e.touches.length < 2) pinch = null; }));
  view.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse' && e.button === 0 && e.target.closest('.pe-ref-item')) { grab = { x: e.clientX, y: e.clientY }; view.setPointerCapture(e.pointerId); } });
  view.addEventListener('pointermove', (e) => { if (!grab) return; view.scrollLeft -= e.clientX - grab.x; view.scrollTop -= e.clientY - grab.y; grab = { x: e.clientX, y: e.clientY }; });
  ['pointerup', 'pointercancel'].forEach((t) => view.addEventListener(t, () => { grab = null; }));
  let size = '';
  new ResizeObserver(() => { const s = view.clientWidth + 'x' + (fit === 'page' ? view.clientHeight : ''); if (s === size || !view.clientWidth) return; size = s; requestAnimationFrame(() => rescale(() => {})); }).observe(view);

  function render() { if (!isOpen('ref')) return; renderList(); show(); }
  bus.addEventListener('scroll', later);
  bus.addEventListener('docs', render);
  bus.addEventListener('panel', render);
  bus.addEventListener('units', ({ detail }) => { if (!isOpen('ref')) return; renderList(); if (docsOf(srcSel.value).includes(detail.doc) || detail.doc === app.doc) show(); });
  bus.addEventListener('closed', ({ detail }) => drop(detail.doc));
  fit = PE.prefs().refFit === 'page' ? 'page' : 'width';

  PE.refs = {
    add, open: openRefs, list: () => refs, render,
    view: () => { const k = refs.findIndex((r) => r.id === srcSel.value); return { at: k, group: srcSel.value.startsWith('role:') ? srcSel.value : '', unit: unitSel.value, follow: follow.checked }; },
    setView(v) { renderList(); const value = v.group || (refs[v.at] && refs[v.at].id) || ''; srcSel.value = value; renderList(); if (!unitSel.hidden && [...unitSel.options].some((o) => o.value === v.unit)) unitSel.value = v.unit; follow.checked = v.follow !== false; render(); }
  };
})();
