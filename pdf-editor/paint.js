/* PDF 注釈エディター 書式（線・塗り・文字）の読み書き v3.4.1 */
/*
 * 部品の見た目は、図形でも文字でも PDF 由来でも、次の 1 つの形で扱う。
 *   { line: { color, width, dash, alpha } | null, fill: { color, alpha } | null, text: { color, alpha } | null }
 * read で読み、apply で一部だけを書き換える。色のボタン、書式のコピー、修正ログ、まとめて編集は、すべてここを通る。
 */
(function (global) {
  'use strict';

  const M = global.PdfEditModel, T = global.PdfText;
  const closedShape = ['rect', 'ellipse', 'triangle'];
  const round = (v) => Math.round(v * 100) / 100;

  /** 塗りで描かれた線（波線の輪郭、丸の縁など）と、面としての塗りを見分ける */
  const solids = new WeakMap();
  function isSolid(l) {
    if (solids.has(l.segs)) return solids.get(l.segs);
    const b = M.leafBox(l);
    const v = !!b && l.segs.filter((s) => s[0] === 'M').length === 1 && !(M.thinH(b) && b[3] - b[1] < 3) && !(b[3] - b[1] > 4 * (b[2] - b[0]) && b[2] - b[0] < 3) && M.isContainer(l, b);
    solids.set(l.segs, v);
    return v;
  }
  /** leaf の役割。line: 線の色で描く / fill: 面を塗る / text: 文字 */
  function roles(l) {
    if (l.chars) return { text: true };
    if (l.kind !== 'path' || l.raster) return {};
    if (l.fill && !l.stroke && !isSolid(l)) return { line: true, inked: true };
    return { line: l.stroke, fill: l.fill };
  }
  function isClosed(l) {
    if (l.shape) return closedShape.includes(l.shape.type);
    return l.kind === 'path' && !l.raster && l.stroke && !l.fill && l.segs.filter((s) => s[0] === 'M').length === 1 && M.isContainer(l, M.leafBox(l));
  }

  function read(obj) {
    const out = { line: null, fill: null, text: null };
    for (const l of obj.leaves) {
      const r = roles(l), white = (c) => c === M.WHITE;
      if (r.line) {
        const color = r.inked ? l.st.fill.css : l.st.stroke.css;
        if (!out.line || (white(out.line.color) && !white(color))) out.line = { color, alpha: r.inked ? l.st.fa : l.st.sa, width: r.inked ? null : round(l.st.lw * M.scaleOf(l.st.ctm)) };
      }
      if (r.fill && (!out.fill || white(out.fill.color))) out.fill = { color: l.st.fill.css, alpha: l.st.fa };
      if (r.text && (!out.text || white(out.text.color))) out.text = { color: l.st.fill.css, alpha: l.st.fa };
    }
    if (out.line && M.canDash(obj)) out.line.dash = M.dashOf(obj);
    return out;
  }
  /** どの書式を変えられるか。塗りは、囲みのある部品と文字（後ろに敷く）で使える */
  function can(obj) {
    const has = { line: false, fill: false, text: false };
    for (const l of obj.leaves) { const r = roles(l); has.line = has.line || !!r.line; has.text = has.text || !!r.text; has.fill = has.fill || !!r.fill || isClosed(l); }
    has.fill = has.fill || (has.text && T.canEdit(obj));
    has.stroked = obj.leaves.length > 0 && obj.leaves.every((l) => l.kind === 'path' && l.stroke);
    has.alpha = has.line || has.fill || has.text || obj.leaves.some((l) => l.img);
    return has;
  }

  const alphaOf = (st, a) => (a === undefined ? st : M.withAlpha(st, a));
  /** 1 leaf の色と透明度を変える。塗りと線の両方を失うときは null */
  function paintLeaf(l, { line, fill, text }) {
    const r = roles(l);
    if (r.text) return text ? { ...l, st: alphaOf(text.color ? { ...l.st, ...inks(text.color) } : l.st, text.alpha === undefined ? undefined : { ca: text.alpha, CA: text.alpha }) } : l;
    if (l.shape) {
      const s = { ...l.shape }, closed = closedShape.includes(s.type);
      if (line && line.color !== undefined && (line.color || closed)) s.css = line.color;
      if (fill && fill.color !== undefined && closed) s.fill = fill.color;
      const alpha = { ...(line && line.alpha !== undefined ? { CA: line.alpha } : null), ...(fill && fill.alpha !== undefined ? { ca: fill.alpha } : null) };
      if (Object.keys(alpha).length) s.alpha = { ...s.alpha, ...alpha };
      return s.css || s.fill ? M.shapeLeaf(s, l) : null;
    }
    let st = l.st, isFill = l.fill, isStroke = l.stroke;
    if (line && r.line) {
      if (r.inked) { if (line.color) st = { ...st, fill: inks(line.color).fill }; st = alphaOf(st, line.alpha === undefined ? undefined : { ca: line.alpha }); } else {
        if (line.color) st = { ...st, stroke: inks(line.color).stroke };
        if (line.color === null) isStroke = false;
        st = alphaOf(st, line.alpha === undefined ? undefined : { CA: line.alpha });
      }
    }
    if (fill && !r.inked && (r.fill || isClosed(l))) {
      if (fill.color) { st = { ...st, fill: inks(fill.color).fill }; isFill = true; }
      if (fill.color === null) isFill = false;
      st = alphaOf(st, fill.alpha === undefined ? undefined : { ca: fill.alpha });
    }
    if (!isFill && !isStroke) return null;
    return st === l.st && isFill === l.fill && isStroke === l.stroke ? l : { ...l, st, fill: isFill, stroke: isStroke };
  }
  const inks = (css) => { const p = M.plainState(css, 0); return { fill: p.fill, stroke: p.stroke }; };

  /** 文字の後ろ（枠があれば枠の内側）に敷く面 */
  function plate(obj, color) {
    const frame = obj.leaves.filter(isClosed).sort((a, b) => M.area(M.leafBox(b)) - M.area(M.leafBox(a)))[0];
    const low = Math.min(...obj.leaves.map((l) => l.order)) - 0.01;
    if (frame) { const k = M.bakePath(frame); return { ...k, id: M.nextLeafId(), shape: undefined, st: { ...M.plainState(color, 0), clips: k.st.clips }, fill: true, stroke: false, order: low, isNew: true, annot: undefined, from: undefined }; }
    const b = obj.leaves.filter((l) => l.chars).reduce((u, l) => M.unionBox(u, M.leafBox(l)), null), e = Math.max(...obj.leaves.filter((l) => l.chars).map((l) => l.em || 8));
    return T.boxPath([b[0] - 0.4 * e, b[1] - 0.2 * e, b[2] + 0.4 * e, b[3] + 0.2 * e], color, low, Math.min(3, 0.25 * e));
  }

  /** 塗りの上に載る文字を、読める色にする。塗りを外したときは、白抜きの文字に塗りの色を返す */
  function readable(leaves, color, was) {
    const plates = leaves.filter((l) => roles(l).fill && l.st.fill.css === color).map(M.leafBox).filter(Boolean);
    return leaves.map((l) => {
      if (!l.chars) return l;
      const css = l.st.fill.css, b = M.leafBox(l);
      if (!color) return was && was.color !== M.WHITE && css === M.WHITE ? paintLeaf(l, { text: { color: was.color } }) : l;
      const x = b && (b[0] + b[2]) / 2, y = b && (b[1] + b[3]) / 2;
      if (!b || !css || !plates.some((p) => x > p[0] && x < p[2] && y > p[1] && y < p[3]) || Math.abs(T.luminance(css) - T.luminance(color)) > 0.3) return l;
      return paintLeaf(l, { text: { color: T.luminance(color) > 0.75 ? '#18181b' : M.WHITE } });
    });
  }
  /** 文字をすべて囲む枠や面 */
  function around(obj) {
    const words = obj.leaves.filter((l) => l.chars).reduce((u, l) => M.unionBox(u, M.leafBox(l)), null);
    return words && obj.leaves.filter((l) => (isClosed(l) || (roles(l).fill && l.st.fill.css !== M.WHITE && M.isContainer(l, M.leafBox(l)))) && M.contains(M.leafBox(l), words, 1.5)).pop();
  }
  const allChars = (obj, test) => T.textLines(T.upright(obj).obj).every((ln) => ln.chars.every((c) => c.u === ' ' || test(c)));
  /** 「塗り＋白文字」か。文字がすべて塗りの上に載っていれば true */
  const isPlate = (obj) => {
    const f = read(obj);
    if (!f.fill || !f.text || !obj.leaves.some((l) => roles(l).fill && l.st.fill.css !== M.WHITE)) return false;
    const back = around(obj), ink = back && roles(back).fill && back.st.fill.css !== M.WHITE ? plateInk(back.st.fill.css) : !T.canEdit(obj) && M.WHITE;
    if (ink && obj.leaves.every((l) => !l.chars || l.st.fill.css === ink)) return true;
    return T.canEdit(obj) && allChars(obj, (c) => c.st.fl);
  };
  /** 塗りの上に載せる文字の色 */
  const plateInk = (color) => (T.luminance(color) > 0.75 ? '#18181b' : M.WHITE);
  /** 文字に塗り color を敷いて白抜きにする。color が null なら塗りを外し、塗りの色の文字に戻す */
  async function setPlate(obj, color) {
    if (!T.canEdit(obj) || around(obj)) return apply(obj, color ? { fill: { color }, text: { color: plateInk(color) } } : { fill: { color: null } });
    const rows = T.textLines(T.upright(obj).obj).map((ln) => ln.chars.map(({ u, st }) => ({ u, st: color ? { ...st, fl: color, hl: undefined, color: plateInk(color) } : st.fl ? { ...st, fl: undefined, color: T.luminance(st.color) > T.luminance(st.fl) ? st.fl : st.color } : st })));
    return T.applyLines(obj, rows);
  }

  /**
   * 書式の一部を変える。patch は read と同じ形で、変える項目だけを書く（color: null は「なし」）。
   * all を渡すと、線・塗り・文字のすべてを同じ色にする。白い部分（下地や白抜き文字）は白のまま残す。
   */
  function apply(obj, patch) {
    const { all, line, fill, text, width, dash } = patch;
    let leaves = obj.leaves;
    if (all) leaves = leaves.map((l) => { const v = read({ leaves: [l] }), on = (k) => (v[k] && v[k].color !== M.WHITE ? { color: all } : undefined); return paintLeaf(l, { line: on('line'), fill: on('fill'), text: on('text') }) || l; });
    if (fill) {
      const was = read(obj).fill, filled = leaves.some((l) => roles(l).fill), words = leaves.some((l) => l.chars);
      // 文字と一緒の枠は、塗ると文字を隠すことがあるので、面を別に敷く
      if (filled || !words) leaves = leaves.map((l) => paintLeaf(l, { fill }));
      else if (fill.color) leaves = [plate({ ...obj, leaves }, fill.color)].map((l) => paintLeaf(l, { fill })).concat(leaves);
      if (words && !text && fill.color !== undefined) leaves = readable(leaves.filter(Boolean), fill.color, was);
    }
    if (line || text) leaves = leaves.map((l) => l && paintLeaf(l, { line, text }));
    const kept = leaves.filter(Boolean);
    if (!kept.length) return obj;
    const alpha = patch.alpha;
    let out = kept.length === obj.leaves.length && kept.every((l, k) => l === obj.leaves[k]) ? obj : { ...obj, leaves: kept, _box: undefined };
    if (alpha !== undefined) out = { ...out, leaves: out.leaves.map((l) => (l.shape ? M.shapeLeaf({ ...l.shape, alpha: { ca: alpha, CA: alpha } }, l) : l.raster && !l.img ? l : { ...l, st: M.withAlpha(l.st, { ca: alpha, CA: alpha }) })) };
    if (width && can(out).stroked) out = M.setWidthObj(out, width);
    if (dash && M.canDash(out)) out = M.setDashObj(out, dash);
    return out;
  }

  /** 書式をコピーするときの控え。文字は大きさと書体まで含める */
  function copy(obj) {
    const f = read(obj), t = obj.leaves.find((l) => l.chars && l.chars.length);
    if (f.text && t) { const s = T.leafStyle(t); f.text = { ...f.text, b: s.b, i: s.i, size: s.size, f: s.f }; if (T.canEdit(obj)) f.plate = T.textLines(T.upright(obj).obj)[0].chars[0].st.fl; }
    return f;
  }
  /** コピーした書式を当てる。相手にない種類の書式は無視する */
  async function paste(obj, f) {
    const now = read(obj), able = can(obj);
    const patch = {};
    if (f.line && able.line) { patch.line = { color: f.line.color, alpha: f.line.alpha }; if (f.line.width) patch.width = f.line.width; if (f.line.dash) patch.dash = f.line.dash; }
    if (able.fill && (f.fill || now.fill)) { if (f.fill || (f.line && now.line) || (f.text && now.text)) patch.fill = f.fill ? { color: f.fill.color, alpha: f.fill.alpha } : { color: null }; }
    // 線の部品の色は、文字だけの部品にも当てられるようにする
    const ink = f.text || (!now.line && f.line);
    if (now.text && ink) patch.text = { color: ink.color, alpha: ink.alpha };
    if (now.line && !f.line && f.text) patch.line = { color: f.text.color, alpha: f.text.alpha };
    // 塗りに載った文字の書式は、相手の文字全体に塗りを敷く。文字だけを白くしない
    const plated = f.plate && now.text;
    if (plated) patch.fill = patch.text = undefined;
    let out = apply(plated ? await setPlate(obj, f.plate) : obj, patch);
    if (now.text && f.text && f.text.size && T.canEdit(out)) {
      const { b, i, size, f: face } = f.text;
      const rows = T.textLines(T.upright(out).obj).map((ln) => ln.chars.map((c) => ({ u: c.u, st: { ...c.st, b, i, size, ...(face !== 'orig' ? { f: face } : null) } })));
      out = await T.applyLines(out, rows);
    }
    return out;
  }

  global.PdfPaint = { read, can, apply, copy, paste, roles, isPlate, setPlate };
})(window);
