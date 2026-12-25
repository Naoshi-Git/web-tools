/* PDF 注釈エディター 画面・操作 v3.4.1 */
(() => {
  'use strict';

  const M = window.PdfEditModel;
  const T = window.PdfText;
  const Paint = window.PdfPaint;
  const Vp = window.WebToolsViewport;
  const PDFJS_CDN_BASE = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174';
  // cdnjs には標準フォントと CMap が置かれていないため、同じ版を npm の配布物から取る
  const PDFJS_DATA_BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174';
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
    colorBtn: $('pe-color'), colorDot: $('pe-color-dot'), palette: $('pe-palette'), targets: $('pe-paint-target'), noColor: $('pe-no-color'), plate: $('pe-plate'), alpha: $('pe-alpha'), fmtCopy: $('pe-fmt-copy'), fmtPaste: $('pe-fmt-paste'), width: $('pe-width'), widthWrap: $('pe-width-wrap'),
    dash: $('pe-dash'), dashWrap: $('pe-dash-wrap'), penOpts: $('pe-pen-opts'), penWidth: $('pe-pen-width'), penDash: $('pe-pen-dash'), custom: $('pe-custom-color'),
    zoomBar: $('pe-zoom'), zoomIn: $('pe-zoom-in'), zoomOut: $('pe-zoom-out'), zoomVal: $('pe-zoom-val'), fitWidth: $('pe-fit-width'), fitPage: $('pe-fit-page'), cols: $('pe-cols'),
    frames: $('pe-frames'), lockBody: $('pe-lock-body'), showHelp: $('pe-show-help'), loading: $('pe-loading'), loadingText: $('pe-loading-text'),
    saveDlg: $('pe-save-dialog'), saveForm: $('pe-save-form'), saveOver: $('pe-save-over'), saveOverRow: $('pe-save-over-row'), saveOverNote: $('pe-save-over-note'),
    savePrefix: $('pe-save-prefix'), prefixText: $('pe-prefix-text'), nameText: $('pe-name-text'),
    savePreview: $('pe-save-preview'), saveWarn: $('pe-save-warn'), saveGo: $('pe-save-go'), saveShare: $('pe-save-share')
  };

  const toast = (msg, type = 'info', ms) => window.KonLabT3 && window.KonLabT3.showToast(msg, type, ms);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const coarse = () => window.matchMedia('(pointer: coarse)').matches;

  /* 文書ごとに持つもの。app.state などは、いま開いている文書の値を指す */
  let docSeq = 0;
  const blankDoc = () => ({
    id: ++docSeq, bytes: null, name: '', srcName: '', handle: null, stamp: null, loaded: false, viewPdf: null, work: null, infos: [], pages: [], ready: [],
    state: [], initial: [], undo: [], redo: [], savedState: null, sel: [], selPage: -1, fontMaps: new Map(), numericEdit: false, prepared: null,
    hidden: new Set(), locked: new Set(), zoom: 1, scroll: null, used: 0, closed: false, failed: 0,
    edits: null, sections: null, marks: null, thumbs: [], resolving: new Map()
  });
  const app = {
    docs: [], doc: blankDoc(), tool: 'select', multi: false, frames: false, lockBody: false, showHelp: true, cols: 1, fit: 'auto',
    color: COLORS[0], fill: null, target: 'all', format: null, lw: 1.6, dash: 'solid', loadId: 0, scale: 1
  };
  ['bytes', 'name', 'handle', 'stamp', 'viewPdf', 'infos', 'pages', 'state', 'initial', 'undo', 'redo', 'savedState', 'sel', 'selPage', 'fontMaps', 'numericEdit', 'zoom']
    .forEach((k) => Object.defineProperty(app, k, { enumerable: true, get: () => app.doc[k], set: (v) => { app.doc[k] = v; } }));
  const bus = new EventTarget();
  const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));

  let prefs = {};
  try { prefs = JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch (_) { /* 既定値のまま */ }
  Object.assign(app, { color: prefs.color || app.color, lw: prefs.lw || app.lw, dash: prefs.dash || 'solid', frames: !!prefs.frames, lockBody: !!prefs.lockBody, showHelp: prefs.showHelp !== false, cols: prefs.cols === 2 ? 2 : 1, fit: ['width', 'page'].includes(prefs.fit) ? prefs.fit : 'auto', fill: prefs.fill || null });
  function savePrefs(extra) {
    prefs = { ...prefs, color: app.color, lw: app.lw, dash: app.dash, frames: app.frames, lockBody: app.lockBody, showHelp: app.showHelp, cols: app.cols, fit: app.fit, fill: app.fill, prefix: el.prefixText.value, ...extra };
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (_) { /* 保存できなくても続行 */ }
  }

  /* ================= 読み込み ================= */
  let busy = 0;
  function setLoading(text) {
    el.loading.hidden = !text;
    el.shell.inert = !!text;
    $('peSettings').inert = !!text;
    if (text) el.loadingText.textContent = text;
  }
  // quiet: 文字を打っている最中の下見では、読み込み中の表示を出さず、入力の手を止めない
  T.host.quiet = 0;
  T.host.setLoading = (t) => { if (t && T.host.quiet) return; if (!busy) setLoading(t); else if (t) el.loadingText.textContent = t; };
  /** 途中で文字用フォントなどを読み込んでも、画面を操作可能に戻さずに続ける */
  async function withLoading(text, fn) {
    busy++;
    setLoading(text);
    try { return await fn((t) => { el.loadingText.textContent = t; }); } finally { if (!--busy) setLoading(''); }
  }
  const nextFrame = () => new Promise((r) => setTimeout(r, 0));

  // ワーカーの起動には数百ミリ秒かかるので、1 つを使い回す
  let worker = null;
  function pdfWorker() {
    if (!worker || worker.destroyed) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = `${PDFJS_CDN_BASE}/pdf.worker.min.js`;
      worker = new pdfjsLib.PDFWorker({ name: 'pe' });
    }
    return worker;
  }
  const openInPdfjs = (data) => pdfjsLib.getDocument({
    data, worker: pdfWorker(), cMapUrl: `${PDFJS_DATA_BASE}/cmaps/`, cMapPacked: true,
    standardFontDataUrl: `${PDFJS_DATA_BASE}/standard_fonts/`, isEvalSupported: false, disableFontFace: true
  }).promise;

  /** ページ座標から画面（左上原点）への行列。pdf.js の getViewport と同じ向き */
  function pageView(info) {
    const [x0, y0, x1, y1] = info.view;
    const D = { 0: [1, 0, 0, -1, -x0, y1], 90: [0, 1, 1, 0, -y0, -x0], 180: [-1, 0, 0, 1, x1, -y0], 270: [0, -1, -1, 0, y1, x1] }[info.rotate];
    const w = x1 - x0, h = y1 - y0;
    return { D, w: info.rotate % 180 ? h : w, h: info.rotate % 180 ? w : h };
  }

  async function parseDoc(bytes) {
    try { return await PDFLib.PDFDocument.load(bytes, { updateMetadata: false }); } catch (e) {
      throw new Error(/encrypt/i.test(e.message) ? 'パスワードや編集制限のかかった PDF は開けません' : 'PDF として読み込めませんでした');
    }
  }

  /** ほかの部品が文書の準備に割り込むところ。restore: 保存してあった編集を戻す */
  const hooks = { restore: null, json: null };
  /** 文書を解析する。表示しない文書（まとめて編集・書き出しの相手）にも使う。同時に呼ばれても 1 回だけ */
  function ensureDoc(doc) {
    if (doc.loaded) return Promise.resolve(doc);
    if (!doc.loading) doc.loading = withLoading('PDF を読み込んでいます…', async () => {
      await nextFrame();
      await loadDoc(doc).catch(async (e) => { if (!e.rebuild) throw e; await loadDoc(doc); doc.unsaved = true; });   // できあがりの PDF から戻したものは、まだどこにも保存していない
      return doc;
    }).finally(() => { doc.loading = null; });
    return doc.loading;
  }
  /** 解析して、最初のページが操作できるところまで進める。残りのページは裏で続ける */
  async function loadDoc(doc) {
    if (doc.file) { doc.bytes = new Uint8Array(await doc.file.arrayBuffer()); doc.file = null; }
    const pdfDoc = await parseDoc(doc.bytes);
    const count = pdfDoc.getPageCount();
    const infos = [];
    let t = performance.now();
    for (let k = 0; k < count; k++) {
      infos.push(M.parsePage(pdfDoc, k));
      if (performance.now() - t > 60) { setLoading(`部品に分けています… ${k + 1} / ${count}`); await nextFrame(); t = performance.now(); }
    }
    const work = await M.buildWorkPdf(doc.bytes, infos);
    doc.work = new Blob([work.bytes]);
    doc.viewPdf = await openInPdfjs(work.bytes);
    doc.jobs = infos.map(() => ({ probes: [], rasters: [] }));
    work.probes.forEach((p) => doc.jobs[p.index].probes.push(p));
    work.rasters.forEach((r) => doc.jobs[r.index].rasters.push(r));
    Object.assign(doc, { infos, pdfDoc, ready: infos.map(() => false), state: infos.map(() => []) });
    doc.initial = doc.savedState = doc.state;
    buildPages(doc);
    await resolvePage(doc, 0);
    if (doc.edits) await hooks.restore(doc);
    doc.loaded = true;
    pump(doc);
  }

  async function pump(doc) {
    if (doc.pumping) return;
    doc.pumping = true;
    try {
      while (!doc.closed && doc.ready.includes(false)) {
        const seen = doc.pages.find((p) => p.visible && !doc.ready[p.index]);
        await resolvePage(doc, seen ? seen.index : doc.ready.indexOf(false));
        await nextFrame();
      }
    } finally { doc.pumping = false; }
    if (doc.closed) return;
    if (doc === app.doc) {
      if (!doc.state.some((s) => s.length)) toast('動かせる部品は見つかりませんでした。文字や図形の書き足しはできます', 'warn', 5000);
      else if (doc.failed) toast(`${doc.failed} ページは文字を読み取れず、背景として表示しています`, 'warn', 5000);
    }
    trimDocs();
  }

  /** 1 ページ分の文字と画像を読み取り、部品にする。読み取れないページは段階的に背景へ固定する */
  function resolvePage(doc, k) {
    if (doc.ready[k] || doc.closed) return Promise.resolve();
    if (!doc.resolving.has(k)) doc.resolving.set(k, readPage(doc, k).finally(() => doc.resolving.delete(k)));
    return doc.resolving.get(k);
  }
  async function readPage(doc, k) {
    let job = doc.jobs[k], pdf = doc.viewPdf;
    for (;;) {
      try {
        for (const p of job.probes) await resolveTexts(doc, pdf, p);
        await renderRasters(pdf, job.rasters);
        break;
      } catch (e) {
        if (doc.closed) return;
        const lock = doc.infos[k].lock ? 2 : doc.infos[k].annots.length ? 1 : 2;
        if (doc.infos[k].lock === 2) { console.warn('ページを読み取れませんでした', e.message); break; }
        console.warn(`${k + 1} ページの読み取りに失敗したため固定します`, e.message);
        const info = M.parsePage(await parseDoc(doc.bytes), k, { lock });
        const work = await M.buildWorkPdf(doc.bytes, [info]);
        if (pdf !== doc.viewPdf) pdf.destroy().catch(() => {});
        pdf = await openInPdfjs(work.bytes);
        if (!doc.infos[k].lock) doc.failed++;
        doc.infos[k] = info;
        doc.pages[k].alt = pdf;
        doc.pages[k].bgScale = 0;
        job = work;
      }
    }
    if (doc.closed) return;
    // まだ誰も編集していないページなので、同じ配列へ入れて履歴との対応を保つ
    doc.initial[k].push(...M.buildObjects(doc.infos[k]));
    doc.ready[k] = true;
    doc.jobs[k] = null;
    const p = doc.pages[k];
    p.shown = null;
    p.div.classList.add('is-parsed');
    if (doc === app.doc && p.visible) { renderBackground(p); refreshPage(p); }
    emit('page', { doc, index: k });
  }

  function addDoc({ bytes, file, name, handle, stamp }) {
    const doc = Object.assign(blankDoc(), { bytes: bytes || null, file: file || null, name, srcName: name, handle: handle || null, stamp: stamp || null, size: bytes ? bytes.length : file.size });
    app.docs.push(doc);
    return doc;
  }

  /** 表示する文書を切り替える。まだ読んでいない文書は、このとき解析する */
  let switching = Promise.resolve();
  function activate(doc) {
    switching = switching.then(() => switchTo(doc)).catch((e) => console.warn(e));
    return switching;
  }
  async function switchTo(doc) {
    if (doc.closed || !app.docs.includes(doc) || (doc === app.doc && doc.loaded)) return;
    cancelDrag();
    ++app.loadId;
    try {
      await withLoading('PDF を読み込んでいます…', async () => {
        await nextFrame();
        if (!doc.loaded) await ensureDoc(doc);
        else if (!doc.viewPdf) {
          // 控えておいた表示用の PDF が読めなければ、元の PDF から作り直す
          doc.viewPdf = await doc.work.arrayBuffer().then((b) => openInPdfjs(new Uint8Array(b)))
            .catch(async () => openInPdfjs((await M.buildWorkPdf(doc.bytes, doc.infos)).bytes));
        }
      });
    } catch (e) {
      console.warn('PDF を開けませんでした', e);
      if (!doc.loaded) dropDoc(doc);                             // 編集済みの文書は、表示できなくても手放さない
      toast(`${doc.name}: ${e.message && /[ぁ-ん]/.test(e.message) ? e.message : 'PDF を開けませんでした'}`, 'error', 6000);
      emit('docs');
      return;
    }
    const old = app.doc;
    spot = null;
    keepSpot(true);
    old.spot = spot;
    app.doc = doc;
    doc.used = Date.now();
    el.stack.replaceChildren(...doc.pages.map((p) => p.div));
    old.pages.forEach((p) => { p.visible = false; });
    showDoc();
    applyZoom();
    if (doc.spot) zoomTo(app.zoom, undefined, undefined, doc.spot); else home();
    keepSpot(true);
    trimDocs();
    emit('docs');
  }
  function showDoc() {
    const has = !!app.doc.loaded;
    el.empty.hidden = has;
    el.stack.hidden = el.tools.hidden = el.zoomBar.hidden = el.badge.hidden = !has;
    el.badge.textContent = el.badge.title = app.name;
    document.body.classList.toggle('pe-has-doc', has);
    if (!has) Vp.room(el.view, false);
    setTool('select');
    refreshAll();
  }
  /** 使っていない文書の描画結果を手放す。編集内容は残る */
  function trimDocs() {
    app.docs.filter((d) => d !== app.doc && d.viewPdf && !d.ready.includes(false)).sort((a, b) => b.used - a.used).slice(2).forEach((d) => {
      d.viewPdf.destroy().catch(() => {});
      d.viewPdf = null;
      d.pages.forEach(clearPage);
    });
  }
  function clearPage(p) {
    if (p.url) URL.revokeObjectURL(p.url);
    Object.assign(p, { url: null, bgScale: 0, shown: null });
    p.bg.removeAttribute('href');
    p.div.classList.remove('is-ready');
    p.layer.textContent = p.over.textContent = '';
    p.nodes.clear();
  }
  /** 長い PDF を最後まで送っても重くならないよう、遠いページの描画結果は手放す */
  function trimPages(p) {
    const keep = coarse() ? 10 : 30, held = p.doc.pages.filter((q) => q.url && !q.visible);
    if (held.length <= keep) return;
    held.sort((a, b) => Math.abs(b.index - p.index) - Math.abs(a.index - p.index)).slice(0, held.length - keep).forEach(clearPage);
  }
  function dropDoc(doc) {
    doc.closed = true;
    app.docs = app.docs.filter((d) => d !== doc);
    doc.thumbs.forEach((t) => { if (t && t.url) URL.revokeObjectURL(t.url); });
    doc.pages.forEach((p) => { if (p.url) URL.revokeObjectURL(p.url); seen.unobserve(p.div); if (p.alt) p.alt.destroy().catch(() => {}); });
    doc.infos.forEach((i) => i.leaves.concat(i.annots.flatMap((a) => a.leaves)).forEach((l) => { if (l.url) URL.revokeObjectURL(l.url); }));
    if (doc.viewPdf) doc.viewPdf.destroy().catch(() => {});
    doc.viewPdf = null;
  }
  async function closeDoc(doc, sure) {
    if (!sure && isDirty(doc) && !(doc.kept && doc.kept.state === doc.state) && !window.confirm(`「${doc.name}」には保存していない編集があります。閉じると失われます。閉じますか？`)) return false;
    const at = app.docs.indexOf(doc);
    dropDoc(doc);
    emit('closed', { doc });
    if (doc === app.doc) {
      const next = app.docs[Math.min(at, app.docs.length - 1)];
      app.doc = blankDoc();
      el.stack.replaceChildren();
      showDoc();
      if (next) await activate(next);
    }
    emit('docs');
    return true;
  }
  /** 1 件を開く（試験と見本用の入口） */
  async function openPdf(bytes, name, handle, { stamp = null } = {}) {
    const doc = addDoc({ bytes, name, handle, stamp });
    emit('docs');
    await activate(doc);
    return doc;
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
  async function resolveTexts(doc, pdf, { pageNo, texts }) {
    const page = await pdf.getPage(pageNo);
    const ops = await page.getOperatorList();
    const shows = [];
    let fontId = null;
    ops.fnArray.forEach((fn, k) => {
      if (fn === pdfjsLib.OPS.setFont) fontId = ops.argsArray[k][0];
      else if (fn === pdfjsLib.OPS.showText) shows.push([fontId, ops.argsArray[k][0]]);
    });
    if (shows.length !== texts.length) throw new Error('text mismatch');
    const cache = new Map(), known = new Map();
    for (let k = 0; k < texts.length; k++) {
      const leaf = texts[k];
      const [fid, glyphs] = shows[k];
      let font = known.get(fid);
      if (!font) { font = await getObj(page.commonObjs, fid); if (!font) throw new Error('font'); known.set(fid, font); }
      const fkey = String(leaf.st.font.raw);
      let fm = doc.fontMaps.get(fkey);
      if (!fm) doc.fontMaps.set(fkey, fm = Object.assign(M.fontInfo(doc.pdfDoc, leaf.st.font.raw), { map: new Map() }));
      leaf.fm = fm;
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
      T.layoutText(leaf, list);
      T.placeText(leaf);
    }
    page.cleanup();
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

  const seen = new IntersectionObserver((es) => {
    for (const e of es) {
      const p = e.target.page;
      p.visible = e.isIntersecting;
      if (p.visible && p.doc === app.doc) { renderBackground(p); refreshPage(p); }
    }
  }, { root: el.view, rootMargin: '600px 0px' });
  function buildPages(doc) {
    doc.pages = doc.infos.map((info) => {
      const { D, w, h } = pageView(info);
      const div = document.createElement('div');
      div.className = 'pe-page';
      div.dataset.page = info.index;
      div.style.cssText = `--w:${w};--h:${h}`;
      const root = svg('svg', { viewBox: `0 0 ${w} ${h}`, class: 'pe-svg', 'aria-hidden': 'true' }, div);
      const bg = svg('image', { x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none' }, root);
      const layer = svg('g', { transform: `matrix(${D.join(' ')})` }, root);
      const over = document.createElement('div');
      over.className = 'pe-over';
      div.appendChild(over);
      const label = document.createElement('div');
      label.className = 'pe-page-no';
      label.textContent = `${info.index + 1} / ${doc.infos.length}`;
      div.appendChild(label);
      const p = { doc, index: info.index, div, root, bg, layer, over, w, h, D, Di: M.inv(D), nodes: new Map(), shown: null, visible: false, off: false, label, bgScale: 0, url: null, alt: null };
      div.page = p;
      seen.observe(div);
      return p;
    });
  }

  let bgQueue = Promise.resolve();
  function renderBackground(p) {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const maxScale = Math.sqrt((coarse() ? 6e6 : 14e6) / (p.w * p.h));
    const want = Math.min(maxScale, Math.max(1.5, app.scale * dpr));
    if (p.bgScale >= want * 0.8) return;
    p.bgScale = want;
    bgQueue = bgQueue.then(async () => {
      const pdf = p.alt || p.doc.viewPdf;
      if (!pdf || p.doc !== app.doc || p.bgScale !== want || !p.visible) { if (p.bgScale === want) p.bgScale = 0; return; }
      const blob = await renderPage(pdf, p.index + 1, want);
      if (pdf !== (p.alt || p.doc.viewPdf)) return;
      const old = p.url;
      p.url = URL.createObjectURL(blob);
      p.bg.setAttribute('href', p.url);
      p.div.classList.add('is-ready');
      if (old) setTimeout(() => URL.revokeObjectURL(old), 1500);
      trimPages(p);
    }).catch((e) => { p.bgScale = 0; console.warn('背景の描画に失敗', e); });
  }
  async function renderPage(pdf, no, scale, quality = 0.92) {
    const page = await pdf.getPage(no);
    const viewport = page.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(viewport.width));
    c.height = Math.max(1, Math.round(viewport.height));
    await page.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport, background: '#ffffff' }).promise;
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', quality));
    c.width = c.height = 0;
    return blob;
  }

  let clipSeq = 0;
  const mtx = (m) => `matrix(${m.map((v) => +v.toFixed(6)).join(' ')})`;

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
      svg('image', { href: leaf.url, width: b[2] - b[0], height: b[3] - b[1], transform: `matrix(1 0 0 -1 ${b[0]} ${b[3]})`, preserveAspectRatio: 'none', opacity: leaf.img ? st.fa : 1 }, host);
    } else if (leaf.kind === 'path') {
      const k = M.lineScale(leaf);
      const a = { d: M.segsD(leaf.segs, 4), transform: mtx(st.ctm), fill: 'none' };
      if (leaf.fill) Object.assign(a, { fill: st.fill.css, 'fill-opacity': st.fa, 'fill-rule': leaf.rule });
      if (leaf.stroke) {
        Object.assign(a, {
          stroke: st.stroke.css, 'stroke-opacity': st.sa, 'stroke-width': Math.max(st.lw * k, 0.05),
          'stroke-linecap': ['butt', 'round', 'square'][st.J], 'stroke-linejoin': ['miter', 'round', 'bevel'][st.j], 'stroke-miterlimit': Math.max(1, st.M),
          'stroke-dasharray': st.d ? st.d.arr.map((x) => x * k).join(' ') : null, 'stroke-dashoffset': st.d ? st.d.ph * k : null
        });
      }
      svg('path', a, host);
    } else if (leaf.d) {
      const a = { d: leaf.d, transform: mtx(M.mul(leaf.tm, st.ctm)), fill: st.fill.css, 'fill-opacity': st.fa };
      if (st.Tr === 1) a.fill = 'none';
      if (st.Tr === 1 || st.Tr === 2) Object.assign(a, { stroke: st.stroke.css, 'stroke-opacity': st.sa, 'stroke-width': st.lw, 'stroke-linejoin': ['miter', 'round', 'bevel'][st.j] });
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
        rec.node.style.display = p.doc.hidden.has(o.id) ? 'none' : '';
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

  /** 部品がどの層のものか。add: 書き足し / annot: PDF の注釈 / red: スキャンに重ねた赤入れ / body: 文書そのものの本文 */
  function layerOf(o, info) {
    if (o.annot !== undefined) return 'annot';
    if (o.added || o.leaves.every((l) => l.order >= 1e9)) return 'add';
    return info.scan ? 'red' : 'body';
  }
  const isLocked = (p, o) => p.doc.locked.has(o.id) || p.doc.hidden.has(o.id) || (app.lockBody && layerOf(o, p.doc.infos[p.index]) === 'body');
  const isBody = (p, o) => layerOf(o, p.doc.infos[p.index]) === 'body';

  function selected() { return app.selPage < 0 ? [] : app.state[app.selPage].filter((o) => app.sel.includes(o.id)); }

  const COARSE = window.matchMedia('(pointer: coarse)');
  const flow = new WeakMap();
  function reflowable(o) {
    if (!flow.has(o)) flow.set(o, o.leaves.some((l) => l.chars) && T.canReflow(o));
    return flow.get(o);
  }
  /** 選択枠とハンドル。live を渡すとドラッグ中の仮の形で描く */
  function drawOverlay(p, live) {
    if (p.over.firstChild) p.over.textContent = '';
    if (app.frames) {
      for (const o of app.state[p.index]) {
        const b = M.objBox(o);
        if (!b || p.doc.hidden.has(o.id)) continue;
        const d = boxDiv('pe-frame', toScreenBox(p, b), 1);
        d.style.setProperty('--c', KIND_COLORS[objKind(o)]);
        p.over.appendChild(d);
      }
    }
    if (p.index !== app.selPage) return;
    const objs = live || selected();
    if (!objs.length) return;
    const host = document.createElement('div');
    host.className = 'pe-sel-host';
    p.over.appendChild(host);
    p.selHost = host;
    if (objs.length > 1) objs.forEach((o) => { const b = M.objBox(o); if (b) host.appendChild(boxDiv('pe-sel-each', toScreenBox(p, b), 2)); });
    const b = objs.reduce((u, o) => M.unionBox(u, M.objBox(o)), null);
    if (!b) return;
    const r = toScreenBox(p, b);
    const box = boxDiv('pe-sel', r, 5);
    box.dataset.role = 'move';
    host.appendChild(box);
    const handle = (role, x, y, cls = '') => {
      const h = document.createElement('div');
      h.className = 'pe-handle ' + cls;
      h.dataset.role = role;
      h.style.left = x + 'px';
      h.style.top = y + 'px';
      host.appendChild(h);
    };
    const kind = objs.length === 1 ? M.lineKind(objs[0]) : null;
    if (kind === 'seg') {
      M.segEnds(objs[0]).forEach((pt, k) => { const q = M.apply(p.D, pt[0], pt[1]); handle('end' + k, q[0] * app.scale, q[1] * app.scale, 'is-end'); });
    } else if (kind === 'h' || kind === 'v') {
      const c = M.lineSpan(objs[0]).box;
      const lo = M.apply(p.D, ...(kind === 'h' ? [c[0], (c[1] + c[3]) / 2] : [(c[0] + c[2]) / 2, c[1]]));
      const hi = M.apply(p.D, ...(kind === 'h' ? [c[2], (c[1] + c[3]) / 2] : [(c[0] + c[2]) / 2, c[3]]));
      const len = Math.hypot(hi[0] - lo[0], hi[1] - lo[1]) || 1;
      const out = [(hi[0] - lo[0]) / len * 5, (hi[1] - lo[1]) / len * 5];
      handle('lo', lo[0] * app.scale - out[0], lo[1] * app.scale - out[1], 'is-end');
      handle('hi', hi[0] * app.scale + out[0], hi[1] * app.scale + out[1], 'is-end');
    } else {
      // 指で触る画面では、小さい部品の中身がつまみで隠れないよう外側へ離す
      const g = COARSE.matches ? 12 : 5;
      [['nw', r.x - g, r.y - g], ['ne', r.x + r.w + g, r.y - g], ['sw', r.x - g, r.y + r.h + g], ['se', r.x + r.w + g, r.y + r.h + g]].forEach((h) => handle(...h));
      // 低い部品では、四隅のつまみと重ならないよう、折り返しのつまみをさらに外へ出す
      const away = r.h + 2 * g < (COARSE.matches ? 52 : 30) ? (COARSE.matches ? 26 : 13) : 0;
      if (objs.length === 1 && reflowable(objs[0])) handle('wrap', r.x + r.w + g + away, r.y + r.h / 2, 'is-wrap');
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
      el.editText.hidden = !(one && T.canEdit(one));
      el.group.hidden = objs.length < 2;
      el.ungroup.hidden = !(one && one.leaves.length > 1);
      const strokes = objs.flatMap((o) => o.leaves).filter((l) => l.kind === 'path' && l.stroke && !l.fill);
      const canWidth = strokes.length > 0 && objs.every((o) => o.leaves.every((l) => l.kind === 'path' && l.stroke && !l.fill));
      el.widthWrap.hidden = !canWidth;
      if (canWidth && document.activeElement !== el.width) el.width.value = String(nearestWidth(strokes[0].st.lw * M.scaleOf(strokes[0].st.ctm)));
      const kinds = objs.map(M.canDash);
      el.dashWrap.hidden = kinds.some((k) => !k);
      if (!el.dashWrap.hidden) {
        el.dash.querySelectorAll('[data-line]').forEach((x) => { x.disabled = kinds.some((k) => k !== 'line'); });
        if (document.activeElement !== el.dash) el.dash.value = M.dashOf(objs[0]);
      }
      el.colorBtn.hidden = el.fmtCopy.hidden = !objs.some((o) => Paint.can(o).alpha);
      el.fmtCopy.disabled = !one;
      el.fmtPaste.hidden = !app.format || el.colorBtn.hidden;
    }
    if (!el.palette.hidden) syncPalette();
    el.colorDot.style.background = app.color;
    el.undo.disabled = !app.undo.length;
    el.redo.disabled = !app.redo.length;
    el.save.disabled = !app.doc.loaded;
    emit('change');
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
    refreshAll();
  }
  /**
   * いくつかのページをまとめて変える。changes: [{ doc, pages: Map(ページ → 部品の配列) }]。
   * 別の文書にまたがるときも、元に戻すとやり直すは 1 回で全部に効く
   */
  function commitMany(changes) {
    const batch = {};
    for (const { doc, pages } of changes) {
      doc.undo.push({ state: doc.state, sel: doc.sel, selPage: doc.selPage, batch });
      if (doc.undo.length > 200) doc.undo.shift();
      doc.redo = [];
      if (pages.size) doc.state = doc.state.map((s, k) => pages.get(k) || s);   // 変わらない文書も履歴には載せ、そこから全体を戻せるようにする
    }
    refreshAll();
    emit('docs');
  }
  function replaceObjs(pageIndex, list) {
    const map = new Map(list.map((o) => [o.id, o]));
    commit(pageIndex, app.state[pageIndex].map((o) => map.get(o.id) || o));
  }
  function travel(from, to) {
    const s = app.doc[from][app.doc[from].length - 1];
    if (!s) return;
    const step = (doc) => {
      const e = doc[from].pop();
      doc[to].push({ state: doc.state, sel: doc.sel, selPage: doc.selPage, batch: e.batch });
      Object.assign(doc, { state: e.state, sel: e.sel, selPage: e.selPage });
    };
    step(app.doc);
    // まとめて編集したほかの文書も、そのあと手を入れていなければ一緒に戻す
    const same = s.batch ? app.docs.filter((d) => d !== app.doc && d[from].length && d[from][d[from].length - 1].batch === s.batch) : [];
    same.forEach(step);
    refreshAll();
    if (same.length) emit('docs');
    const left = s.batch ? app.docs.filter((d) => d !== app.doc && !same.includes(d) && d[from].some((e) => e.batch === s.batch)).length : 0;
    if (left) toast(`ほかの ${left} 件は、あとから編集しているため、そのままにしました。それぞれの PDF を開いて${from === 'undo' ? '元に戻して' : 'やり直して'}ください`, 'warn', 6000);
  }
  const undo = () => travel('undo', 'redo');
  const redo = () => travel('redo', 'undo');
  function select(pageIndex, ids) {
    app.selPage = ids.length ? pageIndex : -1;
    app.sel = ids;
    el.palette.hidden = true;
    refreshAll();
  }
  // unsaved: つなげる・分けるでこの画面の中に作った PDF で、まだどこにも保存していないもの
  const isDirty = (d = app.doc) => d.unsaved || (d.loaded ? d.state !== d.savedState : !!(d.edits && d.edits.dirty));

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
      const lines = T.textLines(o).map((ln) => ln.leaves.slice());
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

  /** 重なり順を変える */
  function reorderSelected(front) {
    if (!app.sel.length) return;
    const info = app.infos[app.selPage];
    const objs = app.state[app.selPage].map((o) => (app.sel.includes(o.id) && layerOf(o, info) === 'add' ? { ...o, added: true } : o));
    const next = M.reorder(objs, app.sel, front);
    commit(app.selPage, next);
    if (front && M.coveredAnnots(info, app.initial[app.selPage], next).some((a) => a.comment)) toast('コメント付きの注釈は、保存すると本文より手前に描かれます', 'warn', 5000);
  }
  /** 新しい部品を置いて選択する */
  function addObjs(pageIndex, objs) {
    commit(pageIndex, app.state[pageIndex].concat(objs), objs.map((o) => o.id));
  }

  /* 文字の編集画面は rich-editor.js が受け持つ */
  const openTextEditor = (job) => window.PdfRichEditor.open({ ...job, doc: app.doc });
  function editSelectedText() {
    const o = selected()[0];
    if (o && T.canEdit(o)) openTextEditor({ type: 'edit', page: app.selPage, obj: o });
  }

  /* ================= 操作 ================= */
  function setTool(tool) {
    app.tool = tool;
    if (tool === 'hand') app.multi = false; else if (tool !== 'select') { app.multi = false; select(-1, []); }
    syncTools();
  }
  function syncTools() {
    el.tools.querySelectorAll('[data-tool]').forEach((b) => {
      const on = b.dataset.tool === 'multi' ? app.tool === 'select' && app.multi : b.dataset.tool === app.tool && !(app.tool === 'select' && app.multi);
      b.setAttribute('aria-pressed', String(on));
    });
    el.view.dataset.mode = app.tool === 'select' ? (app.multi ? 'multi' : 'select') : ['text', 'hand'].includes(app.tool) ? app.tool : 'draw';
    if (vp) vp.sync();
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
      if (!b || isLocked(p, o)) continue;
      const t = M.transformBox(b, p.D);
      const dx = Math.max(t[0] - pt[0], 0, pt[0] - t[2]), dy = Math.max(t[1] - pt[1], 0, pt[1] - t[3]);
      const dist = Math.hypot(dx, dy);
      if (dist <= slop) hits.push({ o, dist, a: M.area(t), body: isBody(p, o) });
    }
    // 注釈や書き足しは、同じ場所にある本文より先に拾う
    return hits.sort((x, y) => x.body - y.body || (x.dist > 0) - (y.dist > 0) || (x.dist && y.dist ? x.dist - y.dist : x.a - y.a)).map((h) => h.o);
  }

  let drag = null;
  let vp = null;                                               // 送りと拡大（shared/viewport.js）
  let lastTap = { t: 0, x: 0, y: 0, id: null };
  const pointers = new Set();

  el.stack.addEventListener('pointerdown', (e) => {
    pointers.add(e.pointerId);
    if (drag || pinch || pointers.size > 1 || (e.pointerType === 'mouse' && e.button !== 0)) { if (pointers.size > 1) cancelDrag(); return; }
    if (app.tool === 'hand') return;
    const div = e.target.closest('.pe-page');
    // 紙面の外からも、いちばん近いページを囲んで選べる
    const p = div ? app.pages[+div.dataset.page] : app.tool === 'select' && e.pointerType === 'mouse' ? pageAt(e.clientX, e.clientY) : null;
    if (!p || !p.doc.ready[p.index]) { if (!div && app.tool === 'select') select(-1, []); return; }
    const pt = pointOn(p, e);
    const touch = e.pointerType !== 'mouse';
    const role = e.target.dataset.role;
    drag = { id: e.pointerId, p, start: pt, last: pt, sx: e.clientX, sy: e.clientY, touch, role, moved: false, add: e.shiftKey || e.ctrlKey || e.metaKey };
    if (app.tool === 'select') {
      if (role && !(role === 'move' && drag.add)) { drag.mode = role === 'move' ? 'move' : 'handle'; drag.objs = selected(); } else if (app.multi || (!touch && !role)) {
        drag.mode = 'marquee';
        if (!touch && !drag.add && !app.multi) {
          const hit = pick(p, pt, 3)[0];
          // 本文は、選んでからでないと動かない。注釈を触るつもりで本文を引きずる事故を防ぐ
          if (hit && !isBody(p, hit)) { select(p.index, [hit.id]); drag.mode = 'move'; drag.objs = [hit]; drag.freshSelect = true; }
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
    const dash = app.tool === 'line' || !['wavy', 'double'].includes(app.dash) ? app.dash : 'solid';
    const o = M.apply(p.Di, 0, 0), u = M.apply(p.Di, 0, -1);
    return M.makeObj([M.shapeLeaf({ type: app.tool, dash, up: [u[0] - o[0], u[1] - o[1]], pts: list.map(conv), css: app.tool === 'marker' && app.color === COLORS[0] ? '#facc15' : app.color, lw, fill: ['rect', 'ellipse', 'triangle'].includes(app.tool) ? app.fill || undefined : undefined })]);
  }

  function liveObjs() {
    const { p, start, last, objs, role } = drag;
    const a = M.apply(p.Di, ...start), b = M.apply(p.Di, ...last);
    const dx = b[0] - a[0], dy = b[1] - a[1];
    if (drag.mode === 'move') {
      const box = objs.reduce((u, o) => M.unionBox(u, M.objBox(o)), null);
      const pb = app.infos[p.index].box;
      // ページの外へ出し切って見失わないよう、少なくとも一部は残す
      drag.delta = [clamp(dx, pb[0] - box[2] + 4, pb[2] - box[0] - 4), clamp(dy, pb[1] - box[3] + 4, pb[3] - box[1] - 4)];
      return objs;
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
      const box = M.lineSpan(objs[0]).box, i = axis === 'h' ? 0 : 1, d = axis === 'h' ? dx : dy;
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
    if (one && ['rect', 'ellipse', 'cross', 'triangle', 'check'].includes(one.type) && !lastMove.shift) {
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
      if (drag.role === 'wrap') {
        drag.wrap = (drag.last[0] - drag.start[0]);
        const b = p.selHost.querySelector('.pe-sel'), h = p.selHost.querySelector('.is-wrap');
        if (!drag.base) drag.base = [parseFloat(b.style.width), parseFloat(h.style.left)];
        b.style.width = Math.max(24, drag.base[0] + drag.wrap * app.scale) + 'px';
        h.style.left = drag.base[1] + drag.wrap * app.scale + 'px';
        return;
      }
      drag.live = liveObjs();
      if (drag.mode === 'move') {
        // 移動中は描き直さず、表示の位置だけをずらす
        const [dx, dy] = drag.delta;
        for (const o of drag.objs) { const rec = p.nodes.get(o.id); if (rec) rec.node.setAttribute('transform', `translate(${dx} ${dy})`); }
        const o = M.apply(p.D, 0, 0), t = M.apply(p.D, dx, dy);
        p.selHost.style.transform = `translate(${(t[0] - o[0]) * app.scale}px, ${(t[1] - o[1]) * app.scale}px)`;
        return;
      }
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
    (d.objs || []).forEach((o) => { const rec = d.p.nodes.get(o.id); if (rec) rec.node.removeAttribute('transform'); });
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
      if (d.role === 'wrap') rewrap(d.p, d.objs[0], d.wrap);
      else if ((d.mode === 'move' || d.mode === 'handle') && d.live) {
        d.p.shown = null;
        replaceObjs(d.p.index, d.mode === 'move' ? d.objs.map((o) => M.moveShape(o, ...d.delta)) : d.live);
      } else if (d.mode === 'marquee') {
        const r = [Math.min(d.start[0], d.last[0]), Math.min(d.start[1], d.last[1]), Math.max(d.start[0], d.last[0]), Math.max(d.start[1], d.last[1])];
        const hits = app.state[d.p.index].filter((o) => {
          const b = M.objBox(o);
          if (!b || isLocked(d.p, o)) return false;
          const t = M.transformBox(b, d.p.D), cx = (t[0] + t[2]) / 2, cy = (t[1] + t[3]) / 2;
          return cx >= r[0] && cx <= r[2] && cy >= r[1] && cy <= r[3];
        });
        // 囲んだ中に注釈や書き足しがあれば、本文は選ばない
        const front = hits.filter((o) => !isBody(d.p, o));
        const ids = (front.length ? front : hits).map((o) => o.id);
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

  async function rewrap(p, o, dx) {
    const doc = app.doc, state = app.state;
    const b = T.textBox(T.upright(o).obj);
    try {
      const out = await T.reflow(o, b[2] - b[0] + dx);
      if (app.doc === doc && app.state === state) replaceObjs(p.index, [out]);
    } catch (e) { refreshAll(); toast(e.message || '折り返せませんでした', 'error'); }
  }

  function tap(d, e) {
    const p = d.p;
    if (app.tool === 'text') { openTextEditor({ type: 'new', page: p.index, x: d.start[0], y: d.start[1] }); return; }
    const hits = pick(p, d.start, d.touch ? 10 : 3);
    const now = Date.now();
    const again = now - lastTap.t < 380 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 24;
    if (again && !d.add && !app.multi) {
      // 2回目のタップ: 1回目で選んでいた文字を編集する
      const target = hits.find((o) => o.id === lastTap.id && T.canEdit(o));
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
  function fitScale() {
    const shown = app.pages.filter((p) => !p.off), cw = el.view.clientWidth;
    const pad = cw < 700 ? 16 : app.fit === 'width' ? 40 : 64;
    const w = Math.max(...shown.map((p) => p.w), 1), h = Math.max(...shown.map((p) => p.h), 1);
    const wide = (cw - pad - (app.cols - 1) * 18) / (w * app.cols);
    // 全体表示では、下のツールに隠れない高さに収める
    return app.fit === 'width' ? wide : Math.min(wide, app.fit === 'page' ? Math.max(120, el.view.clientHeight - 112) / h : 1.6);
  }
  function applyZoom() {
    app.scale = Math.max(0.1, fitScale() * app.zoom);
    Vp.room(el.view, app.doc.loaded);
    el.stack.style.setProperty('--s', app.scale + 'px');         // 各ページの大きさは、これ 1 つで決まる
    el.stack.classList.toggle('is-two', app.cols === 2);
    el.cols.setAttribute('aria-pressed', String(app.cols === 2));
    el.zoomVal.textContent = Math.round(app.scale * 75) + '%';
    const on = (k) => String(app.fit === k && Math.abs(app.zoom - 1) < 0.005);
    el.fitWidth.setAttribute('aria-pressed', on('width'));
    el.fitPage.setAttribute('aria-pressed', on('page'));
  }
  /** 紙面の位置。余白の幅が変わっても戻せるよう、中央からのずれと上端からの距離で持つ */
  function home() {
    Vp.centerX(el.view);
    const p = app.pages.find((q) => !q.off);
    if (p) goToPage(p.index);
    keepSpot();
  }
  /** 画面の点にあるページ。なければ、いちばん近いページ */
  function pageAt(x, y) {
    let best = null, dist = Infinity;
    for (const p of app.pages) {
      if (p.off) continue;
      const b = p.div.getBoundingClientRect(), d = Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom));
      if (d < dist) { dist = d; best = p; }
    }
    return best;
  }
  let bgTimer = 0;
  let spot = null, frame = '';
  /** 画面の中央に見えている所を控える。枠の大きさが変わった直後は、直し終わるまで控えない */
  function keepSpot(settled) {
    const now = el.view.clientWidth + 'x' + el.view.clientHeight;
    if (!settled && frame && now !== frame) return;
    frame = now;
    const r = el.view.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, p = pageAt(cx, cy);
    if (!p) return;
    const b = p.div.getBoundingClientRect();
    spot = { p, fx: (cx - b.left) / b.width, fy: (cy - b.top) / b.height };
  }
  /** at を渡すと、点の下のページの代わりに、控えておいた所を (cx, cy) に合わせる */
  function zoomTo(z, cx, cy, at) {
    if (!app.pages.length) return;
    const r = el.view.getBoundingClientRect();
    cx = cx === undefined ? r.left + r.width / 2 : cx;
    cy = cy === undefined ? r.top + r.height / 2 : cy;
    // 注目点に最も近いページの相対位置を保つ
    const p = at ? at.p : pageAt(cx, cy) || app.pages[0];
    const b = p.div.getBoundingClientRect();
    const fx = at ? at.fx : (cx - b.left) / b.width, fy = at ? at.fy : (cy - b.top) / b.height;
    app.zoom = clamp(z, 0.2, 10);
    applyZoom();
    const n = p.div.getBoundingClientRect();
    el.view.scrollLeft += n.left + fx * n.width - cx;
    el.view.scrollTop += n.top + fy * n.height - cy;
    if (!at) keepSpot();
    app.pages.forEach((q) => { if (q.visible) drawOverlay(q); });
    clearTimeout(bgTimer);
    bgTimer = setTimeout(() => app.pages.forEach((q) => { if (q.visible) renderBackground(q); }), 250);
  }
  /** 画面中央に最も近いページ */
  function currentPage() {
    const v = el.view.getBoundingClientRect();
    return pageAt(v.left + v.width / 2, v.top + v.height / 2) || app.pages[0] || null;
  }
  function goToPage(k) {
    const p = app.pages[k];
    if (!p) return;
    const v = el.view.getBoundingClientRect(), b = p.div.getBoundingClientRect();
    el.view.scrollTop += b.top - v.top - (app.fit === 'page' ? 40 : 24);
    if (b.left < v.left || b.right > v.right) el.view.scrollLeft += b.left - v.left - 16;
  }
  let scrollRaf = 0;
  /** 選んだ部品が画面の中央に大きく出るようにする。何も選んでいなければページ全体 */
  function focusSelection() {
    const objs = selected(), p = app.pages[app.selPage], b = objs.reduce((u, o) => M.unionBox(u, M.objBox(o)), null);
    if (!b) { app.fit = ''; setFit('page'); return; }
    const t = M.transformBox(b, p.D), v = el.view.getBoundingClientRect();
    zoomTo(clamp(Math.min(v.width * 0.6 / Math.max(1, t[2] - t[0]), v.height * 0.5 / Math.max(1, t[3] - t[1])), 0.5, 5) / fitScale());
    const r = p.div.getBoundingClientRect();
    el.view.scrollLeft += r.left + (t[0] + t[2]) / 2 * app.scale - v.left - v.width / 2;
    el.view.scrollTop += r.top + (t[1] + t[3]) / 2 * app.scale - v.top - v.height * 0.45;
  }
  el.view.addEventListener('scroll', () => { if (!scrollRaf) scrollRaf = requestAnimationFrame(() => { scrollRaf = 0; keepSpot(); emit('scroll'); }); }, { passive: true });
  el.cols.addEventListener('click', () => {
    const p = currentPage();
    app.cols = app.cols === 2 ? 1 : 2;
    savePrefs();
    app.zoom = 1;
    applyZoom();
    Vp.centerX(el.view);
    if (p) goToPage(p.index);
    app.pages.forEach((q) => { if (q.visible) drawOverlay(q); });
  });
  el.zoomIn.addEventListener('click', () => zoomTo(app.zoom * 1.25));
  el.zoomOut.addEventListener('click', () => zoomTo(app.zoom / 1.25));
  const actual = () => zoomTo(4 / 3 / fitScale());
  el.zoomVal.addEventListener('click', actual);
  /** 幅・全体に合わせる。パネルや窓の大きさを変えても、合わせたままにする */
  function setFit(fit) {
    const p = currentPage(), whole = app.fit === fit && Math.abs(app.zoom - 1) < 0.005;
    app.fit = whole ? 'auto' : fit;
    savePrefs();
    app.zoom = 1;
    zoomTo(1);
    Vp.centerX(el.view);
    if (p && app.fit === 'page') goToPage(p.index);
  }
  el.fitWidth.addEventListener('click', () => setFit('width'));
  el.fitPage.addEventListener('click', () => setFit('page'));
  vp = Vp.attach(el.view, {
    active: () => app.doc.loaded, hand: () => app.tool === 'hand', zoom: () => app.zoom, zoomTo,
    menu: (x, y, target) => { if (!document.querySelector('dialog[open]')) emit('menu', { x, y, target }); }
  });
  Vp.release(el.tools, el.ctx, el.zoomBar, $('pe-unitbar'));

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

  // 欄の開閉や窓の幅で枠が変わっても、中央に見えていた所を中央に保つ
  let lastSize = '';
  new ResizeObserver(() => {
    const w = el.view.clientWidth, size = w + (app.fit === 'page' ? 'x' + el.view.clientHeight : '');
    if (!app.pages.length || !w) return;
    if (size === lastSize) { keepSpot(true); return; }
    lastSize = size;
    requestAnimationFrame(() => {
      const s = spot && app.pages.includes(spot.p) ? spot : null;
      zoomTo(app.zoom, undefined, undefined, s);
      keepSpot(true);
    });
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
    paint({ width: app.lw });
  });
  el.dash.addEventListener('change', () => paint({ dash: el.dash.value }));
  /** 選んでいる部品の書式を変える。変わらない部品だけなら何もしない */
  function paint(patch) {
    const objs = selected(), next = objs.map((o) => Paint.apply(o, patch));
    if (next.some((o, k) => o !== objs[k])) replaceObjs(app.selPage, next);
  }
  el.penWidth.value = String(nearestWidth(app.lw));
  el.penDash.value = app.dash;
  el.penWidth.addEventListener('change', () => { app.lw = parseFloat(el.penWidth.value); savePrefs(); });
  el.penDash.addEventListener('change', () => { app.dash = el.penDash.value; savePrefs(); });
  COLORS.concat(M.WHITE).forEach((c) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pe-swatch';
    b.style.background = c;
    b.dataset.color = c;
    b.setAttribute('aria-label', { '#ffffff': '白', '#d32f2f': '赤', '#1d4ed8': '青', '#18181b': '黒', '#15803d': '緑', '#ea580c': 'オレンジ', '#facc15': '黄' }[c]);
    el.palette.insertBefore(b, el.custom.parentNode);
    b.title = b.getAttribute('aria-label');
  });
  function togglePalette(anchor) {
    el.palette.hidden = !el.palette.hidden && el.palette.dataset.from === anchor;
    el.palette.dataset.from = anchor;
    el.penOpts.hidden = anchor !== 'tool';
    app.target = anchor === 'tool' ? 'line' : 'all';
    if (!el.palette.hidden) syncPalette();
  }
  /** 線・塗り・文字のうち、選んだ部品にあるものだけを出し、いまの色と透明度を示す */
  function syncPalette() {
    const tool = el.palette.dataset.from === 'tool', objs = tool ? [] : selected();
    if (!tool && !objs.length) { el.palette.hidden = true; return; }
    const able = objs.map(Paint.can), now = objs.length ? Paint.read(objs[0]) : { line: { color: app.color }, fill: app.fill && { color: app.fill } };
    const has = (k) => (tool ? k === 'line' || k === 'fill' : k === 'all' || able.some((a) => a[k]));
    if (!has(app.target)) app.target = 'all';
    el.targets.querySelectorAll('[data-target]').forEach((b) => { b.hidden = !has(b.dataset.target); b.setAttribute('aria-pressed', String(b.dataset.target === app.target)); });
    const cur = app.target === 'all' ? now.text || now.line || now.fill : now[app.target];
    el.palette.querySelectorAll('[data-color]').forEach((b) => b.setAttribute('aria-pressed', String(!!cur && b.dataset.color === cur.color)));
    // 白は、塗りの上の文字や囲みに使う
    el.palette.querySelector(`[data-color="${M.WHITE}"]`).hidden = app.target === 'all' || tool;
    el.plate.hidden = tool || !able.some((a) => a.text && a.fill);
    el.plate.setAttribute('aria-pressed', String(objs.length > 0 && objs.every(Paint.isPlate)));
    // 塗りはいつでも、線は塗りのある囲みだけ「なし」にできる
    el.noColor.hidden = !(app.target === 'fill' || (!tool && app.target === 'line' && !!now.fill));
    el.alpha.parentNode.hidden = tool;
    if (cur && cur.alpha !== undefined) { const v = String(Math.round(cur.alpha * 20) * 5), o = [...el.alpha.options].find((x) => x.value === v); el.alpha.value = o ? v : ''; }
  }
  el.colorBtn.addEventListener('click', () => togglePalette('ctx'));
  el.targets.addEventListener('click', (e) => { const b = e.target.closest('[data-target]'); if (b) { app.target = b.dataset.target; syncPalette(); } });
  el.palette.addEventListener('click', (e) => { if (e.target.dataset.color) useColor(e.target.dataset.color); });
  el.noColor.addEventListener('click', () => useColor(null));
  /** 文字に塗りを敷いて白抜きにする。もう一度押すと、塗りの色の文字に戻す */
  el.plate.addEventListener('click', async () => {
    const objs = selected(), page = app.selPage, doc = app.doc, off = objs.every(Paint.isPlate);
    const next = await Promise.all(objs.map((o) => {
      if (!Paint.can(o).fill || !Paint.read(o).text) return o;
      if (off) return Paint.setPlate(o, null);
      const f = Paint.read(o), c = [f.fill && T.luminance(f.fill.color) < 0.62 && f.fill.color, f.text.color, f.fill && f.fill.color, app.color].find((x) => x && x !== M.WHITE) || COLORS[0];
      return Paint.setPlate(o, c);
    }));
    if (app.doc !== doc || !objs.every((o) => app.state[page].includes(o))) return;      // 待つ間に編集された
    if (next.some((o, k) => o !== objs[k])) replaceObjs(page, next);
    syncPalette();
  });
  el.alpha.addEventListener('change', () => { const a = +el.alpha.value / 100; if (el.alpha.value) paint(app.target === 'all' ? { alpha: a } : { [app.target]: { alpha: a } }); });
  function useColor(c) {
    const tool = el.palette.dataset.from === 'tool';
    if (tool) { if (app.target === 'fill') app.fill = c; else app.color = c; } else if (c && c !== M.WHITE && app.target !== 'fill') app.color = c;
    savePrefs();
    if (!tool) paint(app.target === 'all' ? { all: c } : { [app.target]: { color: c } });
    refreshAll();
    if (tool) syncPalette();
  }
  function copyFormat() {
    const o = selected()[0];
    if (!o || app.sel.length !== 1) return;
    app.format = Paint.copy(o);
    refreshAll();
    toast('書式をコピーしました。ほかの部品を選んで「書式を貼る」を押してください');
  }
  async function pasteFormat() {
    const objs = selected(), doc = app.doc, state = app.state;
    if (!app.format || !objs.length) return;
    try {
      const next = await Promise.all(objs.map((o) => Paint.paste(o, app.format)));
      if (app.doc === doc && app.state === state && next.some((o, k) => o !== objs[k])) replaceObjs(app.selPage, next);
    } catch (e) { toast(e.message || '書式を当てられませんでした', 'error'); }
  }
  el.fmtCopy.addEventListener('click', copyFormat);
  el.fmtPaste.addEventListener('click', pasteFormat);
  el.custom.addEventListener('change', () => useColor(el.custom.value));
  $('pe-pen-color').addEventListener('click', () => togglePalette('tool'));

  const applyHelp = () => { document.body.classList.toggle('pe-hide-help', !app.showHelp); };
  el.showHelp.checked = app.showHelp;
  applyHelp();
  el.showHelp.addEventListener('change', () => { app.showHelp = el.showHelp.checked; savePrefs(); applyHelp(); });

  el.frames.checked = app.frames;
  el.frames.addEventListener('change', () => { app.frames = el.frames.checked; savePrefs(); app.pages.forEach((p) => { if (p.visible) drawOverlay(p); }); });
  el.lockBody.checked = app.lockBody;
  el.lockBody.addEventListener('change', () => {
    app.lockBody = el.lockBody.checked;
    savePrefs();
    const p = app.pages[app.selPage];
    if (p && selected().some((o) => isLocked(p, o))) select(-1, []); else refreshAll();
  });

  /* ---------- ファイルを開く ---------- */
  const isPdf = (f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
  /** list: [{ file, handle }]。すべて一覧に加え、最初の 1 件を表示する */
  async function openFiles(list) {
    const pdfs = list.filter((x) => x.file && isPdf(x.file)), json = list.find((x) => x.file && /\.json$/i.test(x.file.name));
    if (json) await hooks.json(json.file);
    if (json && !pdfs.length) return;
    if (list.length && !pdfs.length) { toast('PDF ファイルを選んでください', 'warn'); return; }
    if (!await window.PdfRichEditor.settle()) return;
    const docs = [];
    for (const { file, handle } of pdfs) {
      // 同じファイルを二重に開くと、上書きしたときに片方の編集が消える
      let same = null;
      if (handle && handle.isSameEntry) for (const d of app.docs) if (d.handle && await handle.isSameEntry(d.handle).catch(() => false)) { same = d; break; }
      if (same) toast(`「${same.name}」はすでに開いています`);
      docs.push(same || addDoc({ file, name: file.name, handle, stamp: { t: file.lastModified, n: file.size } }));
    }
    if (!docs.length) return;
    emit('docs');
    if (docs.length > 1) emit('many');
    await activate(docs[0]);
  }
  async function chooseFile() {
    if (window.showOpenFilePicker && !coarse()) {
      try {
        const hs = await window.showOpenFilePicker({ multiple: true, types: [{ description: 'PDF・作業のバックアップ', accept: { 'application/pdf': ['.pdf'], 'application/json': ['.json'] } }] });
        await openFiles(await Promise.all(hs.map(async (h) => ({ file: await h.getFile(), handle: h }))));
      } catch (e) { if (e.name !== 'AbortError') el.file.click(); }
      return;
    }
    el.file.click();
  }
  el.openBtn.addEventListener('click', chooseFile);
  el.emptyOpen.addEventListener('click', chooseFile);
  $('pe-add-files').addEventListener('click', chooseFile);
  el.file.addEventListener('change', async () => { const fs = [...el.file.files]; el.file.value = ''; await openFiles(fs.map((file) => ({ file }))); });
  el.sample.addEventListener('click', async () => {
    try {
      setLoading('見本を読み込んでいます…');
      const r = await fetch('sample.pdf');
      if (!r.ok) throw new Error();
      setLoading('');
      await openPdf(new Uint8Array(await r.arrayBuffer()), '80点_見本_添削済.pdf', null);
    } catch (_) { setLoading(''); toast('見本を読み込めませんでした', 'error'); }
  });
  window.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  window.addEventListener('drop', async (e) => {
    if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    if (!el.loading.hidden || document.querySelector('dialog[open]')) return;
    const items = [...e.dataTransfer.items].filter((i) => i.kind === 'file');
    const files = [...e.dataTransfer.files];
    const handles = await Promise.all(items.map((i) => (i.getAsFileSystemHandle ? i.getAsFileSystemHandle().catch(() => null) : null)));
    if (files.length && files.every((f) => f.type.startsWith('image/')) && app.doc.loaded) { emit('dropimage', { files, x: e.clientX, y: e.clientY }); return; }
    await openFiles(files.map((file, k) => ({ file, handle: handles[k] && handles[k].kind === 'file' ? handles[k] : null })));
  });

  /* ================= 保存 ================= */
  /** 編集を反映した PDF のバイト列。同じ状態なら作り直さない */
  function prepare(doc = app.doc) {
    if (!doc.loaded && doc.edits) return ensureDoc(doc).then(() => prepare(doc));
    if (!doc.loaded) return doc.bytes ? Promise.resolve(doc.bytes) : doc.file.arrayBuffer().then((b) => new Uint8Array(b));
    if (doc.prepared && doc.prepared.state === doc.state) return doc.prepared.promise;
    const state = doc.state;
    const promise = (async () => {
      if (state === doc.initial) return doc.bytes;
      const keys = new Set();
      state.forEach((objs) => objs.forEach((o) => o.leaves.forEach((l) => { if (l.kind === 'ntext') keys.add(l.font); })));
      const fonts = {};
      for (const k of keys) fonts[k] = (await T.loadFont(k)).bytes;
      const { bytes } = await M.savePdf({ bytes: doc.bytes, pages: doc.infos, state, initial: doc.initial, fonts, fontkit: window.fontkit });
      // 書き出した PDF が開けて、ページ数が変わっていないことを確かめてから渡す
      const check = await openInPdfjs(bytes.slice());
      const n = check.numPages;
      await check.destroy();
      if (n !== doc.infos.length) throw new Error('書き出した PDF のページ数が一致しません');
      return bytes;
    })();
    doc.prepared = { state, promise };
    promise.catch(() => { if (doc.prepared && doc.prepared.promise === promise) doc.prepared = null; });
    return promise;
  }

  const cleanName = (s) => s.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim();
  function outName() {
    const mode = el.saveForm.elements.mode.value;
    if (mode === 'over') return app.doc.srcName;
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
    const lost = M.lostComments(app.infos, app.state, app.initial);
    if (lost) warns.push(`コメント付きの注釈 ${lost} 個は、形や色を変えたため普通の描画として保存します。コメント本文は残りません。`);
    el.saveWarn.textContent = warns.join(' ');
    el.saveWarn.hidden = !warns.length;
  }
  function openSave() {
    if (!app.doc.loaded) return;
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

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  async function doSave(share) {
    const mode = el.saveForm.elements.mode.value;
    const name = outName();
    if (!name) return;
    const doc = app.doc, state = app.state, making = prepare(doc);    // 待つ間に文書が切り替わっても、この文書を保存する
    making.catch(() => {});
    el.saveGo.disabled = el.saveShare.disabled = true;
    try {
      let target = null;
      if (!share && mode === 'over') {
        target = doc.handle;
        if (await target.requestPermission({ mode: 'readwrite' }) !== 'granted') throw new Error('書き込みが許可されませんでした');
        const now = await target.getFile();
        if (doc.stamp && (now.lastModified !== doc.stamp.t || now.size !== doc.stamp.n) &&
          !window.confirm('開いたあとに、元のファイルが別の場所で更新されています。上書きすると、その更新は失われます。続けますか？')) return;
      } else if (!share && window.showSaveFilePicker && !coarse()) {
        target = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }] });
      }
      const bytes = await making;
      if (share) await navigator.share({ files: [new File([bytes], name, { type: 'application/pdf' })] });
      else if (target) {
        const w = await target.createWritable();
        try { await w.write(bytes); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
      } else {
        download(new Blob([bytes], { type: 'application/pdf' }), name);
      }
      if (mode === 'over' && !share) { const f = await target.getFile(); doc.stamp = { t: f.lastModified, n: f.size }; }
      doc.savedState = state;
      doc.unsaved = false;
      emit('docs');
      if (doc === app.doc) el.saveDlg.close();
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
  window.addEventListener('beforeunload', (e) => { if (app.docs.some((d) => isDirty(d) && !(d.kept && d.kept.state === d.state))) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- キーボード ---------- */
  const TOOL_KEYS = { v: 'select', h: 'hand', t: 'text', p: 'pen', m: 'marker', l: 'line', 'shift+l': 'arrow', o: 'ellipse', x: 'cross', r: 'rect' };
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || !app.doc.loaded || !el.loading.hidden || document.querySelector('dialog[open], .t3-modal-backdrop.open') || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
    const k = e.key.toLowerCase(), cmd = e.ctrlKey || e.metaKey;
    const run = (fn) => { e.preventDefault(); fn(); };
    if (cmd && k === 'z') run(e.shiftKey ? redo : undo);
    else if (cmd && k === 'y') run(redo);
    else if (cmd && k === 's') run(openSave);
    else if (cmd && e.altKey && k === 'c') run(copyFormat);
    else if (cmd && e.altKey && k === 'v') run(pasteFormat);
    else if (cmd && k === 'd') run(duplicateSelected);
    else if (cmd && k === 'g') run(e.shiftKey ? ungroupSelected : groupSelected);
    else if (cmd && k === 'b' && app.sel.length === 1) run(editSelectedText);
    else if (cmd && k === 'a') run(() => { const p = currentPage(); if (p) { const objs = app.state[p.index].filter((o) => !isLocked(p, o)), front = objs.filter((o) => !isBody(p, o)); select(p.index, (front.length ? front : objs).map((o) => o.id)); } });
    else if (!cmd && (k === ']' || k === '[') && app.sel.length) run(() => reorderSelected(k === ']'));
    else if (Vp.zoomKey(e, { in: () => zoomTo(app.zoom * 1.25), out: () => zoomTo(app.zoom / 1.25), actual, fit: () => { app.fit = ''; setFit('page'); }, focus: focusSelection })) { /* 済み */ }
    else if (cmd) { /* ブラウザの操作に任せる */ } else if (k === 'escape') run(() => { if (drag) cancelDrag(); else if (app.tool !== 'select') setTool('select'); else select(-1, []); });
    else if ((k === 'delete' || k === 'backspace') && app.sel.length) run(deleteSelected);
    else if (k === 'enter' && app.sel.length === 1 && !/^(BUTTON|A)$/.test(e.target.tagName)) run(editSelectedText);
    else if (!e.altKey && !drag && TOOL_KEYS[(e.shiftKey ? 'shift+' : '') + k]) run(() => { app.multi = false; setTool(TOOL_KEYS[(e.shiftKey ? 'shift+' : '') + k]); });
    else if (k.startsWith('arrow') && app.sel.length) {
      const s = e.shiftKey ? 10 : 1, p = app.pages[app.selPage];
      const v = { arrowleft: [-s, 0], arrowright: [s, 0], arrowup: [0, -s], arrowdown: [0, s] }[k];
      if (!v) return;
      const o = M.apply(p.Di, 0, 0), t = M.apply(p.Di, ...v);
      run(() => replaceObjs(app.selPage, selected().map((x) => M.moveShape(x, t[0] - o[0], t[1] - o[1]))));
    }
  });

  el.prefixText.value = prefs.prefix ?? '修正_';
  // 最初の 1 件を早く開けるよう、画面を出した直後に解析用のワーカーを起動しておく
  setTimeout(() => { try { pdfWorker(); } catch (_) { /* 開くときに作り直す */ } }, 0);
  window.PdfEditor = {
    app, el, bus, emit, hooks, toast, clamp, coarse, svg, activate, settled: () => switching, addDoc, openFiles, isPdf, closeDoc, isDirty, prepare, withLoading, ensureDoc, resolvePage, applyZoom, zoomTo, drawOverlay, setLoading, openInPdfjs, renderPage,
    commit, commitMany, replaceObjs, addObjs, select, selected, objNode, objKind, layerOf, isLocked, reorderSelected, deleteSelected, duplicateSelected, groupSelected, ungroupSelected, editSelectedText, copyFormat, pasteFormat, focusSelection, setFit,
    hit(x, y) { const p = pageAt(x, y), r = p && p.div.getBoundingClientRect(); return p && p.doc.ready[p.index] ? { page: p.index, obj: pick(p, [(x - r.left) / app.scale, (y - r.top) / app.scale], 4)[0] || null } : null; },
    currentPage, goToPage, refreshAll, setTool, savePrefs, download, cleanName,
    prefs: () => prefs, KIND_COLORS, COLORS
  };
  syncTools();
  refreshAll();
})();
