/* PDF 注釈エディター ほかの生徒の同じページへまとめて反映する v3.3.1 */
/*
 * 選んでいる部品を、ほかの生徒の同じ位置のページへ当てる。相手の部品は、この生徒で直す前の形と照らして探す。
 * 1 つにつながった PDF でも 1 人 1 ファイルでも同じように働き、元に戻すときは 1 回で全員分が戻る。
 */
(() => {
  'use strict';

  const M = window.PdfEditModel, T = window.PdfText, Paint = window.PdfPaint, PE = window.PdfEditor, U = PE.units;
  const { app, bus, toast } = PE, { h, labelOf, toPortable, fromPortable, moveBy, uprightOf } = PE.panel;
  const $ = (id) => document.getElementById(id);
  const dlg = $('pe-batch-dialog'), btn = $('pe-batch'), list = $('pe-batch-list'), note = $('pe-batch-note'), go = $('pe-batch-go');
  let src = null, rows = [];

  /* ---------- 同じ部品を探す ---------- */
  const words = (o) => o.leaves.filter((l) => l.chars).map((l) => l.chars.map((c) => c.u).join('')).join('').replace(/\s+/g, '');
  /** 直す前の部品。組み直した文字は、もとの leaf の番号をたどる */
  function origin(doc, k, o) {
    const same = doc.initial[k].find((x) => x.id === o.id);
    if (same) return same;
    const ids = new Set(o.leaves.flatMap((l) => [l.id, ...(l.from || [])]));
    return doc.initial[k].find((x) => x.leaves.some((l) => ids.has(l.id))) || null;
  }
  function look(doc, k, o) {
    const b = M.objBox(o);
    if (!b) return null;
    const t = M.transformBox(b, doc.pages[k].D), f = Paint.read(o), c = f.text || f.line || f.fill;
    return { kind: PE.objKind(o), layer: PE.layerOf(o, doc.infos[k]) === 'body' ? 'body' : 'mark', text: words(o), x: (t[0] + t[2]) / 2, y: (t[1] + t[3]) / 2, w: t[2] - t[0], h: t[3] - t[1], left: t[0], top: t[1], color: c && c.color };
  }
  /** 似ている度合い。小さいほど近い。null は別の部品 */
  function gap(a, b) {
    if (a.kind !== b.kind || a.layer !== b.layer) return null;
    const mid = Math.hypot(a.x - b.x, a.y - b.y), corner = Math.hypot(a.left - b.left, a.top - b.top);
    if (a.text || b.text) {
      if (a.text === b.text) return mid <= 60 ? { d: mid, sure: true } : null;
      return corner <= 14 ? { d: 100 + corner, sure: false } : null;
    }
    const near = (p, q) => Math.abs(p - q) <= Math.max(4, 0.25 * Math.max(p, q));
    if (mid > 30 || !near(a.w, b.w) || !near(a.h, b.h)) return null;
    return { d: mid + (a.color === b.color ? 0 : 20), sure: a.color === b.color };
  }
  function pair(doc, k) {
    const free = doc.state[k].filter((o) => !doc.locked.has(o.id) && !doc.hidden.has(o.id) && !(app.lockBody && PE.layerOf(o, doc.infos[k]) === 'body')).map((o) => ({ o, l: look(doc, k, o) })).filter((x) => x.l);
    return src.items.map((s) => {
      let best = null;
      for (const c of free) for (const l of [s.was, s.now]) { const g = l && gap(l, c.l); if (g && (!best || g.d < best.d)) best = { ...g, c }; }
      if (!best) return null;
      free.splice(free.indexOf(best.c), 1);
      const n = s.now, m = best.c.l;
      return { o: best.c.o, sure: best.sure, text: m.text, same: n.text === m.text && n.kind === m.kind && Math.hypot(n.x - m.x, n.y - m.y) < 2 && Math.abs(n.w - m.w) < 2 && n.color === m.color };
    });
  }

  /* ---------- 画面 ---------- */
  const op = () => dlg.querySelector('[name="pe-batch-op"]:checked').value;
  async function open() {
    if (!app.sel.length || dlg.open) return;
    const doc = app.doc, k = app.selPage, slot = U.slotOf(doc, k), me = U.unitOf(doc, k), state = doc.state;
    const items = PE.selected().map((o) => { const was = origin(doc, k, o); return { o, was: was && look(doc, k, was), now: look(doc, k, o) }; }).filter((x) => x.now);
    if (!items.length) return;
    src = { doc, k, me, slot, state, items };
    const others = U.all().filter((u) => !(u.doc === doc && u.at === me.at));
    rows = await PE.withLoading('ほかの生徒のページを調べています…', async (say) => {
      const out = [];
      for (const [n, u] of others.entries()) {
        say(`ほかの生徒のページを調べています… ${n + 1} / ${others.length}`);
        const row = { u, k: U.pageAt(u, slot), hit: [], on: false };
        out.push(row);
        try {
          await PE.ensureDoc(u.doc);
          row.k = U.pageAt(U.of(u.doc)[u.at] || u, slot);         // 開いて初めてページ数が分かることがある
          if (row.k < 0) { row.why = 'このページがありません'; continue; }
          await PE.resolvePage(u.doc, row.k);
          row.hit = pair(u.doc, row.k);
          row.state = u.doc.state[row.k];
          const a = doc.pages[k], b = u.doc.pages[row.k];
          row.odd = Math.abs(a.w - b.w) > 1 || Math.abs(a.h - b.h) > 1;
        } catch (e) { console.warn(e); row.why = '開けませんでした'; }
      }
      return out;
    }).catch((e) => { toast(e.message, 'error'); return null; });
    if (!rows || app.doc !== doc || doc.state !== state) return;
    const moved = items.some((s) => s.was && Math.hypot(s.was.left - s.now.left, s.was.top - s.now.top) > 0.5);
    dlg.querySelector('[value="move"]').closest('label').hidden = !moved;
    // 直した部品なら置き換え、書き足した部品なら追加から始める
    dlg.querySelector(`[value="${items.every((s) => !s.was) ? 'add' : 'replace'}"]`).checked = true;
    $('pe-batch-title').textContent = `ほかの生徒の「${U.slotLabel(slot)}」へ`;
    $('pe-batch-what').textContent = `${me.name} の ${items.length === 1 ? labelOf(items[0].o) : `${items.length} 個の部品`}`;
    preset();
    dlg.showModal();
  }
  /** 操作を選び直したときの、最初のチェック。文字の違うものは、壊してしまう操作では外しておく */
  function preset() {
    const mode = op();
    for (const r of rows) {
      const hits = r.hit.filter(Boolean);
      r.usable = !r.why && (mode === 'add' || hits.length > 0);
      const unsure = hits.some((x) => !x.sure);
      r.on = r.usable && (mode === 'add' ? !(hits.length === src.items.length && hits.every((x) => x.same)) : mode === 'format' || mode === 'move' ? true : !unsure);
    }
    draw();
  }
  function describe(r) {
    if (r.why) return [r.why, true];
    const hits = r.hit.filter(Boolean), n = src.items.length;
    if (op() === 'add') return hits.length === n && hits.every((x) => x.same) ? ['同じものがすでにあります', true] : ['', false];
    if (!hits.length) return ['同じ部品が見つかりません', true];
    const odd = hits.find((x) => !x.sure);
    return [`${n > 1 ? `${hits.length} / ${n} 個が一致` : odd ? '近い部品' : '一致'}${odd && odd.text ? `（${odd.text.slice(0, 16)}）` : ''}`, !!odd || hits.length < n];
  }
  function draw() {
    list.replaceChildren(...rows.map((r) => {
      const [what, warn] = describe(r), text = [what, r.odd && '紙面の大きさが違います'].filter(Boolean).join('・'), box = h('input', { type: 'checkbox', checked: r.on, disabled: !r.usable });
      box.addEventListener('change', () => { r.on = box.checked; count(); });
      return h('label', { class: 'pe-batch-row' + (r.usable ? '' : ' is-off') }, box, h('span', {}, r.u.name), h('small', { class: warn ? 'is-swap' : '' }, text), h('small', {}, r.k >= 0 ? `p.${r.k + 1}` : ''));
    }));
    note.textContent = { add: 'ページの左上から同じ位置に置きます。', replace: '相手の部品を消して、この部品の内容・位置に差し替えます。', format: '色・塗り・太さ・文字の大きさなどだけを合わせます。内容と位置は変えません。', move: 'この生徒で動かした分だけ、相手の部品も動かします。', delete: 'この生徒の部品も含めて、同じ部品を消します。' }[op()];
    count();
  }
  function count() {
    const n = rows.filter((r) => r.on).length;
    go.disabled = !n;
    go.textContent = n ? `${n} 人に反映する` : '反映する';
    $('pe-batch-all').checked = rows.some((r) => r.usable) && rows.every((r) => r.on || !r.usable);
  }

  /* ---------- 反映 ---------- */
  /** 相手のページに置ける形にする。同じ文書なら中身をそのまま使い、別の文書なら運べる形に直す */
  async function carry(s, r, portable) {
    const doc = r.u.doc, m = M.mul(uprightOf(src.doc.pages[src.k]), M.inv(uprightOf(doc.pages[r.k])));
    let o;
    if (doc === src.doc) {
      o = M.cloneObj(s.o, 0, 0);
      o = { ...o, leaves: o.leaves.map((l) => ({ ...l, home: l.home === undefined ? src.k : l.home })) };
    } else {
      if (!portable.has(s)) portable.set(s, await toPortable(s.o));
      if (!portable.get(s).length) throw new Error('この部品は、別の PDF へは写せません');
      o = await fromPortable(portable.get(s));
    }
    if (!M.isIdentity(m)) o = moveBy(o, m);
    return { ...(r.odd ? inside(o, doc.pages[r.k]) : o), added: true };
  }
  /** 大きさの違う紙面では、はみ出した分だけ内側へ寄せる */
  function inside(o, p) {
    const b = M.transformBox(M.objBox(o), p.D), dx = PE.clamp(0, -b[0], Math.max(-b[0], p.w - b[2])), dy = PE.clamp(0, -b[1], Math.max(-b[1], p.h - b[3]));
    return dx || dy ? shift(o, p, dx, dy) : o;
  }
  /** 画面で見た向きに動かす */
  function shift(o, p, dx, dy) { const up = uprightOf(p); return moveBy(o, M.mul(M.mul(up, [1, 0, 0, 1, dx, -dy]), M.inv(up))); }
  async function apply() {
    const mode = op(), picked = rows.filter((r) => r.on), changes = new Map([[src.doc, new Map()]]), portable = new Map();
    if (src.doc.state !== src.state || src.doc.closed || picked.some((r) => r.u.doc.closed || r.u.doc.state[r.k] !== r.state)) throw new Error('調べたあとに内容が変わりました。もう一度開き直してください');
    const formats = mode === 'format' ? src.items.map((s) => Paint.copy(s.o)) : [];
    for (const r of picked) {
      let objs = r.state;
      for (const [n, s] of src.items.entries()) {
        const hit = r.hit[n];
        if (mode === 'add') { if (!(hit && hit.same)) objs = objs.concat(await carry(s, r, portable)); continue; }
        if (!hit) continue;
        let next = null;
        if (mode === 'replace') {
          // 修正ログで「何を何に直したか」をたどれるよう、もとの部品の番号を残す
          const from = hit.o.leaves.flatMap((l) => [l.id, ...(l.from || [])]), c = await carry(s, r, portable);
          next = { ...c, leaves: c.leaves.map((l) => ({ ...l, from })) };
        } else if (mode === 'format') next = await Paint.paste(hit.o, formats[n]);
        else if (mode === 'move') {
          if (!s.was) continue;
          next = shift(hit.o, r.u.doc.pages[r.k], s.now.left - s.was.left, s.now.top - s.was.top);
        }
        objs = objs.flatMap((o) => (o !== hit.o ? [o] : next ? [next] : []));
      }
      if (objs === r.state) continue;
      if (!changes.has(r.u.doc)) changes.set(r.u.doc, new Map());
      changes.get(r.u.doc).set(r.k, objs);
    }
    if (mode === 'delete') changes.get(src.doc).set(src.k, src.doc.state[src.k].filter((o) => !src.items.some((s) => s.o.id === o.id)));
    PE.commitMany([...changes].map(([doc, pages]) => ({ doc, pages })));
    return picked.length;
  }
  btn.addEventListener('click', open);
  dlg.querySelectorAll('[name="pe-batch-op"]').forEach((r) => r.addEventListener('change', preset));
  $('pe-batch-all').addEventListener('change', (e) => { rows.forEach((r) => { r.on = r.usable && e.target.checked; }); draw(); });
  $('pe-batch-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    try {
      const n = await PE.withLoading('反映しています…', apply);
      dlg.close();
      toast(`${n} 人に反映しました。「元に戻す」で全員分が戻ります`, 'success', 5000);
    } catch (err) { console.warn(err); toast(err.message && /[ぁ-ん]/.test(err.message) ? err.message : '反映できませんでした', 'error', 6000); } finally { go.disabled = false; }
  });
  dlg.addEventListener('close', () => { src = null; rows = []; });
  const sync = () => { btn.hidden = !app.sel.length || U.all().length < 2; };
  bus.addEventListener('change', sync);
  bus.addEventListener('units', sync);
  sync();

  PE.batch = { open, get rows() { return rows; } };
  PE.store.start();
})();
