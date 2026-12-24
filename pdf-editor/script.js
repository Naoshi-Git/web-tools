/* PDF 注釈エディター 画面・操作 v3.1.0 */
(() => {
  'use strict';

  const M = window.PdfEditModel;
  const PDFJS_CDN_BASE = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174';
  // cdnjs には標準フォントと CMap が置かれていないため、同じ版を npm の配布物から取る
  const PDFJS_DATA_BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174';
  const FONTKIT_URL = 'https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js';
  const FONTKIT_SRI = 'sha384-2p6U+1mmqF10USehFeRiyG2ESG9FwIqN+jxULn5w9jjQIihSn9Pt13dVCn/Hawjn';
  const FONT_FILES = { regular: 'fonts/NotoSansJP-Regular.ttf', bold: 'fonts/NotoSansJP-Bold.ttf', hand: 'fonts/Caveat-Regular.ttf' };
  const SVGNS = 'http://www.w3.org/2000/svg';
  const PREFS_KEY = 'pdf-editor-prefs';
  const COLORS = ['#d32f2f', '#1d4ed8', '#18181b', '#15803d', '#ea580c', '#facc15'];

  const $ = (id) => document.getElementById(id);
  const el = {
    shell: document.querySelector('.t3-shell'), view: $('pe-view'), stack: $('pe-stack'), empty: $('pe-empty'), file: $('pe-file'),
    openBtn: $('pe-open'), emptyOpen: $('pe-empty-open'), sample: $('pe-sample'),
    undo: $('pe-undo'), redo: $('pe-redo'), save: $('pe-save'),
    badge: $('pe-file-badge'), tools: $('pe-tools'), ctx: $('pe-ctx'), ctxCount: $('pe-ctx-count'),
    editText: $('pe-edit-text'), dup: $('pe-dup'), del: $('pe-del'), group: $('pe-group'), ungroup: $('pe-ungroup'),
    colorBtn: $('pe-color'), colorDot: $('pe-color-dot'), palette: $('pe-palette'), width: $('pe-width'), widthWrap: $('pe-width-wrap'),
    zoomBar: $('pe-zoom'), zoomIn: $('pe-zoom-in'), zoomOut: $('pe-zoom-out'), zoomFit: $('pe-zoom-fit'),
    frames: $('pe-frames'), body: $('pe-body-edit'), loading: $('pe-loading'), loadingText: $('pe-loading-text'),
    textDlg: $('pe-text-dialog'), textForm: $('pe-text-form'), textArea: $('pe-text-area'), textTitle: $('pe-text-title'), textNote: $('pe-text-note'),
    textOpts: $('pe-text-opts'), textSize: $('pe-text-size'), textBold: $('pe-text-bold'),
    saveDlg: $('pe-save-dialog'), saveForm: $('pe-save-form'), saveOver: $('pe-save-over'), saveOverRow: $('pe-save-over-row'), saveOverNote: $('pe-save-over-note'),
    savePrefix: $('pe-save-prefix'), saveName: $('pe-save-name'), prefixText: $('pe-prefix-text'), nameText: $('pe-name-text'),
    savePreview: $('pe-save-preview'), saveWarn: $('pe-save-warn'), saveGo: $('pe-save-go'), saveShare: $('pe-save-share')
  };

  const toast = (msg, type = 'info', ms) => window.KonLabT3 && window.KonLabT3.showToast(msg, type, ms);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const coarse = () => window.matchMedia('(pointer: coarse)').matches;

  const app = {
    bytes: null, name: '', handle: null, viewPdf: null, infos: [], pages: [],
    state: [], initial: [], undo: [], redo: [], savedState: null,
    sel: [], selPage: -1, tool: 'select', multi: false, zoom: 1, frames: false, editBody: false,
    color: COLORS[0], lw: 1.6, fonts: new Map(), pdfDoc: null, loadId: 0, numericEdit: false, lostBefore: 0
  };

  try { Object.assign(app, (({ color, lw, frames }) => ({ color: color || app.color, lw: lw || app.lw, frames: !!frames }))(JSON.parse(localStorage.getItem(PREFS_KEY)) || {})); } catch (_) { /* 既定値のまま */ }
  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ color: app.color, lw: app.lw, frames: app.frames, prefix: el.prefixText.value })); } catch (_) { /* 保存できなくても続行 */ }
  }

  /* ================= 読み込み ================= */
  function setLoading(text) {
    el.loading.hidden = !text;
    el.shell.inert = !!text;
    $('peSettings').inert = !!text;
    if (text) el.loadingText.textContent = text;
  }
  const nextFrame = () => new Promise((r) => setTimeout(r, 0));

  const openInPdfjs = (data) => pdfjsLib.getDocument({
    data, cMapUrl: `${PDFJS_DATA_BASE}/cmaps/`, cMapPacked: true,
    standardFontDataUrl: `${PDFJS_DATA_BASE}/standard_fonts/`, isEvalSupported: false, disableFontFace: true
  }).promise;

  async function openPdf(bytes, name, handle, { keepBodyFlag = false, unsaved = false, stamp = null, numericEdit = false, lostBefore = 0 } = {}) {
    const id = ++app.loadId;
    if (!keepBodyFlag) { app.editBody = false; el.body.checked = false; }
    setLoading('PDF を読み込んでいます…');
    await nextFrame();
    let viewPdf = null;
    try {
      let pdfDoc;
      try {
        pdfDoc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
      } catch (e) {
        throw new Error(/encrypt/i.test(e.message) ? 'パスワードや編集制限のかかった PDF は開けません' : 'PDF として読み込めませんでした');
      }
      const count = pdfDoc.getPageCount();
      const locked = new Set();
      let infos, fontMaps;
      for (let attempt = 0; ; attempt++) {
        infos = [];
        for (let k = 0; k < count; k++) {
          infos.push(M.parsePage(pdfDoc, k, { editBody: app.editBody, forceLock: locked.has(k) }));
          if (k % 5 === 4) { setLoading(`部品に分けています… ${k + 1} / ${count}`); await nextFrame(); }
          if (id !== app.loadId) return;
        }
        pdfjsLib.GlobalWorkerOptions.workerSrc = `${PDFJS_CDN_BASE}/pdf.worker.min.js`;
        const probe = await M.buildProbePdf(bytes, infos);
        if (id !== app.loadId) return;
        fontMaps = new Map();
        if (!probe) break;
        const probePdf = await openInPdfjs(probe.bytes);
        let failed;
        try { failed = await resolveTexts(pdfDoc, probePdf, probe.probes, fontMaps, () => id === app.loadId); } finally { probePdf.destroy().catch(() => {}); }
        if (id !== app.loadId) return;
        if (!failed.length) break;
        // 文字を読み取れないページは全体を背景として固定し、書き足しだけできるようにする
        if (attempt > 1) throw new Error('この PDF の文字を読み取れませんでした');
        failed.forEach((k) => locked.add(k));
      }
      const view = await M.buildViewPdf(bytes, infos);
      viewPdf = await openInPdfjs(view.bytes);
      if (id !== app.loadId) { viewPdf.destroy(); return; }
      setLoading('画像部品を準備しています…');
      await renderRasters(viewPdf, view.rasters);
      if (id !== app.loadId) { viewPdf.destroy(); return; }

      closeDocument();
      Object.assign(app, { bytes, name, handle: handle || null, viewPdf, infos, pdfDoc, fontMaps, stamp, undo: [], redo: [], sel: [], selPage: -1, numericEdit, lostBefore });
      app.state = infos.map((i) => M.buildObjects(i));
      app.initial = app.state;
      app.savedState = unsaved ? null : app.state;
      await buildPages();
      el.empty.hidden = true;
      el.stack.hidden = false;
      el.tools.hidden = false;
      el.zoomBar.hidden = false;
      el.badge.hidden = false;
      el.badge.textContent = name;
      el.badge.title = name;
      document.body.classList.add('pe-has-doc');
      setTool('select');
      fitZoom();
      refreshAll();
      const total = app.state.reduce((s, p) => s + p.length, 0);
      if (!total) toast('動かせる部品は見つかりませんでした。文字や図形の書き足しはできます', 'warn', 5000);
      else if (locked.size) toast(`${locked.size} ページは部品に分けられず、背景として表示しています`, 'warn', 5000);
    } catch (e) {
      console.warn('PDF を開けませんでした', e);
      if (viewPdf && viewPdf !== app.viewPdf) viewPdf.destroy().catch(() => {});
      toast(e.message && /[ぁ-ん]/.test(e.message) ? e.message : 'PDF を開けませんでした', 'error', 6000);
    } finally {
      if (id === app.loadId) setLoading('');
    }
  }

  function closeDocument() {
    app.pages.forEach((p) => { if (p.url) URL.revokeObjectURL(p.url); p.observer && p.observer.disconnect(); });
    app.infos.forEach((i) => i.leaves.concat(i.annots.flatMap((a) => a.leaves)).forEach((l) => { if (l.url) URL.revokeObjectURL(l.url); }));
    if (app.viewPdf) app.viewPdf.destroy().catch(() => {});
    app.viewPdf = null;
    app.pages = [];
    el.stack.textContent = '';
  }

  /* pdf.js が展開したグリフ輪郭を em 単位の線分列へ */
  function glyphSegs(cmds) {
    const out = [];
    let m = M.I;
    const stack = [];
    for (const { cmd, args } of cmds) {
      if (cmd === 'save') stack.push(m);
      else if (cmd === 'restore') m = stack.pop() || M.I;
      else if (cmd === 'transform') m = M.mul(args, m);
      else if (cmd === 'translate') m = M.mul([1, 0, 0, 1, args[0], args[1]], m);
      else if (cmd === 'scale') { if (typeof args[0] === 'number' && args[1] === args[0]) m = M.mul([args[0], 0, 0, args[1], 0, 0], m); }
      else {
        const code = { moveTo: 'M', lineTo: 'L', quadraticCurveTo: 'Q', bezierCurveTo: 'C', closePath: 'Z' }[cmd];
        if (!code) continue;
        const s = [code];
        for (let k = 0; k < (args || []).length; k += 2) s.push(...M.apply(m, args[k], args[k + 1]));
        out.push(s);
      }
    }
    return out;
  }
  const getObj = (objs, id) => new Promise((resolve) => {
    let done = false;
    const t = setTimeout(() => { if (!done) { done = true; resolve(null); } }, 4000);
    objs.get(id, (v) => { if (!done) { done = true; clearTimeout(t); resolve(v); } });
  });
  function placeGlyph(segs, x, sx, sy, ty, p) {
    let d = '';
    for (const s of segs) {
      d += s[0];
      for (let k = 1; k < s.length; k += 2) d += (k > 1 ? ' ' : '') + +(x + s[k] * sx).toFixed(p) + ' ' + +(ty + s[k + 1] * sy).toFixed(p);
    }
    return d;
  }

  const isLatin = (u) => /^[\x21-\u024f\u2010-\u2026]+$/.test(u || '');

  /** 1 leaf 分の文字の並びから、輪郭・送り幅・外接枠を決める。glyphs: [{u, code, w(em), segs}|number] */
  function layoutText(leaf, glyphs) {
    const { fs, Tc, Tw, Tz, Ts } = leaf.st;
    const th = Tz / 100;
    const p = fs < 4 ? 4 : 2;
    let x = 0, d = '', gap = false;
    const chars = [];
    for (const g of glyphs) {
      if (typeof g === 'number') {
        x -= g / 1000 * fs * th;
        // 空白文字を使わず字送りだけで空けた単語間は、編集時に空白として見せる
        if (g < -200 && chars.length) gap = true;
        continue;
      }
      if (g.segs.length) d += placeGlyph(g.segs, x, fs * th, fs, Ts, p);
      const x0 = x;
      x += (g.w * fs + Tc + (g.space ? Tw : 0)) * th;
      if (gap && isLatin(chars[chars.length - 1].u) && isLatin(g.u)) chars.push({ u: ' ', x0, x1: x0 });
      gap = false;
      chars.push({ u: g.u, code: g.code, x0, x1: x });
    }
    finishText(leaf, d, chars, x, fs);
  }
  function finishText(leaf, d, chars, adv, size) {
    leaf.d = d;
    leaf.chars = chars;
    leaf.adv = adv;
    leaf.tbox = adv >= 0 ? [0, -0.14 * size, adv, 0.86 * size] : [adv, -0.14 * size, 0, 0.86 * size];
    leaf._raw = undefined;
  }
  function placeText(leaf) {
    const m = M.mul(leaf.tm, leaf.st.ctm);
    const size = leaf.kind === 'ntext' ? leaf.size : leaf.st.fs;
    leaf.em = Math.abs(size) * M.scaleOf(m);
    const o = M.apply(m, 0, 0);
    leaf.base = o[1];
    // 点数のように少し傾いた文字も打ち直せるようにする
    leaf.editable = m[0] > 0 && m[3] > 0 && Math.abs(m[1]) < 0.25 * m[0];
    leaf.horizontal = m[0] > 0 && Math.abs(m[1]) < 0.02 * Math.abs(m[0]) && Math.abs(m[2]) < 0.4 * Math.abs(m[3]);
  }

  async function resolveTexts(pdfDoc, viewPdf, probes, fontMaps, isCurrent) {
    const failed = [];
    for (let n = 0; n < probes.length; n++) {
      // 別の読み込みが始まっていたら、その表示を上書きせずに抜ける
      if (!isCurrent()) return failed;
      const { pageNo, texts, index } = probes[n];
      setLoading(`文字を読み取っています… ${n + 1} / ${probes.length}`);
      try {
        const page = await viewPdf.getPage(pageNo);
        const ops = await page.getOperatorList();
        const shows = [];
        let fontId = null;
        ops.fnArray.forEach((fn, k) => {
          if (fn === pdfjsLib.OPS.setFont) fontId = ops.argsArray[k][0];
          else if (fn === pdfjsLib.OPS.showText) shows.push([fontId, ops.argsArray[k][0]]);
        });
        if (shows.length !== texts.length) throw new Error('text mismatch');
        const cache = new Map();
        for (let k = 0; k < texts.length; k++) {
          const leaf = texts[k];
          const [fid, glyphs] = shows[k];
          const font = await getObj(page.commonObjs, fid);
          if (!font) throw new Error('font');
          const fkey = String(leaf.st.font.raw);
          let fm = fontMaps.get(fkey);
          if (!fm) fontMaps.set(fkey, fm = Object.assign(M.fontInfo(pdfDoc, leaf.st.font.raw), { map: new Map() }));
          const codes = leaf.show.v.filter((t) => t.t === 's').flatMap((t) => M.stringBytes(t.raw));
          const real = glyphs.filter((g) => g && typeof g === 'object');
          const codesOk = fm.bytes && codes.length === real.length * fm.bytes;
          let gi = 0;
          const list = [];
          for (const g of glyphs) {
            if (typeof g === 'number') { list.push(g); continue; }
            if (!g) continue;
            const key = fid + g.fontChar;
            let segs = cache.get(key);
            if (!segs) {
              const need = !leaf.locked && g.fontChar && !(g.unicode || '').match(/^\s*$/);
              const cmds = need ? await getObj(page.commonObjs, `${font.loadedName}_path_${g.fontChar}`) : null;
              if (need && !cmds) throw new Error('glyph');
              segs = cmds ? glyphSegs(cmds) : [];
              if (!leaf.locked) cache.set(key, segs);
            }
            const u = (g.unicode || '').normalize('NFC');
            const code = codesOk ? codes.slice(gi * fm.bytes, (gi + 1) * fm.bytes).map((b) => b.toString(16).padStart(2, '0')).join('') : null;
            gi++;
            const item = { u, code, w: g.width / 1000, segs, space: !!g.isSpace };
            if (code && u && !leaf.locked && !fm.map.has(u)) fm.map.set(u, item);
            list.push(item);
          }
          if (leaf.after) leaf.tm = M.mul([1, 0, 0, 1, leaf.after.adv + (leaf.after.trail || 0), 0], leaf.after.tm);
          layoutText(leaf, list);
          placeText(leaf);
        }
      } catch (e) {
        console.warn('文字の読み取りに失敗', e.message);
        failed.push(index);
      }
    }
    return failed;
  }

  async function renderRasters(viewPdf, rasters) {
    for (const r of rasters) {
      const page = await viewPdf.getPage(r.pageNo);
      const base = Math.max(r.box[2] - r.box[0], r.box[3] - r.box[1]);
      const viewport = page.getViewport({ scale: clamp(1400 / base, 1, 6) });
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.ceil(viewport.width));
      c.height = Math.max(1, Math.ceil(viewport.height));
      await page.render({ canvasContext: c.getContext('2d'), viewport, background: 'rgba(0,0,0,0)' }).promise;
      const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
      r.leaf.url = URL.createObjectURL(blob);
      r.leaf.imgBox = r.box;
      c.width = c.height = 0;
      page.cleanup();
    }
  }

  /* ================= ページ表示 ================= */
  function svg(tag, attrs, parent) {
    const n = document.createElementNS(SVGNS, tag);
    for (const k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  async function buildPages() {
    for (const info of app.infos) {
      const pg = await app.viewPdf.getPage(info.index + 1);
      const vp = pg.getViewport({ scale: 1 });
      const div = document.createElement('div');
      div.className = 'pe-page';
      div.dataset.page = info.index;
      const root = svg('svg', { viewBox: `0 0 ${vp.width} ${vp.height}`, class: 'pe-svg', 'aria-hidden': 'true' }, div);
      const bg = svg('image', { x: 0, y: 0, width: vp.width, height: vp.height, preserveAspectRatio: 'none' }, root);
      const layer = svg('g', { transform: `matrix(${vp.transform.join(' ')})` }, root);
      const over = document.createElement('div');
      over.className = 'pe-over';
      div.appendChild(over);
      const label = document.createElement('div');
      label.className = 'pe-page-no';
      label.textContent = `${info.index + 1} / ${app.infos.length}`;
      div.appendChild(label);
      el.stack.appendChild(div);
      const p = { index: info.index, div, root, bg, layer, over, w: vp.width, h: vp.height, D: vp.transform, Di: M.inv(vp.transform), nodes: new Map(), shown: null, visible: false, bgScale: 0, url: null };
      p.observer = new IntersectionObserver((es) => {
        p.visible = es[es.length - 1].isIntersecting;
        if (p.visible) { renderBackground(p); refreshPage(p); }
      }, { root: el.view, rootMargin: '600px 0px' });
      p.observer.observe(div);
      app.pages.push(p);
    }
  }

  let bgQueue = Promise.resolve();
  function renderBackground(p) {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const maxScale = Math.sqrt((coarse() ? 6e6 : 14e6) / (p.w * p.h));
    const want = Math.min(maxScale, Math.max(1.5, app.scale * dpr));
    if (p.bgScale >= want * 0.8) return;
    p.bgScale = want;
    const pdf = app.viewPdf;
    bgQueue = bgQueue.then(async () => {
      if (pdf !== app.viewPdf || p.bgScale !== want) return;
      const page = await pdf.getPage(p.index + 1);
      const viewport = page.getViewport({ scale: want });
      const c = document.createElement('canvas');
      c.width = Math.round(viewport.width);
      c.height = Math.round(viewport.height);
      await page.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport, background: '#ffffff' }).promise;
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
      c.width = c.height = 0;
      if (pdf !== app.viewPdf) return;
      const old = p.url;
      p.url = URL.createObjectURL(blob);
      p.bg.setAttribute('href', p.url);
      p.div.classList.add('is-ready');
      if (old) setTimeout(() => URL.revokeObjectURL(old), 1500);
    }).catch((e) => { p.bgScale = 0; console.warn('背景の描画に失敗', e); });
  }

  let clipSeq = 0;
  const mtx = (m) => `matrix(${m.map((v) => +v.toFixed(6)).join(' ')})`;
  function visibleCss(css, recolor) { return recolor && css !== M.WHITE ? recolor : css; }

  function leafNode(leaf) {
    const st = leaf.st;
    const g = svg('g', { transform: M.isIdentity(leaf.m) ? null : mtx(leaf.m) });
    if (st.bm && st.bm !== 'Normal') g.style.mixBlendMode = st.bm.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
    let host = g;
    if (!leaf.url) {
      const free = { ...leaf, st: { ...st, clips: [] }, _raw: undefined };
      const own = M.rawBox(free);
      for (const c of st.clips) {
        const pts = M.flatten(c.segs, c.ctm).flat();
        const cb = M.bboxOfPoints(pts);
        const rect = cb && c.segs.length <= 6 && pts.every(([x, y]) => (Math.abs(x - cb[0]) < 0.01 || Math.abs(x - cb[2]) < 0.01) && (Math.abs(y - cb[1]) < 0.01 || Math.abs(y - cb[3]) < 0.01));
        if (own && rect && M.contains(cb, own, 0.05)) continue;
        const id = 'pe-c' + (++clipSeq);
        const cp = svg('clipPath', { id }, g);
        svg('path', { d: M.segsD(c.segs), transform: mtx(c.ctm), 'clip-rule': c.rule }, cp);
        host = svg('g', { 'clip-path': `url(#${id})` }, host);
      }
    }
    if (leaf.url) {
      const b = leaf.imgBox;
      // 画像は上下が逆のページ座標に置くため、反転して描く
      svg('image', { href: leaf.url, width: b[2] - b[0], height: b[3] - b[1], transform: `matrix(1 0 0 -1 ${b[0]} ${b[3]})`, preserveAspectRatio: 'none', opacity: 1 }, host);
    } else if (leaf.kind === 'path') {
      const k = M.lineScale(leaf);
      const a = { d: M.segsD(leaf.segs, 4), transform: mtx(st.ctm), fill: 'none' };
      if (leaf.fill) Object.assign(a, { fill: visibleCss(st.fill.css, leaf.recolor), 'fill-opacity': st.fa, 'fill-rule': leaf.rule });
      if (leaf.stroke) {
        Object.assign(a, {
          stroke: visibleCss(st.stroke.css, leaf.recolor), 'stroke-opacity': st.sa, 'stroke-width': Math.max(st.lw * k, 0.05),
          'stroke-linecap': ['butt', 'round', 'square'][st.J], 'stroke-linejoin': ['miter', 'round', 'bevel'][st.j], 'stroke-miterlimit': Math.max(1, st.M),
          'stroke-dasharray': st.d ? st.d.arr.map((x) => x * k).join(' ') : null, 'stroke-dashoffset': st.d ? st.d.ph * k : null
        });
      }
      svg('path', a, host);
    } else if (leaf.d) {
      const a = { d: leaf.d, transform: mtx(M.mul(leaf.tm, st.ctm)), fill: visibleCss(st.fill.css, leaf.recolor), 'fill-opacity': st.fa };
      if (st.Tr === 1) a.fill = 'none';
      if (leaf.kind === 'text' && (st.Tr === 1 || st.Tr === 2)) Object.assign(a, { stroke: visibleCss(st.stroke.css, leaf.recolor), 'stroke-width': st.lw });
      svg('path', a, host);
    }
    return g;
  }
  function objNode(obj) {
    const g = svg('g', { 'data-obj': obj.id });
    obj.leaves.forEach((l) => g.appendChild(leafNode(l)));
    return g;
  }

  function refreshPage(p) {
    if (!p.visible) return;
    const objs = app.state[p.index];
    if (p.shown !== objs) {
      const keep = new Set();
      let prev = null;
      for (const o of objs) {
        keep.add(o.id);
        let rec = p.nodes.get(o.id);
        if (!rec || rec.obj !== o) {
          const node = objNode(o);
          if (rec) rec.node.replaceWith(node);
          rec = { obj: o, node };
          p.nodes.set(o.id, rec);
        }
        const at = prev ? prev.nextSibling : p.layer.firstChild;
        if (rec.node !== at) p.layer.insertBefore(rec.node, at);
        prev = rec.node;
      }
      for (const [id, rec] of p.nodes) if (!keep.has(id)) { rec.node.remove(); p.nodes.delete(id); }
      p.shown = objs;
    }
    drawOverlay(p);
  }

  function toScreenBox(p, b) {
    const t = M.transformBox(b, p.D);
    const s = app.scale;
    return { x: t[0] * s, y: t[1] * s, w: (t[2] - t[0]) * s, h: (t[3] - t[1]) * s };
  }
  function boxDiv(cls, r, pad) {
    const d = document.createElement('div');
    d.className = cls;
    d.style.cssText = `left:${r.x - pad}px;top:${r.y - pad}px;width:${r.w + pad * 2}px;height:${r.h + pad * 2}px`;
    return d;
  }
  const KIND_COLORS = { text: '#2563eb', line: '#16a34a', mark: '#ea580c', image: '#9333ea' };
  function objKind(o) {
    if (o.leaves.some((l) => l.kind === 'text' || l.kind === 'ntext')) return 'text';
    if (o.leaves.some((l) => l.raster)) return 'image';
    return M.lineKind(o) ? 'line' : 'mark';
  }

  function selected() { return app.selPage < 0 ? [] : app.state[app.selPage].filter((o) => app.sel.includes(o.id)); }

  const COARSE = window.matchMedia('(pointer: coarse)');
  /** 選択枠とハンドル。live を渡すとドラッグ中の仮の形で描く */
  function drawOverlay(p, live) {
    p.over.textContent = '';
    if (app.frames) {
      for (const o of app.state[p.index]) {
        const b = M.objBox(o);
        if (!b) continue;
        const d = boxDiv('pe-frame', toScreenBox(p, b), 1);
        d.style.setProperty('--c', KIND_COLORS[objKind(o)]);
        p.over.appendChild(d);
      }
    }
    if (p.index !== app.selPage) return;
    const objs = live || selected();
    if (!objs.length) return;
    if (objs.length > 1) objs.forEach((o) => { const b = M.objBox(o); if (b) p.over.appendChild(boxDiv('pe-sel-each', toScreenBox(p, b), 2)); });
    const b = objs.reduce((u, o) => M.unionBox(u, M.objBox(o)), null);
    if (!b) return;
    const r = toScreenBox(p, b);
    const box = boxDiv('pe-sel', r, 5);
    box.dataset.role = 'move';
    p.over.appendChild(box);
    const handle = (role, x, y, cls = '') => {
      const h = document.createElement('div');
      h.className = 'pe-handle ' + cls;
      h.dataset.role = role;
      h.style.left = x + 'px';
      h.style.top = y + 'px';
      p.over.appendChild(h);
    };
    const kind = objs.length === 1 ? M.lineKind(objs[0]) : null;
    if (kind === 'seg') {
      M.segEnds(objs[0]).forEach((pt, k) => { const q = M.apply(p.D, pt[0], pt[1]); handle('end' + k, q[0] * app.scale, q[1] * app.scale, 'is-end'); });
    } else if (kind === 'h' || kind === 'v') {
      const lo = M.apply(p.D, ...(kind === 'h' ? [b[0], (b[1] + b[3]) / 2] : [(b[0] + b[2]) / 2, b[1]]));
      const hi = M.apply(p.D, ...(kind === 'h' ? [b[2], (b[1] + b[3]) / 2] : [(b[0] + b[2]) / 2, b[3]]));
      const len = Math.hypot(hi[0] - lo[0], hi[1] - lo[1]) || 1;
      const out = [(hi[0] - lo[0]) / len * 5, (hi[1] - lo[1]) / len * 5];
      handle('lo', lo[0] * app.scale - out[0], lo[1] * app.scale - out[1], 'is-end');
      handle('hi', hi[0] * app.scale + out[0], hi[1] * app.scale + out[1], 'is-end');
    } else {
      // 指で触る画面では、小さい部品の中身がつまみで隠れないよう外側へ離す
      const g = COARSE.matches ? 12 : 5;
      [['nw', r.x - g, r.y - g], ['ne', r.x + r.w + g, r.y - g], ['sw', r.x - g, r.y + r.h + g], ['se', r.x + r.w + g, r.y + r.h + g]].forEach((h) => handle(...h));
    }
  }

  function refreshAll() {
    app.pages.forEach(refreshPage);
    const objs = selected();
    if (objs.length !== app.sel.length) app.sel = objs.map((o) => o.id);
    const has = objs.length > 0;
    el.ctx.hidden = !has;
    if (!has) el.palette.hidden = true;
    if (has) {
      const one = objs.length === 1 ? objs[0] : null;
      el.ctxCount.textContent = one ? { text: '文字', line: '線', mark: '記号・図形', image: '画像' }[objKind(one)] : `${objs.length} 個`;
      el.editText.hidden = !(one && one.leaves.some((l) => l.chars && l.editable));
      el.group.hidden = objs.length < 2;
      el.ungroup.hidden = !(one && one.leaves.length > 1);
      const strokes = objs.flatMap((o) => o.leaves).filter((l) => l.kind === 'path' && l.stroke && !l.fill);
      const canWidth = strokes.length > 0 && objs.every((o) => o.leaves.every((l) => l.kind === 'path' && l.stroke && !l.fill));
      el.widthWrap.hidden = !canWidth;
      if (canWidth && document.activeElement !== el.width) el.width.value = String(nearestWidth(strokes[0].st.lw * M.scaleOf(strokes[0].st.ctm)));
      el.colorBtn.hidden = objs.every((o) => o.leaves.every((l) => l.raster));
    }
    el.colorDot.style.background = app.color;
    el.undo.disabled = !app.undo.length;
    el.redo.disabled = !app.redo.length;
    el.save.disabled = !app.bytes;
  }
  const WIDTHS = [0.8, 1.2, 1.6, 2.4, 4, 10];
  const nearestWidth = (w) => WIDTHS.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a));

  /* ================= 状態の更新 ================= */
  function commit(pageIndex, objs, sel) {
    app.undo.push({ state: app.state, sel: app.sel, selPage: app.selPage });
    if (app.undo.length > 200) app.undo.shift();
    app.redo = [];
    app.state = app.state.map((s, k) => (k === pageIndex ? objs : s));
    if (sel) { app.sel = sel; app.selPage = pageIndex; }
    prepared = null;
    refreshAll();
  }
  function replaceObjs(pageIndex, list) {
    const map = new Map(list.map((o) => [o.id, o]));
    commit(pageIndex, app.state[pageIndex].map((o) => map.get(o.id) || o));
  }
  function travel(from, to) {
    const s = from.pop();
    if (!s) return;
    to.push({ state: app.state, sel: app.sel, selPage: app.selPage });
    Object.assign(app, { state: s.state, sel: s.sel, selPage: s.selPage });
    prepared = null;
    refreshAll();
  }
  const undo = () => travel(app.undo, app.redo);
  const redo = () => travel(app.redo, app.undo);
  function select(pageIndex, ids) {
    app.selPage = ids.length ? pageIndex : -1;
    app.sel = ids;
    el.palette.hidden = true;
    refreshAll();
  }
  const isDirty = () => !!app.bytes && app.state !== app.savedState;

  function deleteSelected() {
    if (!app.sel.length) return;
    const p = app.selPage;
    commit(p, app.state[p].filter((o) => !app.sel.includes(o.id)), []);
  }
  function duplicateSelected() {
    const objs = selected();
    if (!objs.length) return;
    const copies = objs.map((o) => M.cloneObj(o, 10, -10));
    commit(app.selPage, app.state[app.selPage].concat(copies), copies.map((o) => o.id));
  }
  function groupSelected() {
    const objs = selected();
    if (objs.length < 2) return;
    const g = M.makeObj(objs.flatMap((o) => o.leaves).sort((a, b) => a.order - b.order), { parts: objs.map((o) => o.leaves.map((l) => l.id)) });
    const last = objs[objs.length - 1];
    commit(app.selPage, app.state[app.selPage].flatMap((o) => (o === last ? [g] : objs.includes(o) ? [] : [o])), [g.id]);
  }
  /** 手でまとめたものは元の単位へ、自動でまとめたものは「重なりの塊」か1部品ずつへ戻す */
  function ungroupSelected() {
    const o = selected()[0];
    if (!o || o.leaves.length < 2) return;
    let sets = null;
    if (o.parts) {
      const at = new Map();
      o.parts.forEach((ids, k) => ids.forEach((id) => at.set(id, k)));
      const m = new Map();
      o.leaves.forEach((l) => { const k = at.has(l.id) ? at.get(l.id) : 'n' + l.id; if (!m.has(k)) m.set(k, []); m.get(k).push(l); });
      sets = [...m.values()];
    }
    if (!sets || sets.length < 2) {
      // 文字は行ごと、図形は1つずつ
      const texts = o.leaves.filter((l) => l.chars);
      const lines = textLines(o).map((ln) => ln.leaves.slice());
      const rest = o.leaves.filter((l) => !l.chars);
      const layered = M.groupLeaves(rest, app.infos[app.selPage].box);
      if (texts.length) {
        sets = lines.length > 1 ? lines : lines.length === 1 && rest.length ? lines : texts.map((l) => [l]);
        for (const r of layered) {
          const b = r.reduce((u, l) => M.unionBox(u, M.leafBox(l)), null);
          // 行に付いた下線やバッジは、その行に残す
          const host = lines.length > 1 ? sets.find((s) => { const t = s.reduce((u, l) => M.unionBox(u, M.leafBox(l)), null); const c = (b[1] + b[3]) / 2; return c > t[1] - 2 && c < t[3] + 2 && b[3] - b[1] < (t[3] - t[1]) * 1.8; }) : null;
          if (host) host.push(...r); else sets.push(r);
        }
      } else sets = layered.length > 1 ? layered : rest.map((l) => [l]);
    }
    const objs = sets.map((s) => M.makeObj(s.sort((a, b) => a.order - b.order)));
    commit(app.selPage, app.state[app.selPage].flatMap((x) => (x === o ? objs : [x])), objs.map((x) => x.id));
  }

  /* ================= 文字編集 ================= */
  function lineOrigin(l) { const f = M.mul(l.tm, M.fullCtm(l)); return M.apply(f, 0, 0); }
  function textLines(obj) {
    const items = obj.leaves.filter((l) => l.chars && l.chars.length).map((leaf) => {
      const f = M.mul(leaf.tm, M.fullCtm(leaf));
      const size = (leaf.kind === 'ntext' ? leaf.size : leaf.st.fs) * M.scaleOf(f);
      const o = M.apply(f, 0, 0), e = M.apply(f, leaf.adv, 0);
      return { leaf, x: o[0], x1: e[0], y: o[1], size };
    }).sort((a, b) => b.y - a.y || a.x - b.x);
    const lines = [];
    for (const it of items) {
      const ln = lines.find((n) => Math.abs(n.y - it.y) < 0.35 * Math.min(n.size, it.size));
      if (ln) ln.items.push(it); else lines.push({ y: it.y, size: it.size, items: [it] });
    }
    for (const ln of lines) {
      ln.items.sort((a, b) => a.x - b.x);
      ln.leaves = ln.items.map((i) => i.leaf);
      // 編集欄に出す文字。離れた英単語の間には仮の空白（join: true）を挟む
      ln.chars = [];
      ln.items.forEach((it, li) => {
        const next = ln.items[li + 1];
        it.leaf.chars.forEach((c) => [...c.u].forEach((u) => ln.chars.push({ u, li })));
        const last = ln.chars[ln.chars.length - 1];
        if (next && next.x - it.x1 > 0.18 * it.size && isLatin(last && last.u) && isLatin((next.leaf.chars[0] || {}).u)) ln.chars.push({ u: ' ', li, join: true });
      });
      ln.text = ln.chars.map((c) => c.u).join('');
      ln.x = ln.items[0].x;
    }
    return lines;
  }

  let fontkitPromise = null;
  function loadFontkit() {
    if (window.fontkit) return Promise.resolve();
    if (!fontkitPromise) {
      fontkitPromise = new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = FONTKIT_URL;
        s.integrity = FONTKIT_SRI;
        s.crossOrigin = 'anonymous';
        s.onload = res;
        s.onerror = () => { fontkitPromise = null; s.remove(); rej(new Error('文字用の部品を読み込めませんでした。通信状況を確認してください')); };
        document.head.appendChild(s);
      });
    }
    return fontkitPromise;
  }
  async function loadFont(key) {
    if (app.fonts.has(key)) return app.fonts.get(key);
    setLoading('文字用のフォントを読み込んでいます（初回のみ）…');
    try {
      const [res] = await Promise.all([fetch(FONT_FILES[key]), loadFontkit()]);
      if (!res.ok) throw new Error('フォントを読み込めませんでした');
      const bytes = new Uint8Array(await res.arrayBuffer());
      const f = { bytes, font: window.fontkit.create(bytes) };
      app.fonts.set(key, f);
      return f;
    } finally { setLoading(''); }
  }
  function fontGlyph(f, ch) {
    const g = f.font.glyphForCodePoint(ch.codePointAt(0));
    const s = 1 / f.font.unitsPerEm;
    const segs = g.path.commands.map((c) => [{ moveTo: 'M', lineTo: 'L', quadraticCurveTo: 'Q', bezierCurveTo: 'C', closePath: 'Z' }[c.command], ...c.args.map((a) => a * s)]);
    return { u: ch, w: g.advanceWidth * s, segs };
  }
  /** 追加フォントで組んだ文字の leaf */
  async function newTextLeaf({ text, key, size, tm, st, order, m, recolor }) {
    let f = await loadFont(key);
    let missing = [...text].filter((c) => !f.font.hasGlyphForCodePoint(c.codePointAt(0)));
    if (missing.length && key === 'hand') { key = 'regular'; f = await loadFont(key); missing = [...text].filter((c) => !f.font.hasGlyphForCodePoint(c.codePointAt(0))); }
    if (missing.length) throw new Error(`使えない文字があります: ${[...new Set(missing)].join(' ')}`);
    const leaf = { id: M.nextLeafId(), kind: 'ntext', text, font: key, size, tm, st: { ...st, Tr: 0 }, m: m || M.I, order, recolor, isNew: true };
    let x = 0, d = '';
    const chars = [], p = size < 4 ? 4 : 2;
    for (const ch of text) {
      const g = fontGlyph(f, ch);
      d += placeGlyph(g.segs, x, size, size, 0, p);
      chars.push({ u: ch, x0: x, x1: x += g.w * size });
    }
    finishText(leaf, d, chars, x, size);
    placeText(leaf);
    return leaf;
  }
  /** 元と同じ書式で text を組む。元の PDF のフォントに全文字があればそれを使う */
  async function styledLeaf(like, text) {
    if (like.kind === 'text') {
      const fm = app.fontMaps.get(String(like.st.font.raw));
      // 「fi」のような合字は 2〜3 文字で 1 グリフなので、長い並びから順に探す
      const units = [];
      const cs = [...text];
      for (let k = 0; fm && k < cs.length;) {
        let n = 3, g = null;
        if (cs[k] === ' ' && !fm.map.has(' ')) { units.push(-280); k++; continue; }
        for (; n > 0 && !g; n--) g = k + n <= cs.length ? fm.map.get(cs.slice(k, k + n).join('')) : null;
        units.push(g);
        k += g ? n + 1 : 1;
      }
      if (fm && fm.bytes && units.every(Boolean) && units.some((g) => g.code)) {
        const leaf = { ...like, id: M.nextLeafId(), show: { t: 'a', v: units.map((g) => (typeof g === 'number' ? { t: 'n', v: g } : { t: 's', raw: '<' + g.code + '>' })) }, after: null, trail: 0, isNew: true, annot: undefined };
        layoutText(leaf, units);
        return leaf;
      }
    }
    const name = like.kind === 'text' ? (app.fontMaps.get(String(like.st.font.raw)) || { name: '' }).name : '';
    const key = like.kind === 'ntext' ? like.font : /caveat|script|hand/i.test(name) ? 'hand' : /bold|black|heavy|-w[6-9]/i.test(name) ? 'bold' : 'regular';
    const leaf = await newTextLeaf({ text, key, size: like.kind === 'ntext' ? like.size : like.st.fs, tm: like.tm, st: like.st, order: like.order, m: like.m, recolor: like.recolor });
    return leaf;
  }

  /** 1行の編集。変わった部分に重なる leaf だけ組み直し、右側は幅の差だけずらす */
  async function editLine(obj, line, text) {
    const oldChars = line.chars;
    const next = [...text];
    let a = 0;
    while (a < oldChars.length && a < next.length && oldChars[a].u === next[a]) a++;
    let z = 0;
    while (z < oldChars.length - a && z < next.length - a && oldChars[oldChars.length - 1 - z].u === next[next.length - 1 - z]) z++;
    let i0 = a, i1 = oldChars.length - z;                       // 旧テキストの変更範囲 [i0, i1)
    if (i0 === i1) { if (i0 > 0) i0--; else i1++; }              // 挿入だけなら隣の文字の書式を使う
    const l0 = oldChars[i0].li;
    let l1 = oldChars[i1 - 1].li;
    if (oldChars.slice(i0, i1).some((c) => c.join && c.li === l1)) l1++;   // 仮の空白に触れたら次の語も組み直す
    const before = oldChars.findIndex((c) => c.li === l0);
    const after = oldChars.length - 1 - [...oldChars].reverse().findIndex((c) => c.li === l1 && !c.join);
    const middle = next.slice(before, next.length - (oldChars.length - 1 - after)).join('');
    const from = line.items[l0], to = line.items[l1];
    const drop = new Set(line.leaves.slice(l0, l1 + 1).map((l) => l.id));
    let fresh = null, delta = from.x - to.x1;
    if (middle) {
      fresh = await styledLeaf(from.leaf, middle);
      const f = M.mul(fresh.tm, M.fullCtm(fresh));
      delta = M.apply(f, fresh.adv, 0)[0] - to.x1;
    }
    const right = new Set(line.leaves.slice(l1 + 1).map((l) => l.id));
    const shift = (l) => ({ ...l, m: M.mul(l.m, [1, 0, 0, 1, delta, 0]) });
    const leaves = [];
    for (const l of obj.leaves) {
      if (drop.has(l.id)) { if (fresh && l === from.leaf) leaves.push(fresh); continue; }
      if (right.has(l.id)) { leaves.push(shift(l)); continue; }
      const b = !l.chars && M.leafBox(l);
      const inLine = b && b[1] < line.y + line.size && b[3] > line.y - 0.45 * line.size && b[3] - b[1] < line.size * 2;
      if (!inLine) { leaves.push(l); continue; }
      const touches = b[0] < to.x1 - 0.1 && b[2] > from.x + 0.1;
      if (b[0] >= to.x1 - 0.6 * line.size && !touches) leaves.push(shift(l));
      else if (touches && b[2] >= to.x1 - 0.6 * line.size) {
        if (!middle && b[0] >= from.x - 0.6 * line.size && l1 === l0) continue;   // 文字ごと消えた下線・バッジ
        if (l.raster) { leaves.push(l); continue; }
        leaves.push(M.stretchLine(M.makeObj([l]), 'h', b[0], Math.max(b[0] + 1, b[2] + delta)).leaves[0]);
      } else leaves.push(l);
    }
    return { ...obj, leaves, _box: undefined };
  }

  async function applyTextEdit(pageIndex, id, value) {
    let obj = app.state[pageIndex].find((o) => o.id === id);
    if (!obj) return;
    const start = obj, doc = app.bytes, base = app.state;
    const lines = textLines(obj);
    const next = value.replace(/\r/g, '').split('\n');
    while (next.length > lines.length && next[next.length - 1] === '') next.pop();
    for (let k = 0; k < lines.length; k++) {
      const t = next[k] || '';
      if (t === lines[k].text) continue;
      if (/\d/.test(lines[k].text + t)) app.numericEdit = true;
      obj = await editLine(obj, lines[k], t);
    }
    if (next.length > lines.length) {
      const last = lines[lines.length - 1];
      const lead = lines.length > 1 ? Math.max(last.size, lines[lines.length - 2].y - last.y) : last.size * 1.4;
      const extra = [];
      for (let k = lines.length; k < next.length; k++) {
        if (!next[k]) continue;
        const leaf = await styledLeaf(last.leaves[0], next[k]);
        const o = lineOrigin(leaf);
        leaf.m = M.mul(leaf.m, [1, 0, 0, 1, last.x - o[0], last.y - lead * (k - lines.length + 1) - o[1]]);
        extra.push(leaf);
      }
      obj = { ...obj, leaves: obj.leaves.concat(extra), _box: undefined };
    }
    if (obj === start) return;
    if (app.bytes !== doc || app.state !== base) throw new Error('途中で別の操作があったため、文字の変更を取りやめました');
    if (!obj.leaves.length) commit(pageIndex, app.state[pageIndex].filter((o) => o.id !== id), []);
    else replaceObjs(pageIndex, [obj]);
  }

  let textJob = null;
  function openTextEditor(job) {
    textJob = job;
    const isNew = job.type === 'new';
    el.textTitle.textContent = isNew ? '文字を追加' : '文字を編集';
    el.textOpts.hidden = !isNew;
    el.textNote.textContent = isNew ? '改行した位置で行が分かれます。大きさは追加後に四隅で変えられます。' : '1 行ずつ対応しています。直した部分だけが元の書式で置き換わり、自動の折り返しはしません。';
    el.textArea.value = isNew ? '' : textLines(job.obj).map((l) => l.text).join('\n');
    el.textArea.rows = clamp(el.textArea.value.split('\n').length + 1, 3, 9);
    el.textDlg.showModal();
    el.textArea.focus();
  }
  el.textForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const job = textJob;
    const value = el.textArea.value;
    el.textDlg.close();
    if (!job || job.doc !== app.bytes) return;
    try {
      if (job.type === 'edit') { await applyTextEdit(job.page, job.obj.id, value); return; }
      const rows = value.replace(/\r/g, '').split('\n');
      if (!value.trim()) return;
      const size = clamp(parseFloat(el.textSize.value) || 10, 4, 120);
      const p = app.pages[job.page];
      const leaves = [];
      const up = pageUp(p);
      for (let k = 0; k < rows.length; k++) {
        if (!rows[k]) continue;
        const at = M.apply(p.Di, job.x, job.y + size * (0.86 + 1.4 * k));
        leaves.push(await newTextLeaf({ text: rows[k], key: el.textBold.checked ? 'bold' : 'regular', size, tm: [...up, ...at], st: M.plainState(app.color, 0), order: 1e9 + M.nextLeafId() }));
      }
      if (job.doc !== app.bytes) return;
      const o = M.makeObj(leaves);
      commit(job.page, app.state[job.page].concat(o), [o.id]);
      setTool('select');
    } catch (err) {
      toast(err.message || '文字を組めませんでした', 'error', 6000);
    }
  });
  /** 回転ページでも画面で水平になる文字の向き */
  function pageUp(p) {
    const s = M.scaleOf(p.Di) || 1;
    const [a, b, c, d] = p.Di;
    return [a / s, b / s, -c / s, -d / s];
  }
  function editSelectedText() {
    const o = selected()[0];
    if (o && o.leaves.some((l) => l.chars && l.editable)) openTextEditor({ type: 'edit', page: app.selPage, obj: o, doc: app.bytes });
  }

  /* ================= 操作 ================= */
  function setTool(tool) {
    app.tool = tool;
    if (tool !== 'select') { app.multi = false; select(-1, []); }
    syncTools();
  }
  function syncTools() {
    el.tools.querySelectorAll('[data-tool]').forEach((b) => {
      const on = b.dataset.tool === 'multi' ? app.tool === 'select' && app.multi : b.dataset.tool === app.tool && !(app.tool === 'select' && app.multi);
      b.setAttribute('aria-pressed', String(on));
    });
    el.view.dataset.mode = app.tool === 'select' ? (app.multi ? 'multi' : 'select') : app.tool === 'text' ? 'text' : 'draw';
  }
  el.tools.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tool]');
    if (!b) return;
    if (b.dataset.tool === 'multi') { app.tool = 'select'; app.multi = !app.multi; syncTools(); if (app.multi) toast('タップで足し引き、なぞって囲んで選べます'); } else { if (b.dataset.tool === 'select') app.multi = false; setTool(b.dataset.tool); }
  });

  function pointOn(p, e) {
    const r = p.div.getBoundingClientRect();
    return [(e.clientX - r.left) / app.scale, (e.clientY - r.top) / app.scale];
  }
  function pick(p, pt, slopPx) {
    const slop = slopPx / app.scale;
    const hits = [];
    for (const o of app.state[p.index]) {
      const b = M.objBox(o);
      if (!b) continue;
      const t = M.transformBox(b, p.D);
      const dx = Math.max(t[0] - pt[0], 0, pt[0] - t[2]), dy = Math.max(t[1] - pt[1], 0, pt[1] - t[3]);
      const dist = Math.hypot(dx, dy);
      if (dist <= slop) hits.push({ o, dist, a: M.area(t) });
    }
    return hits.sort((x, y) => (x.dist > 0) - (y.dist > 0) || (x.dist && y.dist ? x.dist - y.dist : x.a - y.a)).map((h) => h.o);
  }

  let drag = null;
  let lastTap = { t: 0, x: 0, y: 0, id: null };
  const pointers = new Set();

  el.stack.addEventListener('pointerdown', (e) => {
    pointers.add(e.pointerId);
    if (drag || pinch || pointers.size > 1 || (e.pointerType === 'mouse' && e.button !== 0)) { if (pointers.size > 1) cancelDrag(); return; }
    const div = e.target.closest('.pe-page');
    if (!div) { if (app.tool === 'select') select(-1, []); return; }
    const p = app.pages[+div.dataset.page];
    const pt = pointOn(p, e);
    const touch = e.pointerType !== 'mouse';
    const role = e.target.dataset.role;
    drag = { id: e.pointerId, p, start: pt, last: pt, sx: e.clientX, sy: e.clientY, touch, role, moved: false, add: e.shiftKey || e.ctrlKey || e.metaKey };
    if (app.tool === 'select') {
      if (role && !(role === 'move' && drag.add)) { drag.mode = role === 'move' ? 'move' : 'handle'; drag.objs = selected(); } else if (app.multi || (!touch && !role)) {
        drag.mode = 'marquee';
        if (!touch && !drag.add && !app.multi) {
          const hit = pick(p, pt, 3)[0];
          if (hit) { select(p.index, [hit.id]); drag.mode = 'move'; drag.objs = [hit]; drag.freshSelect = true; }
        }
      } else drag.mode = 'tap';
    } else if (app.tool === 'text') drag.mode = 'tap';
    else { drag.mode = 'draw'; drag.pts = [pt]; }
    if (drag.mode !== 'tap') {
      try { p.div.setPointerCapture(e.pointerId); } catch (_) { /* すでに離れている */ }
      if (!touch || role) e.preventDefault();
    }
  });

  let raf = 0, lastMove = null;
  el.stack.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.mode === 'draw') {
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      (evs.length ? evs : [e]).forEach((ev) => drag.pts.push(pointOn(drag.p, ev)));
    }
    lastMove = { x: e.clientX, y: e.clientY, shift: e.shiftKey };
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < (drag.touch ? 6 : 3)) return;
    drag.moved = true;
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (drag) updateDrag(); });
  });

  function draftObj() {
    const { p, pts } = drag;
    const conv = (q) => M.apply(p.Di, q[0], q[1]);
    const free = app.tool === 'pen' || app.tool === 'marker';
    const a = pts[0];
    let b = pts[pts.length - 1];
    if (!free && lastMove && lastMove.shift) {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      if (app.tool === 'line' || app.tool === 'arrow') b = Math.abs(dx) > Math.abs(dy) ? [b[0], a[1]] : [a[0], b[1]];
      else { const s = Math.max(Math.abs(dx), Math.abs(dy)); b = [a[0] + s * Math.sign(dx), a[1] + s * Math.sign(dy)]; }
    }
    let list = [a, b];
    if (free) {
      list = [a];
      for (const q of pts) { const l = list[list.length - 1]; if (Math.hypot(q[0] - l[0], q[1] - l[1]) > 1.6 / app.scale) list.push(q); }
    }
    const lw = app.tool === 'marker' ? Math.max(9, app.lw * 5) : app.lw;
    return M.makeObj([M.shapeLeaf({ type: app.tool, pts: list.map(conv), css: app.tool === 'marker' && app.color === COLORS[0] ? '#facc15' : app.color, lw })]);
  }

  function liveObjs() {
    const { p, start, last, objs, role } = drag;
    const a = M.apply(p.Di, ...start), b = M.apply(p.Di, ...last);
    const dx = b[0] - a[0], dy = b[1] - a[1];
    if (drag.mode === 'move') {
      const box = objs.reduce((u, o) => M.unionBox(u, M.objBox(o)), null);
      const pb = app.infos[p.index].box;
      // ページの外へ出し切って見失わないよう、少なくとも一部は残す
      const cx = clamp(dx, pb[0] - box[2] + 4, pb[2] - box[0] - 4), cy = clamp(dy, pb[1] - box[3] + 4, pb[3] - box[1] - 4);
      return objs.map((o) => M.moveShape(o, cx, cy));
    }
    if (role === 'end0' || role === 'end1') {
      const ends = M.segEnds(objs[0]).map((q) => q.slice());
      const k = +role[3];
      ends[k] = [ends[k][0] + dx, ends[k][1] + dy];
      const o = ends[1 - k];
      const ang = Math.atan2(ends[k][1] - o[1], ends[k][0] - o[0]);
      // 水平・垂直に近いときは吸着させる
      const snap = Math.round(ang / (Math.PI / 2)) * (Math.PI / 2);
      if (Math.abs(ang - snap) < 0.035 || lastMove.shift) {
        if (Math.abs(Math.cos(snap)) > 0.5) ends[k][1] = o[1]; else ends[k][0] = o[0];
      }
      return [M.setSegEnds(objs[0], ends)];
    }
    if (role === 'lo' || role === 'hi') {
      const axis = M.lineKind(objs[0]);
      const box = M.objBox(objs[0]), i = axis === 'h' ? 0 : 1, d = axis === 'h' ? dx : dy;
      const lo = role === 'lo' ? Math.min(box[i] + d, box[i + 2] - 6) : box[i];
      const hi = role === 'hi' ? Math.max(box[i + 2] + d, box[i] + 6) : box[i + 2];
      return [M.stretchLine(objs[0], axis, lo, hi)];
    }
    // 四隅: 対角を固定した拡大縮小
    const box = objs.reduce((u, o) => M.unionBox(u, M.objBox(o)), null);
    const s = M.transformBox(box, p.D);
    const left = role.includes('w'), top = role.includes('n');
    const ax = left ? s[2] : s[0], ay = top ? s[3] : s[1];
    const w = Math.max(1, s[2] - s[0]), h = Math.max(1, s[3] - s[1]);
    const mx = last[0] - start[0], my = last[1] - start[1];
    let kx = (w + (left ? -mx : mx)) / w, ky = (h + (top ? -my : my)) / h;
    const one = objs.length === 1 && objs[0].leaves.length === 1 ? objs[0].leaves[0].shape : null;
    if (one && ['rect', 'ellipse', 'cross'].includes(one.type) && !lastMove.shift) {
      kx = Math.max(kx, 4 / w); ky = Math.max(ky, 4 / h);
      const pts = one.pts.map((q) => { const t = M.apply(p.D, ...q); return M.apply(p.Di, ax + (t[0] - ax) * kx, ay + (t[1] - ay) * ky); });
      return [{ ...objs[0], _box: undefined, leaves: [M.shapeLeaf({ ...one, pts }, objs[0].leaves[0])] }];
    }
    const k = clamp((kx * w * w + ky * h * h) / (w * w + h * h), Math.max(0.05, 5 / Math.max(w, h)), 20);
    const m = M.mul(M.mul(p.D, [k, 0, 0, k, ax - ax * k, ay - ay * k]), p.Di);
    return objs.map((o) => M.transformObj(o, m));
  }

  function updateDrag() {
    const { p } = drag;
    drag.last = pointOn(p, { clientX: lastMove.x, clientY: lastMove.y });
    if (drag.mode === 'move' || drag.mode === 'handle') {
      if (drag.mode === 'move' && !drag.objs.length) return;
      drag.live = liveObjs();
      for (const o of drag.live) {
        const rec = p.nodes.get(o.id);
        if (!rec) continue;
        const node = objNode(o);
        rec.node.replaceWith(node);
        rec.node = node;
        rec.obj = o;
      }
      p.shown = null;
      drawOverlay(p, drag.live);
    } else if (drag.mode === 'marquee') {
      if (!drag.box) { drag.box = document.createElement('div'); drag.box.className = 'pe-marquee'; p.div.appendChild(drag.box); }
      const s = app.scale, [a, b] = [drag.start, drag.last];
      drag.box.style.cssText = `left:${Math.min(a[0], b[0]) * s}px;top:${Math.min(a[1], b[1]) * s}px;width:${Math.abs(a[0] - b[0]) * s}px;height:${Math.abs(a[1] - b[1]) * s}px`;
    } else if (drag.mode === 'draw') {
      if (drag.node) drag.node.remove();
      drag.node = objNode(draftObj());
      p.layer.appendChild(drag.node);
    }
  }

  function endDragVisuals(d) {
    if (d.box) d.box.remove();
    if (d.node) d.node.remove();
  }
  function cancelDrag() {
    if (!drag) return;
    const d = drag;
    drag = null;
    endDragVisuals(d);
    d.p.shown = null;
    refreshAll();
  }

  function finishPointer(e, cancelled) {
    pointers.delete(e.pointerId);
    if (!drag || e.pointerId !== drag.id) return;
    if (cancelled) { cancelDrag(); return; }
    lastMove = { x: e.clientX, y: e.clientY, shift: e.shiftKey };
    if (drag.moved) updateDrag();
    const d = drag;
    if (d.mode === 'draw') {
      const [a, b] = [d.pts[0], d.pts[d.pts.length - 1]];
      const free = app.tool === 'pen' || app.tool === 'marker';
      const ok = free ? d.pts.length > 0 : Math.hypot(a[0] - b[0], a[1] - b[1]) * app.scale > 5;
      const o = ok ? draftObj() : null;
      drag = null;
      endDragVisuals(d);
      if (o) {
        commit(d.p.index, app.state[d.p.index].concat(o), free ? null : [o.id]);
        if (!free) { const ids = [o.id]; setTool('select'); select(d.p.index, ids); }
      }
      return;
    }
    drag = null;
    endDragVisuals(d);
    if (d.moved) {
      if ((d.mode === 'move' || d.mode === 'handle') && d.live) {
        d.p.shown = null;
        replaceObjs(d.p.index, d.live);
      } else if (d.mode === 'marquee') {
        const r = [Math.min(d.start[0], d.last[0]), Math.min(d.start[1], d.last[1]), Math.max(d.start[0], d.last[0]), Math.max(d.start[1], d.last[1])];
        const ids = app.state[d.p.index].filter((o) => {
          const b = M.objBox(o);
          if (!b) return false;
          const t = M.transformBox(b, d.p.D), cx = (t[0] + t[2]) / 2, cy = (t[1] + t[3]) / 2;
          return cx >= r[0] && cx <= r[2] && cy >= r[1] && cy <= r[3];
        }).map((o) => o.id);
        const base = (d.add || app.multi) && app.selPage === d.p.index ? app.sel : [];
        select(d.p.index, [...new Set(base.concat(ids))]);
      }
      return;
    }
    tap(d, e);
  }
  el.stack.addEventListener('pointerup', (e) => finishPointer(e, false));
  el.stack.addEventListener('pointercancel', (e) => finishPointer(e, true));
  window.addEventListener('pointerup', (e) => pointers.delete(e.pointerId));
  window.addEventListener('pointercancel', (e) => pointers.delete(e.pointerId));

  function tap(d, e) {
    const p = d.p;
    if (app.tool === 'text') { openTextEditor({ type: 'new', page: p.index, x: d.start[0], y: d.start[1], doc: app.bytes }); return; }
    const hits = pick(p, d.start, d.touch ? 10 : 3);
    const now = Date.now();
    const again = now - lastTap.t < 380 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 24;
    if (again && !d.add && !app.multi) {
      // 2回目のタップ: 1回目で選んでいた文字を編集する
      const target = hits.find((o) => o.id === lastTap.id && o.leaves.some((l) => l.chars && l.editable));
      lastTap.t = 0;
      if (target) { select(p.index, [target.id]); editSelectedText(); return; }
    }
    if (d.add || app.multi) {
      const hit = hits[0];
      if (!hit) return;
      const base = app.selPage === p.index ? app.sel : [];
      select(p.index, base.includes(hit.id) ? base.filter((x) => x !== hit.id) : base.concat(hit.id));
      return;
    }
    let hit = hits[0];
    if (!d.freshSelect && app.selPage === p.index && app.sel.length === 1) {
      const at = hits.findIndex((o) => o.id === app.sel[0]);
      if (at >= 0) hit = hits[(at + 1) % hits.length];          // 同じ場所を続けて押すと、下に重なる部品へ順に移る
    }
    const was = app.selPage === p.index && app.sel.length === 1 && hits.some((o) => o.id === app.sel[0]) ? app.sel[0] : hit && hit.id;
    lastTap = { t: now, x: e.clientX, y: e.clientY, id: was };
    select(p.index, hit ? [hit.id] : []);
  }

  /* ---------- 拡大縮小 ---------- */
  app.scale = 1;
  function fitScale() {
    const pad = el.view.clientWidth < 700 ? 16 : 64;
    const w = Math.max(...app.pages.map((p) => p.w), 1);
    return Math.min((el.view.clientWidth - pad) / w, 1.6);
  }
  function applyZoom() {
    app.scale = Math.max(0.1, fitScale() * app.zoom);
    app.pages.forEach((p) => {
      p.div.style.width = p.w * app.scale + 'px';
      p.div.style.height = p.h * app.scale + 'px';
    });
    el.zoomFit.textContent = Math.round(app.zoom * 100) + '%';
  }
  let bgTimer = 0;
  function zoomTo(z, cx, cy) {
    if (!app.pages.length) return;
    const r = el.view.getBoundingClientRect();
    cx = cx === undefined ? r.left + r.width / 2 : cx;
    cy = cy === undefined ? r.top + r.height / 2 : cy;
    // 注目点に最も近いページの相対位置を保つ
    let p = app.pages[0], best = Infinity;
    for (const q of app.pages) { const b = q.div.getBoundingClientRect(); const d = cy < b.top ? b.top - cy : cy > b.bottom ? cy - b.bottom : 0; if (d < best) { best = d; p = q; } }
    const b = p.div.getBoundingClientRect();
    const fx = (cx - b.left) / b.width, fy = (cy - b.top) / b.height;
    app.zoom = clamp(z, 0.4, 8);
    applyZoom();
    const n = p.div.getBoundingClientRect();
    el.view.scrollLeft += n.left + fx * n.width - cx;
    el.view.scrollTop += n.top + fy * n.height - cy;
    app.pages.forEach((q) => { if (q.visible) drawOverlay(q); });
    clearTimeout(bgTimer);
    bgTimer = setTimeout(() => app.pages.forEach((q) => { if (q.visible) renderBackground(q); }), 250);
  }
  function fitZoom() { app.zoom = 1; applyZoom(); el.view.scrollLeft = 0; el.view.scrollTop = 0; }
  el.zoomIn.addEventListener('click', () => zoomTo(app.zoom * 1.25));
  el.zoomOut.addEventListener('click', () => zoomTo(app.zoom / 1.25));
  el.zoomFit.addEventListener('click', () => zoomTo(1));
  el.view.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomTo(app.zoom * Math.exp(-clamp(dy, -80, 80) * 0.006), e.clientX, e.clientY);
  }, { passive: false });

  let pinch = null;
  const mid = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2, d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) });
  el.view.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2 || !app.pages.length) return;
    e.preventDefault();
    cancelDrag();
    const m = mid(e.touches), r = el.stack.getBoundingClientRect();
    pinch = { d: m.d, x: m.x, y: m.y, zoom: app.zoom, ox: m.x - r.left, oy: m.y - r.top, k: 1, cx: m.x, cy: m.y };
    el.stack.style.transformOrigin = `${pinch.ox}px ${pinch.oy}px`;
  }, { passive: false });
  el.view.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length < 2) return;
    e.preventDefault();
    const m = mid(e.touches);
    pinch.k = clamp(pinch.zoom * m.d / pinch.d, 0.4, 8) / pinch.zoom;
    pinch.cx = m.x;
    pinch.cy = m.y;
    el.stack.style.transform = `translate(${m.x - pinch.x}px, ${m.y - pinch.y}px) scale(${pinch.k})`;
  }, { passive: false });
  const endPinch = (e) => {
    if (!pinch || e.touches.length > 1) return;
    const q = pinch;
    pinch = null;
    el.stack.style.transform = '';
    zoomTo(q.zoom * q.k, q.x, q.y);
    el.view.scrollLeft -= q.cx - q.x;
    el.view.scrollTop -= q.cy - q.y;
  };
  el.view.addEventListener('touchend', endPinch);
  el.view.addEventListener('touchcancel', endPinch);
  ['gesturestart', 'gesturechange'].forEach((t) => el.view.addEventListener(t, (e) => e.preventDefault()));

  let lastW = 0;
  new ResizeObserver(() => {
    const w = el.view.clientWidth;
    if (!app.pages.length || w === lastW || !w) return;
    lastW = w;
    requestAnimationFrame(() => zoomTo(app.zoom));
  }).observe(el.view);

  /* ---------- ボタン ---------- */
  el.undo.addEventListener('click', undo);
  el.redo.addEventListener('click', redo);
  el.del.addEventListener('click', deleteSelected);
  el.dup.addEventListener('click', duplicateSelected);
  el.group.addEventListener('click', groupSelected);
  el.ungroup.addEventListener('click', ungroupSelected);
  el.editText.addEventListener('click', editSelectedText);
  el.width.addEventListener('change', () => {
    app.lw = parseFloat(el.width.value);
    savePrefs();
    replaceObjs(app.selPage, selected().map((o) => M.setWidthObj(o, app.lw)));
  });
  COLORS.forEach((c) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pe-swatch';
    b.style.background = c;
    b.dataset.color = c;
    b.setAttribute('aria-label', { '#d32f2f': '赤', '#1d4ed8': '青', '#18181b': '黒', '#15803d': '緑', '#ea580c': 'オレンジ', '#facc15': '黄' }[c]);
    el.palette.appendChild(b);
  });
  function togglePalette(anchor) {
    el.palette.hidden = !el.palette.hidden && el.palette.dataset.from === anchor;
    el.palette.dataset.from = anchor;
  }
  el.colorBtn.addEventListener('click', () => togglePalette('ctx'));
  el.palette.addEventListener('click', (e) => {
    const c = e.target.dataset.color;
    if (!c) return;
    app.color = c;
    savePrefs();
    el.palette.hidden = true;
    const objs = selected();
    if (objs.length) replaceObjs(app.selPage, objs.map((o) => M.recolorObj(o, c)));
    else refreshAll();
  });
  $('pe-pen-color').addEventListener('click', () => togglePalette('tool'));

  el.frames.checked = app.frames;
  el.frames.addEventListener('change', () => { app.frames = el.frames.checked; savePrefs(); app.pages.forEach((p) => { if (p.visible) drawOverlay(p); }); });
  el.body.addEventListener('change', async () => {
    if (!app.bytes) return;
    // 今の編集を反映した内容から読み直す（元の読み込み内容に戻すと、保存済みの編集が失われる）
    const unsaved = isDirty(), want = el.body.checked, { name, handle, stamp, numericEdit } = app;
    const lost = M.lostComments(app.infos, app.state, app.initial);
    if (app.state !== app.initial && !window.confirm(`ここまでの編集を反映して読み直します。切り替えたあとは、これより前には戻せません。${lost ? `\n編集した注釈 ${lost} 件のコメント本文も失われます。` : ''}\n続けますか？`)) {
      el.body.checked = app.editBody;
      return;
    }
    const lostBefore = app.lostBefore + lost;
    try {
      setLoading('編集を反映しています…');
      const bytes = await prepare();
      app.editBody = want;
      await openPdf(bytes, name, handle, { keepBodyFlag: true, unsaved, stamp, numericEdit, lostBefore });
    } catch (e) {
      setLoading('');
      el.body.checked = app.editBody;
      toast('切り替えられませんでした', 'error');
    }
  });

  /* ---------- ファイルを開く ---------- */
  const okToDiscard = () => !isDirty() || window.confirm('保存していない編集があります。破棄して別の PDF を開きますか？');
  async function openFile(file, handle) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { toast('PDF ファイルを選んでください', 'warn'); return; }
    await openPdf(new Uint8Array(await file.arrayBuffer()), file.name, handle, { stamp: { t: file.lastModified, n: file.size } });
  }
  async function chooseFile() {
    if (!okToDiscard()) return;
    if (window.showOpenFilePicker && !coarse()) {
      try {
        const [h] = await window.showOpenFilePicker({ types: [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }] });
        await openFile(await h.getFile(), h);
      } catch (e) { if (e.name !== 'AbortError') el.file.click(); }
      return;
    }
    el.file.click();
  }
  el.openBtn.addEventListener('click', chooseFile);
  el.emptyOpen.addEventListener('click', chooseFile);
  el.file.addEventListener('change', async () => { const f = el.file.files[0]; el.file.value = ''; await openFile(f, null); });
  el.sample.addEventListener('click', async () => {
    try {
      setLoading('見本を読み込んでいます…');
      const r = await fetch('sample.pdf');
      if (!r.ok) throw new Error();
      await openPdf(new Uint8Array(await r.arrayBuffer()), '80点_見本_添削済.pdf', null);
    } catch (_) { setLoading(''); toast('見本を読み込めませんでした', 'error'); }
  });
  window.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  window.addEventListener('drop', async (e) => {
    if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    const item = e.dataTransfer.items && e.dataTransfer.items[0];
    const file = e.dataTransfer.files[0];
    const hp = item && item.getAsFileSystemHandle ? item.getAsFileSystemHandle().catch(() => null) : Promise.resolve(null);
    if (!el.loading.hidden || !okToDiscard()) return;
    const h = await hp;
    await openFile(file, h && h.kind === 'file' ? h : null);
  });

  /* ================= 保存 ================= */
  let prepared = null;
  function prepare() {
    if (prepared && prepared.state === app.state) return prepared.promise;
    const state = app.state;
    const promise = (async () => {
      if (state === app.initial) return app.bytes;
      const keys = new Set();
      state.forEach((objs) => objs.forEach((o) => o.leaves.forEach((l) => { if (l.kind === 'ntext') keys.add(l.font); })));
      const fonts = {};
      for (const k of keys) fonts[k] = (await loadFont(k)).bytes;
      const { bytes } = await M.savePdf({ bytes: app.bytes, pages: app.infos, state, initial: app.initial, fonts, fontkit: window.fontkit });
      // 書き出した PDF が開けて、ページ数が変わっていないことを確かめてから渡す
      const check = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
      const n = check.numPages;
      await check.destroy();
      if (n !== app.infos.length) throw new Error('書き出した PDF のページ数が一致しません');
      return bytes;
    })();
    promise.catch(() => { prepared = null; });
    prepared = { state, promise };
    return promise;
  }

  const cleanName = (s) => s.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim();
  function outName() {
    const mode = el.saveForm.elements.mode.value;
    if (mode === 'over') return app.name;
    if (mode === 'prefix') return cleanName(el.prefixText.value) + app.name;
    const n = cleanName(el.nameText.value);
    return n ? (/\.pdf$/i.test(n) ? n : n + '.pdf') : '';
  }
  function syncSave() {
    const mode = el.saveForm.elements.mode.value;
    el.prefixText.disabled = mode !== 'prefix';
    el.nameText.disabled = mode !== 'name';
    const n = outName();
    el.savePreview.textContent = n || '名前を入力してください';
    const same = mode !== 'over' && n === app.name;
    el.saveGo.disabled = el.saveShare.disabled = !n;
    el.saveGo.textContent = mode === 'over' ? '上書きする' : '保存';
    const warns = [];
    if (same) warns.push('元のファイルと同じ名前です。');
    if (app.numericEdit && /^\d+点/.test(app.name)) warns.push('数字を編集しています。点数を直した場合は、ファイル名の点数と登録済みの点数も合わせてください。');
    const lost = app.lostBefore + M.lostComments(app.infos, app.state, app.initial);
    if (lost) warns.push(`コメント付きの注釈 ${lost} 個は、形や色を変えたため普通の描画として保存します。コメント本文は残りません。`);
    el.saveWarn.textContent = warns.join(' ');
    el.saveWarn.hidden = !warns.length;
  }
  function openSave() {
    if (!app.bytes) return;
    const can = !!app.handle;
    el.saveOver.disabled = !can;
    el.saveOverRow.classList.toggle('is-disabled', !can);
    el.saveOverNote.textContent = can ? '開いた元のファイルを書き換えます' : 'PC の Chrome / Edge で「開く」から選んだときだけ使えます';
    if (el.saveOver.checked && !can) el.savePrefix.checked = true;
    el.nameText.value = app.name.replace(/\.pdf$/i, '') + '_修正';
    el.saveShare.hidden = !(navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array(1)], 'a.pdf', { type: 'application/pdf' })] }));
    syncSave();
    el.saveDlg.showModal();
    prepare().catch(() => {});       // 押した直後に渡せるよう、開いた時点で作り始める
  }
  el.save.addEventListener('click', openSave);
  el.saveForm.addEventListener('input', () => { savePrefs(); syncSave(); });

  async function doSave(share) {
    const mode = el.saveForm.elements.mode.value;
    const name = outName();
    if (!name) return;
    const state = app.state;
    el.saveGo.disabled = el.saveShare.disabled = true;
    try {
      let target = null;
      if (!share && mode === 'over') {
        target = app.handle;
        const now = await target.getFile();
        if (app.stamp && (now.lastModified !== app.stamp.t || now.size !== app.stamp.n) &&
          !window.confirm('開いたあとに、元のファイルが別の場所で更新されています。上書きすると、その更新は失われます。続けますか？')) return;
        if (await target.requestPermission({ mode: 'readwrite' }) !== 'granted') throw new Error('書き込みが許可されませんでした');
      } else if (!share && window.showSaveFilePicker && !coarse()) {
        target = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }] });
      }
      const bytes = await prepare();
      if (share) await navigator.share({ files: [new File([bytes], name, { type: 'application/pdf' })] });
      else if (target) {
        const w = await target.createWritable();
        try { await w.write(bytes); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      }
      if (mode === 'over' && !share) { const f = await target.getFile(); app.stamp = { t: f.lastModified, n: f.size }; }
      app.savedState = state;
      el.saveDlg.close();
      toast(`${share ? '共有しました' : mode === 'over' ? '上書きしました' : '保存しました'}（${(bytes.length / 1048576).toFixed(2)} MB）`, 'success', 4000);
    } catch (e) {
      if (e.name === 'AbortError') return;
      console.warn('保存に失敗', e);
      toast(e.name === 'NotAllowedError' ? '準備ができました。もう一度押してください' : e.message && /[ぁ-ん]/.test(e.message) ? e.message : '保存できませんでした', 'error', 6000);
    } finally { syncSave(); }
  }
  el.saveForm.addEventListener('submit', (e) => { e.preventDefault(); doSave(false); });
  el.saveShare.addEventListener('click', () => doSave(true));
  document.querySelectorAll('[data-pe-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  window.addEventListener('beforeunload', (e) => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- キーボード ---------- */
  document.addEventListener('keydown', (e) => {
    if (!app.bytes || !el.loading.hidden || document.querySelector('dialog[open], .t3-modal-backdrop.open') || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase(), cmd = e.ctrlKey || e.metaKey;
    const run = (fn) => { e.preventDefault(); fn(); };
    if (cmd && k === 'z') run(e.shiftKey ? redo : undo);
    else if (cmd && k === 'y') run(redo);
    else if (cmd && k === 's') run(openSave);
    else if (cmd && k === 'd') run(duplicateSelected);
    else if (cmd && k === 'g') run(e.shiftKey ? ungroupSelected : groupSelected);
    else if (cmd) { /* ブラウザの操作に任せる */ } else if (k === 'escape') run(() => { if (drag) cancelDrag(); else if (app.tool !== 'select') setTool('select'); else select(-1, []); });
    else if ((k === 'delete' || k === 'backspace') && app.sel.length) run(deleteSelected);
    else if (k === 'enter' && app.sel.length === 1 && !/^(BUTTON|A)$/.test(e.target.tagName)) run(editSelectedText);
    else if (k.startsWith('arrow') && app.sel.length) {
      const s = e.shiftKey ? 10 : 1, p = app.pages[app.selPage];
      const v = { arrowleft: [-s, 0], arrowright: [s, 0], arrowup: [0, -s], arrowdown: [0, s] }[k];
      if (!v) return;
      const o = M.apply(p.Di, 0, 0), t = M.apply(p.Di, ...v);
      run(() => replaceObjs(app.selPage, selected().map((x) => M.moveShape(x, t[0] - o[0], t[1] - o[1]))));
    }
  });

  try { el.prefixText.value = (JSON.parse(localStorage.getItem(PREFS_KEY)) || {}).prefix ?? '修正_'; } catch (_) { el.prefixText.value = '修正_'; }
  syncTools();
  refreshAll();
  window.PdfEditor = { app, openPdf, prepare };
})();
