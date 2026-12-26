/* PDF 注釈エディター 文字の入力欄（紙面の下に浮かべ、打った結果を紙面に映す） v3.4.2 */
/* 編集欄の中身は「行 → 文字と書式」の配列（rows）で扱い、書式の操作は rows を直してから描き直す。 */
(() => {
  'use strict';

  const M = window.PdfEditModel, T = window.PdfText, PE = window.PdfEditor;
  const { app, toast, clamp } = PE;
  const $ = (id) => document.getElementById(id);
  const dlg = $('pe-text-dialog'), form = $('pe-text-form'), area = $('pe-text-area');
  const ui = {
    block: $('pe-rt-block'), font: $('pe-rt-font'), size: $('pe-text-size'),
    color: $('pe-rt-color'), hl: $('pe-rt-hl'), fl: $('pe-rt-fl'),
    boxBorder: $('pe-box-border'), boxStroke: $('pe-box-stroke'), boxFill: $('pe-box-fill'),
    zoomOut: $('pe-ed-zoom-out'), zoomVal: $('pe-ed-zoom-val'), zoomIn: $('pe-ed-zoom-in'), zoomFit: $('pe-ed-fit'),
    swatch: $('pe-rt-swatch'), wrap: $('pe-text-wrap'), wrapRow: $('pe-text-wrap-row'), wrapHelp: $('pe-text-wrap-help'),
    note: $('pe-text-note'), title: $('pe-text-title')
  };
  const HL = ['#fef08a', '#bbf7d0', '#bfdbfe', '#fecaca', '#fed7aa', '#e9d5ff'];
  const BOX_TINTS = ['#ffffff', '#fef9c3', '#fee2e2', '#dbeafe', '#dcfce7', '#f3e8ff', '#f4f4f5'];
  const BOX_LW = [['0', '自動'], ['0.6', '極細'], ['1', '細'], ['1.6', '標準'], ['2.4', '太']];
  const BOX_ALPHA = [['1', '濃さ 100%'], ['0.85', '濃さ 85%'], ['0.7', '濃さ 70%'], ['0.5', '濃さ 50%'], ['0.3', '濃さ 30%']];
  const ZOOM_STEPS = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2, 2.5, 3];
  const ZW = '\u200b';

  let job = null, baseScale = 1, viewZoom = clamp(Number(PE.prefs().editorZoom) || 1, 0.5, 3);
  let styles = [], likes = new Map(), bases = new Map(), faces = new Map(), base = null;
  let box = { border: 'none', stroke: '#d32f2f', lw: 0, fill: '', fillAlpha: 1 };
  let history = [], at = 0, saved = null, composing = false;
  const effScale = () => baseScale * viewZoom;

  /* ---------- 表示拡大縮小（PDF の文字サイズとは独立） ---------- */
  function syncAreaFont() {
    if (!base) return;
    const px = clamp(base.size * effScale(), 8, 96);
    area.style.fontSize = (PE.coarse() && viewZoom >= 1 ? Math.max(16, px) : px) + 'px';
  }
  function syncZoomUI() {
    ui.zoomVal.textContent = Math.round(viewZoom * 100) + '%';
    ui.zoomOut.disabled = viewZoom <= 0.501;
    ui.zoomIn.disabled = viewZoom >= 2.999;
  }
  function applyViewZoom(next, { save = true } = {}) {
    viewZoom = clamp(next, 0.5, 3);
    syncAreaFont();
    area.querySelectorAll('[data-s]').forEach((s) => { if (styles[s.dataset.s]) s.style.fontSize = cssOf(styles[s.dataset.s].st).fontSize; });
    syncZoomUI();
    if (save) PE.savePrefs({ editorZoom: +viewZoom.toFixed(3) });
    if (dlg.open && job) place();
  }
  function stepZoom(dir) {
    const next = dir > 0 ? ZOOM_STEPS.find((z) => z > viewZoom + 0.01) ?? 3 : [...ZOOM_STEPS].reverse().find((z) => z < viewZoom - 0.01) ?? 0.5;
    applyViewZoom(next);
  }
  function fitLineZoom() {
    const { rows } = parse();
    const wide = longestWidth(rows);
    const room = area.clientWidth - 40;
    applyViewZoom(wide > 0 && room > 0 ? clamp(room / (wide * baseScale), 0.5, 1) : 1, { save: false });
  }
  function longestWidth(rows) {
    const c = document.createElement('canvas').getContext('2d');
    return Math.max(0, ...rows.map((r) => r.reduce((w, x) => {
      c.font = `${x.st.i ? 'italic ' : ''}${x.st.b ? 700 : 400} ${x.st.size}px sans-serif`;
      return w + c.measureText(x.u).width + (x.st.fl ? x.st.size * 0.4 : 0);
    }, 0)));
  }

  /* ---------- 描画と読み取り ---------- */
  function cssOf(st) {
    const b = bases.get(st.src);
    const own = st.f === 'orig' && b && !!b.b === !!st.b;
    const like = likes.get(st.src);
    const fam = T.FAMILY[st.f === 'orig' ? (like ? T.familyOf(like) : 'gothic') : st.f].css;
    const face = own && faces.get(like && like.st.font && String(like.st.font.raw));
    const css = {
      fontFamily: (face ? `"${face}", ` : '') + fam, fontWeight: st.b ? '700' : '400', fontStyle: st.i && !(own && b.i && face) ? 'italic' : 'normal',
      fontSize: clamp(st.size * effScale(), 8, 96) + 'px', color: st.color === M.WHITE ? '#ffffff' : st.color,
      textDecoration: [st.u && 'underline', st.s && 'line-through'].filter(Boolean).join(' ') || 'none',
      borderRadius: st.fl ? '0.24em' : '', padding: st.fl ? '0.08em 0.2em' : '',
      backgroundColor: st.fl || st.hl || (st.color === M.WHITE ? '#71717a' : 'transparent')
    };
    return css;
  }
  function styleId(st) {
    const key = JSON.stringify(st);
    let k = styles.findIndex((s) => s.key === key);
    if (k < 0) k = styles.push({ key, st: { ...st } }) - 1;
    return k;
  }
  function spanOf(text, st) {
    const s = document.createElement('span');
    s.dataset.s = styleId(st);
    Object.assign(s.style, cssOf(st));
    s.textContent = text;
    return s;
  }
  function render(rows, sel) {
    const divs = rows.map((row) => {
      const d = document.createElement('div');
      let run = null, id = -1;
      for (const c of row) {
        const k = styleId(c.st);
        if (k !== id) { run = spanOf('', c.st); id = k; d.appendChild(run); }
        run.textContent += c.u;
      }
      if (!row.length) { const s = spanOf('', row.st || base); s.appendChild(document.createElement('br')); d.appendChild(s); }
      return d;
    });
    area.replaceChildren(...(divs.length ? divs : [document.createElement('div')]));
    if (sel) setSel(sel);
  }
  /** DOM から rows を読む。marks は文字ノードと行・桁の対応 */
  function parse() {
    const rows = [], marks = [];
    let row = null, last = base;
    const open = () => { row = []; rows.push(row); };
    const styleAt = (n) => { const s = n.parentElement && n.parentElement.closest('[data-s]'); return s && area.contains(s) && styles[s.dataset.s] ? styles[s.dataset.s].st : last; };
    const walk = (n) => {
      if (n.nodeType === 3) {
        if (!row) open();
        const st = styleAt(n), mark = { node: n, row: rows.length - 1, col: row.length, map: [] };
        marks.push(mark);
        for (const ch of n.data) {
          mark.map.push([rows.length - 1, row.length]);
          if (ch.length > 1) mark.map.push([rows.length - 1, row.length]);
          if (ch === ZW || ch === '\r' || ch === '\ufeff') continue;
          if (ch === '\n') { open(); continue; }
          row.push({ u: ch === '\u00a0' || ch === '\t' ? ' ' : ch, st });
          last = st;
        }
        if (!row.length) row.st = st;
        mark.end = [rows.length - 1, row.length];
        return;
      }
      if (n.nodeName === 'BR') {
        if (!row) open();
        if (!row.length) row.st = styleAt(n);
        marks.push({ node: n, row: rows.length - 1, col: row.length, map: [], end: [rows.length - 1, row.length] });
        // 行末の br は見かけだけのもの
        let e = n;
        while (e !== area && !e.nextSibling && !/^(DIV|P)$/.test(e.parentNode.nodeName)) e = e.parentNode;
        if (e.nextSibling && e.parentNode !== area) open();
        else if (e.parentNode === area) row = null;
        return;
      }
      const block = /^(DIV|P|LI)$/.test(n.nodeName) && n !== area;
      if (block) { row = null; open(); }
      n.childNodes.forEach(walk);
      if (block) row = null;
    };
    walk(area);
    if (!rows.length) rows.push([]);
    return { rows, marks };
  }
  function point(marks, node, offset) {
    if (node.nodeType !== 3) {
      const child = node.childNodes[offset];
      const m = child && marks.find((x) => child === x.node || child.contains(x.node));
      if (m) return [m.row, m.col];
      const inside = marks.filter((x) => node.contains(x.node) || node === x.node);
      return inside.length ? inside[inside.length - 1].end : [0, 0];
    }
    const m = marks.find((x) => x.node === node);
    return !m ? [0, 0] : m.map[offset] || m.end;
  }
  const before = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]);
  function getSel(marks) {
    const s = document.getSelection();
    if (!s.rangeCount || !area.contains(s.anchorNode)) return saved || [[0, 0], [0, 0]];
    const r = s.getRangeAt(0);
    const a = point(marks, r.startContainer, r.startOffset), b = point(marks, r.endContainer, r.endOffset);
    return before(a, b) ? [a, b] : [b, a];
  }
  function setSel([a, b]) {
    const { marks } = parse();
    const find = ([row, col]) => {
      let best = null;
      for (const m of marks) {
        if (m.row !== row) continue;
        const n = m.map.findIndex((x) => x[1] === col);
        if (n >= 0 && m.node.nodeType === 3) return [m.node, n];
        if (m.end[1] === col) best = m.node.nodeType === 3 ? [m.node, m.node.data.length] : [m.node.parentNode, 0];
      }
      return best || [area, area.childNodes.length];
    };
    const r = document.createRange();
    r.setStart(...find(a));
    r.setEnd(...find(b));
    const s = document.getSelection();
    s.removeAllRanges();
    s.addRange(r);
    saved = [a, b];
  }

  /* ---------- 操作 ---------- */
  const copy = (rows) => rows.map((r) => Object.assign(r.map((c) => ({ u: c.u, st: { ...c.st } })), { st: r.st }));
  let lastPush = 0;
  function push(rows, sel, merge) {
    const now = Date.now(), snap = { rows: copy(rows), sel, box: { ...box }, baseColor: base && base.color };
    if (merge && at === history.length - 1 && now - lastPush < 500 && history.length > 1) history[at] = snap;
    else { history = history.slice(0, at + 1).concat(snap); at = history.length - 1; }
    lastPush = now;
  }
  function step(d) {
    if (!history[at + d]) return;
    at += d;
    lastPush = 0;
    box = { ...history[at].box };
    if (history[at].baseColor) base = { ...base, color: history[at].baseColor };
    syncBoxUI();
    render(copy(history[at].rows), history[at].sel);
    sync();
  }
  function change(fn) {
    const { rows, marks } = parse();
    const sel = getSel(marks);
    const next = fn(rows, sel) || sel;
    area.focus();
    render(rows, next);
    lastPush = 0;
    push(rows, next);
    sync();
  }
  const eachIn = (rows, [a, b], fn) => rows.forEach((r, y) => r.forEach((c, x) => { if (before(a, [y, x]) && !before(b, [y, x])) fn(c, r, x); }));
  function styleAtCaret(rows, [a, b]) {
    const same = a[0] === b[0] && a[1] === b[1];
    const r = rows[a[0]] || [];
    const c = same ? r[a[1] - 1] || r[a[1]] : r[a[1]] || r[a[1] - 1];
    return (c && c.st) || r.st || base;
  }
  /** 選んだ文字に書式を当てる。選択がなければ、次に打つ文字から効かせる */
  function setStyle(patch) {
    const { rows, marks } = parse(), sel = getSel(marks), cur = styleAtCaret(rows, sel);
    const make = (st) => ({ ...st, ...(typeof patch === 'function' ? patch(st, cur) : patch) });
    if (sel[0][0] === sel[1][0] && sel[0][1] === sel[1][1]) {
      area.focus();
      setSel(sel);
      const s = document.getSelection(), r = s.getRangeAt(0), span = spanOf(ZW, make(cur));
      if (rows.length === 1 && !rows[0].length) base = make(cur);
      // 今いる span を分けて、間に新しい書式の span を差し込む
      const host = r.startContainer.nodeType === 3 ? r.startContainer.parentElement : r.startContainer;
      if (host.dataset && host.dataset.s !== undefined) {
        const tail = document.createRange();
        tail.setStart(r.startContainer, r.startOffset);
        tail.setEndAfter(host);
        const rest = tail.extractContents();
        host.after(span, ...[...rest.childNodes].filter((n) => n.textContent));
        if (!host.textContent) host.remove();
      } else r.insertNode(span);
      const n = document.createRange();
      n.setStart(span.firstChild, 1);
      n.collapse(true);
      s.removeAllRanges();
      s.addRange(n);
      sync();
      return;
    }
    change((rs, sl) => { eachIn(rs, sl, (c) => { c.st = make(c.st); }); });
  }
  const toggle = (k) => {
    const { rows, marks } = parse(), sel = getSel(marks);
    let all = true, any = false;
    eachIn(rows, sel, (c) => { any = true; if (!c.st[k]) all = false; });
    const on = any ? !all : !styleAtCaret(rows, sel)[k];
    setStyle({ [k]: on ? true : undefined });
  };
  const PREFIX = /^(?:[・□☐]\s?|\d+[.．]\s?)/;
  function setBlock(kind) {
    change((rows, sel) => {
      let n = 0;
      for (let y = sel[0][0]; y <= Math.min(sel[1][0], rows.length - 1); y++) {
        const r = rows[y];
        const head = (PREFIX.exec(r.map((c) => c.u).join('')) || [''])[0].length;
        r.splice(0, head);
        const st = r.length ? r[0].st : r.st || base;
        const size = { h1: 1.6, h2: 1.35, h3: 1.15 }[kind];
        r.forEach((c) => { c.st = { ...c.st, size: +(base.size * (size || 1)).toFixed(1), b: size ? true : base.b }; });
        const mark = { ul: '・', ol: `${++n}. `, todo: '□ ' }[kind] || '';
        r.unshift(...[...mark].map((u) => ({ u, st: { ...st, size: base.size, b: base.b, u: undefined, s: undefined, hl: undefined, fl: undefined, color: st.fl || st.color } })));
        if (!r.length) r.st = { ...st, size: +(base.size * (size || 1)).toFixed(1), b: size ? true : base.b };
      }
      const y = Math.min(sel[1][0], rows.length - 1);
      return [[y, rows[y].length], [y, rows[y].length]];
    });
  }
  /** 白抜き見出しと本文をまたいで選んでいるとき、置き換える文字に使う書式（本文でいちばん多いもの） */
  function bodyStyle(rows, sel) {
    const n = new Map();
    let white = false;
    eachIn(rows, sel, (c) => { if (c.st.color === M.WHITE) white = true; else n.set(c.st, (n.get(c.st) || 0) + 1); });
    return white && n.size ? [...n].sort((x, y) => y[1] - x[1])[0][0] : null;
  }
  let retype = null;
  function beforeType() {
    const { rows, marks } = parse(), sel = getSel(marks), st = bodyStyle(rows, sel);
    retype = st && { from: sel[0], st };
  }
  function insertText(text) {
    change((rows, sel) => {
      const st = bodyStyle(rows, sel) || styleAtCaret(rows, sel), [a, b] = sel;
      const tail = rows[b[0]].slice(b[1]), head = rows[a[0]].slice(0, a[1]);
      const parts = text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').split('\n').map((t) => [...t].map((u) => ({ u, st: { ...st } })));
      const end = [a[0] + parts.length - 1, (parts.length === 1 ? head.length : 0) + parts[parts.length - 1].length];
      parts[0] = head.concat(parts[0]);
      parts[parts.length - 1] = parts[parts.length - 1].concat(tail);
      rows.splice(a[0], b[0] - a[0] + 1, ...parts);
      return [end, end];
    });
  }
  const HELP = { new: '改行した位置で行が分かれます', edit: '直した文字だけを組み直します' };
  /** 元のフォントにない字があれば、どの書体で補うかを知らせる */
  function hint(rows) {
    const need = new Map();
    for (const [id, l] of likes) {
      if (l.kind !== 'text') continue;
      const miss = T.missingChars(l, rows.flat().filter((c) => c.st.src === id && c.st.f === 'orig' && !!c.st.b === !!bases.get(id).b).map((c) => c.u).join(''));
      if (miss.length) { const f = T.FAMILY[T.familyOf(l)].label; need.set(f, new Set([...(need.get(f) || []), ...miss])); }
    }
    ui.note.classList.toggle('is-swap', need.size > 0);
    ui.note.textContent = need.size ? [...need].map(([f, s]) => `「${[...s].slice(0, 12).join('')}${s.size > 12 ? '…' : ''}」は元のフォントにないため、${f}で補います`).join('、') : HELP[job.type];
  }
  function sync() {
    const { rows, marks } = parse(), sel = getSel(marks);
    saved = sel;
    hint(rows);
    look(rows);
    const st = styleAtCaret(rows, sel);
    form.querySelectorAll('[data-rt]').forEach((b) => b.setAttribute('aria-pressed', String(!!st[b.dataset.rt])));
    ui.font.value = st.f;
    if (document.activeElement !== ui.size) ui.size.value = +(+st.size).toFixed(1);
    ui.color.style.setProperty('--c', st.color);
    ui.hl.style.setProperty('--c', st.hl || 'transparent');
    ui.fl.style.setProperty('--c', st.fl || '');
    ui.fl.setAttribute('aria-pressed', String(!!st.fl));
    syncBoxUI();
    const r = rows[sel[0][0]] || [], head = r.map((c) => c.u).join(''), k = st.size / base.size;
    ui.block.value = /^・/.test(head) ? 'ul' : /^[□☐]/.test(head) ? 'todo' : /^\d+[.．]/.test(head) ? 'ol' : st.b && k > 1.5 ? 'h1' : st.b && k > 1.25 ? 'h2' : st.b && k > 1.1 ? 'h3' : 'p';
  }
  function syncBoxUI() {
    ui.boxBorder.value = box.border;
    const onBorder = box.border !== 'none';
    ui.boxStroke.setAttribute('aria-pressed', String(onBorder));
    if (onBorder) ui.boxStroke.style.setProperty('--c', box.stroke || PE.app.color);
    else ui.boxStroke.style.removeProperty('--c');
    ui.boxStroke.style.setProperty('--bs', onBorder ? box.border : 'dashed');
    ui.boxFill.setAttribute('aria-pressed', String(!!box.fill));
    if (box.fill) ui.boxFill.style.setProperty('--c', box.fill); else ui.boxFill.style.removeProperty('--c');
  }
  function setBox(patch, { adjustText = false } = {}) {
    const prev = { ...box };
    box = { ...box, ...patch };
    const { rows, marks } = parse(), sel = getSel(marks);
    let touched = false, baseChanged = false;
    if (adjustText) {
      const effLum = (col, a = 1) => T.luminance(col) * a + (1 - a);
      if (box.fill) {
        const lum = effLum(box.fill, box.fillAlpha ?? 1), ink = lum > 0.75 ? '#18181b' : M.WHITE;
        const low = (col) => col && Math.abs(T.luminance(col) - lum) <= 0.3;
        rows.forEach((r) => r.forEach((ch) => { if (!ch.st.fl && !ch.st.hl && low(ch.st.color)) { ch.st = { ...ch.st, color: ink }; touched = true; } }));
        if (low(base.color)) { base = { ...base, color: ink }; baseChanged = true; }
      } else if (prev.fill) {
        const restore = (prev.fill !== M.WHITE && effLum(prev.fill, prev.fillAlpha ?? 1) < 0.75) ? prev.fill : (box.border !== 'none' && box.stroke !== M.WHITE ? box.stroke : PE.app.color);
        rows.forEach((r) => r.forEach((ch) => { if (!ch.st.fl && ch.st.color === M.WHITE) { ch.st = { ...ch.st, color: restore }; touched = true; } }));
        if (base.color === M.WHITE) { base = { ...base, color: restore }; baseChanged = true; }
      }
    }
    lastPush = 0;
    if (touched || baseChanged) {
      if (touched) render(rows, sel);
      push(rows, sel);
      sync();
    } else {
      push(rows, sel);
      syncBoxUI();
      look(rows);
    }
  }

  area.addEventListener('compositionstart', () => { composing = true; beforeType(); });
  area.addEventListener('compositionend', () => { composing = false; note(); });
  function note() {
    // すべて消すと編集欄の行の入れ物まで消えることがあるので戻す
    if (!area.firstElementChild) render([Object.assign([...area.textContent].map((u) => ({ u, st: { ...base } })), { st: base })], [[0, area.textContent.length], [0, area.textContent.length]]);
    if (retype) {
      const { from, st } = retype;
      retype = null;
      change((rows, sel) => { eachIn(rows, [from, sel[1]], (c) => { c.st = st; }); });
      return;
    }
    const { rows, marks } = parse();
    push(rows, getSel(marks), true);
    sync();
  }
  area.addEventListener('input', () => { if (!composing) note(); });
  area.addEventListener('paste', (e) => { e.preventDefault(); insertText(e.clipboardData.getData('text/plain')); });
  area.addEventListener('drop', (e) => e.preventDefault());
  area.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') { e.preventDefault(); step(e.inputType === 'historyUndo' ? -1 : 1); }
    if (/^format/.test(e.inputType)) { e.preventDefault(); const k = { formatBold: 'b', formatItalic: 'i', formatUnderline: 'u', formatStrikeThrough: 's' }[e.inputType]; if (k) toggle(k); }
    if (e.inputType === 'insertText' && !composing) beforeType();
  });
  document.addEventListener('selectionchange', () => { if (dlg.open && !composing && area.contains(document.getSelection().anchorNode)) sync(); });
  form.addEventListener('keydown', (e) => {
    const cmd = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (cmd && (k === 'enter' || k === 's')) { e.preventDefault(); form.requestSubmit(); return; }
    if (k === 'escape' && !e.isComposing && !composing) { e.preventDefault(); if (ui.swatch.hidden) dlg.close(); else ui.swatch.hidden = true; return; }
    if (cmd && !e.isComposing && !composing) {
      if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') { e.preventDefault(); stepZoom(1); return; }
      if (e.key === '-' || e.code === 'NumpadSubtract') { e.preventDefault(); stepZoom(-1); return; }
      if (e.key === '0' || e.code === 'Numpad0') { e.preventDefault(); applyViewZoom(1); return; }
    }
    if (e.target !== area || !cmd || e.isComposing) return;
    const run = (fn) => { e.preventDefault(); fn(); };
    if (k === 'b' || k === 'i' || k === 'u') run(() => toggle(k));
    else if (e.shiftKey && (k === 'x' || k === 's')) run(() => toggle('s'));
    else if (e.shiftKey && k === 'h') run(() => setStyle((st, cur) => mark(st, 'hl', cur.hl ? '' : HL[0])));
    else if (e.shiftKey && k === 'l') run(() => setStyle((st, cur) => mark(st, 'fl', cur.fl ? '' : cur.color === M.WHITE ? PE.COLORS[0] : cur.color)));
    else if (k === 'z') run(() => step(e.shiftKey ? 1 : -1));
    else if (k === 'y') run(() => step(1));
  });
  // ツールバー・表示サイズを押しても、編集欄の選択を失わない
  $('pe-rt-bar').addEventListener('pointerdown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  $('pe-ed-zoom').addEventListener('pointerdown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  ui.swatch.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  ui.zoomIn.addEventListener('click', () => stepZoom(1));
  ui.zoomOut.addEventListener('click', () => stepZoom(-1));
  ui.zoomVal.addEventListener('click', () => applyViewZoom(1));
  ui.zoomFit.addEventListener('click', fitLineZoom);
  let wheelSum = 0, wheelRaf = 0, zoomSaveTimer = 0;
  area.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    wheelSum += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    if (!wheelRaf) wheelRaf = requestAnimationFrame(() => {
      const d = wheelSum; wheelSum = wheelRaf = 0;
      applyViewZoom(viewZoom * Math.exp(-d * 0.005), { save: false });
      clearTimeout(zoomSaveTimer);
      zoomSaveTimer = setTimeout(() => PE.savePrefs({ editorZoom: +viewZoom.toFixed(3) }), 250);
    });
  }, { passive: false });
  form.querySelectorAll('[data-rt]').forEach((b) => b.addEventListener('click', () => toggle(b.dataset.rt)));
  ui.block.addEventListener('change', () => setBlock(ui.block.value));
  ui.font.addEventListener('change', () => setStyle({ f: ui.font.value }));
  ui.size.addEventListener('change', () => { const v = clamp(parseFloat(ui.size.value) || base.size, 3, 200); setStyle({ size: v }); });
  ui.boxBorder.addEventListener('change', () => setBox({ border: ui.boxBorder.value, stroke: box.stroke || PE.app.color }));
  /** マーカー（hl）か塗り（fl）を敷く。塗りには白い文字を載せ、外すと塗りの色を文字に戻す */
  function mark(st, kind, c) {
    const ink = st.fl ? (T.luminance(st.color) > T.luminance(st.fl) ? st.fl : st.color) : st.color;
    if (kind === 'hl') return { hl: c || undefined, fl: undefined, color: ink };
    return c ? { fl: c, hl: undefined, color: T.luminance(c) > 0.75 ? '#18181b' : M.WHITE } : { fl: undefined, color: ink };
  }
  const uniq = (list) => [...new Set(list)];
  const SWATCH = {
    hl: ['マーカー', HL.concat('')],
    fl: ['塗り', PE.COLORS.concat('')],
    color: ['文字色', PE.COLORS.concat(M.WHITE)],
    'box-stroke': ['枠線の色', PE.COLORS.concat(M.WHITE)],
    'box-fill': ['ボックスの塗り', [''].concat(uniq(BOX_TINTS.concat(PE.COLORS)))]
  };
  function openSwatch(kind) {
    if (!ui.swatch.hidden && ui.swatch.dataset.kind === kind) { ui.swatch.hidden = true; return; }
    ui.swatch.dataset.kind = kind;
    const [label, list] = SWATCH[kind];
    const use = (c) => {
      if (kind === 'color') setStyle({ color: c });
      else if (kind === 'box-stroke') setBox({ stroke: c, border: box.border === 'none' ? 'solid' : box.border });
      else if (kind === 'box-fill') setBox({ fill: c }, { adjustText: true });
      else setStyle((st) => mark(st, kind, c));
    };
    ui.swatch.replaceChildren(...list.map((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pe-swatch' + (!c ? ' pe-no-color' : '');
      if (c) b.style.background = c;
      b.setAttribute('aria-label', c ? `${label} ${c}` : `${label}なし`);
      b.setAttribute('aria-pressed', String(kind === 'box-stroke' ? box.stroke === c : kind === 'box-fill' ? box.fill === c : false));
      b.addEventListener('click', () => { use(c); ui.swatch.hidden = true; });
      return b;
    }));
    if (kind !== 'hl') {
      const initColor = kind === 'box-stroke' ? (box.stroke || '#d32f2f') : kind === 'box-fill' ? (box.fill || '#fef9c3') : '#d32f2f';
      const i = Object.assign(document.createElement('input'), { type: 'color', value: initColor, title: 'ほかの色' });
      i.className = 'pe-color-input';
      i.setAttribute('aria-label', 'ほかの色');
      i.addEventListener('change', () => { use(i.value); ui.swatch.hidden = true; });
      ui.swatch.appendChild(i);
    }
    if (kind === 'box-stroke' || kind === 'box-fill') {
      const wrap = document.createElement('label');
      wrap.className = 'pe-swatch-sub';
      const sel = document.createElement('select');
      sel.className = 't3-input t3-select';
      if (kind === 'box-stroke') {
        wrap.append('太さ ');
        sel.setAttribute('aria-label', '枠線の太さ');
        const lwOpts = BOX_LW.some(([v]) => Math.abs(box.lw - +v) < 0.05) ? BOX_LW : BOX_LW.concat([[String(box.lw), `${box.lw} pt`]]);
        lwOpts.forEach(([v, t]) => sel.add(new Option(t, v, false, Math.abs(box.lw - +v) < 0.05)));
        sel.addEventListener('change', () => setBox({ lw: +sel.value, border: box.border === 'none' ? 'solid' : box.border }));
      } else {
        sel.setAttribute('aria-label', 'ボックスの塗りの濃さ');
        const alOpts = BOX_ALPHA.some(([v]) => Math.abs(box.fillAlpha - +v) < 0.05) ? BOX_ALPHA : BOX_ALPHA.concat([[String(box.fillAlpha), `濃さ ${Math.round(box.fillAlpha * 100)}%`]]);
        alOpts.forEach(([v, t]) => sel.add(new Option(t, v, false, Math.abs(box.fillAlpha - +v) < 0.05)));
        sel.disabled = !box.fill;
        sel.addEventListener('change', () => setBox({ fillAlpha: +sel.value }, { adjustText: true }));
      }
      wrap.appendChild(sel);
      ui.swatch.appendChild(wrap);
    }
    ui.swatch.hidden = false;
  }
  ui.color.addEventListener('click', () => openSwatch('color'));
  ui.hl.addEventListener('click', () => openSwatch('hl'));
  ui.fl.addEventListener('click', () => openSwatch('fl'));
  ui.boxStroke.addEventListener('click', () => openSwatch('box-stroke'));
  ui.boxFill.addEventListener('click', () => openSwatch('box-fill'));

  /* ---------- 開く・反映する ---------- */
  function open(next) {
    job = { ...next, state: next.doc.state };
    const isNew = job.type === 'new';
    styles = []; likes = new Map(); bases = new Map(); faces = new Map(); saved = null;
    ui.swatch.hidden = true;
    viewZoom = clamp(Number(PE.prefs().editorZoom) || 1, 0.5, 3);
    let rows;
    if (isNew) {
      const t = PE.prefs().text || {};
      base = { src: 0, f: T.FAMILY[t.f] ? t.f : 'gothic', b: t.b !== false, i: false, color: app.color, size: t.size || 10 };
      rows = [Object.assign([], { st: base })];
      baseScale = clamp(18 / base.size, 1, 2.4);
      box = { border: 'none', stroke: app.color, lw: 0, fill: '', fillAlpha: 1 };
    } else {
      const up = T.upright(job.obj).obj;
      const lines = T.textLines(up);
      up.leaves.forEach((l) => { if (l.chars) { likes.set(l.id, l); bases.set(l.id, T.leafStyle(l)); } });
      rows = lines.map((l) => l.chars.map((c) => ({ u: c.u, st: c.st })));
      const count = new Map();
      rows.flat().forEach((c) => count.set(c.st.size, (count.get(c.st.size) || 0) + 1));
      const size = [...count].sort((a, b) => b[1] - a[1])[0][0];
      const main = rows.flat().find((c) => c.st.size === size).st;
      base = { ...main, u: undefined, s: undefined, hl: undefined };
      baseScale = 18 / size;
      box = T.readBox(job.obj, base.color !== M.WHITE ? base.color : app.color);
      const tb = T.textBox(up);
      job.width = tb[2] - tb[0];
    }
    ui.font.querySelector('[value="orig"]').hidden = isNew;
    const flows = !isNew && rows.length > 1 && T.canReflow(job.obj);
    ui.wrapRow.hidden = !flows;
    ui.wrapHelp.hidden = !flows;
    ui.wrap.checked = flows;
    ui.title.textContent = isNew ? '文字を追加' : '文字を編集';
    document.body.classList.add('pe-composing');
    REST.forEach((x) => { x.inert = true; });
    dlg.show();
    fitScale(rows);
    syncAreaFont();
    syncZoomUI();
    render(rows, [[rows.length - 1, rows[rows.length - 1].length], [rows.length - 1, rows[rows.length - 1].length]]);
    area.focus();
    history = []; at = -1;
    job.first = JSON.stringify(rows.map((r) => r.map((c) => [c.u, c.st])));
    job.firstBox = JSON.stringify(box);
    push(rows, saved);
    sync();
    if (!isNew) loadFaces();
    place();
  }
  /** 紙面の 1 行が、入力欄でもできるだけ 1 行に収まる大きさにする */
  function fitScale(rows) {
    if (PE.coarse()) return;
    const wide = longestWidth(rows);
    const room = area.clientWidth - 48;
    if (wide > 0 && room > 0) baseScale = clamp(room / wide, 13 / base.size, baseScale);
  }

  /* ---------- 紙面への下見 ---------- */
  // 入力欄を開いている間、組んだ結果をその場の紙面に映す。決めるまで文書は変えない
  const REST = ['pe-open', 'pe-undo', 'pe-redo', 'pe-save', 'pe-unitbar', 'peTabFiles', 'peTabPages', 'peTabLayers', 'peTabParts'].map($);
  let ghost = null, hid = null, caret = null, timer = 0, turn = 0;
  function clearLook() {
    clearTimeout(timer);
    turn++;
    if (ghost) ghost.remove();
    if (hid) hid.style.display = '';
    if (caret) caret.remove();
    ghost = hid = caret = null;
  }
  function look(rows) { clearTimeout(timer); const my = ++turn, mine = job; timer = setTimeout(() => draw(rows, my, mine), 160); }
  async function draw(rows, my, mine) {
    if (composing || !dlg.open) return;
    const p = app.pages[mine.page];
    if (mine.type === 'new' && !caret) {
      caret = document.createElement('i');
      caret.className = 'pe-caret';
      Object.assign(caret.style, { left: mine.x / p.w * 100 + '%', top: mine.y / p.h * 100 + '%', height: base.size * 1.3 / p.h * 100 + '%' });
      p.div.appendChild(caret);
    }
    let out = null;
    T.host.quiet++;
    try { out = await make(mine, rows); } catch (_) { /* 打っている途中の字が組めなくても、そのまま続ける */ } finally { T.host.quiet--; }
    if (my !== turn || job !== mine || !dlg.open || mine.doc !== app.doc) return;
    if (ghost) ghost.remove();
    ghost = null;
    if (caret) caret.hidden = !!out;
    if (mine.type === 'edit') { const rec = p.nodes.get(mine.obj.id); hid = rec ? rec.node : null; if (hid) hid.style.display = out ? 'none' : ''; }
    if (!out) return;
    ghost = PE.objNode(out);
    p.layer.appendChild(ghost);
  }
  /** 直している場所が入力欄に隠れないように、紙面を送る */
  function place() {
    const p = app.pages[job.page], v = PE.el.view, r = p.div.getBoundingClientRect(), box = job.type === 'edit' ? M.transformBox(M.objBox(job.obj), p.D) : [job.x, job.y, job.x, job.y + base.size * 2];
    const top = r.top + box[1] * app.scale, bottom = r.top + box[3] * app.scale, low = dlg.getBoundingClientRect().top - 24, high = v.getBoundingClientRect().top + 24;
    if (bottom > low) v.scrollTop += Math.min(bottom - low, Math.max(0, top - high)); else if (top < high) v.scrollTop -= high - top;
  }
  // 画面のキーボードに隠れないように持ち上げる
  const vv = window.visualViewport;
  const lift = () => { if (dlg.open) { dlg.style.setProperty('--kb', Math.max(0, Math.round(dlg.parentNode.getBoundingClientRect().bottom - vv.height - vv.offsetTop)) + 'px'); place(); } };
  if (vv) vv.addEventListener('resize', lift);
  // 紙面を押したら決める。送る・拡大するといった操作はそのまま通す
  let press = null;
  PE.el.view.addEventListener('pointerdown', (e) => { if (!dlg.open) return; press = e.isPrimary ? [e.clientX, e.clientY] : null; e.stopPropagation(); if (e.pointerType === 'mouse') e.preventDefault(); }, true);
  PE.el.view.addEventListener('click', (e) => { if (!dlg.open || !press) return; e.stopPropagation(); if (Math.hypot(e.clientX - press[0], e.clientY - press[1]) < 8) form.requestSubmit(); press = null; }, true);
  PE.el.view.addEventListener('dblclick', (e) => { if (dlg.open) e.stopPropagation(); }, true);
  /** 元の PDF のフォントを編集欄にも使う。用意ができたら見た目だけ差し替える */
  async function loadFaces() {
    const mine = job;
    for (const l of likes.values()) {
      if (l.kind !== 'text') continue;
      const key = String(l.st.font.raw);
      if (faces.has(key)) continue;
      faces.set(key, null);
      const name = await T.originalFace(l);
      if (job !== mine || !dlg.open) return;
      if (name) faces.set(key, name);
    }
    area.querySelectorAll('[data-s]').forEach((s) => { if (styles[s.dataset.s]) Object.assign(s.style, cssOf(styles[s.dataset.s].st)); });
  }

  /** 入力欄の内容から部品を組む。変わらないときは null */
  async function make(mine, rows) {
    if (mine.type === 'edit') {
      const textSame = JSON.stringify(rows.map((r) => r.map((c) => [c.u, c.st]))) === mine.first;
      const boxSame = JSON.stringify(box) === mine.firstBox;
      if (textSame && boxSame) return null;
      let out = mine.obj;
      if (!textSame) out = await T.applyLines(out, rows, { wrap: ui.wrap.checked && !ui.wrapRow.hidden ? mine.width : 0 });
      if (!boxSame) out = T.applyBox(out, box);
      return out === mine.obj ? null : out;
    }
    if (!rows.some((r) => r.some((c) => c.u.trim()))) return null;
    const p = mine.doc.pages[mine.page], obj = await T.compose(rows, { box });
    // 組んだ文字は左上が原点。回転したページでも画面で水平になる向きで置く
    const s = M.scaleOf(p.Di) || 1, [a, b, c, d] = p.Di, o = M.apply(p.Di, mine.x, mine.y);
    const W = [a / s, b / s, -c / s, -d / s, o[0], o[1]];
    return Math.abs(W[0] - 1) < 1e-9 && Math.abs(W[3] - 1) < 1e-9 ? M.moveShape(obj, o[0], o[1]) : M.transformObj(obj, W);
  }
  ui.wrap.addEventListener('change', () => look(parse().rows));

  const go = form.querySelector('[type="submit"]');
  async function commitText() {
    const mine = job, { rows } = parse();
    if (!mine || mine.busy) return;
    mine.busy = true;
    clearTimeout(timer);                                        // これから始まる下見は、もう要らない
    turn++;
    go.disabled = true;
    go.classList.add('is-busy');
    // 組み終わるまで入力欄を閉じない。使えない字があっても、書いた文章を失わない
    const guard = () => { if (job !== mine || !dlg.open) throw Object.assign(new Error(), { name: 'AbortError' }); if (mine.doc !== app.doc || mine.state !== app.state) throw new Error('途中で別の操作があったため、文字の変更を取りやめました'); };
    try {
      const out = await make(mine, rows);
      if (!out) { dlg.close(); return; }
      guard();
      clearLook();
      if (mine.type === 'edit') {
        const was = T.textLines(T.upright(mine.obj).obj).map((l) => l.text), now = rows.map((r) => r.map((c) => c.u).join(''));
        if (was.some((t, k) => t !== now[k] && /\d/.test(t + (now[k] || '')))) app.numericEdit = true;
        if (!out.leaves.length || !out.leaves.some((l) => M.leafBox(l))) PE.commit(mine.page, app.state[mine.page].filter((o) => o.id !== mine.obj.id), []);
        else PE.replaceObjs(mine.page, [out]);
      } else {
        const first = rows.flat()[0].st;
        PE.savePrefs({ text: { f: first.f, b: !!first.b, size: first.size } });
        PE.addObjs(mine.page, [out]);
        app.tool = 'select';
        PE.setTool('select');
      }
      dlg.close();
    } catch (err) {
      if (err.name === 'AbortError') return;
      console.warn(err);
      toast(err.message && /[ぁ-ん]/.test(err.message) ? err.message : '文字を組めませんでした', 'error', 6000);
    } finally {
      mine.busy = false;
      if (job === mine) { go.disabled = false; go.classList.remove('is-busy'); if (dlg.open) look(rows); }
    }
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); commitText(); });
  /** 別の PDF に移る前に、書きかけの文字を決める。決められなければ false */
  async function settle() {
    if (!dlg.open) return true;
    await commitText();
    if (dlg.open) toast('先に、書いている文字を決めるか、やめてください', 'warn');
    return !dlg.open;
  }
  dlg.addEventListener('close', () => {
    ui.swatch.hidden = true;
    clearLook();
    document.body.classList.remove('pe-composing');
    REST.forEach((x) => { x.inert = false; });
    PE.el.view.focus({ preventScroll: true });
  });

  window.PdfRichEditor = { open, settle, parse, toggle };
})();
