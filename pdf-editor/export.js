/* PDF 注釈エディター まとめて書き出す（結合・分割・QR・容量・ZIP） v3.2.0 */
(() => {
  'use strict';

  const M = window.PdfEditModel, T = window.PdfText, PE = window.PdfEditor;
  const { app, bus, toast } = PE, { h, mb } = PE.panel;
  const $ = (id) => document.getElementById(id);
  const JSQR_URL = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
  const JSQR_SRI = 'sha384-b5Ya4Bq3qCyz39m2ISh+4DxjAIljdeFwK/BsXLuj9gugaNwAcj/ia15fxNZL9Nlx';
  const dlg = $('pe-export-dialog'), form = $('pe-export-form');
  const ui = { docs: $('pe-ex-docs'), mode: $('pe-ex-mode'), param: $('pe-ex-param'), paramRow: $('pe-ex-param-row'), paramLabel: $('pe-ex-param-label'), name: $('pe-ex-name'), limit: $('pe-ex-limit'), mb: $('pe-ex-mb'), list: $('pe-ex-list'), status: $('pe-ex-status'), paste: $('pe-ex-paste'), pasteBox: $('pe-ex-paste-box'), zip: $('pe-ex-zip'), folder: $('pe-ex-folder'), each: $('pe-ex-each'), over: $('pe-ex-over'), scan: $('pe-ex-scan'), log: $('pe-ex-log'), cancel: $('pe-ex-close') };
  const yieldUi = () => new Promise((r) => setTimeout(r, 0));

  /* ================= QR ================= */
  const REGIONS = [[0.6, 0, 0.4, 0.25], [0, 0.8, 0.4, 0.2], [0, 0, 0.4, 0.25], [0.6, 0.8, 0.4, 0.2], [0, 0, 1, 1]];
  async function readPage(pdf, no) {
    const page = await pdf.getPage(no), base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(3, 1684 / Math.max(base.width, base.height)) });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    const g = c.getContext('2d', { willReadFrequently: true });
    await page.render({ canvasContext: g, viewport: vp, background: '#ffffff' }).promise;
    page.cleanup();
    const found = [];
    REGIONS.forEach(([x, y, w, hh], k) => {
      if (k > 1 && found.length) return;                       // 右上と左下で読めれば、ほかは探さない
      const im = g.getImageData(Math.floor(x * c.width), Math.floor(y * c.height), Math.floor(w * c.width), Math.floor(hh * c.height));
      const r = window.jsQR(im.data, im.width, im.height, { inversionAttempts: 'dontInvert' });
      if (r && r.data && !found.includes(r.data)) found.push(r.data);
    });
    c.width = c.height = 0;
    return found;
  }
  /** 4 桁以下の数字だけのものは「ページ番号＋総ページ数」、それ以外を区分の目印とみなす */
  const isPageNo = (t) => /^\d{1,4}$/.test(t);
  function keyOf(codes) {
    const key = codes.filter((t) => !isPageNo(t)).sort((a, b) => b.length - a.length)[0] || null;
    const no = codes.find((t) => /^\d{4}$/.test(t));
    return { key, first: !!no && +no.slice(0, 2) === 1 };
  }
  const idOf = (key) => ((key || '').match(/\d+/g) || []).sort((a, b) => b.length - a.length)[0] || (key || '').replace(/[^\w-]+/g, '_').slice(0, 40);
  async function scanDoc(doc, tick) {
    if (doc.qr && doc.qr.state === doc.state) return doc.qr.pages;
    await T.loadScript(JSQR_URL, JSQR_SRI);
    const pdf = await PE.openInPdfjs((await PE.prepare(doc)).slice());
    try {
      const pages = [];
      for (let k = 1; k <= pdf.numPages; k++) { tick(`QR を読み取っています… ${doc.name} ${k} / ${pdf.numPages}`); pages.push(await readPage(pdf, k)); await yieldUi(); }
      doc.qr = { state: doc.state, pages };
      return pages;
    } finally { pdf.destroy().catch(() => {}); }
  }
  /** QR が変わる所で区切る。QR のないページ（別紙）は直前の区分に入れる */
  function segments(pages) {
    const out = [];
    pages.forEach((codes, k) => {
      const { key, first } = keyOf(codes);
      const cur = out[out.length - 1];
      if (!cur || (key && cur.key && (key !== cur.key || (first && cur.pages.length > 0)))) out.push({ key, pages: [k] });
      else { cur.pages.push(k); if (!cur.key) cur.key = key; }
    });
    return out;
  }

  /* ================= 容量 ================= */
  const LEVELS = [[220, 0.82], [200, 0.76], [170, 0.72], [150, 0.68], [130, 0.62], [110, 0.56], [96, 0.5]];
  const num = (v, d) => (v instanceof PDFLib.PDFNumber ? v.asNumber() : d);
  function jpegComponents(b) {
    for (let k = 2; k + 9 < b.length;) {
      if (b[k] !== 0xff) { k++; continue; }
      const t = b[k + 1];
      if (t === 0xff) { k++; continue; }
      if (t >= 0xc0 && t <= 0xcf && t !== 0xc4 && t !== 0xc8 && t !== 0xcc) return b[k + 9];
      if (t === 0xd8 || (t >= 0xd0 && t <= 0xd7) || t === 1) { k += 2; continue; }
      k += 2 + (b[k + 2] << 8 | b[k + 3]);
    }
    return 0;
  }
  async function inflate(bytes) {
    const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  function unPredict(raw, w, hh, n) {
    const row = w * n, out = new Uint8Array(row * hh);
    for (let y = 0; y < hh; y++) {
      const t = raw[y * (row + 1)], src = y * (row + 1) + 1, o = y * row;
      for (let x = 0; x < row; x++) {
        const a = x >= n ? out[o + x - n] : 0, b = y ? out[o + x - row] : 0, c = x >= n && y ? out[o + x - row - n] : 0;
        let p = 0;
        if (t === 1) p = a; else if (t === 2) p = b; else if (t === 3) p = (a + b) >> 1; else if (t === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        out[o + x] = raw[src + x] + p;
      }
    }
    return out;
  }
  /** 再圧縮しても安全な画像だけを取り出す。白黒 2 値・CMYK・パレット・マスクは触らない */
  async function imageOf(ctx, s) {
    const get = (k) => M.dictGet(ctx, s.dict, k);
    const w = num(get('Width'), 0), hh = num(get('Height'), 0);
    if (M.nameOf(get('Subtype')) !== 'Image' || s.contents.length < 15000 || w < 64 || hh < 64 || num(get('BitsPerComponent'), 8) !== 8) return null;
    if (get('ImageMask') || get('Decode') || get('Mask')) return null;
    let cs = get('ColorSpace'), n = 0;
    if (cs instanceof PDFLib.PDFName) n = { DeviceRGB: 3, DeviceGray: 1 }[M.nameOf(cs)] || 0;
    else if (cs instanceof PDFLib.PDFArray) {
      const kind = M.nameOf(M.deref(ctx, cs.get(0)));
      if (kind === 'ICCBased') n = num(M.dictGet(ctx, M.deref(ctx, cs.get(1)).dict, 'N'), 0); else n = { CalRGB: 3, CalGray: 1 }[kind] || 0;
    }
    if (n !== 1 && n !== 3) return null;
    let f = get('Filter');
    if (f instanceof PDFLib.PDFArray) { if (f.size() !== 1) return null; f = M.deref(ctx, f.get(0)); }
    f = M.nameOf(f);
    if (f === 'DCTDecode') {
      if (![1, 3].includes(jpegComponents(s.contents))) return null;
      return { w, h: hh, bmp: await createImageBitmap(new Blob([s.contents], { type: 'image/jpeg' }), { colorSpaceConversion: 'none', imageOrientation: 'none' }).catch(() => createImageBitmap(new Blob([s.contents], { type: 'image/jpeg' }))) };
    }
    if (f !== 'FlateDecode') return null;
    let parms = get('DecodeParms');
    if (parms instanceof PDFLib.PDFArray) parms = M.deref(ctx, parms.get(0));
    const pred = num(M.dictGet(ctx, parms, 'Predictor'), 1);
    if (pred !== 1 && pred < 10) return null;
    let raw = await inflate(s.contents);
    if (pred >= 10) { if (raw.length < (w * n + 1) * hh) return null; raw = unPredict(raw, w, hh, n); }
    if (raw.length < w * hh * n) return null;
    const im = new ImageData(w, hh);
    for (let k = 0, j = 0; k < w * hh; k++, j += n) { im.data[k * 4] = raw[j]; im.data[k * 4 + 1] = raw[n === 3 ? j + 1 : j]; im.data[k * 4 + 2] = raw[n === 3 ? j + 2 : j]; im.data[k * 4 + 3] = 255; }
    return { w, h: hh, bmp: await createImageBitmap(im) };
  }
  async function encode(img, dpi, q, longSide) {
    const k = Math.min(1, dpi * longSide / 72 / Math.max(img.w, img.h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.w * k));
    c.height = Math.max(1, Math.round(img.h * k));
    const g = c.getContext('2d', { alpha: false });
    g.imageSmoothingQuality = 'high';
    g.drawImage(img.bmp, 0, 0, c.width, c.height);
    const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
    const out = { w: c.width, h: c.height, bytes: new Uint8Array(await b.arrayBuffer()) };
    c.width = c.height = 0;
    return out;
  }
  /** target バイト以下になるまで、画像の解像度と画質を段階的に下げる。codes: 読めなければならない QR（ページごと） */
  async function shrink(bytes, target, codes) {
    if (bytes.length <= target) return { bytes, ok: true, changed: false };
    const doc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false }), ctx = doc.context;
    const longSide = Math.max(...doc.getPages().map((p) => Math.max(p.getWidth(), p.getHeight())));
    const masks = new Set(), pool = [];
    for (const [, v] of ctx.enumerateIndirectObjects()) if (v instanceof PDFLib.PDFRawStream) { const m = v.dict.get(PDFLib.PDFName.of('SMask')); if (m) masks.add(m); }
    for (const [ref, v] of ctx.enumerateIndirectObjects()) {
      if (!(v instanceof PDFLib.PDFRawStream) || masks.has(ref)) continue;
      let img = null;
      try { img = await imageOf(ctx, v); } catch (_) { /* 読めない画像はそのまま */ }
      if (img) pool.push({ ref, src: v, size: v.contents.length, img });
    }
    let best = null;
    try {
      if (!pool.length) return { bytes, ok: false, changed: false };
      const last = LEVELS.length - 1;
      let floor = -1;                                             // QR が読めなくなった段階。そこからは画質を戻していく
      for (let n = 0; n >= 0 && n <= last; n += floor < 0 ? 1 : -1) {
        const [dpi, q] = LEVELS[n];
        let est = bytes.length;
        const made = [];
        for (const p of pool) { const e = await encode(p.img, dpi, q, longSide); const use = e.bytes.length < p.size * 0.95; made.push(use ? e : null); if (use) est += e.bytes.length - p.size; }
        await yieldUi();
        if (est > target && n < last && floor < 0) continue;
        pool.forEach((p, k) => {
          if (!made[k]) { ctx.assign(p.ref, p.src); return; }
          const d = { Type: 'XObject', Subtype: 'Image', Width: made[k].w, Height: made[k].h, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode' };
          const s = ctx.stream(made[k].bytes, d);
          for (const key of ['SMask', 'Interpolate', 'OC']) { const v = p.src.dict.get(PDFLib.PDFName.of(key)); if (v) s.dict.set(PDFLib.PDFName.of(key), v); }
          ctx.assign(p.ref, s);
        });
        const out = await doc.save({ updateFieldAppearances: false, useObjectStreams: true });
        if (codes && !(await sameCodes(out, codes))) { if (best) return { ...best, ok: false, qr: false }; floor = n; continue; }
        best = { bytes: out, changed: true, dpi };
        if (floor >= 0) return { ...best, ok: false, qr: false };
        if (out.length <= target) return { ...best, ok: true };
      }
      return { ...(best || { bytes, changed: false }), ok: false, qr: floor < 0 };
    } finally { pool.forEach((p) => p.img.bmp.close && p.img.bmp.close()); }
  }
  async function sameCodes(bytes, codes) {
    if (!codes.some((c) => c.length)) return true;
    const pdf = await PE.openInPdfjs(bytes.slice());
    try {
      for (let k = 0; k < codes.length; k++) if (codes[k].length) { const now = await readPage(pdf, k + 1); if (codes[k].some((c) => !now.includes(c))) return false; }
      return true;
    } finally { pdf.destroy().catch(() => {}); }
  }

  /* ================= ZIP（無圧縮） ================= */
  const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  function crc32(b) { let c = 0xffffffff; for (let k = 0; k < b.length; k++) c = CRC[(c ^ b[k]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function zip(files) {
    const parts = [], central = [], enc = new TextEncoder(), now = new Date();
    const time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1, date = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate();
    let at = 0;
    const rec = (n, list) => { const v = new DataView(new ArrayBuffer(n)); let o = 0; for (const [size, val] of list) { if (size === 2) v.setUint16(o, val, true); else v.setUint32(o, val, true); o += size; } return new Uint8Array(v.buffer); };
    for (const f of files) {
      const name = enc.encode(f.name), crc = crc32(f.bytes), n = f.bytes.length;
      const body = [[2, 20], [2, 0x800], [2, 0], [2, time], [2, date], [4, crc], [4, n], [4, n], [2, name.length], [2, 0]];
      parts.push(rec(30, [[4, 0x04034b50], ...body]), name, f.bytes);
      central.push(rec(46, [[4, 0x02014b50], [2, 20], ...body, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), name);
      at += 30 + name.length + n;
    }
    const size = central.reduce((s, x) => s + x.length, 0);
    return new Blob([...parts, ...central, rec(22, [[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0]])], { type: 'application/zip' });
  }

  /* ================= 計画 ================= */
  let plan = [], planSeq = 0, working = false;
  const chosen = () => app.docs.filter((d) => { const c = ui.docs.querySelector(`[data-doc="${d.id}"]`); return c && c.checked; });
  async function pageCount(doc) {
    if (doc.infos.length) return doc.infos.length;
    if (!doc.count) { const pdf = await PE.openInPdfjs(await PE.prepare(doc).then((b) => b.slice())); doc.count = pdf.numPages; pdf.destroy().catch(() => {}); }
    return doc.count;
  }
  const range = (n) => Array.from({ length: n }, (_, k) => k);
  function parseRanges(text, n, over = () => {}) {
    const out = [];
    for (const part of text.normalize('NFKC').split(/[\/\n;]+/).map((s) => s.trim()).filter(Boolean)) {
      const pages = [];
      for (const r of part.split(/[,、\s]+/).filter(Boolean)) {
        const m = r.match(/^(\d*)([-~〜]?)(\d*)$/);
        if (!m || (!m[1] && !m[3])) throw new Error(`ページの指定「${r}」を読み取れません`);
        const a = m[1] ? +m[1] : 1, b = m[2] ? (m[3] ? +m[3] : n) : a;
        if (a < 1 || a > n || b < a) throw new Error(`ページの指定「${r}」は、この PDF（${n} ページ）に合いません`);
        if (b > n) over();
        for (let k = a; k <= Math.min(b, n); k++) pages.push(k - 1);
      }
      if (pages.length) out.push(pages);
    }
    return out;
  }
  const stem = (n) => n.replace(/\.pdf$/i, '');
  function fillNames() {
    const t = ui.name.value.trim() || '{元}', seen = new Map(), width = Math.max(2, String(plan.length).length);
    plan.forEach((o, k) => {
      if (o.typed === undefined) {
        const pages = o.parts[0].pages, all = o.parts.length > 1 || !pages;
        o.name = PE.cleanName(t.replace(/\{元\}/g, stem(o.parts[0].doc.name)).replace(/\{番号\}/g, String(k + 1).padStart(width, '0')).replace(/\{ID\}/gi, o.key ? idOf(o.key) : '')
          .replace(/\{ページ\}/g, all ? '' : pages.length > 1 ? `${pages[0] + 1}-${pages[pages.length - 1] + 1}` : String(pages[0] + 1))).replace(/^[_\-\s]+|[_\-\s]+$/g, '') || `書き出し_${k + 1}`;
      } else o.name = o.typed;
      let name = o.name;
      for (let n = 2; seen.has(name.toLowerCase()); n++) name = `${o.name}(${n})`;
      seen.set(name.toLowerCase(), 1);
      o.name = name;
    });
  }
  async function makePlan(scan) {
    const my = ++planSeq, mode = ui.mode.value, docs = chosen();
    ui.scan.hidden = mode !== 'qr';
    ui.paramRow.hidden = !['every', 'range'].includes(mode);
    ui.paramLabel.textContent = mode === 'every' ? '何ページごと' : 'ページの範囲（区切りは / ）';
    ui.param.placeholder = mode === 'every' ? '2' : '1-3 / 4-6 / 7,9';
    const out = [];
    let msg = '';
    try {
      for (const doc of docs) {
        if (mode === 'each') out.push({ parts: [{ doc, pages: null }], count: await pageCount(doc) });
        else if (mode === 'merge') { if (!out.length) out.push({ parts: [], count: 0 }); out[0].parts.push({ doc, pages: null }); out[0].count += await pageCount(doc); } else if (mode === 'qr') {
          if (!scan && !(doc.qr && doc.qr.state === doc.state)) { msg = '「QR を読み取る」を押すと、区分ごとの一覧を作ります。'; continue; }
          const pages = await scanDoc(doc, say);
          for (const s of segments(pages)) out.push({ parts: [{ doc, pages: s.pages }], key: s.key, count: s.pages.length, codes: s.pages.map((k) => pages[k]) });
        } else {
          const n = await pageCount(doc), text = ui.param.value.trim();
          const sets = mode === 'every' ? range(Math.ceil(n / Math.max(1, parseInt(text || '2', 10) || 1))).map((k) => { const m = Math.max(1, parseInt(text || '2', 10) || 1); return range(n).slice(k * m, k * m + m); }) : text ? parseRanges(text, n, () => { msg = `「${doc.name}」は ${n} ページまでなので、そこまでを書き出します。`; }) : [];
          if (mode === 'range' && !text) msg = 'ページの範囲を入力してください。';
          sets.forEach((pages) => out.push({ parts: [{ doc, pages }], count: pages.length }));
        }
        if (my !== planSeq) return;
      }
      if (mode === 'qr' && out.length && !out.some((o) => o.key)) msg = 'QR コードを読み取れませんでした。枚数か範囲で分けてください。';
      else if (mode === 'qr' && out.some((o) => !o.key)) msg = 'QR のない区分があります。名前を確かめてください。';
    } catch (e) { msg = e.message && /[ぁ-ん]/.test(e.message) ? e.message : 'ページを数えられませんでした'; }
    if (my !== planSeq) return;
    plan = out;
    fillNames();
    drawPlan();
    say(msg);
  }
  const say = (t) => { ui.status.textContent = t || ''; };
  function drawPlan() {
    ui.list.replaceChildren(...plan.map((o) => {
      const i = h('input', { type: 'text', class: 't3-input', value: o.name, 'aria-label': '書き出す名前' });
      i.addEventListener('change', () => { const v = PE.cleanName(stem(i.value)); o.typed = v || undefined; fillNames(); drawPlan(); });
      const pages = o.parts.length > 1 ? `${o.parts.length} 件` : o.parts[0].pages ? `p.${o.parts[0].pages[0] + 1}${o.count > 1 ? '〜' : ''}` : '';
      return h('div', { class: 'pe-ex-row' }, i, h('small', {}, `${pages} ${o.count} ページ`.trim()), h('small', { class: 'pe-ex-size' + (o.warn ? ' is-warn' : ''), title: o.warn || '' }, o.warn ? `${mb(o.size)} ⚠` : o.size ? mb(o.size) : ''));
    }));
    const ok = plan.length > 0 && !working;
    ui.zip.disabled = ui.folder.disabled = ui.each.disabled = ui.over.disabled = !ok;
    ui.over.hidden = !(ui.mode.value === 'each' && plan.length && plan.every((o) => o.parts[0].doc.handle));
    ui.zip.textContent = plan.length > 1 ? `ZIP で保存（${plan.length} 件）` : 'ZIP で保存';
  }

  /* ================= 書き出し ================= */
  async function build(o) {
    if (o.parts.length === 1 && !o.parts[0].pages) return PE.prepare(o.parts[0].doc);
    const out = await PDFLib.PDFDocument.create({ updateMetadata: false });
    for (const { doc, pages } of o.parts) {
      const bytes = await PE.prepare(doc);
      let src = loaded.get(doc);
      if (!src || src.bytes !== bytes) loaded.set(doc, src = { bytes, pdf: await PDFLib.PDFDocument.load(bytes, { updateMetadata: false }) });
      (await out.copyPages(src.pdf, pages || range(src.pdf.getPageCount()))).forEach((p) => out.addPage(p));
    }
    return out.save({ updateFieldAppearances: false, useObjectStreams: true });
  }
  const loaded = new Map();
  /** 1 件ずつ作って sink に渡す */
  async function run(sink) {
    const limit = ui.limit.checked ? Math.max(0.1, parseFloat(ui.mb.value) || 4) * 1048576 : 0;
    const states = new Map(plan.flatMap((o) => o.parts.map((p) => [p.doc, p.doc.state])));
    const warns = [];
    working = true;
    drawPlan();
    ui.cancel.disabled = true;
    form.querySelectorAll('fieldset').forEach((f) => { f.disabled = true; });
    const t0 = performance.now();
    try {
      for (let k = 0; k < plan.length; k++) {
        const o = plan[k];
        say(`書き出しています… ${k + 1} / ${plan.length}`);
        await yieldUi();
        let bytes = await build(o);
        o.warn = '';
        if (limit && bytes.length > limit) {
          let codes = o.codes;
          if (!codes) {
            // 分割に QR を使わないときも、先頭ページの QR が読めなくなっていないかを見る
            try { await T.loadScript(JSQR_URL, JSQR_SRI); const pdf = await PE.openInPdfjs(bytes.slice()); try { codes = [await readPage(pdf, 1)]; } finally { pdf.destroy().catch(() => {}); } } catch (_) { codes = null; }
          }
          const r = await shrink(bytes, limit, codes);
          bytes = r.bytes;
          if (!r.ok) o.warn = r.qr === false ? 'これ以上圧縮すると QR が読めなくなるため、指定の容量を超えています' : '画像を圧縮しても、指定の容量に収まりませんでした';
          if (o.warn) warns.push(o.name);
        }
        o.size = bytes.length;
        await sink({ name: o.name + '.pdf', bytes, plan: o });
      }
      return { warns, states, ms: performance.now() - t0 };
    } finally {
      working = false;
      loaded.clear();
      ui.cancel.disabled = false;
      form.querySelectorAll('fieldset').forEach((f) => { f.disabled = false; });
      drawPlan();
      say('');
    }
  }
  function finish({ warns, states }, text) {
    if (ui.mode.value !== 'range') states.forEach((s, d) => { d.savedState = s; });
    bus.dispatchEvent(new CustomEvent('docs'));
    PE.refreshAll();
    if (warns.length) { say(`${warns.length} 件は指定の容量に収まっていません。一覧の ⚠ を確かめてください。`); toast(`${text}（${warns.length} 件は容量超過）`, 'warn', 6000); } else { dlg.close(); toast(text, 'success', 4500); }
  }
  const logFile = () => ({ name: '修正ログ.json', bytes: new TextEncoder().encode(PE.log.text([...new Set(plan.flatMap((o) => o.parts.map((p) => p.doc)))], false)) });
  const guard = (fn) => async () => {
    if (working || !plan.length) return;
    try { await fn(); } catch (e) {
      if (e.name === 'AbortError') return;
      console.warn('書き出しに失敗', e);
      const t = e.message && /[ぁ-ん]/.test(e.message) ? e.message : '書き出せませんでした';
      say(t);
      toast(t, 'error', 6000);
    }
  };
  ui.zip.addEventListener('click', guard(async () => {
    const files = [];
    const r = await run(async (f) => files.push(f));
    if (ui.log.checked) files.push(logFile());
    PE.download(zip(files), `${plan.length === 1 ? plan[0].name : '添削PDF_' + new Date().toLocaleDateString('sv').replace(/-/g, '')}.zip`);
    finish(r, `${plan.length} 件を ZIP にまとめました`);
  }));
  ui.folder.addEventListener('click', guard(async () => {
    const dir = await window.showDirectoryPicker({ mode: 'readwrite' });
    const clash = [];
    for (const o of plan) { try { await dir.getFileHandle(o.name + '.pdf'); clash.push(o.name); } catch (_) { /* まだない */ } }
    if (clash.length && !window.confirm(`同じ名前のファイルが ${clash.length} 件あります。置き換えますか？\n${clash.slice(0, 5).join('\n')}${clash.length > 5 ? '\n…' : ''}`)) return;
    let n = 0;
    const r = await run(async (f) => { await write(await dir.getFileHandle(f.name, { create: true }), f.bytes); n++; });
    if (ui.log.checked) { const f = logFile(); await write(await dir.getFileHandle(f.name, { create: true }), f.bytes); }
    finish(r, `${n} 件をフォルダーに保存しました`);
  }));
  async function write(handle, bytes) {
    const w = await handle.createWritable();
    try { await w.write(bytes); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
  }
  ui.each.addEventListener('click', guard(async () => {
    let n = 0;
    const r = await run(async (f) => { PE.download(new Blob([f.bytes], { type: 'application/pdf' }), f.name); n++; await new Promise((x) => setTimeout(x, 350)); });
    finish(r, `${n} 件を保存しました`);
  }));
  ui.over.addEventListener('click', guard(async () => {
    const moved = [];
    for (const o of plan) {
      const d = o.parts[0].doc, f = await d.handle.getFile();
      if (d.stamp && (f.lastModified !== d.stamp.t || f.size !== d.stamp.n)) moved.push(d.srcName);
      if (await d.handle.requestPermission({ mode: 'readwrite' }) !== 'granted') throw new Error('書き込みが許可されませんでした');
    }
    if (!window.confirm(`元のファイル ${plan.length} 件を上書きします。${moved.length ? `\n開いたあとに別の場所で更新されたものが ${moved.length} 件あり、その更新は失われます。` : ''}\n続けますか？`)) return;
    const r = await run(async (f) => { const d = f.plan.parts[0].doc; await write(d.handle, f.bytes); const x = await d.handle.getFile(); d.stamp = { t: x.lastModified, n: x.size }; });
    finish(r, `${plan.length} 件を上書きしました`);
  }));

  function open() {
    if (!app.docs.length) return;
    ui.docs.replaceChildren(...app.docs.map((d) => {
      const c = h('input', { type: 'checkbox', checked: true });
      c.dataset.doc = d.id;
      return h('label', {}, c, h('span', {}, d.name), PE.isDirty(d) ? h('small', {}, '編集あり') : null);
    }));
    ui.pasteBox.hidden = true;
    ui.folder.hidden = !window.showDirectoryPicker || PE.coarse();
    dlg.showModal();
    makePlan();
  }
  const TEMPLATES = { each: '{元}', merge: '{元}_結合', qr: '{ID}_{元}', every: '{元}_{番号}', range: '{元}_{ページ}' };
  ui.mode.addEventListener('change', () => { ui.name.value = TEMPLATES[ui.mode.value]; makePlan(); });
  ui.docs.addEventListener('change', () => makePlan());
  ui.param.addEventListener('input', () => makePlan());
  ui.name.addEventListener('input', () => { plan.forEach((o) => { o.typed = undefined; }); fillNames(); drawPlan(); });
  ui.scan.addEventListener('click', async () => { ui.scan.disabled = true; try { await makePlan(true); } finally { ui.scan.disabled = false; } });
  ui.limit.addEventListener('change', () => { ui.mb.disabled = !ui.limit.checked; });
  $('pe-ex-paste-btn').addEventListener('click', () => { ui.pasteBox.hidden = !ui.pasteBox.hidden; if (!ui.pasteBox.hidden) { ui.paste.value = plan.map((o) => o.name).join('\n'); ui.paste.focus(); ui.paste.select(); } });
  $('pe-ex-paste-go').addEventListener('click', () => {
    const rows = ui.paste.value.split(/\r?\n/).map((s) => PE.cleanName(stem(s.trim())));
    while (rows.length && !rows[rows.length - 1]) rows.pop();
    plan.forEach((o, k) => { if (rows[k]) o.typed = rows[k]; });
    fillNames();
    drawPlan();
    ui.pasteBox.hidden = true;
    say(rows.length !== plan.length ? `一覧は ${rows.length} 行、書き出しは ${plan.length} 件です。対応を確かめてください。` : '');
  });
  dlg.addEventListener('cancel', (e) => { if (working) e.preventDefault(); });
  form.addEventListener('submit', (e) => e.preventDefault());
  $('pe-export-open').addEventListener('click', open);
  $('pe-save-many').addEventListener('click', () => { PE.el.saveDlg.close(); open(); });

  Object.assign(PE, { exporter: { open, get plan() { return plan; } } });
})();
