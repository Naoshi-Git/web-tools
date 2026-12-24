/* PDF 注釈エディター 右パネル（ファイル・レイヤー・部品・参照） v3.2.0 */
(() => {
  'use strict';

  const M = window.PdfEditModel, T = window.PdfText, PE = window.PdfEditor;
  const { app, bus, toast, clamp, svg } = PE;
  const $ = (id) => document.getElementById(id);
  const drawer = $('peDrawer');
  const pane = { files: $('peTabFiles'), layers: $('peTabLayers'), parts: $('peTabParts'), ref: $('peTabRef') };
  const h = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k in n && k !== 'list') n[k] = v; else n.setAttribute(k, v);
    }
    n.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
    return n;
  };
  const ICON = {
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M3 3l18 18M10.6 5.1A10.9 10.9 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.5 6.5A16.700 16.700 0 0 0 2 12s3.500 7 10 7a10.700 10.700 0 0 0 5-1.200"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    unlock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.500-2"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>', pen: '<path d="M17 3a2.850 2.850 0 1 1 4 4L7.500 20.500 2 22l1.500-5.500Z"/>', chev: '<path d="m9 6 6 6-6 6"/>'
  };
  const icon = (name) => { const s = svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }); s.innerHTML = ICON[name]; return s; };
  const iconBtn = (name, label, fn, cls = '') => h('button', { type: 'button', class: 'pe-mini ' + cls, 'aria-label': label, title: label, onclick: (e) => { e.stopPropagation(); fn(e); } }, icon(name));
  const isOpen = (name) => !drawer.classList.contains('collapsed') && pane[name].classList.contains('active');
  const mb = (n) => (n / 1048576).toFixed(n < 1048576 ? 2 : 1) + ' MB';

  /* ================= 持ち運べる部品 ================= */
  /** 元の PDF の資源に頼らない形にする。別の PDF への貼り付けと、部品の登録に使う */
  async function toPortable(obj) {
    const out = [];
    for (const l of obj.leaves) {
      const st = l.st;
      const common = { fa: st.fa, sa: st.sa, bm: st.bm };
      if (l.shape && M.isIdentity(l.m)) { out.push({ k: 'shape', shape: l.shape }); continue; }
      if (l.url || l.raster) {
        if (!l.url) continue;
        out.push({ k: 'image', bytes: new Uint8Array(await (await fetch(l.url)).arrayBuffer()), type: l.img ? l.img.type : 'image/png', box: l.imgBox, m: l.m });
      } else if (l.kind === 'path') {
        const b = M.bakePath(l);
        const paint = (c) => (l.recolor && c.css !== M.WHITE ? l.recolor : c.css);
        out.push({ k: 'path', segs: b.segs, clips: b.st.clips.map((c) => ({ segs: c.segs, rule: c.rule })), fill: l.fill ? paint(st.fill) : null, stroke: l.stroke ? paint(st.stroke) : null, rule: l.rule, lw: b.st.lw, d: b.st.d, J: st.J, j: st.j, ...common });
      } else if (l.chars && l.d) {
        const s = T.leafStyle(l), f = T.leafMatrix(l), z = l.kind === 'ntext' ? l.size : l.st.fs;
        out.push({ k: 'text', text: l.chars.map((c) => c.u).join(''), f: T.familyOf(l), b: !!s.b, i: !!s.i, color: s.color, size: z, tm: s.i && l.kind === 'text' && !l.italic ? M.mul([1, 0, 0.2, 1, 0, 0], f) : f, d: l.d, ...common });
      }
    }
    return out;
  }
  function segsFromD(d) {
    const out = [];
    let cur = [0, 0];
    for (const [, c, v] of d.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
      const n = v.trim() ? v.trim().split(/[\s,]+/).map(Number) : [];
      if (c === 'Q') { const [x1, y1, x, y] = n; out.push(['C', cur[0] + 2 / 3 * (x1 - cur[0]), cur[1] + 2 / 3 * (y1 - cur[1]), x + 2 / 3 * (x1 - x), y + 2 / 3 * (y1 - y), x, y]); } else out.push([c, ...n]);
      if (n.length) cur = n.slice(-2);
    }
    return out;
  }
  async function fromPortable(list) {
    const leaves = [];
    for (const q of list) {
      const alpha = q.fa < 1 || q.sa < 1 || (q.bm && q.bm !== 'Normal') ? { fa: q.fa, sa: q.sa, bm: q.bm, gs: [{ name: 'gs', make: { ca: q.fa, CA: q.sa, BM: q.bm || 'Normal' } }] } : {};
      if (q.k === 'shape') leaves.push(M.shapeLeaf(q.shape));
      else if (q.k === 'image') {
        const blob = new Blob([q.bytes], { type: q.type });
        leaves.push(M.imageLeaf({ bytes: q.bytes, type: q.type, url: URL.createObjectURL(blob) }, q.box, q.m));
      } else if (q.k === 'path') {
        const st = { ...M.plainState(q.fill || q.stroke || '#000000', q.lw, alpha), J: q.J, j: q.j, d: q.d, clips: q.clips.map((c) => ({ ...c, ctm: M.I })) };
        if (q.stroke) st.stroke = M.plainState(q.stroke, 1).stroke;
        const id = M.nextLeafId();
        leaves.push({ id, kind: 'path', st, m: M.I, order: 1e9 + id, segs: q.segs, fill: !!q.fill, stroke: !!q.stroke, rule: q.rule, isNew: true });
      } else {
        const id = M.nextLeafId(), st = { ...M.plainState(q.color, 0, alpha) };
        try {
          const fam = T.FAMILY[q.f];
          const parts = await T.splitByFont(q.text, q.b ? fam.b : fam.n);
          let tm = q.tm;
          for (const part of parts) {
            const l = T.bundledLeaf({ text: part.text, key: part.key, size: q.size, tm, st: { ...st, Tr: q.b && T.thin(part.key) ? 2 : 0, lw: q.size * 0.035 }, order: 1e9 + M.nextLeafId(), italic: q.i });
            leaves.push(l);
            tm = M.mul([1, 0, 0, 1, l.adv, 0], tm);
          }
        } catch (_) {
          // 同梱フォントにない字は、見た目を保って図形として運ぶ
          leaves.push({ id, kind: 'path', st: { ...st, ctm: q.tm }, m: M.I, order: 1e9 + id, segs: segsFromD(q.d), fill: true, stroke: false, rule: 'nonzero', isNew: true });
        }
      }
    }
    return M.makeObj(leaves);
  }
  /** ページ座標から、画面で見た向きの座標（y 上向き）への行列 */
  const uprightOf = (p) => M.mul(p.D, [1, 0, 0, -1, 0, 0]);
  const shiftOnly = (m) => Math.abs(m[0] - 1) < 1e-9 && Math.abs(m[3] - 1) < 1e-9 && Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9;
  const moveBy = (o, m) => (shiftOnly(m) ? M.moveShape(o, m[4], m[5]) : M.transformObj(o, m));
  const boxOf = (objs) => objs.reduce((u, o) => M.unionBox(u, M.objBox(o)), null);

  /** 画面の点（省略時は見えている範囲の中央）に置く。objs は画面向きの座標で、中心が原点にあるもの */
  function placeObjs(objs, client) {
    const v = PE.el.view.getBoundingClientRect();
    const x = client ? client.x : v.left + v.width / 2, y = client ? client.y : v.top + v.height * 0.42;
    let p = PE.currentPage();
    for (const q of app.pages) { const r = q.div.getBoundingClientRect(); if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) p = q; }
    if (!p || !p.doc.ready[p.index]) { toast('ページの読み込みが終わってから置いてください', 'warn'); return; }
    const r = p.div.getBoundingClientRect(), b = boxOf(objs);
    const w = (b[2] - b[0]) / 2, hh = (b[3] - b[1]) / 2;
    let cx = clamp((x - r.left) / app.scale, Math.min(w, p.w / 2), Math.max(p.w - w, p.w / 2)), cy = clamp((y - r.top) / app.scale, Math.min(hh, p.h / 2), Math.max(p.h - hh, p.h / 2));
    // 続けて押したときに同じ場所へ重ならないよう、中心がそろう部品があれば右下へずらす
    const taken = app.state[p.index].map((o) => M.objBox(o)).filter(Boolean).map((q) => M.transformBox(q, p.D)).map((q) => [(q[0] + q[2]) / 2, (q[1] + q[3]) / 2]);
    while (!client && taken.some((q) => Math.hypot(q[0] - cx, q[1] - cy) < 6) && cx + 14 < p.w && cy + 14 < p.h) { cx += 14; cy += 14; }
    const m = M.mul(M.mul([1, 0, 0, 1, -(b[0] + b[2]) / 2, -(b[1] + b[3]) / 2], [1, 0, 0, 1, cx, -cy]), M.inv(uprightOf(p)));
    PE.setTool('select');
    PE.addObjs(p.index, objs.map((o) => moveBy(o, m)));
  }

  /* ---------- コピーと貼り付け ---------- */
  let clip = null;
  const editing = (e) => document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable || !app.doc.loaded;
  async function copyObjs(objs) {
    const p = app.pages[app.selPage], up = uprightOf(p);
    const mine = clip = { id: `${Date.now()}-${Math.random()}`, doc: app.doc, page: app.selPage, objs, n: 0, up, ready: null };
    mine.ready = Promise.all(objs.map(async (o) => toPortable(o))).catch((e) => { console.warn(e); return null; });
  }
  function onCopy(e) {
    if (editing(e) || !app.sel.length) return;
    const objs = PE.selected();
    copyObjs(objs);
    e.clipboardData.setData('text/plain', objs.flatMap((o) => T.textLines(o).map((l) => l.text)).join('\n') || '（PDF 注釈エディターの部品）');
    e.clipboardData.setData('application/x-pdf-editor', clip.id);
    e.preventDefault();
    if (e.type === 'cut') PE.commit(app.selPage, app.state[app.selPage].filter((o) => !app.sel.includes(o.id)), []);
  }
  async function pasteClip() {
    const c = clip, p = PE.currentPage();
    if (!c || !p) return;
    if (!p.doc.ready[p.index]) { toast('ページの読み込みが終わってから貼り付けてください', 'warn'); return; }
    if (c.doc === app.doc && c.page === p.index) { c.n++; PE.addObjs(p.index, c.objs.map((o) => M.cloneObj(o, 10 * c.n, -10 * c.n))); return; }
    const list = await c.ready;
    if (!list) { toast('この部品は別のページへ貼り付けられません', 'warn'); return; }
    const objs = (await Promise.all(list.filter((l) => l.length).map(fromPortable))).map((o) => moveBy(o, c.up));
    if (!objs.length || p.doc !== app.doc) return;
    // 元のページと同じ位置に置く。はみ出すときだけ内側へ寄せる
    const b = boxOf(objs), dx = clamp(0, -b[0], Math.max(-b[0], p.w - b[2])), dy = clamp(0, Math.min(-p.h - b[1], -b[3]), -b[3]);
    PE.addObjs(p.index, objs.map((o) => moveBy(o, M.mul([1, 0, 0, 1, dx, dy], M.inv(uprightOf(p))))));
  }
  document.addEventListener('copy', onCopy);
  document.addEventListener('cut', onCopy);
  document.addEventListener('paste', async (e) => {
    if (editing(e)) return;
    const d = e.clipboardData;
    const img = [...d.files].find((f) => f.type.startsWith('image/'));
    const own = d.getData('application/x-pdf-editor');
    if (own) { e.preventDefault(); if (clip && clip.id === own) await pasteClip(); else toast('ほかのタブでコピーした部品は貼り付けられません。PDF をこのタブで開いてください', 'warn', 5000); } else if (img) { e.preventDefault(); placeObjs([await imageObj(img)]); } else if (d.getData('text/plain').trim()) {
      e.preventDefault();
      const t = PE.prefs().text || {}, st = { src: 0, f: t.f || 'gothic', b: t.b !== false, i: false, color: app.color, size: t.size || 10 };
      try { placeObjs([await T.compose(d.getData('text/plain').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').split('\n').slice(0, 60).map((r) => [...r].map((u) => ({ u, st }))))]); } catch (err) { toast(err.message, 'error'); }
    }
  });

  /** 画像ファイルを部品にする */
  async function imageObj(file) {
    const url = URL.createObjectURL(file);
    try {
      const im = new Image();
      await new Promise((res, rej) => { im.onload = res; im.onerror = () => rej(new Error('画像を読み込めませんでした')); im.src = url; });
      const w0 = im.naturalWidth || 300, h0 = im.naturalHeight || 300, vector = /svg/.test(file.type);
      const k = vector ? Math.min(6, 1600 / Math.max(w0, h0)) : Math.min(1, 2400 / Math.max(w0, h0));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w0 * k));
      c.height = Math.max(1, Math.round(h0 * k));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
      const blob = await new Promise((r) => c.toBlob(r, type, 0.92));
      const s = Math.min(1, 180 / Math.max(w0, h0));
      const w = w0 * s / 2, hh = h0 * s / 2;
      return M.makeObj([M.imageLeaf({ bytes: new Uint8Array(await blob.arrayBuffer()), type, url: URL.createObjectURL(blob) }, [-w, -hh, w, hh])]);
    } finally { URL.revokeObjectURL(url); }
  }
  bus.addEventListener('dropimage', async (e) => {
    try { for (const f of e.detail.files) placeObjs([await imageObj(f)], e.detail); } catch (err) { toast(err.message, 'error'); }
  });

  /* ================= 部品 ================= */
  const line = (dash, w = 90, type = 'line') => () => [M.shapeLeaf({ type, dash, pts: [[-w / 2, 0], [w / 2, 0]], css: app.color, lw: 1.6 })];
  const shape = (type, w, hh, lw = 1.8, dash) => () => [M.shapeLeaf({ type, dash, pts: [[-w / 2, -hh / 2], [w / 2, hh / 2]], css: app.color, lw })];
  const text = (t, st = {}, frame) => async () => (await T.compose(t.split('\n').map((r) => [...r].map((u) => ({ u, st: { src: 0, f: 'gothic', b: true, i: false, size: 10, color: app.color, ...st } }))), { frame, color: app.color })).leaves;
  function hanamaru() {
    const segs = [], at = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
    let p = at(1.5, 0);
    segs.push(['M', ...p]);
    for (let k = 1; k <= 40; k++) segs.push(['L', ...at(1.5 + k * 0.27, k * Math.PI / 8)]);
    const n = 9, r = 14.5;
    segs.push(['M', ...at(r, 0)]);
    for (let k = 0; k < n; k++) { const a = k / n * 2 * Math.PI, b = (k + 1) / n * 2 * Math.PI, g = (b - a) * 0.12; segs.push(['C', ...at(r * 1.42, a - g), ...at(r * 1.42, b + g), ...at(r, b)]); }
    const id = M.nextLeafId();
    return [{ id, kind: 'path', st: M.plainState(app.color, 1.5), m: M.I, order: 1e9 + id, segs, fill: false, stroke: true, rule: 'nonzero', isNew: true }];
  }
  async function badge(ch) {
    const id = M.nextLeafId();
    const dot = M.shapeLeaf({ type: 'ellipse', pts: [[-6, -6], [6, 6]], css: app.color, lw: 0.1 });
    const [l] = (await T.compose([[{ u: ch, st: { src: 0, f: 'gothic', b: true, i: false, size: 8.5, color: '#ffffff' } }]])).leaves;
    const b = M.leafBox(l);
    return [{ ...dot, shape: undefined, fill: true, stroke: false, order: 1e9 + id }, { ...l, m: M.mul(l.m, [1, 0, 0, 1, -(b[0] + b[2]) / 2, -3.2 - M.apply(T.leafMatrix(l), 0, 0)[1]]) }];
  }
  const DEFAULTS = [
    ['記号', [['まる', shape('ellipse', 24, 24), '○'], ['二重まる', () => [...shape('ellipse', 26, 26)(), ...shape('ellipse', 16, 16)()], '◎'], ['三角', shape('triangle', 24, 21), '△'], ['ばつ', shape('cross', 20, 20, 2), '×'], ['チェック', shape('check', 22, 18, 2.2), '✓'], ['花まる', hanamaru, '花丸'], ['挿入', () => [M.shapeLeaf({ type: 'pen', pts: [[-5, -5], [-5, -5], [0, 5], [0, 5], [5, -5]], css: app.color, lw: 1.4 })], '∧']]],
    ['線と枠', [['直線', line('solid')], ['波線', line('wavy')], ['破線', line('dashed')], ['点線', line('dotted')], ['一点鎖線', line('dashdot')], ['二重線', line('double')], ['矢印', line('solid', 60, 'arrow')], ['四角枠', shape('rect', 90, 34, 1.2)], ['点線枠', shape('rect', 90, 34, 1.2, 'dotted')]]],
    ['見出しと評価', [['Good!', text('Good!', { f: 'hand', size: 18 })], ['Point', text('Point', {}, 'fill')], ['修正例', text('修正例', {}, 'fill')], ['別紙参照', text('別紙参照', {}, 'box')], ['-1', text('-1', { size: 12 })], ['-2', text('-2', { size: 12 })], ['-3', text('-3', { size: 12 })], ['減点', text('（-1）', { size: 9 })]]],
    ['目印', ['ア', 'イ', 'ウ', 'エ', 'オ', 'あ', 'い', 'う', 'え', 'お'].map((c) => [c, () => badge(c), c, 'dot'])]
  ];

  const openDb = () => new Promise((res, rej) => {
    const r = indexedDB.open('web-tools-pdf-editor', 1);
    r.onupgradeneeded = () => ['parts', 'fonts'].forEach((n) => r.result.createObjectStore(n, { keyPath: 'id', autoIncrement: true }));
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  async function store(mode, fn, name = 'parts') {
    const db = await openDb();
    try {
      return await new Promise((res, rej) => {
        const t = db.transaction(name, mode), q = fn(t.objectStore(name));
        t.oncomplete = () => res(q.result);
        t.onerror = t.onabort = () => rej(t.error);
      });
    } finally { db.close(); }
  }
  let userParts = null;
  async function loadParts() {
    if (!userParts) {
      try { userParts = await store('readonly', (s) => s.getAll()); } catch (_) { userParts = []; }
    }
    return userParts;
  }
  async function savePart(name, objs) {
    const leaves = (await Promise.all(objs.map(toPortable))).flat();
    if (!leaves.length) throw new Error('部品として登録できる内容がありません');
    try { await store('readwrite', (s) => s.add({ name, leaves })); } catch (_) { throw new Error('部品を保存できませんでした。ブラウザの保存領域を確認してください'); }
    userParts = null;
    await renderParts(true);
  }
  /** 選択中の部品を、画面の向きに直して登録する */
  async function registerSelection() {
    const objs = PE.selected();
    if (!objs.length) { toast('登録したい部品を選んでください', 'warn'); return; }
    const up = uprightOf(app.pages[app.selPage]);
    const name = objs.flatMap((o) => T.textLines(o).map((l) => l.text)).join(' ').slice(0, 24) || '部品';
    try { await savePart(name, objs.map((o) => (M.isIdentity(up) ? o : moveBy(o, up)))); toast('部品に登録しました', 'success'); } catch (e) { toast(e.message, 'error'); }
  }
  async function importParts(files) {
    let n = 0;
    for (const f of files) {
      try {
        const name = f.name.replace(/\.[^.]+$/, '').slice(0, 40);
        if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') await savePart(name, [await pdfPart(f)]);
        else await savePart(name, [await imageObj(f)]);
        n++;
      } catch (e) { toast(`${f.name}: ${e.message || '読み込めませんでした'}`, 'error', 5000); }
    }
    if (n) toast(`${n} 件を部品に追加しました`, 'success');
  }
  /** PDF の 1 ページ目を、余白を落とした透過画像の部品にする */
  async function pdfPart(file) {
    const pdf = await PE.openInPdfjs(new Uint8Array(await file.arrayBuffer()));
    try {
      const page = await pdf.getPage(1), base = page.getViewport({ scale: 1 }), scale = Math.min(4, 2400 / Math.max(base.width, base.height));
      const vp = page.getViewport({ scale }), c = document.createElement('canvas');
      c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      const g = c.getContext('2d');
      await page.render({ canvasContext: g, viewport: vp, background: 'rgba(0,0,0,0)' }).promise;
      const px = g.getImageData(0, 0, c.width, c.height).data;
      let [x0, y0, x1, y1] = [c.width, c.height, -1, -1];
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (px[(y * c.width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 < 0) throw new Error('中身のないページです');
      const o = document.createElement('canvas');
      o.width = x1 - x0 + 1; o.height = y1 - y0 + 1;
      o.getContext('2d').drawImage(c, -x0, -y0);
      const blob = await new Promise((r) => o.toBlob(r, 'image/png'));
      const w = o.width / scale / 2, hh = o.height / scale / 2;
      return M.makeObj([M.imageLeaf({ bytes: new Uint8Array(await blob.arrayBuffer()), type: 'image/png', url: URL.createObjectURL(blob) }, [-w, -hh, w, hh])]);
    } finally { pdf.destroy().catch(() => {}); }
  }

  function preview(obj) {
    const b = M.objBox(obj), pad = 3;
    const s = svg('svg', { viewBox: `${b[0] - pad} ${-b[3] - pad} ${b[2] - b[0] + pad * 2} ${b[3] - b[1] + pad * 2}`, 'aria-hidden': 'true' });
    const g = svg('g', { transform: 'matrix(1 0 0 -1 0 0)' }, s);
    g.appendChild(PE.objNode(obj));
    return s;
  }
  async function usePart(build, client) {
    if (!app.doc.loaded) { toast('先に PDF を開いてください', 'warn'); return; }
    try {
      const o = await build();
      placeObjs([o], client);
      if (matchMedia('(max-width: 960px)').matches && !client) closeDrawer();
    } catch (e) { console.warn(e); toast(e.message && /[ぁ-ん]/.test(e.message) ? e.message : '部品を置けませんでした', 'error'); }
  }
  const partBuilds = new Map();
  function partBtn(key, name, build, face, cls = '') {
    partBuilds.set(key, build);
    const b = h('button', { type: 'button', class: 'pe-part ' + cls, title: name, 'aria-label': name, draggable: true, onclick: () => usePart(build) }, face);
    b.addEventListener('dragstart', (e) => { e.dataTransfer.setData('application/x-pe-part', key); e.dataTransfer.effectAllowed = 'copy'; });
    return b;
  }
  PE.el.view.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('application/x-pe-part')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  PE.el.view.addEventListener('drop', (e) => {
    const key = e.dataTransfer.getData('application/x-pe-part');
    if (!key || !partBuilds.has(key)) return;
    e.preventDefault();
    usePart(partBuilds.get(key), { x: e.clientX, y: e.clientY });
  });
  let partsShown = false;
  async function renderParts(force) {
    if (partsShown && !force) return;
    partsShown = true;
    const list = await loadParts();
    const box = $('pe-parts');
    box.replaceChildren();
    const mine = h('div', { class: 'pe-part-grid' });
    for (const rec of list) {
      let face = rec.name;
      try { if (rec.leaves.every((l) => l.k !== 'text')) face = preview(await fromPortable(rec.leaves)); } catch (_) { /* 名前で示す */ }
      const cell = h('div', { class: 'pe-part-cell' }, partBtn('u' + rec.id, rec.name, () => fromPortable(rec.leaves), face, typeof face === 'string' ? 'is-text' : ''),
        iconBtn('close', `部品「${rec.name}」を消す`, async () => { if (!window.confirm(`部品「${rec.name}」を消しますか？`)) return; await store('readwrite', (s) => s.delete(rec.id)); userParts = null; renderParts(true); }, 'pe-part-x'));
      mine.appendChild(cell);
    }
    box.append(h('h3', { class: 'pe-sub' }, '自分の部品'), list.length ? mine : h('p', { class: 'pe-note' }, '選んだ注釈を登録するか、画像・PDF を読み込むと、ここに並びます。この端末のブラウザの中だけに保存されます。'));
    DEFAULTS.forEach(([title, items], gi) => {
      box.append(h('h3', { class: 'pe-sub' }, title), h('div', { class: 'pe-part-grid' + (gi === 3 ? ' is-dense' : '') }, items.map(([name, fn, face, cls], k) => {
        const build = async () => M.makeObj(await fn());
        let f = face;
        if (gi === 1) f = preview(M.makeObj(fn()));
        else if (gi === 0) f = preview(M.makeObj(fn()));
        return partBtn(`d${gi}-${k}`, name, build, f || name, cls === 'dot' ? 'is-dot' : gi === 2 ? 'is-text' : '');
      })));
    });
  }
  $('pe-part-add').addEventListener('click', registerSelection);
  $('pe-part-import').addEventListener('click', () => $('pe-part-file').click());
  $('pe-part-file').addEventListener('change', async (e) => { const fs = [...e.target.files]; e.target.value = ''; await importParts(fs); });

  /* ================= フォント ================= */
  const STATUS = { reuse: ['元の字形で編集', 'この PDF に出てくる字は、埋め込まれた字形のまま打ち直せます。ない字だけ右の書体で補います'], swap: ['代わりの書体', '字の対応を読み取れないため、打ち直した部分は右の書体になります'], fixed: ['編集不可', '位置や字形を変えずに、そのまま残します'] };
  const familyOptions = (value) => Object.entries(T.FAMILY).map(([k, f]) => h('option', { value: k, selected: k === value }, f.label));
  function renderFonts() {
    const list = app.doc.loaded ? T.fontReport(app.doc) : [];
    $('pe-font-list').replaceChildren(...(list.length ? list.map((r) => h('div', { class: 'pe-font' },
      h('div', { class: 'pe-font-name', title: `${r.name}${r.embedded === false && r.status !== 'fixed' ? '（PDF に埋め込まれていません）' : ''}` }, r.name),
      h('span', { class: 'pe-font-status is-' + r.status, title: STATUS[r.status][1] }, STATUS[r.status][0] + (r.status === 'reuse' ? `（${r.chars} 字）` : '')),
      r.use ? h('select', { class: 't3-input t3-select', 'aria-label': `${r.name} にない字を補う書体`, onchange: (e) => { T.chosen[r.name] = e.target.value; PE.savePrefs({ fonts: { ...T.chosen } }); } }, familyOptions(r.use)) : null)) : [h('p', { class: 'pe-legend' }, 'PDF を開くと、使われているフォントと編集時の扱いを表示します。')]));
    const editor = $('pe-rt-font'), now = editor.value;
    editor.replaceChildren(h('option', { value: 'orig' }, '元のフォント'), ...familyOptions(now));
  }
  $('pe-font-add').addEventListener('click', () => $('pe-font-file').click());
  $('pe-font-file').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    for (const f of files) {
      const name = f.name.replace(/\.[^.]+$/, '').slice(0, 40), bytes = new Uint8Array(await f.arrayBuffer());
      try {
        await T.addUserFont(name, bytes);
        await store('readwrite', (s) => s.add({ name, bytes }), 'fonts').catch(() => toast('この端末に保存できなかったため、次に開いたときは読み込み直してください', 'warn'));
        toast(`「${name}」を使えるようにしました`, 'success');
      } catch (err) { toast(`${f.name}: ${err.message}`, 'error', 5000); }
    }
    renderFonts();
  });
  (async () => {
    // 登録済みのフォントを戻してから、選んだ代わりの書体を当てる
    try { for (const f of await store('readonly', (s) => s.getAll(), 'fonts')) await T.addUserFont(f.name, f.bytes); } catch (_) { /* 使えるものだけで続ける */ }
    Object.assign(T.chosen, PE.prefs().fonts);
    renderFonts();
  })();
  document.querySelector('[data-t3-popover-toggle="peSettings"]').addEventListener('click', renderFonts);
  bus.addEventListener('docs', renderFonts);

  /* ================= ファイル ================= */
  function renderFiles() {
    if (!isOpen('files')) return;
    const box = $('pe-doc-list');
    if (box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
    box.replaceChildren(...app.docs.map((d) => {
      const row = h('div', { class: 'pe-doc' + (d === app.doc ? ' is-active' : ''), role: 'listitem' });
      const open = h('button', { type: 'button', class: 'pe-doc-open', title: d.name, 'aria-current': d === app.doc ? 'true' : undefined, onclick: () => PE.activate(d) },
        h('span', { class: 'pe-doc-name' }, d.name),
        h('small', {}, [d.infos.length ? `${d.infos.length} ページ` : null, mb(d.size), PE.isDirty(d) ? '未保存の編集あり' : null].filter(Boolean).join('・')));
      const rename = () => {
        const input = h('input', { type: 'text', class: 't3-input pe-rename', value: d.name.replace(/\.pdf$/i, ''), 'aria-label': 'ファイル名' });
        let done = false;
        const end = (keep) => { if (done) return; done = true; const n = PE.cleanName(input.value); if (keep && n) d.name = /\.pdf$/i.test(n) ? n : n + '.pdf'; input.remove(); if (d === app.doc) { PE.el.badge.textContent = PE.el.badge.title = d.name; } renderFiles(); };
        input.addEventListener('keydown', (e) => { if (e.isComposing) return; if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); });
        input.addEventListener('blur', () => end(true));
        open.replaceWith(input);
        input.focus();
        input.select();
      };
      row.append(open, iconBtn('pen', `「${d.name}」の名前を変える`, rename), iconBtn('close', `「${d.name}」を閉じる`, () => PE.closeDoc(d)));
      return row;
    }));
    $('pe-files-empty').hidden = app.docs.length > 0;
    $('pe-export-open').disabled = !app.docs.length;
    renderThumbs();
  }
  let thumbDoc = null, thumbs = [];
  const thumbSeen = new IntersectionObserver((es) => es.forEach((e) => { const t = thumbs.find((x) => x.div === e.target); if (t) { t.visible = e.isIntersecting; drawThumb(t); } }), { rootMargin: '200px 0px' });
  let thumbQueue = Promise.resolve();
  function renderThumbs() {
    if (thumbDoc !== app.doc) {
      thumbDoc = app.doc;
      thumbSeen.disconnect();
      thumbs.forEach((t) => { if (t.url) URL.revokeObjectURL(t.url); });
      thumbs = app.pages.map((p) => {
        const s = svg('svg', { viewBox: `0 0 ${p.w} ${p.h}`, 'aria-hidden': 'true' });
        const bg = svg('image', { width: p.w, height: p.h, preserveAspectRatio: 'none' }, s), layer = svg('g', { transform: `matrix(${p.D.join(' ')})` }, s);
        const div = h('button', { type: 'button', class: 'pe-thumb', 'aria-label': `${p.index + 1} ページへ移動`, onclick: () => { PE.goToPage(p.index); if (matchMedia('(max-width: 960px)').matches) closeDrawer(); } }, s, h('span', {}, String(p.index + 1)));
        thumbSeen.observe(div);
        return { p, div, bg, layer, visible: false, shown: null, url: null };
      });
      $('pe-thumbs').replaceChildren(...thumbs.map((t) => t.div));
      $('pe-thumb-head').hidden = !thumbs.length;
    }
    thumbs.forEach(drawThumb);
    markPage();
  }
  function drawThumb(t) {
    const { p } = t, doc = p.doc;
    if (!t.visible || !isOpen('files')) return;
    if (!t.url && !t.busy) {
      t.busy = true;
      thumbQueue = thumbQueue.then(async () => {
        const pdf = p.alt || doc.viewPdf;
        if (!pdf || doc !== app.doc) return;
        t.url = URL.createObjectURL(await PE.renderPage(pdf, p.index + 1, 260 / p.w, 0.8));
        t.bg.setAttribute('href', t.url);
      }).catch(() => {}).finally(() => { t.busy = false; });
    }
    const objs = doc.state[p.index], key = objs.length + (doc.ready[p.index] ? 'r' : '');
    if (t.shown === objs && t.key === key && t.hidden === doc.hidden.size) return;
    Object.assign(t, { shown: objs, key, hidden: doc.hidden.size });
    t.layer.replaceChildren(...objs.filter((o) => !doc.hidden.has(o.id)).map(PE.objNode));
    t.div.classList.toggle('is-edited', objs !== doc.initial[p.index]);
  }
  function markPage() {
    const p = PE.currentPage();
    thumbs.forEach((t) => t.div.classList.toggle('is-current', t.p === p));
  }

  /* ================= レイヤー ================= */
  const LAYERS = [['add', '書き足し'], ['annot', 'PDF の注釈'], ['red', '赤入れ'], ['body', '本文']];
  const closedLayers = new Set(['body']);
  const openObjs = new Set();
  const KIND = { text: '文字', line: '線', mark: '記号・図形', image: '画像' };
  const labels = new WeakMap();
  function labelOf(o) {
    if (!labels.has(o)) {
      const t = o.leaves.filter((l) => l.chars).map((l) => l.chars.map((c) => c.u).join('')).join(' ').trim();
      labels.set(o, t ? t.slice(0, 40) : KIND[PE.objKind(o)]);
    }
    return labels.get(o);
  }
  const leafLabel = (l) => (l.chars ? `文字 ${l.chars.map((c) => c.u).join('').slice(0, 24)}` : l.raster ? '画像' : l.fill && !l.stroke ? '塗り' : '線・輪郭');
  let layerKey = [];
  function renderLayers(force) {
    if (!isOpen('layers')) return;
    const p = app.selPage >= 0 ? app.pages[app.selPage] : PE.currentPage();
    const box = $('pe-layer-list');
    if (!p) { box.replaceChildren(h('p', { class: 'pe-note' }, 'PDF を開くと、ページの部品がここに並びます。')); $('pe-layer-page').textContent = ''; layerKey = []; return; }
    const objs = app.state[p.index], key = [app.doc, p.index, objs, objs.length, app.sel.join(), app.lockBody, app.doc.hidden.size, app.doc.locked.size];
    if (!force && key.every((v, k) => v === layerKey[k])) return;
    layerKey = key;
    $('pe-layer-page').textContent = `${p.index + 1} ページ・${objs.length} 個`;
    $('pe-layer-front').disabled = $('pe-layer-back').disabled = !app.sel.length;
    const { hidden, locked } = app.doc;
    const flip = (set, ids) => { const on = ids.every((i) => set.has(i)); ids.forEach((i) => (on ? set.delete(i) : set.add(i))); p.shown = null; if (app.sel.some((i) => hidden.has(i) || locked.has(i))) PE.select(-1, []); else PE.refreshAll(); renderLayers(true); };
    const top = box.scrollTop;
    const sections = LAYERS.map(([id, name]) => {
      const list = objs.filter((o) => PE.layerOf(o, app.infos[p.index]) === id).reverse();
      if (!list.length) return null;
      const ids = list.map((o) => o.id), shut = closedLayers.has(id) && !ids.some((i) => app.sel.includes(i));
      const head = h('div', { class: 'pe-layer-head' },
        h('button', { type: 'button', class: 'pe-layer-fold' + (shut ? '' : ' is-open'), 'aria-expanded': String(!shut), onclick: () => { if (closedLayers.has(id)) closedLayers.delete(id); else closedLayers.add(id); renderLayers(true); } }, icon('chev'), `${name}（${list.length}）`),
        iconBtn(ids.every((i) => hidden.has(i)) ? 'eyeOff' : 'eye', `${name}の表示を切り替える`, () => flip(hidden, ids)), iconBtn(ids.every((i) => locked.has(i)) ? 'lock' : 'unlock', `${name}の固定を切り替える`, () => flip(locked, ids)));
      const rows = shut ? [] : list.slice(0, 400).map((o) => {
        const off = hidden.has(o.id), fix = locked.has(o.id), many = o.leaves.length > 1, expanded = openObjs.has(o.id);
        const row = h('div', { class: 'pe-layer' + (app.sel.includes(o.id) && app.selPage === p.index ? ' is-sel' : '') + (off ? ' is-off' : ''), 'data-id': o.id },
          many ? h('button', { type: 'button', class: 'pe-layer-fold' + (expanded ? ' is-open' : ''), 'aria-label': '中身を表示', 'aria-expanded': String(expanded), onclick: () => { if (expanded) openObjs.delete(o.id); else openObjs.add(o.id); renderLayers(true); } }, icon('chev')) : h('span', { class: 'pe-layer-gap' }),
          h('i', { class: 'pe-layer-kind', style: `--c:${PE.KIND_COLORS[PE.objKind(o)]}`, title: KIND[PE.objKind(o)] }),
          h('button', { type: 'button', class: 'pe-layer-name', disabled: PE.isLocked(p, o), onclick: (e) => {
            const add = (e.shiftKey || e.ctrlKey || e.metaKey) && app.selPage === p.index;
            PE.select(p.index, add ? (app.sel.includes(o.id) ? app.sel.filter((x) => x !== o.id) : app.sel.concat(o.id)) : [o.id]);
            reveal(p, o);
          } }, labelOf(o)),
          iconBtn(off ? 'eyeOff' : 'eye', off ? '表示する' : '隠す', () => flip(hidden, [o.id]), off ? 'is-on' : ''), iconBtn(fix ? 'lock' : 'unlock', fix ? '固定を外す' : '固定する', () => flip(locked, [o.id]), fix ? 'is-on' : ''));
        return expanded ? [row, ...o.leaves.slice().reverse().slice(0, 60).map((l) => h('div', { class: 'pe-leaf' }, leafLabel(l)))] : [row];
      }).flat();
      if (!shut && list.length > 400) rows.push(h('p', { class: 'pe-note' }, `ほか ${list.length - 400} 個`));
      return h('section', {}, head, rows);
    }).filter(Boolean);
    box.replaceChildren(...(sections.length ? sections : [h('p', { class: 'pe-note' }, app.doc.ready[p.index] ? 'このページには動かせる部品がありません。' : '読み取り中です…')]));
    box.scrollTop = top;
    const sel = box.querySelector('.is-sel');
    if (sel && !box.contains(document.activeElement)) sel.scrollIntoView({ block: 'nearest' });
  }
  function reveal(p, o) {
    const b = M.objBox(o), r = p.div.getBoundingClientRect(), v = PE.el.view.getBoundingClientRect();
    if (!b) return;
    const t = M.transformBox(b, p.D), y = r.top + t[1] * app.scale;
    if (y < v.top + 20 || y > v.bottom - 160) PE.el.view.scrollTop += y - v.top - v.height * 0.35;
  }
  $('pe-layer-front').addEventListener('click', () => PE.reorderSelected(true));
  $('pe-layer-back').addEventListener('click', () => PE.reorderSelected(false));

  /* ================= 参照 ================= */
  const refs = [];
  let ref = null, refSeq = 0, refZoom = 1, refPages = [];
  const refSel = $('pe-ref-select'), refView = $('pe-ref-view');
  function renderRefList() {
    const now = refSel.value;
    refSel.replaceChildren(h('option', { value: '' }, '選んでください'),
      refs.length ? h('optgroup', { label: '参照用に開いたもの' }, refs.map((r) => h('option', { value: r.id }, r.name))) : null,
      app.docs.length ? h('optgroup', { label: '編集中のファイル' }, app.docs.map((d) => h('option', { value: 'd' + d.id }, d.name))) : null);
    refSel.value = [...refSel.options].some((o) => o.value === now) ? now : '';
    if (!refSel.value && ref) showRef('');
  }
  async function showRef(value) {
    const my = ++refSeq;
    refSel.value = value;
    if (ref && ref.pdf) ref.pdf.destroy().catch(() => {});
    refPages.forEach((q) => { if (q.url) URL.revokeObjectURL(q.url); });
    ref = null;
    refPages = [];
    refSeen.disconnect();
    refView.replaceChildren();
    if (!value) { refView.append(h('p', { class: 'pe-note' }, '模範解答や、ほかの添削を見ながら作業できます。ここに出したものは編集も保存もされません。')); return; }
    const src = refs.find((r) => r.id === value), doc = app.docs.find((d) => 'd' + d.id === value);
    refView.append(h('p', { class: 'pe-note' }, '読み込んでいます…'));
    try {
      if (src && src.image) {
        ref = { value };
        const url = URL.createObjectURL(src.image);
        refPages = [{ url }];
        refView.replaceChildren(h('img', { src: url, alt: src.name, class: 'pe-ref-page is-ready' }));
        zoomRef();
        return;
      }
      const bytes = src ? new Uint8Array(await src.pdf.arrayBuffer()) : (await PE.prepare(doc)).slice();
      const pdf = await PE.openInPdfjs(bytes);
      if (my !== refSeq) { pdf.destroy(); return; }
      ref = { value, pdf };
      const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
      refPages = Array.from({ length: pdf.numPages }, (_, k) => {
        const img = h('img', { alt: `${k + 1} ページ`, class: 'pe-ref-page' });
        img.style.aspectRatio = `${first.width} / ${first.height}`;
        return { k, img, url: null, scale: 0 };
      });
      refView.replaceChildren(...refPages.map((q) => q.img));
      refPages.forEach((q) => refSeen.observe(q.img));
      zoomRef();
      followRef();
    } catch (e) {
      if (my !== refSeq) return;
      console.warn(e);
      refView.replaceChildren(h('p', { class: 'pe-note' }, '表示できませんでした。'));
    }
  }
  let refQueue = Promise.resolve();
  const refSeen = new IntersectionObserver((es) => es.forEach((e) => { const q = refPages.find((x) => x.img === e.target); if (q) { q.visible = e.isIntersecting; drawRef(q); } }), { root: refView, rootMargin: '300px 0px' });
  function drawRef(q) {
    if (!q.visible || !ref || !ref.pdf) return;
    const pdf = ref.pdf;
    refQueue = refQueue.then(async () => {
      if (!ref || ref.pdf !== pdf || !q.visible) return;
      const page = await pdf.getPage(q.k + 1), base = page.getViewport({ scale: 1 });
      const want = Math.min(4, refView.clientWidth * refZoom * Math.min(2, devicePixelRatio || 1) / base.width);
      if (q.scale >= want * 0.85) return;
      q.scale = want;
      const url = URL.createObjectURL(await PE.renderPage(pdf, q.k + 1, want, 0.88));
      if (!ref || ref.pdf !== pdf) { URL.revokeObjectURL(url); return; }
      if (q.url) URL.revokeObjectURL(q.url);
      q.url = url;
      q.img.style.aspectRatio = `${base.width} / ${base.height}`;
      q.img.src = url;
      q.img.classList.add('is-ready');
    }).catch((e) => console.warn('参照の描画に失敗', e.message));
  }
  function zoomRef(z = refZoom) {
    const k = refView.scrollHeight ? refView.scrollTop / refView.scrollHeight : 0;
    refZoom = clamp(z, 1, 5);
    refView.style.setProperty('--z', refZoom);
    refView.scrollTop = k * refView.scrollHeight;
    $('pe-ref-zoom').textContent = Math.round(refZoom * 100) + '%';
    refPages.forEach(drawRef);
  }
  let refAt = -1;
  function followRef() {
    if (!$('pe-ref-follow').checked || !ref || !ref.pdf || !isOpen('ref')) return;
    const p = PE.currentPage();
    if (!p || p.index === refAt) return;
    refAt = p.index;
    const q = refPages[Math.min(p.index, refPages.length - 1)];
    if (q) refView.scrollTop = q.img.offsetTop - refView.offsetTop;
  }
  refSel.addEventListener('change', () => { refAt = -1; showRef(refSel.value); });
  $('pe-ref-open').addEventListener('click', () => $('pe-ref-file').click());
  $('pe-ref-file').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    let last = null;
    for (const f of files) {
      const pdf = /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
      if (!pdf && !f.type.startsWith('image/')) { toast(`${f.name} は表示できません`, 'warn'); continue; }
      last = { id: 'r' + (refs.length + 1) + '-' + Date.now(), name: f.name, [pdf ? 'pdf' : 'image']: f };
      refs.push(last);
    }
    if (last) { renderRefList(); refAt = -1; showRef(last.id); }
  });
  $('pe-ref-in').addEventListener('click', () => zoomRef(refZoom * 1.3));
  $('pe-ref-out').addEventListener('click', () => zoomRef(refZoom / 1.3));
  $('pe-ref-zoom').addEventListener('click', () => zoomRef(1));
  $('pe-ref-follow').addEventListener('change', () => { refAt = -1; followRef(); });
  $('pe-ref-reload').addEventListener('click', () => { if (refSel.value) { refAt = -1; showRef(refSel.value); } });
  $('pe-ref-wide').addEventListener('click', (e) => {
    const on = drawer.classList.toggle('is-wide');
    e.currentTarget.setAttribute('aria-pressed', String(on));
    setTimeout(() => refPages.forEach(drawRef), 320);
  });

  /* ================= 共通 ================= */
  function closeDrawer() { const b = drawer.querySelector('[data-t3-drawer-close]'); if (b && !drawer.classList.contains('collapsed')) b.click(); }
  function openTab(name) {
    drawer.querySelector(`[data-tab-target="${pane[name].id}"]`).click();
    if (drawer.classList.contains('collapsed')) document.querySelector('[data-t3-drawer-toggle="peDrawer"]').click();
  }
  function renderOpen() {
    renderFiles();
    renderLayers();
    if (isOpen('parts')) renderParts();
    if (isOpen('ref')) { renderRefList(); followRef(); if (!ref && !refView.childNodes.length) showRef(''); refPages.forEach(drawRef); }
    // class の変更を見張っているので、付いているときだけ外す（毎回外すと自分の変更に反応し続ける）
    else if (drawer.classList.contains('is-wide')) { drawer.classList.remove('is-wide'); $('pe-ref-wide').setAttribute('aria-pressed', 'false'); }
  }
  let raf = 0;
  const later = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderFilesLight(); renderLayers(); }); };
  let dirtyKey = '';
  function renderFilesLight() {
    // 一覧は、未保存の印が変わったときだけ作り直す
    const key = app.docs.map((d) => d.id + (PE.isDirty(d) ? '*' : '')).join() + app.doc.id;
    if (key !== dirtyKey) { dirtyKey = key; renderFiles(); } else if (isOpen('files')) thumbs.forEach(drawThumb);
  }
  bus.addEventListener('change', later);
  bus.addEventListener('page', (e) => { if (e.detail.doc === app.doc) later(); });
  bus.addEventListener('docs', () => { renderFiles(); if (isOpen('ref')) renderRefList(); });
  bus.addEventListener('scroll', () => { if (isOpen('files')) markPage(); if (isOpen('layers') && app.selPage < 0) later(); if (isOpen('ref')) followRef(); });
  bus.addEventListener('many', () => openTab('files'));
  drawer.addEventListener('t3:tabchange', renderOpen);
  new MutationObserver(renderOpen).observe(drawer, { attributes: true, attributeFilter: ['class'] });
  renderOpen();

  Object.assign(PE, { panel: { openTab, h, mb } });
})();
