/* PDF 注釈エディター 生徒ごとの区切り（区分）と、表示する範囲 v3.4.2 */
/*
 * 1 つの PDF に何人分つながっていても、1 人 1 ファイルでも、同じ「区分」として扱う。
 *   doc.sections: [{ start, name, key }]（null なら PDF 全体で 1 区分） / doc.marks: ページごとの、答案に印刷されたページ番号
 *   区分: { doc, at, name, key, pages: [ページ], slots: [ページごとの位置] }  位置は '1', '2', …、別紙は 'x1', …
 * 一覧・レイヤー・参照・まとめて編集・書き出しは、すべてこの区分を通して生徒とページを対応づける。
 */
(() => {
  'use strict';

  const PE = window.PdfEditor;
  const { app, bus, emit, el, toast } = PE;
  const $ = (id) => document.getElementById(id);
  const JSQR_URL = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
  const JSQR_SRI = 'sha384-b5Ya4Bq3qCyz39m2ISh+4DxjAIljdeFwK/BsXLuj9gugaNwAcj/ia15fxNZL9Nlx';
  const stem = (n) => n.replace(/\.(pdf|png|jpe?g|webp)$/i, '');
  const idle = () => new Promise((r) => (window.requestIdleCallback ? requestIdleCallback(r, { timeout: 400 }) : setTimeout(r, 30)));

  /* ================= QR ================= */
  // 読み取りは別スレッドで行い、裏で調べている間も編集の手を止めない
  let reader = null, seq = 0;
  const waiting = new Map();
  function qrReader() {
    if (!reader) {
      reader = (async () => {
        const r = await fetch(JSQR_URL, { integrity: JSQR_SRI });
        if (!r.ok) throw new Error();
        const code = `${await r.text()}\n;onmessage = ({ data: { id, bufs } }) => { const J = self.jsQR || self.exports && self.exports.jsQR; const out = []; for (const [k, b] of bufs.entries()) { if (k > 1 && out.length) break; const q = J(new Uint8ClampedArray(b.buf), b.w, b.h, { inversionAttempts: 'dontInvert' }); if (q && q.data && !out.includes(q.data)) out.push(q.data); } postMessage({ id, out }); };`;
        const w = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
        w.onmessage = ({ data }) => { const f = waiting.get(data.id); waiting.delete(data.id); if (f) f.res(data.out); };
        w.onerror = () => { waiting.forEach((f) => f.rej(new Error('QR を読み取れませんでした'))); waiting.clear(); };
        return w;
      })().catch(() => { reader = null; throw new Error('QR の読み取りに必要な部品を読み込めませんでした。通信状況を確認してください'); });
    }
    return reader;
  }
  // 右上と左下で読めれば、ほかは探さない
  const REGIONS = [[0.6, 0, 0.4, 0.25], [0, 0.8, 0.4, 0.2], [0, 0, 0.4, 0.25], [0.6, 0.8, 0.4, 0.2], [0, 0, 1, 1]];
  /** 1 ページの QR の文字列をすべて返す */
  async function readPage(pdf, no) {
    const w = await qrReader(), page = await pdf.getPage(no), base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(3, 1684 / Math.max(base.width, base.height)) });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    const g = c.getContext('2d', { willReadFrequently: true });
    await page.render({ canvasContext: g, viewport: vp, background: '#ffffff' }).promise;
    page.cleanup();
    const bufs = REGIONS.map(([x, y, rw, rh]) => { const im = g.getImageData(Math.floor(x * c.width), Math.floor(y * c.height), Math.floor(rw * c.width), Math.floor(rh * c.height)); return { buf: im.data.buffer, w: im.width, h: im.height }; });
    c.width = c.height = 0;
    const id = ++seq;
    return new Promise((res, rej) => { waiting.set(id, { res, rej }); w.postMessage({ id, bufs }, bufs.map((b) => b.buf)); });
  }
  async function readAll(bytes, tick = () => {}, { gentle = false, pages = null } = {}) {
    const pdf = await PE.openInPdfjs(bytes.slice());
    try {
      const out = [], n = pages || pdf.numPages;
      for (let k = 0; k < n; k++) {
        if (gentle) await idle();
        if (tick(k + 1, n) === false) return null;
        const job = readPage(pdf, k + 1);
        job.catch(() => {});                                   // 途中でやめたとき、読みかけの分は捨てる
        out.push(job);
        if (k % 2) await out[k - 1];                            // 描画と読み取りを 2 ページずつ重ねる
      }
      return await Promise.all(out);
    } finally { pdf.destroy().catch(() => {}); }
  }

  /** 4 桁以下の数字だけのものは「ページ番号＋総ページ数」、それ以外を生徒の目印とみなす */
  function keyOf(codes) {
    const key = codes.filter((t) => !/^\d{1,4}$/.test(t)).sort((a, b) => b.length - a.length)[0] || null;
    const no = codes.find((t) => /^\d{4}$/.test(t));
    return { key, no: no ? +no.slice(0, 2) : null };
  }
  const idOf = (key) => ((key || '').match(/\d+/g) || []).sort((a, b) => b.length - a.length)[0] || (key || '').replace(/[^\w-]+/g, '_').slice(0, 40);
  /** QR が変わる所で区切る。QR のないページ（別紙）は直前の区分に入れる */
  function fromCodes(codes) {
    const sections = [];
    codes.forEach((c, k) => {
      const { key, no } = keyOf(c), cur = sections[sections.length - 1];
      if (!cur || (key && cur.key && (key !== cur.key || (no === 1 && cur.start < k)))) sections.push({ start: k, name: '', key }); else if (!cur.key) cur.key = key;
    });
    return { sections, marks: codes.map((c) => keyOf(c).no) };
  }

  /* ================= 区分 ================= */
  const rawBytes = async (doc) => doc.bytes || (doc.bytes = new Uint8Array(await doc.file.arrayBuffer()));
  async function pageCount(doc) {
    if (doc.infos.length) return doc.infos.length;
    if (!doc.count) { const pdf = await PE.openInPdfjs((await rawBytes(doc)).slice()); doc.count = pdf.numPages; pdf.destroy().catch(() => {}); }
    return doc.count;
  }
  const countOf = (doc) => doc.infos.length || doc.count || 0;
  function units(doc) {
    const n = countOf(doc), c = doc.unitCache;
    if (c && c.n === n && c.sections === doc.sections && c.marks === doc.marks && c.name === doc.name) return c.units;
    const own = (doc.sections || []).filter((s) => !n || s.start < n), list = own.length ? own : [{ start: 0, name: '', key: null }], many = list.length > 1;
    const out = list.map((s, at) => {
      const end = at + 1 < list.length ? list[at + 1].start : n;
      const pages = Array.from({ length: Math.max(0, end - s.start) }, (_, k) => s.start + k);
      return { doc, at, key: s.key, name: s.name || (many ? idOf(s.key) || `${at + 1} 人目` : stem(doc.name)), pages, slots: slotsOf(pages, doc.marks) };
    });
    doc.unitCache = { n, sections: doc.sections, marks: doc.marks, name: doc.name, units: out };
    return out;
  }
  /** 印刷されたページ番号があればそれで、なければ並び順で、区分の中の位置を決める */
  function slotsOf(pages, marks) {
    const marked = marks && pages.some((k) => marks[k]);
    const used = new Set();
    let extra = 0;
    return pages.map((k, i) => {
      if (!marked) return String(i + 1);
      const no = marks[k];
      if (no && !used.has(no)) { used.add(no); return String(no); }
      return 'x' + (++extra);
    });
  }
  const slotLabel = (s) => (s[0] === 'x' ? `別紙 ${s.slice(1)}` : `${s} ページ目`);
  const slotOrder = (s) => (s[0] === 'x' ? 1000 + +s.slice(1) : +s);
  const unitOf = (doc, k) => { const us = units(doc); return us.find((u) => u.pages.includes(k)) || us[0]; };
  const slotOf = (doc, k) => { const u = unitOf(doc, k), i = u.pages.indexOf(k); return i < 0 ? '1' : u.slots[i]; };
  const pageAt = (u, slot) => { const i = u.slots.indexOf(slot); return i < 0 ? -1 : u.pages[i]; };
  const all = () => app.docs.flatMap(units);
  /** 別の PDF の中で、同じ生徒にあたる区分。QR の番号、名前の順に照らす */
  function match(u, list) {
    const id = u.key && idOf(u.key);
    return (id && list.find((v) => v.key && idOf(v.key) === id)) || sameName(list, u) || null;
  }
  /** 同じ名前の生徒が 2 人以上いるときは、並び順で対応させる。人数が合わなければ決めつけない */
  function sameName(list, u) {
    const hits = list.filter((v) => v.name === u.name);
    if (hits.length < 2) return hits[0];
    const peers = (app.docs.includes(u.doc) ? all() : units(u.doc)).filter((v) => v.name === u.name);
    return peers.length === hits.length ? hits[peers.findIndex((v) => v.doc === u.doc && v.at === u.at)] : null;
  }
  function setSections(doc, sections, marks = doc.marks) {
    doc.sections = sections;
    doc.marks = marks;
    refresh();
    emit('units', { doc });
  }

  /** 開いた PDF の区切りを調べる。QR のない PDF は最初の数ページだけを見て終える */
  const looking = new Map();
  function detect(doc, { force = false, tick } = {}) {
    if (looking.has(doc)) return looking.get(doc);
    if (!force && (doc.sections || doc.probed)) return Promise.resolve();
    if (!looking.has(doc)) looking.set(doc, look(doc, force, tick).catch((e) => { doc.probed = !!doc.sections; throw e; }).finally(() => looking.delete(doc)));
    return looking.get(doc);
  }
  async function look(doc, force, tick = () => {}) {
    const bytes = await rawBytes(doc), n = await pageCount(doc);
    doc.probed = true;
    const own = await outlineOf(doc);
    if (!force && own && own.ours && own.length > 1) { setSections(doc, own.map((x) => ({ ...x, key: null })), null); }
    const alive = () => !doc.closed;
    const first = await readAll(bytes, alive, { gentle: !force, pages: Math.min(3, n) });
    if (!first || !first.some((c) => keyOf(c).key)) return;
    const codes = n <= 3 ? first : await readAll(bytes, (k, m) => { tick(k, m); progress(doc, k, m); return alive(); }, { gentle: !force });
    progress(doc);
    if (!codes) return;
    doc.codes = { state: doc.initial, pages: codes };              // 編集前の PDF から読んだもの
    if (!force && doc.sections) {
      // 名前と区切りはしおりのまま、QR の番号とページ番号だけを補う
      const { marks } = fromCodes(codes), list = doc.sections;
      setSections(doc, list.map((s, i) => ({ ...s, key: s.key || codes.slice(s.start, list[i + 1] ? list[i + 1].start : undefined).map((c) => keyOf(c).key).find(Boolean) || null })), marks);
      return;
    }
    const { sections, marks } = fromCodes(codes);
    setSections(doc, sections, marks);
    if (sections.length > 1 && !force) toast(`「${stem(doc.name)}」を ${sections.length} 人分に分けて表示します`, 'success', 4500);
  }
  const status = new Map();
  function progress(doc, k, n) {
    if (k) status.set(doc, `生徒の区切りを調べています… ${k} / ${n}`); else status.delete(doc);
    $('pe-units-status').textContent = [...status.values()][0] || '';
    $('pe-units-status').hidden = !status.size;
  }

  /* ---------- しおり ---------- */
  const N = (s) => PDFLib.PDFName.of(s);
  /** PDF のしおり（最上位）を [{ start, name }] で返す。ours: このツールが結合したときに付けたもの */
  function outline(pdfDoc) {
    const { deref, dictGet, nameOf } = window.PdfEditModel, ctx = pdfDoc.context;
    try {
      const root = dictGet(ctx, pdfDoc.catalog, 'Outlines');
      if (!root) return null;
      const refs = pdfDoc.getPages().map((p) => p.ref), out = [], seen = new Set();
      for (let d = dictGet(ctx, root, 'First'); d && !seen.has(d) && seen.size < 2000; d = dictGet(ctx, d, 'Next')) {
        seen.add(d);
        let dest = dictGet(ctx, d, 'Dest');
        if (!dest) { const a = dictGet(ctx, d, 'A'); if (a && nameOf(dictGet(ctx, a, 'S')) === 'GoTo') dest = dictGet(ctx, a, 'D'); }
        const k = dest instanceof PDFLib.PDFArray ? refs.indexOf(dest.get(0)) : -1, t = dictGet(ctx, d, 'Title');
        if (k >= 0 && t && t.decodeText && !out.some((x) => x.start === k)) out.push({ start: k, name: t.decodeText().trim().slice(0, 80) });
      }
      out.sort((a, b) => a.start - b.start);
      if (out.length && out[0].start > 0) out.unshift({ start: 0, name: '' });
      out.ours = !!root.get(N('WTUnits'));
      return out.length ? out : null;
    } catch (_) { return null; }
  }
  /** まだ解析していない PDF は、しおりがあるときだけ中身を調べる */
  async function outlineOf(doc) {
    if (doc.pdfDoc) return outline(doc.pdfDoc);
    if (doc.outline === undefined) {
      doc.outline = null;
      const pdf = await PE.openInPdfjs((await rawBytes(doc)).slice());
      try { if (await pdf.getOutline()) doc.outline = outline(await PDFLib.PDFDocument.load(doc.bytes, { updateMetadata: false })); } catch (_) { /* 読めないしおりは使わない */ } finally { pdf.destroy().catch(() => {}); }
    }
    return doc.outline;
  }
  /** 結合した PDF に、生徒の名前のしおりを付ける。次に開いたとき、同じ区切りに戻せる */
  function addOutline(pdfDoc, entries) {
    const ctx = pdfDoc.context, pages = pdfDoc.getPages(), root = ctx.nextRef(), refs = entries.map(() => ctx.nextRef());
    entries.forEach((e, k) => {
      const d = ctx.obj({ Parent: root, Dest: [pages[e.start].ref, 'Fit'] });
      d.set(N('Title'), PDFLib.PDFHexString.fromText(e.name));
      if (k) d.set(N('Prev'), refs[k - 1]);
      if (k + 1 < refs.length) d.set(N('Next'), refs[k + 1]);
      ctx.assign(refs[k], d);
    });
    ctx.assign(root, ctx.obj({ Type: 'Outlines', First: refs[0], Last: refs[refs.length - 1], Count: refs.length, WTUnits: true }));
    pdfDoc.catalog.set(N('Outlines'), root);
  }

  /* ================= 表示する範囲 ================= */
  const bar = $('pe-unitbar'), scopeSel = $('pe-scope'), title = $('pe-unit-title');
  let scope = 'all', focus = null;                                // focus: { at: 区分の番号, slot: 位置 }
  const here = () => { const p = PE.currentPage(); return p ? { unit: unitOf(app.doc, p.index), slot: slotOf(app.doc, p.index), page: p.index } : null; };
  const inScope = (doc, k) => scope === 'all' || (scope === 'unit' ? unitOf(doc, k).at === focus.at : slotOf(doc, k) === focus.slot);
  function setScope(next, at) {
    const now = at || here();
    scope = next;
    focus = now && now.unit ? { at: now.unit.at, slot: now.slot } : { at: 0, slot: '1' };
    layout(now && now.page);
  }
  function layout(page) {
    if (!app.doc.loaded) return;
    if (scope !== 'all' && !app.pages.some((p) => inScope(app.doc, p.index))) scope = 'all';
    let moved = false;
    app.pages.forEach((p) => { const off = !inScope(app.doc, p.index); if (off !== p.off) { p.off = off; p.div.hidden = off; moved = true; } });
    if (moved) { if (app.selPage >= 0 && app.pages[app.selPage].off) PE.select(-1, []); PE.zoomTo(app.zoom); if (page !== undefined && page !== null && !app.pages[page].off) PE.goToPage(page); emit('scroll'); }
    labels();
    sync();
  }
  function labels() {
    const us = units(app.doc), many = us.length > 1;
    for (const u of us) u.pages.forEach((k, i) => { const p = app.pages[k]; if (p) p.label.textContent = many ? `${u.name}　${slotLabel(u.slots[i])}（${k + 1} / ${app.pages.length}）` : `${k + 1} / ${app.pages.length}`; });
  }
  function sync() {
    const n = all().length, h = app.doc.loaded ? here() : null;
    bar.hidden = !h || n < 2;
    document.body.classList.toggle('pe-has-units', !bar.hidden);
    if (bar.hidden) return;
    scopeSel.value = scope;
    title.textContent = scope === 'slot' ? slotLabel(focus.slot) : `${h.unit.name}・${slotLabel(h.slot)}`;
    title.title = title.textContent;
    const word = scope === 'slot' ? 'ページ番号' : '生徒';
    [['pe-unit-prev', '前の'], ['pe-unit-next', '次の']].forEach(([id, w]) => { $(id).title = w + word; $(id).setAttribute('aria-label', w + word); });
  }
  /** 生徒の同じページへ移る。ほかの PDF の生徒なら、その PDF に切り替える */
  async function goTo(u, slot) {
    if (u.doc !== app.doc) { await PE.activate(u.doc); if (app.doc !== u.doc) return; u = units(u.doc)[u.at] || units(u.doc)[0]; }
    const k = slot && pageAt(u, slot) >= 0 ? pageAt(u, slot) : u.pages[0];
    if (k === undefined) return;
    if (scope !== 'all' && !(scope === 'slot' && slotOf(u.doc, k) === focus.slot)) { focus = { at: u.at, slot: slotOf(u.doc, k) }; layout(k); }
    PE.goToPage(k);
    sync();
  }
  function step(d) {
    const h = here();
    if (!h) return;
    if (scope === 'slot') {
      const slots = [...new Set(units(app.doc).flatMap((u) => u.slots))].sort((a, b) => slotOrder(a) - slotOrder(b)), next = slots[slots.indexOf(focus.slot) + d];
      if (next) { const k = pageAt(h.unit, next) >= 0 ? pageAt(h.unit, next) : units(app.doc).map((u) => pageAt(u, next)).find((x) => x >= 0); focus = { at: h.unit.at, slot: next }; layout(k); }
      return;
    }
    const list = all(), at = list.findIndex((u) => u.doc === h.unit.doc && u.at === h.unit.at), next = list[at + d];
    if (next) goTo(next, h.slot);
  }
  scopeSel.addEventListener('change', () => setScope(scopeSel.value));
  $('pe-unit-prev').addEventListener('click', () => step(-1));
  $('pe-unit-next').addEventListener('click', () => step(1));
  title.addEventListener('click', () => PE.panel.openTab('files'));
  bus.addEventListener('scroll', sync);
  function refresh() { if (app.doc.loaded) { if (scope === 'unit' && focus && focus.at >= units(app.doc).length) scope = 'all'; layout(); } else sync(); }
  let shownDoc = null;
  bus.addEventListener('docs', () => {
    if (shownDoc !== app.doc) { shownDoc = app.doc; if (app.doc.loaded && scope !== 'all') { const h = here(); focus = h ? { at: h.unit.at, slot: scope === 'slot' && units(app.doc).some((u) => u.slots.includes(focus.slot)) ? focus.slot : h.slot } : focus; } }
    refresh();
    queueDetect();
  });
  // 解析が終わった文書から順に、裏で区切りを調べる
  let chain = Promise.resolve();
  const queued = new WeakSet();
  function queueDetect() {
    for (const d of app.docs) {
      if (queued.has(d) || d.sections || d.probed) continue;
      queued.add(d);
      chain = chain.then(async () => {
        // 表示と読み取りを先に終わらせ、描画の順番を取り合わないようにする
        await new Promise((r) => setTimeout(r, 60));
        await PE.settled();
        while (!d.closed && ((d.loaded && d.ready.includes(false)) || !el.loading.hidden)) await new Promise((r) => setTimeout(r, 120));
        if (!d.closed) await detect(d);
      }).catch((e) => { progress(d); console.warn('区切りを調べられませんでした', e.message); });
    }
  }

  /* ================= 区切りの編集 ================= */
  const dlg = $('pe-units-dialog'), rowsBox = $('pe-units-rows'), note = $('pe-units-note');
  let target = null, rows = [];
  function drawRows() {
    const { h } = PE.panel, n = countOf(target);
    rowsBox.replaceChildren(...rows.map((r, k) => {
      const start = h('input', { type: 'number', class: 't3-input', min: 1, max: n, value: r.start + 1, 'aria-label': `${k + 1} 人目の最初のページ`, disabled: k === 0, inputmode: 'numeric' });
      start.addEventListener('change', () => { r.start = PE.clamp((parseInt(start.value, 10) || 1) - 1, 1, n - 1); rows.sort((a, b) => a.start - b.start); rows = rows.filter((x, i) => !i || x.start !== rows[i - 1].start); drawRows(); });
      const name = h('input', { type: 'text', class: 't3-input', value: r.name, placeholder: idOf(r.key) || `${k + 1} 人目`, 'aria-label': `${k + 1} 人目の名前` });
      name.addEventListener('input', () => { r.name = name.value; });
      name.addEventListener('paste', (e) => {
        const list = e.clipboardData.getData('text/plain').replace(/\s+$/, '').split(/\r?\n/);
        if (list.length < 2) return;
        e.preventDefault();
        list.forEach((t, i) => { if (rows[k + i]) rows[k + i].name = t.split('\t')[0].trim(); });
        drawRows();
        if (list.length !== rows.length - k) note.textContent = `貼り付けた名前は ${list.length} 行、ここから下の生徒は ${rows.length - k} 人です。対応を確かめてください。`;
      });
      const end = (rows[k + 1] ? rows[k + 1].start : n) - r.start;
      return h('div', { class: 'pe-units-row' }, h('span', {}, 'p.'), start, name, h('small', {}, `${end} ページ`), k ? h('button', { type: 'button', class: 'pe-mini', title: '前の生徒につなげる', 'aria-label': `${k + 1} 人目を前の生徒につなげる`, onclick: () => { rows.splice(k, 1); drawRows(); } }, '×') : h('span', { class: 'pe-mini' }));
    }));
    $('pe-units-count').textContent = `${rows.length} 人・${n} ページ`;
  }
  const load = (sections) => { rows = sections.map((s) => ({ start: s.start, name: s.name || '', key: s.key || null })); drawRows(); };
  async function edit(doc) {
    target = doc;
    await pageCount(doc);
    note.textContent = '';
    load(doc.sections || [{ start: 0 }]);
    $('pe-units-title').textContent = `生徒の区切り（${stem(doc.name)}）`;
    const marks = await outlineOf(doc);
    $('pe-units-outline').hidden = !(marks && marks.length > 1);
    dlg.showModal();
  }
  let found = null;
  $('pe-units-qr').addEventListener('click', async (e) => {
    const b = e.currentTarget, doc = target;
    b.disabled = true;
    try {
      const codes = await readAll(await rawBytes(doc), (k, n) => { note.textContent = `QR を読み取っています… ${k} / ${n}`; return dlg.open; });
      if (!codes || target !== doc) return;
      const { sections, marks } = fromCodes(codes);
      if (!sections.some((s) => s.key)) { note.textContent = 'QR コードを読み取れませんでした。枚数で分けるか、最初のページを入力してください。'; return; }
      found = { doc, marks, codes };
      load(sections);
      note.textContent = sections.some((s) => !s.key) ? 'QR のない区分があります。名前を確かめてください。' : `${sections.length} 人分に分かれました。`;
    } catch (err) { note.textContent = err.message; } finally { b.disabled = false; }
  });
  $('pe-units-outline').addEventListener('click', async () => load(await outlineOf(target)));
  $('pe-units-every').addEventListener('click', () => { const n = countOf(target), m = PE.clamp(parseInt($('pe-units-step').value, 10) || 1, 1, n); load(Array.from({ length: Math.ceil(n / m) }, (_, k) => ({ start: k * m, name: rows[k] ? rows[k].name : '' }))); });
  $('pe-units-add').addEventListener('click', () => {
    // いちばん長い区分を半分に割る。位置はあとから直せる
    const n = countOf(target), len = rows.map((r, k) => (rows[k + 1] ? rows[k + 1].start : n) - r.start), k = len.indexOf(Math.max(...len));
    if (len[k] < 2) return;
    rows.splice(k + 1, 0, { start: rows[k].start + Math.ceil(len[k] / 2), name: '', key: null });
    drawRows();
  });
  $('pe-units-one').addEventListener('click', () => load([{ start: 0, key: rows[0].key }]));
  $('pe-units-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (found && found.doc === target) target.codes = { state: target.initial, pages: found.codes };
    target.probed = target.hand = true;                          // hand: 手で決めた区切り。編集がなくても残しておく
    setSections(target, rows.map((r) => ({ start: r.start, name: r.name.trim(), key: r.key })), found && found.doc === target ? found.marks : target.marks);
    found = null;
    dlg.close();
  });
  dlg.addEventListener('close', () => { found = null; });

  const lookingAt = (docs) => docs.some((d) => looking.has(d));
  PE.units = { looking: lookingAt, of: units, all, unitOf, slotOf, pageAt, slotLabel, slotOrder, match, idOf, stem, set: (doc, ...a) => { doc.hand = true; setSections(doc, ...a); }, detect, edit, goTo, setScope, here, pageCount, countOf, rawBytes, readPage, readAll, addOutline, get scope() { return scope; } };
})();
