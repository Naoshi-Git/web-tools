/* PDF 注釈エディター 修正ログ（JSON） v3.4.2 */
/*
 * 開いた直後の部品と今の部品を比べ、何をどう直したかを書き出す。操作の途中経過ではなく結果の差なので、
 * 元に戻した操作は残らない。座標は見たままのページの左上を原点とする pt。
 */
(() => {
  'use strict';

  const M = window.PdfEditModel, T = window.PdfText, Paint = window.PdfPaint, PE = window.PdfEditor;
  const { app, toast } = PE;
  const $ = (id) => document.getElementById(id);
  const r1 = (v) => Math.round(v * 10) / 10;
  const LAYER = { add: '書き足し', annot: 'PDF の注釈', red: '赤入れ', body: '本文' };

  function rect(b, p) {
    if (!b) return null;
    const t = M.transformBox(b, p.D);
    return { x: r1(t[0]), y: r1(t[1]), w: r1(t[2] - t[0]), h: r1(t[3] - t[1]) };
  }
  const uniq = (a) => [...new Set(a.filter(Boolean))];
  function describeLeaf(l, p) {
    const out = { type: l.chars ? 'text' : l.raster ? 'image' : l.fill ? (l.stroke ? 'fill+stroke' : 'fill') : 'stroke', rect: rect(M.leafBox(l), p) };
    if (l.chars) out.text = l.chars.map((c) => c.u).join('');
    if (!l.raster) { const f = Paint.read({ leaves: [l] }); out.color = (f.text || f.line || f.fill || {}).color; if (f.fill && f.line) out.fill = f.fill.color; }
    return out;
  }
  function describe(o, p, info) {
    const texts = o.leaves.filter((l) => l.chars && l.chars.length), out = { id: o.id, kind: PE.objKind(o), layer: LAYER[PE.layerOf(o, info)], rect: rect(M.objBox(o), p) };
    if (texts.length) {
      const st = texts.map(T.leafStyle), lines = T.canEdit(o) ? T.textLines(T.upright(o).obj) : null;
      out.text = lines ? lines.map((l) => l.text) : texts.map((l) => l.chars.map((c) => c.u).join(''));
      out.fonts = uniq(texts.map(T.fontLabel));
      out.sizes = [...new Set(st.map((s) => s.size))];
      const deco = { bold: st.some((s) => s.b), italic: st.some((s) => s.i) };
      if (lines) for (const [k, n] of [['u', 'underline'], ['s', 'strike'], ['hl', 'highlight'], ['fl', 'plate']]) deco[n] = lines.some((l) => l.chars.some((c) => c.st[k]));
      out.style = Object.keys(deco).filter((k) => deco[k]);
    }
    const f = Paint.read(o), tone = (v) => v && { color: v.color, ...(v.alpha < 1 ? { alpha: Math.round(v.alpha * 100) / 100 } : null) };
    out.colors = uniq([f.text, f.line].map((v) => v && v.color));
    if (f.fill) out.fill = tone(f.fill);
    const thin = [f.text, f.line].find((v) => v && v.alpha < 1);
    if (thin) out.alpha = tone(thin).alpha;
    if (!texts.length && M.canDash(o)) { out.line = M.dashOf(o); const l = o.leaves.find((x) => x.stroke); if (l) out.lineWidth = r1((l.st.lw * M.scaleOf(l.st.ctm))); }
    return out;
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  function pageLog(doc, k, full) {
    const p = doc.pages[k], info = doc.infos[k], was = doc.initial[k], now = doc.state[k];
    const before = new Map(was.map((o) => [o.id, o])), after = new Map(now.map((o) => [o.id, o]));
    // 組み直した文字は、もとの leaf の id を from に持つ。それをたどって元の部品と対応づける
    const line = (l) => [l.id, ...(l.from || [])];
    const wasLeaf = new Map(was.flatMap((o) => o.leaves.map((l) => [l.id, o]))), living = new Set(now.flatMap((o) => o.leaves.flatMap(line)));
    const sources = (n) => uniq(n.leaves.flatMap((l) => line(l).map((id) => wasLeaf.get(id))));
    const changes = [];
    const edited = (o, n) => {
      const a = describe(o, p, info), b = describe(n, p, info), what = [];
      if (!same(a.text, b.text)) what.push('text');
      if (!same(a.style, b.style) || !same(a.fonts, b.fonts) || !same(a.sizes, b.sizes)) what.push('format');
      if (!same(a.colors, b.colors) || a.alpha !== b.alpha) what.push('color');
      if (!same(a.fill, b.fill)) what.push('fill');
      if (a.line !== b.line || a.lineWidth !== b.lineWidth) what.push('line');
      if (a.rect && b.rect) {
        if (Math.abs(a.rect.w - b.rect.w) > 0.3 || Math.abs(a.rect.h - b.rect.h) > 0.3) what.push('resize');
        if (Math.abs(a.rect.x - b.rect.x) > 0.3 || Math.abs(a.rect.y - b.rect.y) > 0.3) what.push('move');
      }
      if (o.leaves[0] && n.leaves[0] && o.leaves[0].id === n.leaves[0].id && o.leaves[0].order !== n.leaves[0].order) what.push('order');
      if (what.length) changes.push({ action: 'edit', what, before: a, after: b });
    };
    for (const o of was) {
      const n = after.get(o.id);
      if (n) { if (n !== o) edited(o, n); continue; }
      const lost = o.leaves.filter((l) => !living.has(l.id));
      if (lost.length === o.leaves.length) changes.push({ action: 'delete', before: describe(o, p, info) });
      else if (lost.length) changes.push({ action: 'delete', partOf: o.id, before: describe(M.makeObj(lost), p, info) });
    }
    // まとめる・ばらすは、自動のまとめ方が合わなかった証拠なので、部品の中身まで残す
    const parts = (o) => ({ ...describe(o, p, info), parts: o.leaves.slice(0, 80).map((l) => describeLeaf(l, p)) });
    for (const o of now) {
      if (before.has(o.id)) continue;
      const from = sources(o), mine = new Set(o.leaves.flatMap(line));
      if (!from.length) changes.push({ action: 'add', after: describe(o, p, info) });
      else if (from.length === 1 && from[0].leaves.every((l) => mine.has(l.id))) edited(from[0], o);      // ばらして戻しただけ
      else changes.push({ action: from.length > 1 ? 'group' : 'ungroup', before: from.map(parts), after: parts(o) });
    }
    if (!changes.length && !full) return null;
    const out = { page: k + 1, size: { w: r1(p.w), h: r1(p.h) }, changes };
    if (full) out.objects = now.map((o) => describe(o, p, info));
    return out;
  }
  function docLog(doc, full) {
    return {
      file: doc.name, pages: doc.infos.length,
      fonts: T.fontReport(doc).map(({ name, status, use }) => ({ name, status, substitute: use })),
      edited: doc.infos.map((_, k) => (doc.ready[k] ? pageLog(doc, k, full) : null)).filter(Boolean)
    };
  }
  const NOTE = {
    coordinates: 'pt、ページの左上が原点、y は下向き',
    actions: 'edit=変更（what に種類）, add=追加, delete=削除（partOf があれば、その部品をばらした一部）, group/ungroup=自動のまとめ方を手で直したもの（parts に元の描画部品）'
  };
  const build = (docs, full) => ({ tool: 'PDF 注釈エディター', version: document.body.dataset.appVersion, schema: 'pdf-editor-log/1', note: NOTE, files: docs.filter((d) => d.loaded).map((d) => docLog(d, full)) });
  const text = (docs, full) => JSON.stringify(build(docs, full), null, 2);

  const now = () => text([app.doc], $('pe-log-full').checked);
  $('pe-log-copy').addEventListener('click', async () => {
    if (!app.doc.loaded) return;
    try { await navigator.clipboard.writeText(now()); toast('修正ログをコピーしました', 'success'); } catch (_) { toast('コピーできませんでした。「保存」を使ってください', 'warn'); }
  });
  $('pe-log-save').addEventListener('click', () => { if (app.doc.loaded) PE.download(new Blob([now()], { type: 'application/json' }), app.name.replace(/\.pdf$/i, '') + '_修正ログ.json'); });

  PE.log = { build, text };
})();
