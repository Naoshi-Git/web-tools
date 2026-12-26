/* PDF 注釈エディター 文字エンジン v3.4.2 */
/*
 * 文字の読み取り（行・書式）、組み直し、折り返し、同梱フォントの読み込みを受け持つ。
 * 書式は 1 文字ごとに { src, f, b, i, u, s, hl, color, size } で持つ。
 *   src: 元の leaf の id / f: 'orig'（PDF に入っているフォント）か gothic・serif・klee・hand / size: ページ上の pt
 */
(function (global) {
  'use strict';

  const M = global.PdfEditModel;
  const FONTKIT_URL = 'https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js';
  const FONTKIT_SRI = 'sha384-2p6U+1mmqF10USehFeRiyG2ESG9FwIqN+jxULn5w9jjQIihSn9Pt13dVCn/Hawjn';
  const OPENTYPE_URL = 'https://cdn.jsdelivr.net/npm/opentype.js@1.3.4/dist/opentype.min.js';
  const OPENTYPE_SRI = 'sha384-3TaxGqyHrMuRIWY5Z5WHNIzgNRqGIUJE+mk6tm+g1wkm9Ux2kUyOLfy9AsNWXA6u';
  const FONTS = {
    regular: 'fonts/NotoSansJP-Regular.ttf', bold: 'fonts/NotoSansJP-Bold.ttf',
    serif: 'fonts/NotoSerifJP-Regular.ttf', serifB: 'fonts/NotoSerifJP-Bold.ttf',
    klee: 'fonts/KleeOne-Regular.ttf', kleeB: 'fonts/KleeOne-SemiBold.ttf', hand: 'fonts/Caveat-Regular.ttf'
  };
  const FAMILY = {
    gothic: { label: 'ゴシック', n: 'regular', b: 'bold', css: '"PE Gothic"' },
    serif: { label: '明朝', n: 'serif', b: 'serifB', css: '"PE Serif", "PE Gothic"' },
    klee: { label: '硬筆', n: 'klee', b: 'kleeB', css: '"PE Klee", "PE Gothic"' },
    hand: { label: '筆記体（英数字）', n: 'hand', b: 'hand', css: '"PE Hand", "PE Klee", "PE Gothic"' }
  };
  const FALLBACK = { hand: ['klee', 'regular'], klee: ['regular'], kleeB: ['bold'], serif: ['regular'], serifB: ['bold'], regular: [], bold: [] };
  const SKEW = 0.2;

  const host = { setLoading() {} };

  /* ---------- 外部スクリプト ---------- */
  const scripts = new Map();
  function loadScript(url, integrity) {
    if (!scripts.has(url)) {
      scripts.set(url, new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = url;
        s.integrity = integrity;
        s.crossOrigin = 'anonymous';
        s.onload = res;
        s.onerror = () => { scripts.delete(url); s.remove(); rej(new Error('必要な部品を読み込めませんでした。通信状況を確認してください')); };
        document.head.appendChild(s);
      }));
    }
    return scripts.get(url);
  }

  /* ---------- 文字の配置 ---------- */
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
    leaf.base = M.apply(m, 0, 0)[1];
    leaf.horizontal = m[0] > 0 && Math.abs(m[1]) < 0.02 * Math.abs(m[0]) && Math.abs(m[2]) < 0.4 * Math.abs(m[3]);
  }

  /* ---------- 同梱フォント ---------- */
  const fonts = new Map();
  async function loadFont(key) {
    if (fonts.has(key)) return fonts.get(key);
    host.setLoading('文字用のフォントを読み込んでいます（初回のみ）…');
    try {
      const [res] = await Promise.all([fetch(FONTS[key]), loadScript(FONTKIT_URL, FONTKIT_SRI)]);
      if (!res.ok) throw new Error('フォントを読み込めませんでした');
      const bytes = new Uint8Array(await res.arrayBuffer());
      const f = { bytes, font: global.fontkit.create(bytes), glyphs: new Map() };
      fonts.set(key, f);
      return f;
    } finally { host.setLoading(''); }
  }
  function fontGlyph(f, ch) {
    let g = f.glyphs.get(ch);
    if (!g) {
      const s = 1 / f.font.unitsPerEm, src = f.font.glyphForCodePoint(ch.codePointAt(0));
      const code = { moveTo: 'M', lineTo: 'L', quadraticCurveTo: 'Q', bezierCurveTo: 'C', closePath: 'Z' };
      g = { u: ch, w: src.advanceWidth * s, segs: src.path.commands.map((c) => [code[c.command], ...c.args.map((a) => a * s)]) };
      f.glyphs.set(ch, g);
    }
    return g;
  }
  const hasGlyph = (f, ch) => f.font.hasGlyphForCodePoint(ch.codePointAt(0));
  /** 文字列を、その字を持つ同梱フォントごとに分ける */
  async function splitByFont(text, key) {
    const out = [], missing = new Set();
    for (const ch of text) {
      let use = null;
      const last = out[out.length - 1];
      // 空白でフォントを切り替えない
      if (/\s/.test(ch) && last && hasGlyph(await loadFont(last.key), ch)) use = last.key;
      for (const k of use ? [] : [key, ...FALLBACK[key]]) if (hasGlyph(await loadFont(k), ch)) { use = k; break; }
      if (!use) { missing.add(ch); continue; }
      if (last && last.key === use) last.text += ch; else out.push({ key: use, text: ch });
    }
    if (missing.size) throw new Error(`使えない文字があります: ${[...missing].join(' ')}`);
    return out;
  }
  /** 同梱フォント 1 種で組んだ leaf。key のフォントは読み込み済みであること */
  function bundledLeaf({ text, key, size, tm, st, order, m, italic }) {
    const f = fonts.get(key);
    const leaf = { id: M.nextLeafId(), kind: 'ntext', text, font: key, size, tm, st, m: m || M.I, order, isNew: true, italic: !!italic };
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

  /* ---------- 書式の読み取り ---------- */
  const fontMapOf = (leaf) => leaf.fm || null;
  const fontName = (leaf) => (leaf.kind === 'text' ? (fontMapOf(leaf) || { name: '' }).name : '');
  const isBoldName = (n) => /bold|black|heavy|demi|[-_]?w[6-9]\b/i.test(n);
  const isItalicName = (n) => /italic|oblique/i.test(n);
  /** 元のフォントにない字を補う書体。利用者が選んだものがあればそれ、なければ名前から推定する */
  const chosen = {};
  function familyOf(leaf) {
    if (leaf.kind === 'ntext') return Object.keys(FAMILY).find((k) => FAMILY[k].n === leaf.font || FAMILY[k].b === leaf.font) || 'gothic';
    const n = fontName(leaf);
    return FAMILY[chosen[n]] ? chosen[n] : guessFamily(n);
  }
  function guessFamily(n) {
    if (/caveat|script|hand/i.test(n)) return 'hand';
    if (/klee|kyokasho|kyoukasho|textbook/i.test(n)) return 'klee';
    if (/mincho|ming|song|times|georgia|garamond|cambria|roman|cmr|(^|[^s])serif/i.test(n) && !/sans/i.test(n)) return 'serif';
    return 'gothic';
  }
  const fontLabel = (leaf) => (leaf.kind === 'text' ? fontName(leaf) || '名前のないフォント' : FAMILY[familyOf(leaf)].label);
  /**
   * 文書のフォントが編集でどう扱われるか。
   *   reuse: 埋め込まれた字形をそのまま使える（この文書に出てくる字に限る） / swap: 打ち直すと代わりの書体になる / fixed: 位置や形を変えられない
   */
  function fontReport(doc) {
    const out = new Map();
    const add = (name, status, n, embedded) => {
      const r = out.get(name) || { name, status, chars: 0, embedded, guess: guessFamily(name) };
      r.chars += n;
      if (status === 'swap') r.status = 'swap';
      out.set(name, r);
    };
    for (const fm of doc.fontMaps.values()) if (fm.map.size || !fm.bytes) add(fm.name || '名前のないフォント', fm.bytes && fm.map.size ? 'reuse' : 'swap', fm.map.size, fm.embedded);
    if (doc.infos.some((i) => i.leaves.some((l) => l.kind === 'text' && l.st.font.fixed))) out.set('*', { name: '縦書き・Type 3 のフォント', status: 'fixed', chars: 0 });
    return [...out.values()].map((r) => ({ ...r, use: r.status === 'fixed' ? null : FAMILY[chosen[r.name]] ? chosen[r.name] : r.guess }));
  }
  /** 元のフォントでは打てず、代わりの書体になる字 */
  function missingChars(leaf, text) {
    const fm = fontMapOf(leaf);
    return [...new Set(text)].filter((u) => u !== ' ' && !(fm && fm.bytes && (fm.map.has(u) || [...fm.map.keys()].some((k) => k.length > 1 && k.includes(u) && text.includes(k)))));
  }
  /** 手元のフォントを書体の選択肢に加える。TrueType だけを受け付ける（保存した PDF で字形が崩れないことを確かめてあるため） */
  async function addUserFont(name, bytes) {
    const tag = String.fromCharCode(...bytes.subarray(0, 4));
    if (tag !== '\0\x01\0\0' && tag !== 'true') throw new Error('使えるのは TrueType（.ttf）のフォントだけです');
    const key = 'user:' + name;
    if (FAMILY[key]) return key;
    const face = new FontFace('PE ' + name.replace(/["\\]/g, ''), bytes.slice().buffer);
    await face.load().catch(() => { throw new Error('フォントとして読み込めませんでした'); });
    document.fonts.add(face);
    FONTS[key] = URL.createObjectURL(new Blob([bytes]));
    FALLBACK[key] = ['regular'];
    FAMILY[key] = { label: name, n: key, b: key, css: `"${face.family.replace(/"/g, '')}", "PE Gothic"`, user: true };
    return key;
  }

  const leafMatrix = (leaf) => M.mul(leaf.tm, M.fullCtm(leaf));
  const leafSize = (leaf) => Math.abs(leaf.kind === 'ntext' ? leaf.size : leaf.st.fs) * M.scaleOf(leafMatrix(leaf));
  function leafStyle(leaf) {
    const n = fontName(leaf);
    const css = leaf.st.fill.css || '#000000';
    return {
      src: leaf.id, f: leaf.kind === 'text' ? 'orig' : familyOf(leaf),
      b: leaf.kind === 'text' ? isBoldName(n) || leaf.st.Tr === 2 : /B$|^bold$/.test(leaf.font) || leaf.st.Tr === 2,
      i: leaf.kind === 'text' ? isItalicName(n) || !!leaf.italic : !!leaf.italic,
      color: css, size: +leafSize(leaf).toFixed(1)
    };
  }

  // u: 下線 / s: 取り消し線 / hl: マーカー / fl: 塗りの上に載せた明るい文字（赤地に白抜きの「Point」など）
  // fk は書式ではなく、その塗りの leaf の番号（重なっていれば下から順に）。組み直すときに元の形を引き継ぐ
  const DECOR = ['u', 's', 'hl', 'fl'];
  const luminance = (css) => { const v = [1, 3, 5].map((k) => parseInt(css.substr(k, 2), 16) / 255); return 0.3 * v[0] + 0.59 * v[1] + 0.11 * v[2]; };
  /** 塗り plate の上に載せた、塗りより明るい文字か */
  const onPlate = (color, plate) => luminance(color) > luminance(plate) + 0.25;
  /** 文字が塗り leaf に載っているか。明るい塗りは、角丸で濃い文字のもの（このツールが作る形）だけを塗りとみなす */
  const rides = (color, leaf) => { const c = leaf.st.fill.css; return onPlate(color, c) || (color === '#18181b' && luminance(c) > 0.5 && leaf.segs.some((s) => s[0] === 'C')); };
  function decorKind(l, b, line, singleLine = true) {
    if (l.kind !== 'path' || l.raster || !b || b[2] <= line.x + 0.5 || b[0] >= line.x1 - 0.5) return null;
    const e = line.size, y = (b[1] + b[3]) / 2 - line.y, h = b[3] - b[1];
    if (M.thinH(b) && h < Math.max(3, 0.3 * e)) return y > -0.42 * e && y < 0.14 * e ? 'u' : y >= 0.14 * e && y < 0.55 * e ? 's' : null;
    const c = l.st.fill.css;
    const sharpFull = singleLine && !l.segs.some((s) => s[0] === 'C') && b[0] <= line.x - 0.35 * e && b[2] >= line.x1 + 0.35 * e;
    if (l.fill && !l.stroke && !sharpFull && c && c !== M.WHITE && h > 0.85 * e && h < 2.4 * e && y > 0 && y < 0.75 * e && M.isContainer(l, b)) {
      const on = line.items.filter((i) => { const m = (i.x + i.x1) / 2; return m > b[0] && m < b[2]; });
      if (on.length && on.every((i) => rides(i.st.color, l))) return 'fl';
    }
    const fullHl = singleLine && b[0] <= line.x - 0.2 * e && b[2] >= line.x1 + 0.2 * e;
    if (l.fill && !l.stroke && !fullHl && c && c !== M.WHITE && luminance(c) > 0.62 && h > 0.6 * e && h < 1.8 * e && y > 0 && y < 0.75 * e && l.segs.length <= 6) return 'hl';
    return null;
  }

  /** 縦向きのページに置いた文字も、いったん水平に直して扱う。編集できない向きなら null */
  function quarterTurn(obj) {
    const t = obj.leaves.filter((l) => l.chars && l.chars.length);
    if (!t.length) return null;
    let q = null;
    for (const l of t) {
      const f = leafMatrix(l);
      if (f[0] * f[3] - f[1] * f[2] <= 0) return null;
      const a = Math.atan2(f[1], f[0]) / (Math.PI / 2), r = Math.round(a);
      if (Math.abs(a - r) > 0.17) return null;
      const k = (r + 4) % 4;
      if (q === null) q = k; else if (q !== k) return null;
    }
    return q;
  }
  const canEdit = (obj) => quarterTurn(obj) !== null;
  const TURN = [[1, 0, 0, 1, 0, 0], [0, 1, -1, 0, 0, 0], [-1, 0, 0, -1, 0, 0], [0, -1, 1, 0, 0, 0]];
  function upright(obj) {
    const q = quarterTurn(obj);
    if (!q) return { obj, back: (o) => o };
    const src = new Map();
    const t = M.transformObj(obj, TURN[4 - q]);
    t.leaves.forEach((l, k) => src.set(l, obj.leaves[k]));
    return { obj: t, back: (o) => ({ ...o, _box: undefined, leaves: o.leaves.map((l) => src.get(l) || M.transformObj({ leaves: [l] }, TURN[q]).leaves[0]) }) };
  }

  /** 行ごとに、文字と書式を読み取る */
  function textLines(obj) {
    const items = obj.leaves.filter((l) => l.chars && l.chars.length).map((leaf) => {
      const f = leafMatrix(leaf);
      const o = M.apply(f, 0, 0), e = M.apply(f, leaf.adv, 0);
      return { leaf, f, x: o[0], x1: e[0], y: o[1], size: leafSize(leaf), st: leafStyle(leaf) };
    }).sort((a, b) => b.y - a.y || a.x - b.x);
    const lines = [];
    for (const it of items) {
      const ln = lines.find((n) => Math.abs(n.y - it.y) < 0.35 * Math.min(n.size, it.size));
      if (ln) { ln.items.push(it); if (it.size > ln.size) { ln.size = it.size; ln.y = it.y; } } else lines.push({ y: it.y, size: it.size, items: [it] });
    }
    for (const ln of lines) {
      ln.items.sort((a, b) => a.x - b.x);
      ln.leaves = ln.items.map((i) => i.leaf);
      ln.x = ln.items[0].x;
      ln.x1 = Math.max(...ln.items.map((i) => i.x1));
      ln.decor = [];
      for (const l of obj.leaves) {
        const b = l.chars ? null : M.leafBox(l);
        const t = b && decorKind(l, b, ln, lines.length === 1);
        if (t) ln.decor.push({ t, l, b });
      }
      // 編集欄に出す文字。離れた英単語の間には仮の空白（join: true）を挟む
      ln.chars = [];
      const flags = (x, color) => { const o = {}; for (const { t, b } of ln.decor) if (x > b[0] - 0.05 && x < b[2] + 0.05) if (t === 'u' || t === 's') o[t] = true; for (const { t, l, b } of ln.decor) if ((t === 'hl' || (t === 'fl' && rides(color, l))) && x > b[0] && x < b[2]) { o[t] = l.st.fill.css; if (t === 'fl') o.fk = (o.fk ? o.fk + ',' : '') + l.id; } return o; };
      ln.items.forEach((it, li) => {
        const next = ln.items[li + 1];
        it.leaf.chars.forEach((c) => {
          const us = [...c.u];
          us.forEach((u, k) => {
            const w = (c.x1 - c.x0) / us.length;
            const x0 = M.apply(it.f, c.x0 + w * k, 0)[0], x1 = M.apply(it.f, c.x0 + w * (k + 1), 0)[0];
            ln.chars.push({ u, li, x0, x1, st: { ...it.st, ...flags((x0 + x1) / 2, it.st.color) } });
          });
        });
        const last = ln.chars[ln.chars.length - 1];
        if (next && next.x - it.x1 > 0.18 * it.size && isLatin(last && last.u) && isLatin((next.leaf.chars[0] || {}).u)) ln.chars.push({ u: ' ', li, join: true, x0: it.x1, x1: next.x, st: { ...it.st, ...flags((it.x1 + next.x) / 2, it.st.color) } });
      });
      // 仮の空白は、両側が同じ塗りのときだけ塗りに含める。塗りの外では、続けて打った字が白地に白くならない色にする
      ln.chars.forEach((c, k) => {
        if (!c.join) return;
        const a = ln.chars[k - 1].st, b = (ln.chars[k + 1] || c).st;
        if (!a.fl || a.fk === b.fk) return;
        c.st.fl = c.st.fk = undefined;
        c.st.color = b.fl ? (luminance(a.color) > luminance(a.fl) ? a.fl : a.color) : b.color;
      });
      ln.text = ln.chars.map((c) => c.u).join('');
    }
    return lines;
  }

  /* ---------- 組み直し ---------- */
  function fillState(st, css) {
    const p = M.plainState(css, 0);
    return { ...st, fill: p.fill, stroke: p.stroke };
  }
  const mainKey = (s) => [s.f, !!s.b, !!s.i, (+s.size).toFixed(1), s.color].join('|');
  const plateKey = (s) => (s.fl ? s.fl + (s.fk || '') : '');
  const runKey = (s) => s.src + '|' + mainKey(s) + '|' + plateKey(s);
  /** 塗りの端が隣の字に重ならないように空ける幅 */
  const plateGap = (a, b) => (a && b && plateKey(a.st) !== plateKey(b.st) ? (a.u === ' ' || b.u === ' ' ? 0.14 : a.st.fl && b.st.fl ? 0.7 : 0.36) * Math.max(a.st.size, b.st.size) : 0);

  /** 元と同じフォントで text を組む。元の PDF のフォントに字が足りなければ null */
  function originalLeaf(like, text) {
    const fm = fontMapOf(like);
    if (!fm || !fm.bytes) return null;
    // 「fi」のような合字は 2〜3 文字で 1 グリフなので、長い並びから順に探す
    const units = [], cs = [...text];
    for (let k = 0; k < cs.length;) {
      let n = 3, g = null;
      if (cs[k] === ' ' && !fm.map.has(' ')) { units.push(-280); k++; continue; }
      for (; n > 0 && !g; n--) g = k + n <= cs.length ? fm.map.get(cs.slice(k, k + n).join('')) : null;
      if (!g) return null;
      units.push(g);
      k += n + 1;
    }
    if (!units.some((g) => g.code)) return null;
    const leaf = { ...like, id: M.nextLeafId(), show: { t: 'a', v: units.map((g) => (typeof g === 'number' ? { t: 'n', v: g } : { t: 's', raw: '<' + g.code + '>' })) }, after: null, trail: 0, isNew: true, annot: undefined };
    layoutText(leaf, units);
    return leaf;
  }
  /** 太字の書体を別に持たないフォントか */
  const thin = (key) => key === 'hand' || key.startsWith('user:');
  /** 1 つの書式で続く文字を cursor（ページ座標の点）から組む。{ leaves, end } */
  async function makeRun(text, st, cursor, like, order) {
    const base = like ? leafStyle(like) : null;
    const f0 = like ? leafMatrix(like) : null;
    const ang = f0 ? Math.atan2(f0[1], f0[0]) : 0;
    const settle = (leaf) => {
      const o = M.apply(leafMatrix(leaf), 0, 0);
      return { ...leaf, m: M.mul(leaf.m, [1, 0, 0, 1, cursor[0] - o[0], cursor[1] - o[1]]), _raw: undefined };
    };
    if (like && like.kind === 'text' && st.f === 'orig' && !!st.b === !!base.b && (!!st.i === !!base.i || !base.i)) {
      let leaf = originalLeaf(like, text);
      if (leaf) {
        leaf.order = order;
        const k = st.size / base.size;
        if (Math.abs(k - 1) > 0.004) leaf.m = M.mul(leaf.m, [k, 0, 0, k, 0, 0]);
        if (st.i && !base.i) { leaf.tm = M.mul([1, 0, SKEW, 1, 0, 0], leaf.tm); leaf.italic = true; }
        if (st.color !== base.color) { leaf.st = fillState(leaf.st, st.color); }
        placeText(leaf);
        leaf = settle(leaf);
        return { leaves: [leaf], end: M.apply(leafMatrix(leaf), leaf.adv, 0) };
      }
    }
    const fam = st.f === 'orig' ? (like ? familyOf(like) : 'gothic') : st.f;
    const parts = await splitByFont(text, st.b ? FAMILY[fam].b : FAMILY[fam].n);
    const leaves = [];
    let at = cursor;
    const [c, s] = [Math.cos(ang), Math.sin(ang)];
    for (const part of parts) {
      let state = fillState(like ? M.textState(like.st, st.size) : M.plainState(st.color, 0), st.color);
      // 太字の書体を持たないフォントは、輪郭を少し太らせて太字にする
      state = { ...state, Tr: st.b && thin(part.key) ? 2 : 0, lw: st.size * 0.035, j: 1 };
      const rot = [c, s, -s, c, at[0], at[1]];
      const leaf = bundledLeaf({ text: part.text, key: part.key, size: st.size, tm: st.i ? M.mul([1, 0, SKEW, 1, 0, 0], rot) : rot, st: state, order, italic: st.i });
      leaves.push(leaf);
      at = M.apply(leafMatrix(leaf), leaf.adv, 0);
    }
    return { leaves, end: at };
  }
  /** 書式の混じった 1 行を組む。likes: leaf id → leaf。{ leaves, end, chars: 文字ごとの位置 } */
  async function makeLine(chars, cursor, likes, order) {
    const runs = [];
    for (const c of chars) {
      const last = runs[runs.length - 1];
      if (last && last.key === runKey(c.st)) last.chars.push(c); else runs.push({ key: runKey(c.st), st: c.st, chars: [c] });
    }
    const leaves = [], pos = [];
    for (const [k, r] of runs.entries()) {
      const like = likes.get(r.st.src), gap = k ? plateGap(runs[k - 1].chars[runs[k - 1].chars.length - 1], r.chars[0]) : 0;
      if (gap) cursor = [cursor[0] + gap, cursor[1]];
      const start = cursor;
      const made = await makeRun(r.chars.map((c) => c.u).join(''), r.st, cursor, like, order === undefined ? (like ? like.order : 1e9 + M.nextLeafId()) : order);
      leaves.push(...made.leaves);
      cursor = made.end;
      const ink = made.leaves.flatMap((l) => { const f = leafMatrix(l); return l.chars.flatMap((c) => { const us = [...c.u], w = (c.x1 - c.x0) / us.length; return us.map((u, k) => ({ u, x0: M.apply(f, c.x0 + w * k, 0)[0], x1: M.apply(f, c.x0 + w * (k + 1), 0)[0] })); }); }).filter((c) => c.u !== ' ');
      let n = 0, x = start[0];
      for (const c of r.chars) {
        const hit = c.u === ' ' ? null : ink[n++];
        const next = ink[n] ? ink[n].x0 : cursor[0];
        const p = hit ? { u: c.u, st: c.st, x0: hit.x0, x1: hit.x1 } : { u: c.u, st: c.st, x0: x, x1: Math.max(x, next) };
        pos.push(p);
        x = p.x1;
      }
    }
    return { leaves, end: cursor, chars: pos };
  }

  function boxPath(b, css, order, r = 0) {
    const k = 0.4477 * r, [x0, y0, x1, y1] = b;
    const segs = r ? [['M', x0 + r, y0], ['L', x1 - r, y0], ['C', x1 - k, y0, x1, y0 + k, x1, y0 + r], ['L', x1, y1 - r], ['C', x1, y1 - k, x1 - k, y1, x1 - r, y1], ['L', x0 + r, y1], ['C', x0 + k, y1, x0, y1 - k, x0, y1 - r], ['L', x0, y0 + r], ['C', x0, y0 + k, x0 + k, y0, x0 + r, y0], ['Z']]
      : [['M', x0, y0], ['L', x1, y0], ['L', x1, y1], ['L', x0, y1], ['Z']];
    return { id: M.nextLeafId(), kind: 'path', st: M.plainState(css, 1), m: M.I, order, segs, fill: true, stroke: false, rule: 'nonzero', isNew: true };
  }
  /** 塗りの形（角丸や縁）と文字までの余白を、組み直した文字に合わせる */
  function plateOf(d, line) {
    const cs = line.chars.filter((c) => c.u !== ' ' && c.st.fl && c.st.fk && c.st.fk.split(',').includes(String(d.l.id)));
    if (!cs.length) return null;
    return { leaf: d.l, b: d.b, size: Math.max(...cs.map((c) => c.st.size)), left: Math.max(0, Math.min(...cs.map((c) => c.x0)) - d.b[0]), right: Math.max(0, d.b[2] - Math.max(...cs.map((c) => c.x1))), low: d.b[1] - line.y, high: d.b[3] - line.y };
  }
  const platesOf = (lines) => new Map(lines.flatMap((ln) => ln.decor.filter((d) => d.t === 'fl').map((d) => plateOf(d, ln))).filter(Boolean).map((p) => [String(p.leaf.id), p]));
  /** 塗りを run の文字に合わせる。隣に字があれば、そこへかぶらない余白にとどめる。tint: 色も合わせるか（重なった塗りは一番上だけ） */
  function fitPlate(p, run, y, tint) {
    const room = (pad, gap) => Math.min(pad, Math.max(0.3 * run.size, gap));
    const k = run.size / p.size, to = [run.x0 - room(p.left * k, run.x0 - run.prev), y + p.low * k, run.x1 + room(p.right * k, run.next - run.x1), y + p.high * k], w = M.bakePath(p.leaf), b = M.leafBox(w);
    // 丸は比で、角丸の四角は角の形を保ったまま伸ばす
    const round = !w.segs.some((s) => s[0] === 'L'), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    const at = (v, lo, hi, c, a, z) => (round ? a + (v - lo) / (hi - lo || 1) * (z - a) : v > c ? z + v - hi : a + v - lo);
    const st = { ...w.st, clips: [] };
    return { ...w, id: M.nextLeafId(), _raw: undefined, shape: undefined, annot: undefined, isNew: true, segs: M.mapSegs(w.segs, (x, yy) => [at(x, b[0], b[2], cx, to[0], to[2]), at(yy, b[1], b[3], cy, to[1], to[3])]), st: !tint || st.fill.css === run.css ? st : fillState(st, run.css) };
  }
  /** 下線・取り消し線・マーカー・塗りを、文字の書式から作る */
  function makeDecor(chars, y, types, order, like = {}) {
    const out = [];
    for (const t of types) {
      let run = null;
      const ink = (c) => c.u !== ' ';
      const flush = (k) => {
        if (!run) return;
        const old = like[t];
        const e = run.size;
        const [x0, x1] = [run.x0, run.x1];
        if (t === 'fl') {
          run.next = (chars.slice(k).find(ink) || { x0: Infinity }).x0;
          const own = old && run.fk ? run.fk.split(',').map((id) => old.get(id)).filter(Boolean) : [];
          if (own.length) out.push(...own.map((p, n) => fitPlate(p, run, y, n === own.length - 1)));
          else out.push(boxPath([x0 - 0.3 * e, y - 0.26 * e, x1 + 0.3 * e, y + 0.98 * e], run.css, order - 5e-4, 0.2 * e));
        } else if (t === 'hl') out.push(boxPath([x0, y - 0.2 * e, x1, y + 0.92 * e], run.css, order - 5e-4));
        else {
          const yy = old ? y + old.dy : t === 'u' ? y - 0.16 * e : y + 0.3 * e;
          const leaf = M.shapeLeaf({ type: 'line', pts: [[x0, yy], [x1, yy]], css: old ? old.css : run.css, lw: old ? old.lw : Math.max(0.5, 0.06 * e) });
          leaf.order = order + 5e-4;
          leaf.st = { ...leaf.st, J: 0 };
          out.push(leaf);
        }
        run = null;
      };
      for (const [k, c] of chars.entries()) {
        const on = c.st[t], css = t === 'hl' || t === 'fl' ? c.st[t] : c.st.color;
        if (!on) { flush(k); continue; }
        const fk = t === 'fl' ? c.st.fk : undefined;
        if (t === 'fl' && !ink(c)) { if (run) run.end = c.x1; continue; }                       // 塗りの幅は、端の空白を数えない
        // 字間が広くても、もとが同じ塗りなら切らない
        if (run && (run.css !== css || (fk && run.fk && fk !== run.fk) || (c.x0 - run.end > 0.6 * run.size && !(fk && fk === run.fk)))) flush(k);
        if (run && fk) run.fk = fk;
        if (run) run.end = c.x1;
        if (!run) run = { x0: c.x0, x1: c.x1, end: c.x1, css, size: c.st.size, fk, prev: t === 'fl' ? (chars.slice(0, k).reverse().find(ink) || { x1: -Infinity }).x1 : 0 }; else { run.x1 = Math.max(run.x1, c.x1); run.size = Math.max(run.size, c.st.size); }
      }
      flush(chars.length);
    }
    return out;
  }

  const sameChar = (a, b) => a.u === b.u && mainKey(a.st) === mainKey(b.st);
  const flagRuns = (chars, t) => chars.map((c) => c.st[t] || '').filter((v, k, a) => !k || v !== a[k - 1]).join();
  /** 単純な実線か。波線・破線や、文字のない所まで伸びた線は、作り直さず伸縮で追従させる */
  function plainDecor(d, line) {
    const { l, b, t } = d;
    if (t === 'hl' || t === 'fl') return true;
    if (b[0] < line.x - 0.6 * line.size || b[2] > line.x1 + 0.6 * line.size) return false;
    return l.segs.length <= 6 && !(l.stroke && l.st.d) && !(l.shape && l.shape.dash && l.shape.dash !== 'solid');
  }

  /** 1行の編集。変わった部分に重なる leaf だけ組み直し、右側は幅の差だけずらす */
  async function editLine(obj, line, next, likes, plates, boxIds) {
    const old = line.chars;
    const redo = new Set();
    for (const t of DECOR) {
      const mine = line.decor.filter((d) => d.t === t);
      const changed = flagRuns(old, t) !== flagRuns(next, t) || next.length !== old.length || next.some((c, k) => (c.st[t] || '') !== (old[k].st[t] || '')) || next.some((c, k) => !sameChar(c, old[k]));
      if (!changed) continue;
      if (mine.length ? mine.every((d) => plainDecor(d, line)) || flagRuns(old, t) !== flagRuns(next, t) : next.some((c) => c.st[t])) redo.add(t);
    }
    const gone = new Set(line.decor.filter((d) => redo.has(d.t)).map((d) => d.l.id));

    let a = 0;
    while (a < old.length && a < next.length && sameChar(old[a], next[a])) a++;
    let z = 0;
    while (z < old.length - a && z < next.length - a && sameChar(old[old.length - 1 - z], next[next.length - 1 - z])) z++;
    let leaves = [], pos;
    const order = Math.min(...line.leaves.map((l) => l.order));   // 塗りやマーカーは、行のどの文字よりも下に敷く
    if (a === old.length && a === next.length) {
      pos = old.map((c, k) => ({ ...c, st: next[k].st }));
      leaves = obj.leaves.filter((l) => !gone.has(l.id));
    } else {
      let i0 = a, i1 = old.length - z;                             // 旧テキストの変更範囲 [i0, i1)
      if (i0 === i1) { if (i0 > 0) i0--; else i1++; }               // 挿入だけなら隣の文字と一緒に組む
      const l0 = old[i0].li;
      let l1 = old[i1 - 1].li;
      if (old.slice(i0, i1).some((c) => c.join && c.li === l1)) l1++;   // 仮の空白に触れたら次の語も組み直す
      const before = old.findIndex((c) => c.li === l0);
      const after = old.length - 1 - [...old].reverse().findIndex((c) => c.li === l1 && !c.join);
      const middle = next.slice(before, next.length - (old.length - 1 - after));
      const from = line.items[l0], to = line.items[l1];
      const drop = new Set(line.leaves.slice(l0, l1 + 1).map((l) => l.id));
      const made = await makeLine(middle, M.apply(from.f, 0, 0), likes, from.leaf.order);
      breakAt(made, from.leaf.br);
      const delta = (middle.length ? made.end[0] : from.x) - to.x1;
      const right = new Set(line.leaves.slice(l1 + 1).map((l) => l.id));
      const shift = (l) => ({ ...l, m: M.mul(l.m, [1, 0, 0, 1, delta, 0]), shape: undefined });
      for (const l of obj.leaves) {
        if (gone.has(l.id)) continue;
        if (drop.has(l.id)) { if (l === from.leaf) leaves.push(...made.leaves); continue; }
        if (right.has(l.id)) { leaves.push(shift(l)); continue; }
        const b = !l.chars && M.leafBox(l);
        if (boxIds && boxIds.has(l.id)) { leaves.push(l); continue; }
        const inLine = b && b[1] < line.y + line.size && b[3] > line.y - 0.45 * line.size && b[3] - b[1] < line.size * 2;
        if (!inLine) { leaves.push(l); continue; }
        const touches = b[0] < to.x1 - 0.1 && b[2] > from.x + 0.1;
        if (b[0] >= to.x1 - 0.6 * line.size && !touches) leaves.push(shift(l));
        else if (touches && b[2] >= to.x1 - 0.6 * line.size) {
          if (!middle.length && b[0] >= from.x - 0.6 * line.size && l1 === l0) continue;   // 文字ごと消えた下線・バッジ
          if (l.raster) { leaves.push(l); continue; }
          leaves.push(...M.stretchLine(M.makeObj([l]), 'h', b[0], Math.max(b[0] + 1, b[2] + delta)).leaves);
        } else leaves.push(l);
      }
      pos = old.slice(0, before).map((c, k) => ({ ...c, st: next[k].st })).concat(made.chars,
        old.slice(after + 1).map((c, k, arr) => ({ ...c, x0: c.x0 + delta, x1: c.x1 + delta, st: next[next.length - arr.length + k].st })));
    }
    if (redo.size) {
      const like = {};
      for (const d of line.decor) if (redo.has(d.t) && (d.t === 'u' || d.t === 's')) like[d.t] = { dy: (d.b[1] + d.b[3]) / 2 - line.y, css: M.mainColor(d.l), lw: Math.max(0.3, d.b[3] - d.b[1]) };
      like.fl = plates;
      leaves = leaves.concat(makeDecor(pos, line.y, [...redo], order, like));
    }
    return { ...obj, leaves: sortLeaves(leaves), _box: undefined };
  }
  const sortLeaves = (ls) => ls.map((l, k) => [l, k]).sort((a, b) => a[0].order - b[0].order || a[1] - b[1]).map((x) => x[0]);

  function leadOf(lines) {
    const gaps = lines.slice(1).map((l, k) => lines[k].y - l.y).filter((g) => g > 0).sort((a, b) => a - b);
    return gaps.length ? Math.max(gaps[gaps.length >> 1], lines[0].size * 0.9) : lines[0].size * 1.5;
  }
  const sameLine = (ln, chars) => ln.chars.length === chars.length && ln.chars.every((c, k) => sameChar(c, chars[k]) && DECOR.every((t) => (c.st[t] || '') === (chars[k].st[t] || '')));
  const textBox = (obj) => obj.leaves.filter((l) => l.chars).reduce((u, l) => M.unionBox(u, M.leafBox(l)), null);

  /** 組み直しでなくなった leaf の id を、代わりの文字に持たせる（from）。修正ログが元の部品をたどるのに使う */
  function inherit(source, out) {
    if (out === source) return out;
    const had = new Set(source.leaves.map((l) => l.id)), kept = new Set(out.leaves.map((l) => l.id));
    const gone = source.leaves.filter((l) => !kept.has(l.id)).flatMap((l) => [l.id, ...(l.from || [])]);
    const heir = gone.length && (out.leaves.find((l) => l.chars && !had.has(l.id)) || out.leaves.find((l) => l.chars));
    return heir ? { ...out, leaves: out.leaves.map((l) => (l === heir ? { ...l, from: [...new Set([...(l.from || []), ...gone])] } : { ...l, from: had.has(l.id) ? l.from : undefined })) } : out;
  }
  /** 編集後の行（文字と書式の配列）を部品に反映する。変わっていない行はそのまま残す */
  async function applyLines(source, next, opts) { return inherit(source, await setLines(source, next, opts)); }
  async function setLines(source, next, { wrap = 0 } = {}) {
    const { obj: start, back } = upright(source);
    const lines = textLines(start);
    next = next.slice();
    while (next.length > lines.length && !next[next.length - 1].length) next.pop();
    const likes = new Map(start.leaves.filter((l) => l.chars).map((l) => [l.id, l]));
    if (lines.length === next.length && lines.every((l, k) => sameLine(l, next[k]))) return source;
    let p = 0;
    while (p < lines.length && p < next.length && sameLine(lines[p], next[p])) p++;
    let s = 0;
    while (s < lines.length - p && s < next.length - p && sameLine(lines[lines.length - 1 - s], next[next.length - 1 - s])) s++;
    const mOld = lines.length - p - s, mNew = next.length - p - s, lead = leadOf(lines);
    const tb = textBox(start);
    const shapes = platesOf(lines);
    const own = new Set(lines.flatMap((l) => l.decor.filter((d) => d.t === 'fl').map((d) => d.l.id)));   // 行の中の塗りは、行と一緒に動かす
    const boxes = start.leaves.filter((l) => { const b = M.leafBox(l); return l.kind === 'path' && !l.raster && !own.has(l.id) && !!b && M.isContainer(l, b) && M.contains(b, tb, 1.5); });
    const boxIds = new Set(boxes.map((x) => x.id));
    // 白抜き文字の下地。白い文字がなくなったら一緒に外す
    const isWhite = (l) => leafStyle(l).color === M.WHITE, words = start.leaves.filter((l) => l.chars && l.chars.length);
    const over = (p, ls) => { const b = M.leafBox(p); return ls.filter((l) => { const t = M.leafBox(l); return t && t[0] < b[2] && t[2] > b[0] && t[1] < b[3] && t[3] > b[1]; }); };
    const plates = new Set(start.leaves.filter((l) => l.kind === 'path' && l.fill && !l.stroke && over(l, words).some(isWhite)).map((l) => l.id));
    const mixed = words.some((l) => !isWhite(l));
    let obj = start;
    for (let k = 0; k < Math.min(mOld, mNew); k++) obj = await editLine(obj, lines[p + k], next[p + k], likes, shapes, boxIds);
    // 行が減ったら、その行の文字と下線を外す
    if (mOld > mNew) {
      const dead = new Set(lines.slice(p + mNew, p + mOld).flatMap((l) => l.leaves.concat(l.decor.map((d) => d.l))).map((l) => l.id));
      obj = { ...obj, leaves: obj.leaves.filter((l) => !dead.has(l.id)), _box: undefined };
    }
    // 下の行を、増減した行数だけずらす
    const dy = (mOld - mNew) * lead;
    if (dy && s) {
      const cut = (lines[p + mOld].y + (p + mOld ? lines[p + mOld - 1].y : lines[p + mOld].y + lead)) / 2 + 0.3 * lines[p + mOld].size;
      obj = { ...obj, _box: undefined, leaves: obj.leaves.map((l) => {
        const b = M.leafBox(l);
        return b && !boxes.some((x) => x.id === l.id) && (b[1] + b[3]) / 2 < cut && likesOrOld(l, start) ? { ...l, shape: undefined, m: M.mul(l.m, [1, 0, 0, 1, 0, dy]) } : l;
      }) };
    }
    if (mNew > mOld) {
      const ref = lines[Math.max(0, p + mOld - 1)], top = p + mOld ? ref.y : lines[0].y + lead;
      const fresh = [];
      for (let k = mOld; k < mNew; k++) {
        const chars = next[p + k];
        if (!chars.length) continue;
        const y = top - lead * (k - mOld + 1);
        const made = await makeLine(chars, [ref.x, y], likes, ref.leaves[0].order);
        breakAt(made, true);
        fresh.push(...made.leaves, ...makeDecor(made.chars, y, DECOR, ref.leaves[0].order, { fl: shapes }));
      }
      obj = { ...obj, leaves: sortLeaves(obj.leaves.concat(fresh)), _box: undefined };
    }
    if (wrap) {
      const now = textBox(obj);
      if (now && now[2] - now[0] > wrap + 0.6 * lines[0].size && canReflow(obj)) obj = await reflowUpright(obj, wrap);
    }
    if (plates.size) {
      const now = obj.leaves.filter((l) => l.chars && l.chars.length);
      const bare = (l) => { const on = over(l, now); return !on.some(isWhite) && (mixed || on.some((t) => leafStyle(t).color === M.mainColor(l))); };
      obj = { ...obj, _box: undefined, leaves: obj.leaves.filter((l) => !plates.has(l.id) || !bare(l)) };
    }
    // 文字全体を囲む枠は、文字の増減に合わせて右と下を動かす
    const after = textBox(obj);
    if (after) {
      const dR = after[2] - tb[2], dB = after[1] - tb[1];
      obj = { ...obj, _box: undefined, leaves: obj.leaves.map((l) => {
        const was = boxes.find((x) => x.id === l.id);
        if (!was) return l;
        const wb = M.leafBox(was), cb = M.leafBox(l);
        const tall = wb[3] - wb[1] >= lines[0].size * 2;
        const rightGrow = tall ? dR : (Math.abs(cb[2] - wb[2]) < 0.05 ? dR : Math.max(0, after[2] - cb[2] + (wb[2] - tb[2])));
        return growBox(l, rightGrow, dB);
      }) };
    }
    return back(obj);
  }
  const likesOrOld = (l, start) => start.leaves.some((x) => x.id === l.id);
  function growBox(l, dR, dB) {
    if (Math.abs(dR) < 0.05 && Math.abs(dB) < 0.05) return l;
    const b = M.leafBox(l), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, k = M.bakePath(l);
    return { ...k, segs: M.mapSegs(k.segs, (x, y) => [x > cx ? x + dR : x, y < cy ? y + dB : y]), st: { ...k.st, clips: [] } };
  }

  /* ---------- 折り返し ---------- */
  const NO_START = /[、。，．・：；？！!?,.:;）」』】〕〉》〙〗\])}ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ々％%°]/;
  const NO_END = /[（「『【〔〈《〘〖\[({]/;
  async function charWidth(c, likes) {
    const like = likes.get(c.st.src);
    if (like && like.kind === 'text' && c.st.f === 'orig') {
      const fm = fontMapOf(like), g = fm && fm.map.get(c.u);
      if (g) return g.w * c.st.size;
    }
    const fam = c.st.f === 'orig' ? (like ? familyOf(like) : 'gothic') : c.st.f, key = c.st.b ? FAMILY[fam].b : FAMILY[fam].n;
    for (const k of [key, ...FALLBACK[key]]) { const f = await loadFont(k); if (hasGlyph(f, c.u)) return fontGlyph(f, c.u).w * c.st.size; }
    return c.st.size;
  }
  async function wrapChars(chars, width, likes) {
    // 分けられない単位（英単語、行頭・行末の禁則）を先に作る
    const units = [];
    chars.forEach((c, k) => {
      const prev = k ? chars[k - 1].u : '';
      const glue = k && (NO_START.test(c.u) || NO_END.test(prev) || (isLatin(c.u) && isLatin(prev) && prev !== '-'));
      if (glue) units[units.length - 1].push(c); else units.push([c]);
    });
    const rows = [[]];
    let x = 0, last = null;
    for (const u of units) {
      const ws = [];
      for (const c of u) ws.push(await charWidth(c, likes));
      ws[0] += x ? plateGap(last, u[0]) : 0;
      last = u[u.length - 1];
      const w = ws.reduce((a, b) => a + b, 0);
      const blank = u.every((c) => c.u === ' ');
      if (x + w > width && x > 0 && !blank) { rows.push([]); x = 0; }
      if (blank && !rows[rows.length - 1].length && rows.length > 1) continue;
      if (w > width) {                                              // 1 語だけで幅を超えるときは途中で折る
        u.forEach((c, k) => { if (x + ws[k] > width && x > 0) { rows.push([]); x = 0; } rows[rows.length - 1].push(c); x += ws[k]; });
        continue;
      }
      rows[rows.length - 1].push(...u);
      x += w;
    }
    return rows;
  }
  /** 行の途中にバッジや枠が入らない、普通の文章だけの部品か */
  function canReflow(obj) {
    if (quarterTurn(obj) === null) return false;
    const o = upright(obj).obj, lines = textLines(o), tb = textBox(o);
    const known = new Set(lines.flatMap((l) => l.decor.filter((d) => plainDecor(d, l)).map((d) => d.l.id)));
    return o.leaves.every((l) => l.chars || known.has(l.id) || (l.kind === 'path' && M.isContainer(l, M.leafBox(l)) && M.contains(M.leafBox(l), tb, 1.5)));
  }
  /** 行の先頭の leaf に、改行（true）か折り返し（false）かを記録する。PDF から読んだ行には記録がない */
  const breakAt = (made, hard) => made.leaves.forEach((l, k) => { l.br = k ? undefined : hard; });
  const ITEM = /^[\u2460-\u24ff\u2776-\u277f・•■□☐☑◆◇●○※]|^\d+[.)．]/;
  function paragraphs(lines) {
    const right = Math.max(...lines.map((l) => l.x1));
    const out = [];
    lines.forEach((l, k) => {
      const prev = lines[k - 1];
      const br = l.leaves[0].br;
      const cont = prev && br !== undefined ? !br : prev && prev.x1 > right - 2.6 * prev.size && lines.length > 1 && !ITEM.test(l.text) && Math.abs(l.size - prev.size) < 0.15 * l.size;
      let cs = l.chars.map((c) => ({ u: c.u, st: c.st }));
      if (cont) {
        const last = out[out.length - 1], e = last[last.length - 1];
        // 行をまたいで続く塗りは、つなぎ直したときに 1 つの塗りにする
        const st = cs[0] && cs[0].st;
        if (e && st && st.fl && st.fl === e.st.fl && st.fk !== e.st.fk) cs = cs.map((c) => (c.st.fk === st.fk && c.st.fl ? { u: c.u, st: { ...c.st, fk: e.st.fk } } : c));
        if (e && isLatin(e.u) && cs[0] && isLatin(cs[0].u) && e.u !== '-') last.push({ u: ' ', st: e.st });
        last.push(...cs);
      } else out.push(cs);
    });
    return out;
  }
  async function reflowUpright(obj, width) {
    const lines = textLines(obj), lead = leadOf(lines), order = lines[0].leaves[0].order, like = { fl: platesOf(lines) };
    const likes = new Map(obj.leaves.filter((l) => l.chars).map((l) => [l.id, l]));
    const drop = new Set(lines.flatMap((l) => l.leaves.concat(l.decor.map((d) => d.l))).map((l) => l.id));
    const x = Math.min(...lines.map((l) => l.x));
    const fresh = [];
    let y = lines[0].y;
    for (const para of paragraphs(lines)) {
      const rows = await wrapChars(para, width, likes);
      for (const row of rows) {
        if (row.length) {
          const made = await makeLine(row, [x, y], likes, order);
          breakAt(made, row === rows[0]);
          fresh.push(...made.leaves, ...makeDecor(made.chars, y, DECOR, order, like));
        }
        y -= lead;
      }
    }
    return { ...obj, _box: undefined, leaves: sortLeaves(obj.leaves.filter((l) => !drop.has(l.id)).concat(fresh)) };
  }
  /** 折り返し幅を変えて組み直す。囲み枠も合わせて伸び縮みする */
  async function reflow(source, width) { return inherit(source, await setWidth(source, width)); }
  async function setWidth(source, width) {
    const { obj, back } = upright(source);
    const was = textBox(obj);
    const boxes = new Set(obj.leaves.filter((l) => l.kind === 'path' && !l.raster && M.isContainer(l, M.leafBox(l)) && M.contains(M.leafBox(l), was, 1.5)).map((l) => l.id));
    const out = await reflowUpright(obj, Math.max(width, textLines(obj)[0].size * 1.5));
    const now = textBox(out);
    return back({ ...out, _box: undefined, leaves: out.leaves.map((l) => (boxes.has(l.id) ? growBox(l, now[2] - was[2], now[1] - was[1]) : l)) });
  }

  /* ---------- テキストボックスの囲み・塗り ---------- */
  function boxLeaves(up) {
    const tb = textBox(up);
    if (!tb) return [];
    const lines = textLines(up);
    const own = new Set(lines.flatMap((l) => l.decor.map((d) => d.l.id)));
    return up.leaves.filter((l) => {
      if (l.kind !== 'path' || l.raster || own.has(l.id)) return false;
      const b = M.leafBox(l);
      return !!b && M.isContainer(l, b) && M.contains(b, tb, 1.5);
    });
  }
  function signedArea(poly) {
    let s = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      s += p[0] * q[1] - q[0] * p[1];
    }
    return s / 2;
  }
  function hollowRectInfo(l) {
    if (!l || l.kind !== 'path' || !l.fill || l.stroke) return null;
    const subs = [];
    for (const s of l.segs) {
      if (s[0] === 'M') subs.push([s]);
      else if (subs.length) subs[subs.length - 1].push(s);
    }
    if (subs.length !== 2) return null;
    const ctm = M.fullCtm(l);
    const polys = subs.map((sub) => M.flatten(sub, ctm).flat());
    const bs = polys.map((p) => M.bboxOfPoints(p)).filter(Boolean);
    if (bs.length !== 2) return null;
    if (l.rule !== 'evenodd' && signedArea(polys[0]) * signedArea(polys[1]) >= 0) return null;
    const [a, b] = M.area(bs[0]) >= M.area(bs[1]) ? [bs[0], bs[1]] : [bs[1], bs[0]];
    if (!M.contains(a, b, 0.1)) return null;
    const ds = [b[0] - a[0], a[2] - b[2], b[1] - a[1], a[3] - b[3]];
    const avg = ds.reduce((x, y) => x + y, 0) / 4;
    if (ds.some((d) => d <= 0.05 || d > 6) || avg > Math.min(a[2] - a[0], a[3] - a[1]) * 0.35) return null;
    return { stroke: l.st.fill.css, lw: +avg.toFixed(2) };
  }
  function dashOfLeaf(l) {
    if (!l || !l.stroke) return 'none';
    const raw = l.shape ? (l.shape.dash || 'solid') : l.st.d ? (l.st.d.arr[0] < l.st.lw * 1.2 ? 'dotted' : 'dashed') : 'solid';
    return raw === 'solid' || raw === 'dotted' || raw === 'dashed' ? raw : 'dashed';
  }
  function readBox(source, fallbackColor = '#d32f2f') {
    const { obj: up } = upright(source);
    const boxes = boxLeaves(up);
    const hollow = boxes.map((l) => ({ l, info: hollowRectInfo(l) })).find((x) => x.info);
    const strokeLeaf = boxes.find((l) => l.stroke);
    const fillLeaf = boxes.find((l) => l.fill && !hollowRectInfo(l));
    const safeFallback = fallbackColor && fallbackColor !== M.WHITE ? fallbackColor : '#d32f2f';
    return {
      border: strokeLeaf ? dashOfLeaf(strokeLeaf) : hollow ? 'solid' : 'none',
      stroke: strokeLeaf ? strokeLeaf.st.stroke.css : hollow ? hollow.info.stroke : safeFallback,
      lw: strokeLeaf ? +(strokeLeaf.st.lw * M.scaleOf(strokeLeaf.st.ctm)).toFixed(2) : hollow ? hollow.info.lw : 0,
      fill: fillLeaf ? fillLeaf.st.fill.css : '',
      fillAlpha: fillLeaf ? +(fillLeaf.st.fa ?? 1).toFixed(2) : 1
    };
  }
  function makeBoxLeaf(tb, e, low, box, oldBounds) {
    if (!box || (box.border === 'none' && !box.fill)) return null;
    const snug = [tb[0] - 0.45 * e, tb[1] - 0.3 * e, tb[2] + 0.45 * e, tb[3] + 0.3 * e];
    let r = snug;
    if (oldBounds && M.contains(oldBounds, tb, 0)) {
      const sw = Math.max(1, snug[2] - snug[0]), sh = Math.max(1, snug[3] - snug[1]);
      if (oldBounds[2] - oldBounds[0] <= sw * 4 && oldBounds[3] - oldBounds[1] <= sh * 4) {
        r = [Math.min(oldBounds[0], snug[0]), Math.min(oldBounds[1], snug[1]), Math.max(oldBounds[2], snug[2]), Math.max(oldBounds[3], snug[3])];
      }
    }
    const lw = box.lw > 0 ? box.lw : Math.max(0.7, +(e * 0.08).toFixed(2));
    const dash = box.border === 'dotted' || box.border === 'dashed' ? box.border : undefined;
    const alpha = box.fill && box.fillAlpha < 1 ? { ca: box.fillAlpha, CA: 1 } : undefined;
    const leaf = M.shapeLeaf({
      type: 'rect', pts: [[r[0], r[1]], [r[2], r[3]]],
      css: box.border !== 'none' ? (box.stroke || '#d32f2f') : null,
      lw, dash, fill: box.fill || undefined, alpha
    });
    return { ...leaf, order: low };
  }
  function applyBox(source, box) {
    const { obj: up, back } = upright(source);
    const tb = textBox(up);
    if (!tb) return source;
    const oldBoxes = boxLeaves(up);
    const oldBounds = oldBoxes.reduce((u, l) => M.unionBox(u, M.leafBox(l)), null);
    const kept = up.leaves.filter((l) => !oldBoxes.includes(l));
    const e = Math.max(...kept.filter((l) => l.chars).map((l) => l.em || leafSize(l))) || 10;
    const low = Math.min(...kept.map((l) => l.order)) - 0.01;
    const nextBox = makeBoxLeaf(tb, e, low, box, oldBounds);
    const leaves = sortLeaves(nextBox ? [nextBox, ...kept] : kept);
    return inherit(source, back({ ...up, _box: undefined, leaves }));
  }

  /** 新しい文字。原点を左上とする座標で組んだ部品を返す。frame: none | box | dotted | fill */
  async function compose(rows, { frame = 'none', color = '#d32f2f', box = null } = {}) {
    const leaves = [], none = new Map();
    let y = 0;
    for (const row of rows) {
      const size = row.length ? Math.max(...row.map((c) => c.st.size)) : (rows.find((r) => r.length) || [{ st: { size: 10 } }])[0].st.size;
      y -= leaves.length || y ? size * 1.45 : size * 0.86;
      if (!row.length) continue;
      const chars = frame === 'fill' && !box ? row.map((c) => ({ ...c, st: { ...c.st, color: M.WHITE } })) : row;
      const order = 1e9 + M.nextLeafId();
      const made = await makeLine(chars, [0, y], none, order);
      breakAt(made, true);
      leaves.push(...made.leaves, ...makeDecor(made.chars, y, DECOR, order));
    }
    if (!leaves.length) return null;
    if (box) {
      const b = textBox({ leaves });
      const e = Math.max(...leaves.filter((l) => l.chars).map((l) => l.em || 10));
      const low = Math.min(...leaves.map((l) => l.order)) - 0.01;
      const nextBox = makeBoxLeaf(b, e, low, box);
      if (nextBox) leaves.unshift(nextBox);
    } else if (frame !== 'none') {
      const b = textBox({ leaves }), e = leaves.find((l) => l.chars).em, low = Math.min(...leaves.map((l) => l.order)) - 0.01;
      const r = [b[0] - 0.4 * e, b[1] - 0.2 * e, b[2] + 0.4 * e, b[3] + 0.2 * e];
      if (frame === 'fill') leaves.unshift(boxPath(r, color, low, Math.min(3, 0.25 * e)));
      else {
        const l = M.shapeLeaf({ type: 'rect', pts: [[r[0], r[1]], [r[2], r[3]]], css: color, lw: Math.max(0.7, e * 0.08), dash: frame === 'dotted' ? 'dotted' : undefined });
        leaves.unshift({ ...l, order: low });
      }
    }
    return M.makeObj(sortLeaves(leaves));
  }

  /* ---------- 編集欄で元のフォントを見せる ---------- */
  const faces = new Map();
  let faceSeq = 0;
  /** PDF から取り出した輪郭でフォントを作り、CSS のフォント名を返す。作れなければ null */
  async function originalFace(leaf) {
    const fm = fontMapOf(leaf);
    if (!fm || !fm.map.size) return null;
    const had = faces.get(fm);
    if (had && had.n === fm.map.size) return had.name;
    try {
      await loadScript(OPENTYPE_URL, OPENTYPE_SRI);
      const ot = global.opentype;
      const glyphs = [new ot.Glyph({ name: '.notdef', unicode: 0, advanceWidth: 1000, path: new ot.Path() })];
      for (const [u, g] of fm.map) {
        if ([...u].length !== 1) continue;
        const p = new ot.Path();
        for (const s of g.segs) {
          const v = s.slice(1).map((x) => x * 1000);
          if (s[0] === 'M') p.moveTo(...v); else if (s[0] === 'L') p.lineTo(...v); else if (s[0] === 'Q') p.quadraticCurveTo(...v); else if (s[0] === 'C') p.curveTo(...v); else p.close();
        }
        glyphs.push(new ot.Glyph({ name: 'u' + u.codePointAt(0).toString(16), unicode: u.codePointAt(0), advanceWidth: Math.round(g.w * 1000), path: p }));
      }
      const name = 'PEO' + (++faceSeq);
      const font = new ot.Font({ familyName: name, styleName: 'Regular', unitsPerEm: 1000, ascender: 880, descender: -120, glyphs });
      const face = new FontFace(name, font.toArrayBuffer(), { weight: '100 900' });
      await face.load();
      document.fonts.add(face);
      if (had) document.fonts.delete(had.face);
      faces.set(fm, { name, n: fm.map.size, face });
      return name;
    } catch (e) {
      console.warn('編集欄のフォントを再現できませんでした', e.message);
      return null;
    }
  }

  global.PdfText = {
    host, FAMILY, chosen, loadScript, loadFont, layoutText, placeText, leafStyle, familyOf, fontLabel, fontReport, missingChars, addUserFont, thin, leafMatrix,
    luminance, canEdit, canReflow, upright, textLines, textBox, applyLines, reflow, compose, readBox, applyBox, boxPath, bundledLeaf, splitByFont, originalFace
  };
})(window);
