/* PDF 注釈エディター 解析・書き出しモデル v3.4.0 */
/*
 * ページの content stream を「単独で再現できる描画部品（leaf）」の列へ分解し、
 * 重なりの規則だけでオブジェクトにまとめ、編集後に同じ形で書き戻す。DOM と pdf.js には依存しない。
 * 座標はすべて PDF のページ座標（y 上向き、pt）。行列は [a b c d e f]、mul(a, b) は「a の次に b」。
 */
(function (global) {
  'use strict';

  const I = [1, 0, 0, 1, 0, 0];
  const WHITE = '#ffffff';

  const mul = (a, b) => [
    a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]
  ];
  const inv = (m) => {
    const d = m[0] * m[3] - m[1] * m[2];
    if (!d) return I;
    return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
  };
  const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  const isIdentity = (m) => m.every((v, i) => Math.abs(v - I[i]) < 1e-9);
  const num = (v) => (Number.isInteger(v) ? '' + v : Number.isFinite(v) ? '' + (Math.round(v * 1e5) / 1e5 || 0) : '0');
  // 行列は桁を落とすと背景画像の拡大位置が 1 画素ずれるため、精度を高く保つ。1e-6 未満は指数表記になるので 0 とみなす
  const mat = (m) => m.map((v) => (Number.isInteger(v) ? v : Math.abs(v) < 1e-6 ? 0 : Math.round(v * 1e9) / 1e9)).join(' ');

  /* ---------- bbox: [x0, y0, x1, y1] ---------- */
  const bboxOfPoints = (pts) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return x0 === Infinity ? null : [x0, y0, x1, y1];
  };
  const transformBox = (b, m) => bboxOfPoints([apply(m, b[0], b[1]), apply(m, b[2], b[1]), apply(m, b[2], b[3]), apply(m, b[0], b[3])]);
  const unionBox = (a, b) => !a ? b : !b ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
  const intersectBox = (a, b) => {
    const r = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
    return r[2] < r[0] || r[3] < r[1] ? null : r;
  };
  const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const contains = (o, i, t = 0) => i[0] >= o[0] - t && i[1] >= o[1] - t && i[2] <= o[2] + t && i[3] <= o[3] + t;

  /* ---------- content stream tokenizer（binary string） ---------- */
  const WS = /[\x00\t\n\f\r ]/;
  const DELIM = /[()<>\[\]{}\/%\x00\t\n\f\r ]/;

  function parseContent(s) {
    const ops = [];
    const n = s.length;
    let i = 0;
    let args = [];

    function skip() {
      while (i < n) {
        if (WS.test(s[i])) i++;
        else if (s[i] === '%') { while (i < n && s[i] !== '\n' && s[i] !== '\r') i++; }
        else break;
      }
    }
    function readString() {
      const start = i;
      let depth = 0;
      while (i < n) {
        const c = s[i++];
        if (c === '\\') i++;
        else if (c === '(') depth++;
        else if (c === ')' && --depth === 0) break;
      }
      return { t: 's', raw: s.slice(start, i) };
    }
    function readToken() {
      skip();
      if (i >= n) return null;
      const c = s[i];
      if (c === '(') return readString();
      if (c === '<') {
        if (s[i + 1] === '<') {
          const start = i;
          i += 2;
          for (;;) {
            skip();
            if (i >= n) break;
            if (s[i] === '>' && s[i + 1] === '>') { i += 2; break; }
            if (!readToken()) break;
          }
          return { t: 'd', raw: s.slice(start, i) };
        }
        const e = s.indexOf('>', i);
        const raw = s.slice(i, e < 0 ? n : e + 1);
        i += raw.length;
        return { t: 's', raw };
      }
      if (c === '[') {
        i++;
        const v = [];
        for (;;) {
          skip();
          if (i >= n) break;
          if (s[i] === ']') { i++; break; }
          const t = readToken();
          if (!t) break;
          v.push(t);
        }
        return { t: 'a', v };
      }
      if (c === '/') {
        const start = i++;
        while (i < n && !DELIM.test(s[i])) i++;
        return { t: 'N', v: s.slice(start + 1, i) };
      }
      if (c === ')' || c === '>' || c === ']' || c === '{' || c === '}') { i++; return { t: 'x', v: c }; }
      const start = i;
      while (i < n && !DELIM.test(s[i])) i++;
      const w = s.slice(start, i);
      if (/^[+-]?(?:\d+\.?\d*|\.\d+)/.test(w) || /^[+-]+[\d.]/.test(w)) return { t: 'n', v: parseFloat(w.replace(/^[+-]*-/, '-')) || 0 };
      if (w === 'true' || w === 'false' || w === 'null') return { t: 'k', v: w };
      return { t: 'op', v: w };
    }

    for (;;) {
      const t = readToken();
      if (!t) break;
      if (t.t === 'x') continue;
      if (t.t !== 'op') { args.push(t); continue; }
      if (t.v === 'BI') {
        const start = i;
        const id = s.slice(i).search(/[\s]ID[\s]/);
        if (id < 0) throw new Error('inline image');
        let e = i + id + 4;
        for (;;) {
          e = s.indexOf('EI', e);
          if (e < 0) throw new Error('inline image');
          if (WS.test(s[e - 1]) && (e + 2 >= n || WS.test(s[e + 2]))) break;
          e += 2;
        }
        ops.push({ op: 'BI', a: [], raw: s.slice(start, e) });
        i = e + 2;
        args = [];
        continue;
      }
      ops.push({ op: t.v, a: args });
      args = [];
    }
    return ops;
  }

  const serTok = (t) => {
    switch (t.t) {
      case 'n': return num(t.v);
      case 'N': return '/' + t.v;
      case 'a': return '[' + t.v.map(serTok).join(' ') + ']';
      case 'k': return t.v;
      default: return t.raw;
    }
  };

  /** PDF 文字列トークンをバイト列（数値配列）へ */
  function stringBytes(raw) {
    const out = [];
    if (raw[0] === '<') {
      let h = raw.slice(1, -1).replace(/[^0-9a-fA-F]/g, '');
      if (h.length % 2) h += '0';
      for (let k = 0; k < h.length; k += 2) out.push(parseInt(h.substr(k, 2), 16));
      return out;
    }
    const map = { n: 10, r: 13, t: 9, b: 8, f: 12 };
    for (let k = 1; k < raw.length - 1; k++) {
      const c = raw[k];
      if (c !== '\\') { out.push(raw.charCodeAt(k) & 255); continue; }
      const d = raw[++k];
      if (/[0-7]/.test(d)) {
        let o = d;
        while (o.length < 3 && /[0-7]/.test(raw[k + 1])) o += raw[++k];
        out.push(parseInt(o, 8) & 255);
      } else if (d === '\r') { if (raw[k + 1] === '\n') k++; }
      else if (d !== '\n') out.push(map[d] !== undefined ? map[d] : d.charCodeAt(0) & 255);
    }
    return out;
  }

  /* ---------- 色 ---------- */
  const hex2 = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
  const rgbCss = (r, g, b) => '#' + hex2(r) + hex2(g) + hex2(b);
  const cmykCss = (c, m, y, k) => rgbCss((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k));
  const compCss = (v) => v.length === 1 ? rgbCss(v[0], v[0], v[0]) : v.length === 3 ? rgbCss(...v) : v.length === 4 ? cmykCss(...v) : null;
  const cssRgb = (css) => [1, 3, 5].map((k) => parseInt(css.substr(k, 2), 16) / 255);

  /* ---------- pdf-lib helpers ---------- */
  const L = () => global.PDFLib;
  const nm = (s) => L().PDFName.of(s);
  function deref(ctx, v) { return v instanceof L().PDFRef ? ctx.lookup(v) : v; }
  function dictGet(ctx, dict, key) { return dict && dict.get ? deref(ctx, dict.get(nm(key))) : undefined; }
  function numbers(ctx, arr) {
    if (!(arr instanceof L().PDFArray)) return null;
    return arr.asArray().map((v) => { const d = deref(ctx, v); return d instanceof L().PDFNumber ? d.asNumber() : 0; });
  }
  function nameOf(v) { return v instanceof L().PDFName ? v.decodeText() : ''; }
  function numOf(v, d) { return v instanceof L().PDFNumber ? v.asNumber() : d; }
  function streamText(stream) {
    const bytes = stream instanceof L().PDFRawStream ? L().decodePDFRawStream(stream).decode() : stream.getUnencodedContents();
    let s = '';
    for (let k = 0; k < bytes.length; k += 32768) s += String.fromCharCode.apply(null, bytes.subarray(k, k + 32768));
    return s;
  }
  function latin1Bytes(s) {
    const out = new Uint8Array(s.length);
    for (let k = 0; k < s.length; k++) out[k] = s.charCodeAt(k) & 255;
    return out;
  }
  /** Resources 辞書から値（参照または直接オブジェクト）を取る。参照番号は同じ PDF を読み直しても変わらない */
  function resRaw(ctx, res, cat, name) {
    const d = dictGet(ctx, res, cat);
    return d && d.get ? d.get(nm(name)) : undefined;
  }

  /**
   * レイヤー（optional content）が、どのビューアーでも表示されると分かるか。
   * Acrobat の「入力と署名」は、書いた文字をすべてこの中に入れる。表示されるものは、ふつうの内容と同じように部品へ分ける
   */
  function ocShown(ctx, raw) {
    const d = deref(ctx, raw);
    if (!d || !d.get) return false;
    const list = (o, key) => { const v = dictGet(ctx, o, key); return v instanceof L().PDFArray ? v.asArray() : v ? [o.get(nm(key))] : []; };
    if (nameOf(dictGet(ctx, d, 'Type')) === 'OCMD') {
      return !dictGet(ctx, d, 'VE') && !/Off$/.test(nameOf(dictGet(ctx, d, 'P')) || '') && list(d, 'OCGs').every((g) => ocShown(ctx, g));
    }
    const use = dictGet(ctx, d, 'Usage');
    if (use && ['View', 'Print', 'Export'].some((k) => { const u = dictGet(ctx, use, k); return u && nameOf(dictGet(ctx, u, k + 'State')) === 'OFF'; })) return false;
    const props = dictGet(ctx, deref(ctx, ctx.trailerInfo.Root), 'OCProperties'), conf = props && dictGet(ctx, props, 'D');
    if (!conf) return true;
    const has = (key) => list(conf, key).some((g) => g === raw || deref(ctx, g) === d);
    return !has('OFF') && (nameOf(dictGet(ctx, conf, 'BaseState')) !== 'OFF' || has('ON'));
  }

  /* ---------- 解釈 ---------- */
  const INITIAL = {
    ctm: I, cms: [], clips: [], gs: [], fill: { css: '#000000', ops: [] }, stroke: { css: '#000000', ops: [] },
    fillCs: null, strokeCs: null, lw: 1, J: 0, j: 0, M: 10, d: null,
    Tc: 0, Tw: 0, Tz: 100, TL: 0, font: null, fs: 0, Tr: 0, Ts: 0,
    fa: 1, sa: 1, bm: 'Normal', smask: false, oc: null
  };

  let leafSeq = 0;

  function interpret(ctx, text, res, st0, sink, depth, track) {
    const ops = parseContent(text);
    let st = st0;
    const stack = [];
    let path = [];
    let pendingClip = null;
    let tm = I, tlm = I, prevShow = null;
    const mc = [];
    let cur = [0, 0];

    // 隠れているかもしれないレイヤーの中身は、背景と同じ扱いで崩さずに残す
    const veiled = () => !!st.oc && !st.oc.shown;
    const enter = (name, raw) => (veiled() ? st.oc : { name, raw, shown: ocShown(ctx, raw) });
    const push = (kind, extra) => {
      const leaf = Object.assign({ id: ++leafSeq, kind, st, m: I, order: sink.length, res }, extra);
      if (st.smask || veiled()) leaf.raster = true;
      sink.push(leaf);
      return leaf;
    };
    const endPath = () => {
      if (pendingClip && path.length) {
        st = { ...st, clips: st.clips.concat({ segs: path, rule: pendingClip, ctm: st.ctm }) };
      }
      pendingClip = null;
      path = [];
    };
    const show = (arrTok) => {
      if (!st.font) return;
      if (arrTok.v.some((t) => t.t === 's' && stringBytes(t.raw).length)) {
        const leaf = push('text', { show: arrTok, tm, after: prevShow });
        // 縦書き・Type3・模様塗りの文字は輪郭を取り出せないため、背景として固定する
        leaf.fixed = st.font.fixed || !st.fill.css || !!st.smask || veiled();
        leaf.raster = false;
        if (st.Tr >= 4) throw new Error('text clip');
        // 直前の文字の幅が分からないと、この文字の位置を決められない
        if (prevShow && prevShow.st.font.fixed) throw new Error('text position');
        prevShow = leaf;
      } else {
        const adj = arrTok.v.reduce((a, t) => a + (t.t === 'n' ? t.v : 0), 0);
        const dx = -adj / 1000 * st.fs * st.Tz / 100;
        if (prevShow) prevShow.trail = (prevShow.trail || 0) + dx;
        else tm = mul([1, 0, 0, 1, dx, 0], tm);
      }
    };
    const setTm = (m) => { tm = tlm = m; prevShow = null; };
    const color = (stroke, op, a) => {
      const key = stroke ? 'stroke' : 'fill';
      const vals = a.filter((t) => t.t === 'n').map((t) => t.v);
      let c;
      const low = op.toLowerCase();
      if (low === 'g' || low === 'rg' || low === 'k') {
        c = { css: compCss(vals), ops: [{ s: vals.map(num).join(' ') + ' ' + op }] };
      } else {
        const cs = stroke ? st.strokeCs : st.fillCs;
        const last = a[a.length - 1];
        const pattern = last && last.t === 'N' ? last.v : null;
        const ops2 = cs ? [{ cs: cs.name, raw: cs.raw, op: stroke ? 'CS' : 'cs' }] : [];
        ops2.push(pattern
          ? { s: vals.map(num).join(' '), pat: pattern, raw: resRaw(ctx, res, 'Pattern', pattern), op }
          : { s: vals.map(num).join(' ') + ' ' + op });
        c = { css: !pattern && cs && cs.simple ? compCss(vals) : null, ops: ops2, pattern: !!pattern };
      }
      st = { ...st, [key]: c };
    };

    for (const { op, a, raw } of ops) {
      const v = (k) => (a[k] && a[k].t === 'n' ? a[k].v : 0);
      switch (op) {
        case 'q': stack.push(st); break;
        case 'Q': if (stack.length) st = stack.pop(); else if (track) track.under++; break;
        case 'cm': {
          const cm = [v(0), v(1), v(2), v(3), v(4), v(5)];
          st = { ...st, ctm: mul(cm, st.ctm), cms: st.cms.concat([cm]) };
          break;
        }
        case 'w': st = { ...st, lw: v(0) }; break;
        case 'J': st = { ...st, J: v(0) }; break;
        case 'j': st = { ...st, j: v(0) }; break;
        case 'M': st = { ...st, M: v(0) }; break;
        case 'd': {
          const arr = a[0] && a[0].t === 'a' ? a[0].v.map((t) => t.v) : [];
          st = { ...st, d: arr.length && arr.some((x) => x > 0) ? { arr, ph: v(1) } : null };
          break;
        }
        case 'gs': {
          const name = a[0] && a[0].v;
          const rawGs = resRaw(ctx, res, 'ExtGState', name);
          const d = deref(ctx, rawGs);
          const next = { ...st, gs: st.gs.filter((g) => g.raw !== rawGs).concat({ name, raw: rawGs, ctm: st.ctm }) };
          if (d && d.get) {
            next.fa = numOf(dictGet(ctx, d, 'ca'), st.fa);
            next.sa = numOf(dictGet(ctx, d, 'CA'), st.sa);
            next.lw = numOf(dictGet(ctx, d, 'LW'), st.lw);
            let bm = dictGet(ctx, d, 'BM');
            if (bm instanceof L().PDFArray) bm = deref(ctx, bm.get(0));
            if (bm) next.bm = nameOf(bm);
            const sm = dictGet(ctx, d, 'SMask');
            if (sm) next.smask = !(sm instanceof L().PDFName);
          }
          st = next;
          break;
        }
        case 'g': case 'rg': case 'k': color(false, op, a); break;
        case 'G': case 'RG': case 'K': color(true, op, a); break;
        case 'cs': case 'CS': {
          const name = a[0] && a[0].v;
          const rawCs = resRaw(ctx, res, 'ColorSpace', name);
          let kind = name;
          const d = deref(ctx, rawCs);
          if (d instanceof L().PDFArray) kind = nameOf(deref(ctx, d.get(0)));
          const cs = { name, raw: rawCs, simple: ['DeviceGray', 'DeviceRGB', 'DeviceCMYK', 'CalGray', 'CalRGB', 'ICCBased'].includes(kind) };
          const c = { css: cs.simple ? '#000000' : null, ops: [{ cs: name, raw: rawCs, op }] };
          st = op === 'cs' ? { ...st, fillCs: cs, fill: c } : { ...st, strokeCs: cs, stroke: c };
          break;
        }
        case 'sc': case 'scn': color(false, op, a); break;
        case 'SC': case 'SCN': color(true, op, a); break;

        case 'm': path.push(['M', v(0), v(1)]); cur = [v(0), v(1)]; break;
        case 'l': path.push(['L', v(0), v(1)]); cur = [v(0), v(1)]; break;
        case 'c': path.push(['C', v(0), v(1), v(2), v(3), v(4), v(5)]); cur = [v(4), v(5)]; break;
        case 'v': path.push(['C', cur[0], cur[1], v(0), v(1), v(2), v(3)]); cur = [v(2), v(3)]; break;
        case 'y': path.push(['C', v(0), v(1), v(2), v(3), v(2), v(3)]); cur = [v(2), v(3)]; break;
        case 'h': path.push(['Z']); break;
        case 're': {
          const [x, y, w, h] = [v(0), v(1), v(2), v(3)];
          path.push(['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']);
          cur = [x, y];
          break;
        }
        case 'W': pendingClip = 'nonzero'; break;
        case 'W*': pendingClip = 'evenodd'; break;
        case 'n': endPath(); break;
        case 'f': case 'F': case 'f*': case 'S': case 's': case 'B': case 'B*': case 'b': case 'b*': {
          // 描かれない「移動だけ」の命令は、外接枠を広げてしまうので捨てる
          path = path.filter((s, k) => s[0] !== 'M' || (path[k + 1] && path[k + 1][0] !== 'M'));
          if (op === 's' || op[0] === 'b') path.push(['Z']);
          const low = op.toLowerCase();
          if (path.length) {
            const leaf = push('path', { segs: path, fill: low[0] === 'f' || low[0] === 'b', stroke: low[0] === 's' || low[0] === 'b', rule: op.endsWith('*') ? 'evenodd' : 'nonzero' });
            if ((leaf.fill && !st.fill.css) || (leaf.stroke && !st.stroke.css)) leaf.raster = true;
            // 模様の位置はページに固定されるため、動かすと柄がずれる。背景として扱う
            if ((leaf.fill && st.fill.pattern) || (leaf.stroke && st.stroke.pattern)) leaf.fixed = true;
          }
          endPath();
          break;
        }
        case 'sh': push('shade', { name: a[0].v, raw: resRaw(ctx, res, 'Shading', a[0].v), raster: true }); break;
        case 'BI': {
          // フォーム内のインライン画像が名前付きの色空間を使う場合、名前を引き継げない
          if (depth > 0 && /\/(?:CS|ColorSpace)\s*\/(?!(?:G|RGB|CMYK|I|DeviceGray|DeviceRGB|DeviceCMYK|Indexed)\b)/.test(raw)) throw new Error('inline image colour space');
          push('inline', { data: raw, raster: true });
          break;
        }
        case 'Do': {
          const name = a[0] && a[0].v;
          const rawX = resRaw(ctx, res, 'XObject', name);
          const x = deref(ctx, rawX);
          if (!x || !x.dict) break;
          if (nameOf(dictGet(ctx, x.dict, 'Subtype')) !== 'Form') { push('image', { name, raw: rawX, raster: true }); break; }
          const fm = numbers(ctx, dictGet(ctx, x.dict, 'Matrix')) || I;
          const bb = numbers(ctx, dictGet(ctx, x.dict, 'BBox')) || [0, 0, 1, 1];
          const group = dictGet(ctx, x.dict, 'Group');
          const ctm = mul(fm, st.ctm);
          const formRes = dictGet(ctx, x.dict, 'Resources');
          // 模様の座標はフォーム基準なので、模様を含むフォームは展開せず 1 部品として扱う
          const pats = dictGet(ctx, formRes || res, 'Pattern');
          const hasPattern = pats && pats.keys && pats.keys().length > 0;
          const oc = x.dict.get(nm('OC')) ? enter('OC', x.dict.get(nm('OC'))) : st.oc;
          if (depth > 8 || hasPattern || st.smask || (oc && !oc.shown) || (group && (st.fa < 1 || st.sa < 1 || st.bm !== 'Normal'))) {
            push('form', { name, raw: rawX, raster: true, box: transformBox(bb, ctm) });
            break;
          }
          const clip = { segs: [['M', bb[0], bb[1]], ['L', bb[2], bb[1]], ['L', bb[2], bb[3]], ['L', bb[0], bb[3]], ['Z']], rule: 'nonzero', ctm };
          interpret(ctx, streamText(x), formRes || res, { ...st, oc, ctm, cms: st.cms.concat([fm]), clips: st.clips.concat(clip) }, sink, depth + 1);
          break;
        }

        case 'BT': setTm(I); break;
        case 'ET': prevShow = null; break;
        case 'Tc': st = { ...st, Tc: v(0) }; break;
        case 'Tw': st = { ...st, Tw: v(0) }; break;
        case 'Tz': st = { ...st, Tz: v(0) }; break;
        case 'TL': st = { ...st, TL: v(0) }; break;
        case 'Tr': st = { ...st, Tr: v(0) }; break;
        case 'Ts': st = { ...st, Ts: v(0) }; break;
        case 'Tf': {
          const rawF = resRaw(ctx, res, 'Font', a[0].v);
          const fd = deref(ctx, rawF);
          const type = fd && fd.get ? nameOf(dictGet(ctx, fd, 'Subtype')) : '';
          const vertical = fd && fd.get && nameOf(dictGet(ctx, fd, 'Encoding')).endsWith('-V');
          st = { ...st, font: rawF ? { name: a[0].v, raw: rawF, fixed: type === 'Type3' || vertical } : null, fs: v(1) };
          break;
        }
        case 'Td': setTm(mul([1, 0, 0, 1, v(0), v(1)], tlm)); break;
        case 'TD': st = { ...st, TL: -v(1) }; setTm(mul([1, 0, 0, 1, v(0), v(1)], tlm)); break;
        case 'Tm': setTm([v(0), v(1), v(2), v(3), v(4), v(5)]); break;
        case 'T*': setTm(mul([1, 0, 0, 1, 0, -st.TL], tlm)); break;
        case 'Tj': show({ t: 'a', v: [a[0]] }); break;
        case 'TJ': show(a[0]); break;
        case "'": setTm(mul([1, 0, 0, 1, 0, -st.TL], tlm)); show({ t: 'a', v: [a[0]] }); break;
        case '"': st = { ...st, Tw: v(0), Tc: v(1) }; setTm(mul([1, 0, 0, 1, 0, -st.TL], tlm)); show({ t: 'a', v: [a[2]] }); break;

        case 'BMC': mc.push(st.oc); break;
        case 'BDC': {
          mc.push(st.oc);
          if (a[0] && a[0].v === 'OC' && a[1] && a[1].t === 'N') st = { ...st, oc: enter(a[1].v, resRaw(ctx, res, 'Properties', a[1].v)) };
          break;
        }
        case 'EMC': if (mc.length) st = { ...st, oc: mc.pop() }; break;
        case 'd0': case 'd1': case 'ri': case 'i': case 'MP': case 'DP': case 'BX': case 'EX': break;
        default: break;
      }
    }
    if (track) track.open = stack.length;
  }

  /* ---------- 図形ユーティリティ ---------- */
  function mapSegs(segs, fn) {
    return segs.map((s) => {
      if (s[0] === 'Z') return s;
      const out = [s[0]];
      for (let k = 1; k < s.length; k += 2) out.push(...fn(s[k], s[k + 1]));
      return out;
    });
  }
  function flatten(segs, m, steps = 8) {
    const subs = [];
    let cur = null, last = [0, 0], start = [0, 0];
    for (const s of segs) {
      if (s[0] === 'M') { cur = [apply(m, s[1], s[2])]; subs.push(cur); last = start = [s[1], s[2]]; continue; }
      if (!cur) { cur = [apply(m, last[0], last[1])]; subs.push(cur); }
      if (s[0] === 'L') { cur.push(apply(m, s[1], s[2])); last = [s[1], s[2]]; }
      else if (s[0] === 'C') {
        for (let k = 1; k <= steps; k++) {
          const t = k / steps, u = 1 - t;
          const f = (p0, p1, p2, p3) => u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
          cur.push(apply(m, f(last[0], s[1], s[3], s[5]), f(last[1], s[2], s[4], s[6])));
        }
        last = [s[5], s[6]];
      } else { cur.push(apply(m, start[0], start[1])); last = start; cur = null; }
    }
    return subs;
  }
  const segsD = (segs, p = 3) => segs.map((s) => s[0] === 'Z' ? 'Z' : s[0] + s.slice(1).map((x) => +x.toFixed(p)).join(' ')).join('');

  const fullCtm = (leaf) => mul(leaf.st.ctm, leaf.m);

  /** 線幅は拡大縮小しても元の太さを保つ */
  function lineScale(leaf) { return leaf.keepWidth === false ? 1 : 1 / (scaleOf(leaf.m) || 1); }

  function clipBox(leaf) {
    let b = null;
    for (const c of leaf.st.clips) {
      const cb = bboxOfPoints(flatten(c.segs, c.ctm).flat());
      if (!cb) continue;
      b = b ? (intersectBox(b, cb) || [cb[0], cb[1], cb[0], cb[1]]) : cb;
    }
    return b;
  }

  /** m を掛ける前の bbox */
  function rawBox(leaf, pageBox) {
    if (leaf._raw !== undefined) return leaf._raw;
    let b = null;
    if (leaf.kind === 'path') {
      b = bboxOfPoints(flatten(leaf.segs, leaf.st.ctm).flat());
      if (b && leaf.stroke) {
        const h = leaf.st.lw * scaleOf(leaf.st.ctm) / 2;
        b = [b[0] - h, b[1] - h, b[2] + h, b[3] + h];
      }
    } else if (leaf.kind === 'text' || leaf.kind === 'ntext') {
      b = leaf.tbox ? transformBox(leaf.tbox, mul(leaf.tm, leaf.st.ctm)) : null;
    } else if (leaf.kind === 'image' || leaf.kind === 'inline') b = transformBox([0, 0, 1, 1], leaf.st.ctm);
    else if (leaf.box) b = leaf.box;
    const cb = clipBox(leaf);
    if (b && cb) b = intersectBox(b, cb);
    else if (!b && leaf.kind === 'shade') b = cb || pageBox || null;
    leaf._raw = b;
    return b;
  }
  function leafBox(leaf, pageBox) {
    const b = rawBox(leaf, pageBox);
    return b ? (isIdentity(leaf.m) ? b : transformBox(b, leaf.m)) : null;
  }
  function objBox(obj) {
    if (obj._box === undefined) obj._box = obj.leaves.reduce((b, l) => unionBox(b, leafBox(l)), null);
    return obj._box;
  }

  /* ---------- 書き出し ---------- */
  class ResourceSink {
    /** base: 元の Resources。以前の保存で付けた名前も含め、使用済みの名前は避ける */
    constructor(ctx, base) {
      this.ctx = ctx; this.base = base; this.cats = {}; this.names = new Map(); this.n = 0; this.taken = new Set();
      if (base) for (const [, v] of base.entries()) { const d = deref(ctx, v); if (d instanceof L().PDFDict) d.keys().forEach((k) => this.taken.add(k.decodeText())); }
    }
    use(cat, name, raw) {
      if (raw === undefined || raw === null) return name;   // DeviceRGB などの組み込み名
      const key = raw instanceof L().PDFRef ? cat + ':' + raw.toString() : raw;
      const found = this.names.get(key);
      if (found) return found;
      let id;
      do id = 'Wt' + (++this.n); while (this.taken.has(id));
      this.names.set(key, id);
      (this.cats[cat] = this.cats[cat] || {})[id] = raw instanceof L().PDFRef ? raw : raw.clone(this.ctx);
      return id;
    }
    dict() {
      const d = this.base ? this.base.clone(this.ctx) : this.ctx.obj({});
      for (const cat of Object.keys(this.cats)) {
        const prev = deref(this.ctx, d.get(nm(cat)));
        const c = prev instanceof L().PDFDict ? prev.clone(this.ctx) : this.ctx.obj({});
        for (const k of Object.keys(this.cats[cat])) c.set(nm(k), this.cats[cat][k]);
        d.set(nm(cat), c);
      }
      return d;
    }
  }
  const pathOps = (segs) => segs.map((s) => s[0] === 'Z' ? 'h' : s.slice(1).map(num).join(' ') + ' ' + { M: 'm', L: 'l', C: 'c' }[s[0]]).join('\n');

  function colorOps(c, sink) {
    return c.ops.map((o) => {
      if (o.cs) return '/' + sink.use('ColorSpace', o.cs, o.raw) + ' ' + o.op;
      if (o.pat) return o.s + ' /' + sink.use('Pattern', o.pat, o.raw) + ' ' + o.op;
      return o.s;
    }).join('\n');
  }

  /** leaf を周囲の状態に依存しない命令列にする。fontRefs は追加フォント（key → {ref, encode}） */
  function emitLeaf(leaf, sink, fontRefs, bare) {
    const st = leaf.st;
    const out = ['q'];
    if (st.oc) out.unshift('/OC /' + sink.use('Properties', st.oc.name, st.oc.raw) + ' BDC');
    if (!isIdentity(leaf.m) && !bare) out.push(mat(leaf.m) + ' cm');
    for (const g of st.gs) {
      // ソフトマスクは gs を実行した時点の座標系に固定されるので、その座標系で設定してから戻す
      const at = st.smask && g.ctm && !isIdentity(g.ctm) ? g.ctm : null;
      if (at) out.push(mat(at) + ' cm');
      out.push('/' + sink.use('ExtGState', g.name, g.raw) + ' gs');
      if (at) out.push(mat(inv(at)) + ' cm');
    }
    for (const c of st.clips) {
      if (c.skip) continue;
      out.push(pathOps(mapSegs(c.segs, (x, y) => apply(c.ctm, x, y))), c.rule === 'evenodd' ? 'W* n' : 'W n');
    }
    // 画像は元の cm の並びのまま出す（1つに掛け合わせると、ビューアーによって背景の補間がわずかに変わる）
    if (leaf.kind === 'image' && st.cms.length) st.cms.forEach((c) => { if (!isIdentity(c)) out.push(mat(c) + ' cm'); });
    else if (!isIdentity(st.ctm)) out.push(mat(st.ctm) + ' cm');
    const isText = leaf.kind === 'text' || leaf.kind === 'ntext';
    if (leaf.kind === 'path' ? leaf.fill : true) out.push(colorOps(st.fill, sink));
    if (leaf.kind === 'path' ? leaf.stroke : isText && st.Tr > 0) {
      out.push(colorOps(st.stroke, sink));
      const k = leaf.kind === 'path' ? lineScale(leaf) : 1;
      out.push(num(st.lw * k) + ' w');
      if (st.J) out.push(st.J + ' J');
      if (st.j) out.push(st.j + ' j');
      if (st.M !== 10) out.push(num(st.M) + ' M');
      if (st.d) out.push('[' + st.d.arr.map((x) => num(x * k)).join(' ') + '] ' + num(st.d.ph * k) + ' d');
    }
    if (leaf.kind === 'path') {
      const e = leaf.rule === 'evenodd' ? '*' : '';
      out.push(pathOps(leaf.segs), leaf.fill && leaf.stroke ? 'B' + e : leaf.fill ? 'f' + e : 'S');
    } else if (leaf.kind === 'text') {
      out.push('BT');
      if (st.Tc) out.push(num(st.Tc) + ' Tc');
      if (st.Tw) out.push(num(st.Tw) + ' Tw');
      if (st.Tz !== 100) out.push(num(st.Tz) + ' Tz');
      if (st.Ts) out.push(num(st.Ts) + ' Ts');
      if (st.Tr) out.push(st.Tr + ' Tr');
      out.push('/' + sink.use('Font', st.font.name, st.font.raw) + ' ' + num(st.fs) + ' Tf', mat(leaf.tm) + ' Tm', serTok(leaf.show) + ' TJ', 'ET');
    } else if (leaf.kind === 'ntext') {
      const f = fontRefs[leaf.font];
      out.push('BT', st.Tr ? st.Tr + ' Tr' : '', '/' + sink.use('Font', 'F', f.ref) + ' ' + num(leaf.size) + ' Tf', mat(leaf.tm) + ' Tm', f.encode(leaf.text) + ' Tj', 'ET');
    } else if (leaf.kind === 'image' || leaf.kind === 'form') out.push('/' + sink.use('XObject', leaf.name, leaf.raw) + ' Do');
    else if (leaf.kind === 'shade') out.push('/' + sink.use('Shading', leaf.name, leaf.raw) + ' sh');
    else if (leaf.kind === 'inline') out.push('BI' + leaf.data + '\nEI');
    out.push('Q');
    if (st.oc) out.push('EMC');
    return out.filter(Boolean).join('\n');
  }

  /* ---------- ページ解析 ---------- */
  function pageContentText(ctx, node) {
    const c = deref(ctx, node.get(nm('Contents')));
    if (!c) return '';
    if (c instanceof L().PDFArray) return c.asArray().map((r) => { const s = deref(ctx, r); return s ? streamText(s) : ''; }).join('\n');
    return streamText(c);
  }

  const SKIP_ANNOTS = ['Link', 'Popup', 'Widget'];

  /** lock: 0=すべて編集可 / 1=本文は固定し注釈だけ編集 / 2=ページ全体を背景にする（文字を読み取れないページの逃げ道） */
  function parsePage(pdfDoc, index, { lock = 0 } = {}) {
    const ctx = pdfDoc.context;
    const page = pdfDoc.getPage(index);
    const node = page.node;
    const crop = page.getCropBox();
    const box = [crop.x, crop.y, crop.x + crop.width, crop.y + crop.height];
    const media = page.getMediaBox();
    const view = intersectBox(box, [media.x, media.y, media.x + media.width, media.y + media.height]) || box;
    const rotate = ((Math.round(page.getRotation().angle / 90) * 90) % 360 + 360) % 360;
    const info = { index, box, view, rotate, leaves: [], annots: [], error: null, lock, track: { open: 0, under: 0 } };
    try {
      interpret(ctx, pageContentText(ctx, node), node.Resources(), INITIAL, info.leaves, 0, info.track);
    } catch (e) {
      info.leaves = [];
      info.error = e.message || String(e);
    }

    // 注釈（iPhone のマークアップや Acrobat の注釈）は見た目のストリームを展開し、1注釈を1オブジェクトにする
    const annots = lock > 1 ? null : deref(ctx, node.get(nm('Annots')));
    const list = annots instanceof L().PDFArray ? annots.asArray() : [];
    list.forEach((raw, k) => {
      const d = deref(ctx, raw);
      if (!d || !d.get) return;
      const sub = nameOf(dictGet(ctx, d, 'Subtype'));
      const flags = numOf(dictGet(ctx, d, 'F'), 0);
      if (SKIP_ANNOTS.includes(sub) || flags & 2 || flags & 32) return;
      let ap = dictGet(ctx, dictGet(ctx, d, 'AP'), 'N');
      if (ap && !ap.dict) ap = dictGet(ctx, ap, nameOf(dictGet(ctx, d, 'AS')));
      const rect = numbers(ctx, dictGet(ctx, d, 'Rect'));
      if (!ap || !ap.dict || !rect) return;
      try {
        const bb = numbers(ctx, dictGet(ctx, ap.dict, 'BBox')) || [0, 0, 1, 1];
        const fm = numbers(ctx, dictGet(ctx, ap.dict, 'Matrix')) || I;
        const tb = transformBox(bb, fm);
        const r = [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3]), Math.max(rect[0], rect[2]), Math.max(rect[1], rect[3])];
        const sx = (r[2] - r[0]) / ((tb[2] - tb[0]) || 1), sy = (r[3] - r[1]) / ((tb[3] - tb[1]) || 1);
        const ctm = mul(fm, [sx, 0, 0, sy, r[0] - tb[0] * sx, r[1] - tb[1] * sy]);
        const clip = { segs: [['M', bb[0], bb[1]], ['L', bb[2], bb[1]], ['L', bb[2], bb[3]], ['L', bb[0], bb[3]], ['Z']], rule: 'nonzero', ctm };
        const sink = [];
        interpret(ctx, streamText(ap), dictGet(ctx, ap.dict, 'Resources') || ctx.obj({}), { ...INITIAL, ctm, cms: [ctm], clips: [clip] }, sink, 1);
        if (!sink.length || sink.some((l) => l.fixed)) return;
        sink.forEach((l) => { l.annot = k; l.order = info.leaves.length + l.order + k * 1e5 + 1e6; });
        const note = dictGet(ctx, d, 'Contents');
        const comment = sub !== 'FreeText' && !!note && !!note.decodeText && note.decodeText().trim() !== '';
        info.annots.push({ k, sub, leaves: sink, comment });
      } catch (_) { /* 解釈できない注釈は元のまま残す */ }
    });

    lockBackground(info);
    return info;
  }

  /** 背景（スキャン画像や本文）を決めて locked を付ける */
  function lockBackground(info) {
    const pageArea = area(info.box) || 1;
    const big = info.leaves.filter((l) => l.kind === 'image' && area(rawBox(l) || [0, 0, 0, 0]) >= pageArea * 0.05);
    const covered = big.reduce((s, l) => s + area(rawBox(l)), 0) / pageArea;
    const scan = covered >= 0.55;
    const lastScan = scan ? big[big.length - 1].order : -1;
    info.scan = scan;
    for (const l of info.leaves) {
      const b = l.kind === 'path' || l.kind === 'image' ? rawBox(l) : null;
      l.locked = info.lock > 0 || l.order <= lastScan || l.fixed || (l.kind === 'text' && l.st.Tr === 3) ||
        (!!b && l.kind === 'path' && l.fill && area(b) >= pageArea * 0.85) || (l.kind === 'path' && !b) ||
        (l.kind === 'form' && !!l.box && area(l.box) >= pageArea * 0.85);
    }
  }

  /* ---------- まとめ方の規則 ---------- */
  const thinH = (b) => (b[2] - b[0]) > 4 * (b[3] - b[1]) && (b[2] - b[0]) > 4;
  const thinV = (b) => (b[3] - b[1]) > 4 * (b[2] - b[0]) && (b[3] - b[1]) > 4;
  const mainColor = (l) => {
    const cs = [];
    if (l.stroke) cs.push(l.st.stroke.css);
    if (l.fill) cs.push(l.st.fill.css);
    return cs.find((c) => c && c !== WHITE) || cs[0];
  };
  /** 閉じた枠・塗り（四角・楕円）か */
  function isContainer(l, b) {
    if (l.kind !== 'path' || l.segs.length > 14 || thinH(b) && b[3] - b[1] < 3 || thinV(b) && b[2] - b[0] < 3) return false;
    const pts = flatten(l.segs, l.st.ctm, 6);
    if (!pts.length || pts[0].length < 4) return false;
    const [p, q] = [pts[0][0], pts[0][pts[0].length - 1]];
    return l.fill || Math.hypot(p[0] - q[0], p[1] - q[1]) < 1;
  }

  /** 近い値どうしか（比で判定） */
  const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b), 0.01);
  /** 等間隔に並ぶ短い線や点を、1 本の点線・破線とみなす。idx の部分集合の並びを返す */
  function dashRuns(idx, box, colorOf) {
    const runs = [];
    for (const axis of [0, 1]) {
      const buckets = new Map();
      for (const k of idx) {
        const b = box[k], len = b[axis + 2] - b[axis], th = b[3 - axis] - b[1 - axis];
        if (len > 14 || th > 4 || len < 0.2 || th > len * 1.6) continue;
        const key = colorOf(k) + '|' + Math.round((b[1 - axis] + b[3 - axis]) * 1.5);
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(k);
      }
      for (const list of buckets.values()) {
        if (list.length < 3) continue;
        list.sort((p, q) => box[p][axis] - box[q][axis]);
        let run = [list[0]];
        const flush = () => { if (run.length >= 3) runs.push({ axis, run }); };
        for (let n = 1; n < list.length; n++) {
          const a = box[list[n - 1]], b = box[list[n]];
          const la = a[axis + 2] - a[axis], lb = b[axis + 2] - b[axis], gap = b[axis] - a[axis + 2];
          const prev = run.length > 1 ? a[axis] - box[run[run.length - 2]][axis] : null;
          const ok = gap > 0.15 && gap < Math.max(5, 3 * la) && lb <= la * 1.4 + 0.3 && (prev === null || near(b[axis] - a[axis], prev, 0.25));
          if (ok) run.push(list[n]); else { flush(); run = [list[n]]; }
        }
        flush();
      }
    }
    return runs;
  }

  function groupLeaves(leaves, pageBox) {
    const n = leaves.length;
    const parent = Array.from({ length: n }, (_, k) => k);
    const find = (k) => { while (parent[k] !== k) k = parent[k] = parent[parent[k]]; return k; };
    const join = (a, b) => { parent[find(a)] = find(b); };
    const box = leaves.map((l) => leafBox(l, pageBox) || [0, 0, 0, 0]);
    const em = leaves.map((l) => l.em || 0);
    const pageArea = area(pageBox);
    const pathIdx = [], textIdx = [];
    leaves.forEach((l, k) => (l.kind === 'path' ? pathIdx : l.kind === 'text' || l.kind === 'ntext' ? textIdx : []).push(k));
    const col = leaves.map((l) => (l.kind === 'path' ? mainColor(l) : null));
    const wide = (k) => box[k][2] - box[k][0], high = (k) => box[k][3] - box[k][1];

    // 0. 短い線の並びでできた点線・破線、すぐ上下に重なる二重線
    for (const { run } of dashRuns(pathIdx, box, (k) => col[k])) run.forEach((k) => join(k, run[0]));
    const rules = pathIdx.filter((k) => thinH(box[k]) && high(k) < 3 && wide(k) > 8);
    for (let p = 0; p < rules.length; p++) {
      for (let q = p + 1; q < rules.length && q <= p + 14; q++) {
        const a = rules[p], b = rules[q], dy = Math.abs(box[a][1] + box[a][3] - box[b][1] - box[b][3]) / 2;
        if (col[a] === col[b] && dy < 4 && Math.abs(box[a][0] - box[b][0]) < 1.5 && Math.abs(box[a][2] - box[b][2]) < 1.5) join(a, b);
      }
    }

    // 1. 同じ色で重なる図形（○のにじみと芯、×の2本、波線の重ね塗り）と、角でつながる枠線
    for (let p = 0; p < pathIdx.length; p++) {
      const a = pathIdx[p], A = box[a];
      for (let q = p + 1; q < pathIdx.length && q <= p + 14; q++) {
        const b = pathIdx[q], B = box[b];
        if (col[a] !== col[b]) continue;
        const ta = thinH(A) || thinV(A), tb = thinH(B) || thinV(B);
        const pad = (r) => [r[0] - 0.4, r[1] - 0.4, r[2] + 0.4, r[3] + 0.4];
        const it = intersectBox(pad(A), pad(B));
        if (!it) continue;
        if (thinH(A) !== thinH(B) && thinV(A) !== thinV(B)) {
          // 横線と縦線の角が一致すれば枠の一部
          const corner = [[0, 1], [2, 1], [0, 3], [2, 3]].some(([x, y]) => [[0, 1], [2, 1], [0, 3], [2, 3]].some(([u, w]) => Math.hypot(A[x] - B[u], A[y] - B[w]) < 2));
          if (corner) join(a, b);
          continue;
        }
        // 大きな記号に下線が重なっただけの場合はまとめない
        if (ta !== tb && Math.max(area(A), area(B)) > 40) continue;
        if (area(it) >= 0.6 * Math.min(area(pad(A)), area(pad(B)))) join(a, b);
      }
    }

    // 文字を 1 行ぶんだけ囲む枠・塗り（バッジ、囲み）。文字どうしのつなぎ方の判断に使う
    const horiz = textIdx.filter((k) => leaves[k].horizontal);
    const holders = pathIdx.filter((k) => isContainer(leaves[k], box[k]) && area(box[k]) < pageArea * 0.25);
    const fits = (A, k) => contains(A, box[k], Math.max(0.8, em[k] * 0.3));
    const holder = new Map();
    for (const k of horiz) {
      let best = null;
      for (const c of holders) if (high(c) < em[k] * 2.6 && fits(box[c], k) && (best === null || area(box[c]) < area(box[best]))) best = c;
      if (best !== null) holder.set(k, best);
    }
    const isRound = (c) => { const r = wide(c) / (high(c) || 1); return r > 0.7 && r < 1.4; };
    const startsItem = (k) => {
      const c = holder.get(k);
      const u = ((leaves[k].chars || [])[0] || {}).u || '';
      return (c !== undefined && (isRound(c) || (leaves[c].fill && mainColor(leaves[c]) !== WHITE))) || /^[\u2460-\u24ff\u2776-\u277f\u3251-\u325f\u32d0-\u32fe・•■□◆◇●○※]/.test(u);
    };

    // 2. 文字: 同じ行の続き
    for (let p = 0; p < horiz.length; p++) {
      const a = horiz[p], A = box[a], la = leaves[a];
      for (let q = p + 1; q < horiz.length && q <= p + 60; q++) {
        const b = horiz[q], B = box[b], lb = leaves[b];
        const e = Math.min(em[a], em[b]), ratio = Math.max(em[a], em[b]) / (e || 1);
        const dy = Math.abs(la.base - lb.base);
        const gap = Math.max(A[0], B[0]) - Math.min(A[2], B[2]);
        const ha = holder.get(a), hb = holder.get(b);
        // 囲みの内と外の間には余白が入るので、その分だけ離れていても続きとみなす。囲みどうしは別の部品のまま
        const reach = ha === hb ? 0.9 : ha === undefined || hb === undefined ? 1.7 : (isRound(ha) || isRound(hb)) ? 1.1 : -1;
        if (dy < 0.3 * e && gap < reach * e && gap > -0.6 * e && ratio < 1.8) join(a, b);
      }
    }
    // 行の単位で見て、折り返しの続きをつなぐ
    const rows = new Map();
    for (const k of horiz) {
      const id = find(k) + '|' + Math.round(leaves[k].base / (em[k] * 0.5 || 1));
      let r = [...rows.values()].find((x) => x.root === find(k) && Math.abs(x.base - leaves[k].base) < 0.35 * em[k]);
      if (!r) rows.set(id + '|' + k, r = { root: find(k), base: leaves[k].base, em: em[k], x0: Infinity, x1: -Infinity, first: k, last: k, css: leaves[k].st.fill.css });
      const c = holder.get(k), l = Math.min(box[k][0], c === undefined ? Infinity : box[c][0]), rt = Math.max(box[k][2], c === undefined ? -Infinity : box[c][2]);
      if (l < r.x0) { r.x0 = l; r.first = k; }
      if (rt > r.x1) { r.x1 = rt; r.last = k; }
      if (em[k] > r.em * 1.05) { r.em = em[k]; r.base = leaves[k].base; }
      if (c === undefined) r.css = leaves[k].st.fill.css;
    }
    const lines = [...rows.values()].sort((a, b) => b.base - a.base);
    const ended = (u) => /[。．.!?！？」）)\]】]\s*$/.test((leaves[u.last].chars || []).map((c) => c.u).join('')) || holder.has(u.last);
    lines.forEach((u, i) => {
      const e = u.em;
      const right = lines.reduce((m, r) => (Math.abs(r.x0 - u.x0) < 2.2 * e && Math.abs(r.base - u.base) < 24 * e ? Math.max(m, r.x1) : m), u.x1);
      for (let q = i + 1; q < lines.length; q++) {
        const d = lines[q], dy = u.base - d.base;
        if (dy > 2.4 * e) break;
        if (dy < 0.9 * e || Math.max(e, d.em) / Math.min(e, d.em) > 1.15 || u.css !== d.css) continue;
        const overlap = Math.min(u.x1, d.x1) - Math.max(u.x0, d.x0);
        if (overlap <= 0.4 * Math.min(u.x1 - u.x0, d.x1 - d.x0) || startsItem(d.first)) continue;
        // 右端まで埋まった行の次の行は、行間が広くても同じ段落
        const wrapped = u.x1 - u.x0 > 14 * e && u.x1 > right - 3 * e && Math.abs(d.x0 - u.x0) < 2.2 * e && (!holder.has(d.first) || !ended(u));
        if (dy < 1.62 * e || wrapped) { join(u.first, d.first); break; }
      }
    });

    // 3. 文字に密着した下線・取り消し線
    for (const a of pathIdx) {
      const A = box[a];
      if (!thinH(A) || A[3] - A[1] > 3) continue;
      const y = (A[1] + A[3]) / 2;
      for (const b of horiz) {
        const B = box[b], e = em[b], base = leaves[b].base;
        if (y > base - 0.32 * e && y < base + 0.45 * e && A[0] > B[0] - 0.5 * e && A[2] < B[2] + 0.5 * e) { join(a, b); break; }
      }
    }

    // 4. 枠や塗りの中に収まる文字・図形
    const frames = [];
    for (const a of pathIdx) if (isContainer(leaves[a], box[a])) frames.push([a, box[a]]);
    const sets = new Map();
    for (const a of pathIdx) {
      const r = find(a);
      if (!sets.has(r)) sets.set(r, []);
      sets.get(r).push(a);
    }
    for (const s of sets.values()) {
      const h = s.filter((k) => thinH(box[k])).length, v = s.filter((k) => thinV(box[k])).length;
      if (h >= 2 && v >= 2) frames.push([s[0], s.reduce((u, k) => unionBox(u, box[k]), null)]);
    }
    for (const [a, A] of frames) {
      if (area(A) > pageArea * 0.25) continue;
      for (let b = 0; b < n; b++) {
        if (b === a) continue;
        const text = leaves[b].kind === 'text' || leaves[b].kind === 'ntext';
        if (text ? fits(A, b) : leaves[b].kind === 'path' && contains(A, box[b], 0.8)) join(b, a);
      }
    }

    // 5. 答案に引いた線と、その端に付いた ㋐ などの小さなバッジ
    const groups = new Map();
    for (let k = 0; k < n; k++) {
      const r = find(k);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(k);
    }
    const all = [...groups.values()].map((g) => ({ g, b: g.reduce((u, k) => unionBox(u, box[k]), null) }));
    const strokes = all.filter((x) => x.g.every((k) => leaves[k].kind === 'path') && thinH(x.b) && x.b[2] - x.b[0] > 12);
    const badges = all.filter((x) => { const w = x.b[2] - x.b[0], h = x.b[3] - x.b[1]; return w < 18 && h < 18 && x.g.length >= 2 && x.g.some((k) => holders.includes(k) && isRound(k)); });
    for (const d of badges) {
      const cx = (d.b[0] + d.b[2]) / 2, cy = (d.b[1] + d.b[3]) / 2, r = (d.b[2] - d.b[0]) / 2;
      const hit = strokes.find((x) => Math.abs((x.b[1] + x.b[3]) / 2 - cy) < r * 1.1 && Math.min(Math.abs(x.b[0] - cx), Math.abs(x.b[2] - cx)) < r * 1.9 && x.b[2] - x.b[0] > r * 2);
      if (hit) join(d.g[0], hit.g[0]);
    }

    const out = new Map();
    for (let k = 0; k < n; k++) {
      const r = find(k);
      if (!out.has(r)) out.set(r, []);
      out.get(r).push(leaves[k]);
    }
    return [...out.values()];
  }

  let objSeq = 0;
  const makeObj = (leaves, extra) => Object.assign({ id: 'o' + (++objSeq), leaves }, extra);

  function buildObjects(info) {
    const free = info.leaves.filter((l) => !l.locked && leafBox(l, info.box));
    const objs = groupLeaves(free, info.box).map((g) => makeObj(g));
    for (const a of info.annots) {
      const vis = a.leaves.filter((l) => leafBox(l, info.box));
      if (vis.length) objs.push(makeObj(vis, { annot: a.k }));
    }
    return objs;
  }

  /* ---------- 変形 ---------- */
  const transformObj = (obj, m) => ({ ...obj, leaves: obj.leaves.map((l) => ({ ...l, m: mul(l.m, m), shape: undefined, _box: undefined, })), _box: undefined });
  const moveShape = (obj, dx, dy) => {
    const t = [1, 0, 0, 1, dx, dy];
    return { ...obj, _box: undefined, leaves: obj.leaves.map((l) => l.shape
      ? shapeLeaf({ ...l.shape, pts: l.shape.pts.map(([x, y]) => [x + dx, y + dy]) }, l)
      : { ...l, m: mul(l.m, t) }) };
  };

  /** パスをページ座標に焼き込み、線幅を固定する */
  function bakePath(leaf) {
    const full = fullCtm(leaf);
    const k = scaleOf(leaf.st.ctm);
    const st = {
      ...leaf.st, ctm: I, lw: leaf.st.lw * k,
      d: leaf.st.d ? { arr: leaf.st.d.arr.map((x) => x * k), ph: leaf.st.d.ph * k } : null,
      clips: leaf.st.clips.map((c) => ({ ...c, segs: mapSegs(c.segs, (x, y) => apply(mul(c.ctm, leaf.m), x, y)), ctm: I }))
    };
    return { ...leaf, st, m: I, segs: mapSegs(leaf.segs, (x, y) => apply(full, x, y)), _raw: undefined, shape: undefined };
  }

  /**
   * 長さだけ変えられる線か。{ axis: 'h' | 'v', main: 線の部品, riders: 端に付いて一緒に動くバッジ, box } を返す。
   * ㋐ のようなバッジが端に付いた線は、線だけが伸び、バッジは近い側の端について動く。
   */
  function lineSpan(obj) {
    if (obj._span !== undefined) return obj._span;
    const paths = obj.leaves.filter((l) => l.kind === 'path' && !l.raster);
    let out = null;
    if (paths.length) {
      const whole = objBox(obj);
      const w = whole[2] - whole[0], h = whole[3] - whole[1];
      if (paths.length === obj.leaves.length && (w > 5 * h || h > 5 * w)) out = { axis: w > h ? 'h' : 'v', main: obj.leaves, riders: [], box: whole };
      else {
        const main = paths.filter((l) => { const b = leafBox(l); return b && thinH(b) && b[3] - b[1] < 6; });
        const box = main.reduce((u, l) => unionBox(u, leafBox(l)), null);
        const riders = obj.leaves.filter((l) => !main.includes(l));
        const rb = riders.reduce((u, l) => unionBox(u, leafBox(l)), null);
        if (box && rb && box[2] - box[0] > 5 * (box[3] - box[1])) {
          const cy = (box[1] + box[3]) / 2;
          const ok = riders.every((l) => {
            const b = leafBox(l);
            if (!b || (l.chars || []).length > 2) return false;
            const bw = b[2] - b[0], bh = b[3] - b[1], cx = (b[0] + b[2]) / 2;
            return bw < 20 && bh < 20 && b[1] - 2 < cy && b[3] + 2 > cy && Math.min(Math.abs(cx - box[0]), Math.abs(cx - box[2])) < 16;
          });
          if (ok) out = { axis: 'h', main, riders, box };
        }
      }
    }
    // 部品は書き換えずに作り直すので、一度調べた結果は使い回せる
    Object.defineProperty(obj, '_span', { value: out, enumerable: false });
    return out;
  }
  /** 'h' | 'v' | 'seg' | null: 長さだけ変えられる線か */
  function lineKind(obj) {
    if (obj.leaves.length === 1) {
      const l = obj.leaves[0];
      if (l.kind !== 'path' || l.raster) return null;
      if (l.shape && (l.shape.type === 'line' || l.shape.type === 'arrow')) return 'seg';
      if (l.stroke && !l.fill && l.segs.length === 2 && l.segs[1][0] === 'L') return 'seg';
    }
    const s = lineSpan(obj);
    return s ? s.axis : null;
  }

  function segEnds(obj) {
    const l = obj.leaves[0];
    if (l.shape) return l.shape.pts;
    const f = fullCtm(l);
    return [apply(f, l.segs[0][1], l.segs[0][2]), apply(f, l.segs[1][1], l.segs[1][2])];
  }
  function setSegEnds(obj, pts) {
    const l = obj.leaves[0];
    const next = l.shape ? shapeLeaf({ ...l.shape, pts }, l) : { ...bakePath(l), segs: [['M', ...pts[0]], ['L', ...pts[1]]] };
    // 端点を動かした線は元のクリップの外へ出るため、クリップは外す
    if (!l.shape) next.st = { ...next.st, clips: [] };
    return { ...obj, leaves: [next], _box: undefined };
  }

  /** 波線の輪郭を上下2本の曲線として読み、周期単位で増減する */
  function stretchRibbon(leaf, x0, x1, X0, X1) {
    const subs = flatten(leaf.segs, I, 10).filter((s) => s.length > 2);
    if (subs.length !== 1 || !leaf.fill || leaf.stroke) return null;
    const pts = subs[0];
    const bb = bboxOfPoints(pts);
    const W = bb[2] - bb[0], H = bb[3] - bb[1];
    if (W < 12 || H < 0.8) return null;
    const step = 0.3, n = Math.max(24, Math.round(W / step));
    const top = new Array(n + 1).fill(-Infinity), bot = new Array(n + 1).fill(Infinity);
    for (let k = 0; k < pts.length; k++) {
      let [ax, ay] = pts[k], [bx, by] = pts[(k + 1) % pts.length];
      if (ax > bx) [ax, ay, bx, by] = [bx, by, ax, ay];
      const i0 = Math.ceil((ax - bb[0]) / W * n - 1e-6), i1 = Math.floor((bx - bb[0]) / W * n + 1e-6);
      for (let i = Math.max(0, i0); i <= Math.min(n, i1); i++) {
        const x = bb[0] + W * i / n;
        const y = bx - ax < 1e-9 ? ay : ay + (by - ay) * (x - ax) / (bx - ax);
        if (y > top[i]) top[i] = y;
        if (y < bot[i]) bot[i] = y;
      }
    }
    if (top.some((y) => y === -Infinity)) return null;
    const mid = top.map((t, i) => (t + bot[i]) / 2);
    const trend = (i) => mid.slice(0, 8).reduce((a, b) => a + b) / 8 * (1 - i / n) + mid.slice(-8).reduce((a, b) => a + b) / 8 * (i / n);
    const avg = mid.reduce((s, y, i) => s + y - trend(i), 0) / (n + 1);
    const cross = [];
    for (let i = 1; i <= n; i++) {
      const p = mid[i - 1] - trend(i - 1) - avg, q = mid[i] - trend(i) - avg;
      if (p <= 0 && q > 0) cross.push(i);
    }
    if (cross.length < 3) return null;
    const P = (cross[cross.length - 1] - cross[0]) / (cross.length - 1);
    // 左右の端の張り出しはそのまま保つ
    const target = Math.max(6, (X1 - X0) - ((x1 - x0) - W));
    const newX0 = X0 + (bb[0] - x0);
    let k = Math.round((target / W * n - n) / P);
    k = Math.max(k, -(cross.length - 2));
    const c0 = cross[Math.max(0, Math.floor((cross.length - 1 - Math.max(0, -k)) / 2))];
    const idx = [];
    if (k >= 0) {
      for (let i = 0; i < c0; i++) idx.push(i);
      for (let r = 0; r < k; r++) for (let i = 0; i < P; i++) idx.push(c0 + i);
      for (let i = c0; i <= n; i++) idx.push(i);
    } else {
      const c1 = c0 + Math.round(-k * P);
      for (let i = 0; i <= n; i++) if (i < c0 || i >= c1) idx.push(i);
    }
    const slope = (mid[n] - mid[0]) / n;
    const at = (arr, i) => arr[Math.min(n, Math.round(i))];
    const m = idx.length - 1;
    const X = (j) => newX0 + target * j / m;
    // 傾きのある波線でも継ぎ目がずれないよう、元の位置との差だけ補正する
    const fix = (j) => slope * (j - idx[j]);
    const seg = [];
    for (let j = 0; j <= m; j++) seg.push([j ? 'L' : 'M', X(j), at(top, idx[j]) + fix(j)]);
    for (let j = m; j >= 0; j--) seg.push(['L', X(j), at(bot, idx[j]) + fix(j)]);
    seg.push(['Z']);
    return seg;
  }

  /** 1 つのパスに短い線がいくつも入っているとき、線ごとの部品に分ける */
  function splitSubs(leaf) {
    if (leaf.shape || leaf.st.d || leaf.segs.length > 4000) return null;
    const subs = [];
    for (const s of leaf.segs) { if (s[0] === 'M') subs.push([]); if (!subs.length) return null; subs[subs.length - 1].push(s); }
    return subs.length < 3 ? null : subs.map((segs) => ({ ...leaf, segs, _raw: undefined }));
  }
  /** 等間隔に並ぶ短い線でできた点線は、間隔を保ったまま数を増減する */
  function stretchDashes(leaves, axis, A0, A1) {
    if (leaves.length === 1) {
      const subs = splitSubs(leaves[0]), made = subs && stretchDashes(subs, axis, A0, A1);
      if (!made) return null;
      const back = inv(leaves[0].m), ctm = leaves[0].st.ctm, home = inv(ctm);
      return [{ ...leaves[0], st: { ...leaves[0].st, clips: [] }, _raw: undefined, segs: made.flatMap((l) => mapSegs(l.segs, (x, y) => apply(home, ...apply(back, ...apply(mul(ctm, l.m), x, y))))) }];
    }
    if (leaves.length < 3) return null;
    const i = axis === 'h' ? 0 : 1;
    const box = leaves.map((l) => leafBox(l));
    const runs = dashRuns(leaves.map((_, k) => k), box, () => '');
    const run = runs.find((r) => r.axis === i && r.run.length === leaves.length);
    if (!run) return null;
    const first = box[run.run[0]], last = box[run.run[run.run.length - 1]];
    const pitch = (last[i] - first[i]) / (run.run.length - 1), len = first[i + 2] - first[i];
    const count = Math.max(2, Math.round((A1 - A0 - len) / pitch) + 1);
    return Array.from({ length: count }, (_, k) => {
      const src = leaves[run.run[Math.min(k, run.run.length - 1)]], b = leafBox(src);
      const d = A0 + k * pitch - b[i];
      const l = { ...src, m: mul(src.m, axis === 'h' ? [1, 0, 0, 1, d, 0] : [1, 0, 0, 1, 0, d]) };
      return k < run.run.length ? l : { ...l, id: ++leafSeq, isNew: true, annot: undefined };
    });
  }

  /** 線状オブジェクトの範囲を [a0,a1] から [A0,A1] へ。太さは変えない */
  function stretchLine(obj, axis, A0, A1) {
    const span = lineSpan(obj) || { main: obj.leaves, riders: [], box: objBox(obj) };
    const i = axis === 'h' ? 0 : 1;
    const a0 = span.box[i], a1 = span.box[i + 2];
    const f = (p) => A0 + (p - a0) * (A1 - A0) / ((a1 - a0) || 1);
    const map = axis === 'h' ? (x, y) => [f(x), y] : (x, y) => [x, f(y)];
    const dashes = stretchDashes(span.main, axis, A0, A1);
    const main = dashes || span.main.map((l) => {
      if (l.shape && l.shape.type === 'line') return shapeLeaf({ ...l.shape, pts: l.shape.pts.map(([x, y]) => map(x, y)) }, l);
      const baked = bakePath(l);
      const ribbon = axis === 'h' ? stretchRibbon(baked, a0, a1, A0, A1) : null;
      if (ribbon) return { ...baked, segs: ribbon, st: { ...baked.st, clips: [] } };
      return { ...baked, segs: mapSegs(baked.segs, map), st: { ...baked.st, clips: baked.st.clips.map((c) => ({ ...c, segs: mapSegs(c.segs, map) })) } };
    });
    const riders = span.riders.map((l) => {
      const b = leafBox(l), c = (b[i] + b[i + 2]) / 2;
      const d = Math.abs(c - a0) <= Math.abs(c - a1) ? A0 - a0 : A1 - a1;
      return { ...l, m: mul(l.m, axis === 'h' ? [1, 0, 0, 1, d, 0] : [1, 0, 0, 1, 0, d]) };
    });
    const leaves = span.riders.length ? main.concat(riders).sort((p, q) => p.order - q.order) : main;
    return { ...obj, _box: undefined, leaves };
  }

  /* ---------- 新規図形 ---------- */
  function plainState(css, lw, extra) {
    const c = cssRgb(css).map(num).join(' ');
    return { ...INITIAL, fill: { css, ops: [{ s: c + ' rg' }] }, stroke: { css, ops: [{ s: c + ' RG' }] }, lw, J: 1, j: 1, ...extra };
  }
  function ellipseSegs(x0, y0, x1, y1) {
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = Math.abs(x1 - x0) / 2, ry = Math.abs(y1 - y0) / 2, k = 0.5522847;
    return [['M', cx + rx, cy], ['C', cx + rx, cy + k * ry, cx + k * rx, cy + ry, cx, cy + ry], ['C', cx - k * rx, cy + ry, cx - rx, cy + k * ry, cx - rx, cy],
      ['C', cx - rx, cy - k * ry, cx - k * rx, cy - ry, cx, cy - ry], ['C', cx + k * rx, cy - ry, cx + rx, cy - k * ry, cx + rx, cy], ['Z']];
  }
  /** 線種。値は線幅に対する [線, 空き, …] */
  const DASHES = { solid: null, dashed: [4.2, 2.8], dotted: [0.01, 2.3], dashdot: [5, 2.4, 0.01, 2.4] };
  function dashState(st, dash) {
    const a = DASHES[dash];
    if (!a) return { ...st, d: null };
    const w = Math.max(st.lw, 0.6);
    return { ...st, d: { arr: a.map((x) => x * w), ph: 0 }, J: dash === 'dashed' ? 0 : 1 };
  }
  function wavySegs(p, q, lw) {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 0.01, ux = (q[0] - p[0]) / len, uy = (q[1] - p[1]) / len;
    const amp = Math.max(1.1, lw * 1.05), n = Math.max(2, Math.round(len / (amp * 2.6))), h = len / n;
    const at = (t, v) => [p[0] + ux * t - uy * v, p[1] + uy * t + ux * v];
    const segs = [['M', ...p]];
    for (let k = 0; k < n; k++) {
      const v = (k % 2 ? -1 : 1) * amp * 1.36;
      segs.push(['C', ...at((k + 0.36) * h, v), ...at((k + 0.64) * h, v), ...at((k + 1) * h, 0)]);
    }
    return segs;
  }
  /** 透明度。元の指定（合成方法やマスク）は残し、値だけを上書きする。{ ca: 塗り, CA: 線 } */
  function withAlpha(st, alpha) {
    const now = { ca: st.fa, CA: st.sa, ...alpha };
    return { ...st, fa: now.ca, sa: now.CA, gs: st.gs.filter((g) => g.name !== 'alpha').concat({ name: 'alpha', make: now }) };
  }
  /** shape: {type, pts:[[x,y],...], css（線の色。null なら線なし）, lw, dash, fill（塗りの色）, alpha: { ca, CA }} */
  function shapeLeaf(shape, prev) {
    const { type, pts, lw, dash } = shape, css = shape.css || shape.fill;
    const [p, q] = [pts[0], pts[pts.length - 1]];
    let segs, st = plainState(css, lw);
    if (type === 'line' && dash === 'wavy') segs = wavySegs(p, q, lw);
    else if (type === 'line' && dash === 'double') {
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, o = Math.max(0.9, lw * 1.1), nx = -(q[1] - p[1]) / len * o, ny = (q[0] - p[0]) / len * o;
      segs = [['M', p[0] + nx, p[1] + ny], ['L', q[0] + nx, q[1] + ny], ['M', p[0] - nx, p[1] - ny], ['L', q[0] - nx, q[1] - ny]];
      st = { ...st, lw: lw * 0.75 };
    } else if (type === 'line') segs = [['M', ...p], ['L', ...q]];
    else if (type === 'arrow') {
      const a = Math.atan2(q[1] - p[1], q[0] - p[0]), h = Math.max(6, lw * 5);
      segs = [['M', ...p], ['L', ...q], ['M', q[0] - h * Math.cos(a - 0.45), q[1] - h * Math.sin(a - 0.45)], ['L', ...q], ['L', q[0] - h * Math.cos(a + 0.45), q[1] - h * Math.sin(a + 0.45)]];
    } else if (type === 'rect') segs = [['M', ...p], ['L', q[0], p[1]], ['L', ...q], ['L', p[0], q[1]], ['Z']];
    else if (type === 'ellipse') segs = ellipseSegs(p[0], p[1], q[0], q[1]);
    else if (type === 'cross') segs = [['M', ...p], ['L', ...q], ['M', q[0], p[1]], ['L', p[0], q[1]]];
    else if (type === 'triangle' || type === 'check') {
      // 上下左右は画面で見たまま。up はページ座標で上を指す単位ベクトル
      const up = shape.up || [0, 1], across = [up[1], -up[0]];
      const uv = [p, q].map(([x, y]) => [x * across[0] + y * across[1], x * up[0] + y * up[1]]);
      const [l, rt, b, t] = [Math.min(uv[0][0], uv[1][0]), Math.max(uv[0][0], uv[1][0]), Math.min(uv[0][1], uv[1][1]), Math.max(uv[0][1], uv[1][1])];
      const at = (u, v) => [u * across[0] + v * up[0], u * across[1] + v * up[1]];
      segs = type === 'triangle' ? [['M', ...at((l + rt) / 2, t)], ['L', ...at(l, b)], ['L', ...at(rt, b)], ['Z']]
        : [['M', ...at(l, b + (t - b) * 0.45)], ['L', ...at(l + (rt - l) * 0.36, b)], ['L', ...at(rt, t)]];
    } else { // pen / marker: 中点を通る滑らかな曲線
      segs = [['M', ...pts[0]]];
      if (pts.length < 3) segs.push(['L', q[0] + (pts.length < 2 ? 0.01 : 0), q[1]]);
      else {
        let last = pts[0];
        for (let k = 1; k < pts.length - 1; k++) {
          const c = pts[k], e = [(c[0] + pts[k + 1][0]) / 2, (c[1] + pts[k + 1][1]) / 2];
          segs.push(['C', last[0] + 2 / 3 * (c[0] - last[0]), last[1] + 2 / 3 * (c[1] - last[1]), e[0] + 2 / 3 * (c[0] - e[0]), e[1] + 2 / 3 * (c[1] - e[1]), ...e]);
          last = e;
        }
        segs.push(['L', ...q]);
      }
      if (type === 'marker') st = plainState(css, lw, { sa: 0.35, bm: 'Multiply', gs: [{ name: 'gs', make: { CA: 0.35, BM: 'Multiply' } }] });
    }
    if (dash && DASHES[dash] && type !== 'marker') st = dashState(st, dash);
    if (shape.fill) st = { ...st, fill: plainState(shape.fill, 0).fill };
    if (shape.alpha) st = withAlpha(st, shape.alpha);
    return { id: prev ? prev.id : ++leafSeq, kind: 'path', st, m: I, order: prev ? prev.order : 1e9 + leafSeq, segs, fill: !!shape.fill, stroke: !!shape.css, rule: 'nonzero', shape, isNew: true };
  }

  /** 線種を変えられる部品か。'line'（波線・二重線も選べる）| 'path' | null */
  function canDash(obj) {
    if (obj.leaves.length === 1 && obj.leaves[0].shape) { const t = obj.leaves[0].shape.type; return t === 'line' ? 'line' : t === 'marker' ? null : 'path'; }
    if (lineKind(obj)) return 'line';
    return obj.leaves.every((l) => l.kind === 'path' && l.stroke && !l.fill && !l.raster) ? 'path' : null;
  }
  function dashOf(obj) {
    const span = lineSpan(obj);
    const main = span ? span.main : obj.leaves;
    const l = main[0];
    if (l.shape) return l.shape.dash || 'solid';
    const straight = (x) => x.segs.length <= 6;
    if (main.length !== 2 && span && stretchDashes(main, span.axis, ...(span.axis === 'h' ? [span.box[0], span.box[2]] : [span.box[1], span.box[3]]))) return 'dashed';
    const rails = main.length === 1 && l.segs.map((s) => s[0]).join('') === 'MLML';
    if (span && ((main.length === 2 && main.every(straight)) || rails)) return 'double';
    if (l.stroke && l.st.d) return l.st.d.arr[0] < l.st.lw * 1.2 ? 'dotted' : l.st.d.arr.length > 2 ? 'dashdot' : 'dashed';
    return l.segs.length > 10 && (l.fill || (span && l.segs.some((s) => s[0] === 'C'))) ? 'wavy' : 'solid';
  }
  function setDashObj(obj, dash) {
    const kind = canDash(obj);
    if (!kind || (kind === 'path' && !(dash in DASHES))) return obj;
    if (kind === 'path') {
      return { ...obj, _box: undefined, leaves: obj.leaves.map((l) => (l.shape ? shapeLeaf({ ...l.shape, dash }, l) : { ...l, st: dashState(l.st, dash) })) };
    }
    if (obj.leaves.length === 1 && lineKind(obj) === 'seg') {
      const l = obj.leaves[0];
      if (l.shape) return { ...obj, _box: undefined, leaves: [shapeLeaf({ ...l.shape, dash }, l)] };
      const css = l.st.stroke.css || '#d32f2f';
      return { ...obj, _box: undefined, leaves: [shapeLeaf({ type: 'line', pts: segEnds(obj), css, lw: l.st.lw * scaleOf(l.st.ctm), dash }, l)] };
    }
    const span = lineSpan(obj), b = span.box, l = span.main[0], h = span.axis === 'h';
    const t = l.shape ? l.shape.lw : l.stroke ? l.st.lw * scaleOf(l.st.ctm) : Math.min(1.6, (h ? b[3] - b[1] : b[2] - b[0]));
    const mid = h ? (b[1] + b[3]) / 2 : (b[0] + b[2]) / 2;
    const line = shapeLeaf({ type: 'line', pts: h ? [[b[0], mid], [b[2], mid]] : [[mid, b[1]], [mid, b[3]]], css: mainColor(l) || '#d32f2f', lw: Math.max(0.5, t), dash }, l);
    return { ...obj, _box: undefined, leaves: [line].concat(span.riders) };
  }

  /** 画像（スタンプなど）を置く。box はページ座標 */
  function imageLeaf(img, box, m = I) {
    const ctm = [box[2] - box[0], 0, 0, box[3] - box[1], box[0], box[1]];
    return { id: ++leafSeq, kind: 'image', raster: true, img, url: img.url, imgBox: box, st: { ...INITIAL, ctm, cms: [ctm] }, m, order: 1e9 + leafSeq, isNew: true };
  }
  /** 組み直した文字の描画状態。色・透明度だけを元の文字から受け継ぎ、座標は持たない */
  function textState(src, fs) {
    const { fill, stroke, fa, sa, bm, gs, oc, Tr, lw } = src;
    return { ...INITIAL, fill, stroke, fa, sa, bm, gs, oc, Tr: Tr < 3 ? Tr : 0, lw, font: src.font, fs };
  }
  /** 重なり順。front なら最前面、そうでなければ背景のすぐ上へ */
  function reorder(objs, ids, front) {
    const move = objs.filter((o) => ids.includes(o.id)), rest = objs.filter((o) => !ids.includes(o.id));
    if (!move.length || !rest.length) return objs;
    const orders = rest.flatMap((o) => o.leaves.map((l) => l.order));
    const n = move.reduce((s, o) => s + o.leaves.length, 0);
    let at = front ? Math.max(...orders) + 1 : Math.min(...orders) - 0.5;
    const step = front ? 1 : 0.5 / (n + 1);
    if (!front) at += step;
    const next = move.map((o) => ({ ...o, leaves: o.leaves.map((l) => ({ ...l, order: (at += step) - step })) }));
    return front ? rest.concat(next) : next.concat(rest);
  }

  /** 複製した部品。同じ描画元を参照しつつ別の部品として末尾に置く */
  function cloneObj(obj, dx, dy) {
    const c = moveShape(obj, dx, dy);
    return makeObj(c.leaves.map((l) => ({ ...l, id: ++leafSeq, order: 1e9 + leafSeq, isNew: true, annot: undefined, from: undefined })));
  }

  const setWidthObj = (obj, lw) => ({
    ...obj, _box: undefined,
    leaves: obj.leaves.map((l) => l.shape ? shapeLeaf({ ...l.shape, lw }, l)
      : l.kind === 'path' && l.stroke && !l.fill ? { ...l, st: { ...l.st, lw: lw / (scaleOf(l.st.ctm) || 1) }, _raw: undefined } : l)
  });

  /** 注釈の全部品が同じ量だけ平行移動しただけなら [dx, dy]、そうでなければ null */
  function annotShift(leaves, now) {
    let t = null;
    for (const w of leaves) {
      const l = now.get(w.id);
      if (!l) { if (leafBox(w)) return null; continue; }
      if (l.st !== w.st || l.segs !== w.segs || l.show !== w.show || l.fill !== w.fill || l.stroke !== w.stroke || l.kind !== w.kind || l.order !== w.order) return null;
      if (l.m[0] !== 1 || l.m[1] !== 0 || l.m[2] !== 0 || l.m[3] !== 1) return null;
      if (t && Math.hypot(l.m[4] - t[0], l.m[5] - t[1]) > 1e-6) return null;
      t = t || [l.m[4], l.m[5]];
    }
    return t;
  }
  /** 手前へ送った本文が重なる注釈。注釈は本文より必ず上に描かれるので、そのままでは順序を守れない */
  function coveredAnnots(info, was, now) {
    if (!info.annots.length) return [];
    const order = new Map(was.flatMap((o) => o.leaves.map((l) => [l.id, l])));
    const up = now.flatMap((o) => o.leaves).filter((l) => l.order > 1e6 && order.has(l.id) && order.get(l.id).annot === undefined && order.get(l.id).order !== l.order);
    if (!up.length) return [];
    const at = new Map(now.flatMap((o) => o.leaves.map((l) => [l.id, l])));
    return info.annots.filter((a) => a.leaves.some((w) => {
      const l = at.get(w.id), b = l && leafBox(l);
      return b && up.some((u) => { const c = leafBox(u); return u.order > l.order && c && b[0] < c[2] && b[2] > c[0] && b[1] < c[3] && b[3] > c[1]; });
    }));
  }
  /** 注釈を注釈のまま動かす（コメントや返信を保つ） */
  function shiftAnnot(ctx, d, [dx, dy]) {
    const move = (key) => {
      const a = dictGet(ctx, d, key);
      if (!(a instanceof L().PDFArray)) return;
      const v = a.asArray().map((x) => deref(ctx, x));
      if (v.length && v[0] instanceof L().PDFArray) d.set(nm(key), ctx.obj(v.map((q) => numbers(ctx, q).map((n, i) => n + (i % 2 ? dy : dx)))));
      else d.set(nm(key), ctx.obj(numbers(ctx, a).map((n, i) => n + (i % 2 ? dy : dx))));
    };
    ['Rect', 'QuadPoints', 'InkList', 'Vertices', 'L', 'CL'].forEach(move);
    // iPhone が独自に持つ編集用データは元の位置のままなので外す（見た目は AP が持つ）
    d.delete(nm('AAPL:AKExtras'));
  }
  /** 注釈から普通の描画に変わり、コメント本文が残らなくなる注釈の数 */
  function lostComments(pages, state, initial) {
    let n = 0;
    for (const info of pages) {
      if (state[info.index] === initial[info.index]) continue;
      const now = new Map();
      state[info.index].forEach((o) => o.leaves.forEach((l) => now.set(l.id, l)));
      for (const a of info.annots) {
        if (!a.comment || !a.leaves.some((l) => now.has(l.id))) continue;
        if (!annotShift(a.leaves, now)) n++;
      }
    }
    return n;
  }

  /* ---------- 保存 ---------- */
  /**
   * bytes: 元 PDF、pages: parsePage の結果、state: ページごとのオブジェクト配列、
   * initial: 読み込み直後のオブジェクト配列、fonts: 使う追加フォント key → bytes
   */
  async function savePdf({ bytes, pages, state, initial, fonts, fontkit }) {
    const doc = await L().PDFDocument.load(bytes, { updateMetadata: false });
    const ctx = doc.context;
    const fontRefs = {};
    for (const key of Object.keys(fonts || {})) {
      if (fontkit) doc.registerFontkit(fontkit);
      const f = await doc.embedFont(fonts[key], { subset: true, features: { liga: false, calt: false, kern: false, clig: false } });
      fontRefs[key] = { ref: f.ref, encode: (t) => f.encodeText(t).toString() };
    }
    // 追加した部品が使う透明度と画像を、保存先の PDF に登録する
    const made = new Map();
    const settle = async (leaf) => {
      let out = leaf;
      if (leaf.st.gs.some((g) => g.make)) {
        out = { ...out, st: { ...leaf.st, gs: leaf.st.gs.map((g) => {
          if (!g.make) return g;
          const key = JSON.stringify(g.make);
          if (!made.has(key)) made.set(key, ctx.register(ctx.obj({ Type: 'ExtGState', ...g.make })));
          return { name: 'gs', raw: made.get(key) };
        }) } };
      }
      if (leaf.img) {
        if (!made.has(leaf.img)) made.set(leaf.img, (await (leaf.img.type === 'image/jpeg' ? doc.embedJpg(leaf.img.bytes) : doc.embedPng(leaf.img.bytes))).ref);
        out = { ...out, raw: made.get(leaf.img), name: 'Im' };
      }
      return out;
    };

    // 使われなくなったかもしれない参照。最後にまとめて数え、どこからも使われていないものだけ消す
    const suspects = [];
    const dropUnused = (ref) => { if (ref instanceof L().PDFRef) suspects.push(ref); };
    const sweep = () => {
      if (!suspects.length) return;
      const uses = new Map();
      const walk = (v, d) => {
        if (v instanceof L().PDFRef) uses.set(v, (uses.get(v) || 0) + d);
        else if (v instanceof L().PDFArray) v.asArray().forEach((x) => walk(x, d));
        else if (v instanceof L().PDFDict) v.values().forEach((x) => walk(x, d));
        else if (v && v.dict instanceof L().PDFDict) v.dict.values().forEach((x) => walk(x, d));
      };
      for (const [, v] of ctx.enumerateIndirectObjects()) walk(v, 1);
      for (const ref of suspects) {
        const v = ctx.lookup(ref);
        if (!v || uses.get(ref) > 0) continue;
        walk(v, -1);
        ctx.delete(ref);
      }
    };
    const refsOf = (node) => {
      const raw = node.get(nm('Contents'));
      const v = deref(ctx, raw);
      const list = raw instanceof L().PDFRef ? [raw] : [];
      if (v instanceof L().PDFArray) v.asArray().forEach((r) => { if (r instanceof L().PDFRef) list.push(r); });
      return list;
    };
    const changed = [];
    for (const info of pages) {
      const now = state[info.index], was = initial[info.index];
      if (now === was) continue;
      changed.push(info.index);
      const node = doc.getPage(info.index).node;
      const wasLeaves = new Map(), nowLeaves = new Map();
      was.forEach((o) => o.leaves.forEach((l) => wasLeaves.set(l.id, l)));
      now.forEach((o) => o.leaves.forEach((l) => nowLeaves.set(l.id, l)));

      // 触った注釈だけをページ本体の描画に置き換え、触っていない注釈はそのまま残す
      // 注釈から来た部品かどうかは、読み込んだときの部品で決める（編集で作り直した leaf は印を持たない）
      const annotOf = (l) => (wasLeaves.has(l.id) ? wasLeaves.get(l.id).annot : undefined);
      const touched = new Set();
      wasLeaves.forEach((l, id) => { if (l.annot !== undefined && nowLeaves.get(id) !== l) touched.add(l.annot); });
      const kept = new Map();
      touched.forEach((k) => {
        const t = annotShift(info.annots.find((a) => a.k === k).leaves, nowLeaves);
        if (t) { kept.set(k, t); touched.delete(k); }
      });
      coveredAnnots(info, was, now).forEach((a) => { if (!a.comment) { kept.delete(a.k); touched.add(a.k); } });
      const extra = [...nowLeaves.values()].filter((l) => (annotOf(l) !== undefined ? touched.has(annotOf(l)) : !wasLeaves.has(l.id))).sort((a, b) => a.order - b.order);

      // 余分な Q があるページは、q で包むと元の座標が変わるので、書き足しだけでも本文ごと書き直す。
      // 解析しきれなかったページは、書き直すと内容が欠けるので元の命令列を残す
      const canRewrite = !info.error && !info.lock;
      const bodyChanged = [...wasLeaves.values()].some((l) => l.annot === undefined && nowLeaves.get(l.id) !== l) || (canRewrite && extra.some((l) => info.track.under > 0 || l.order < 1e6));

      const sink = new ResourceSink(ctx, node.Resources());
      const parts = [];
      let list = extra;
      if (bodyChanged) {
        // 本文も書き直すときは、書き足した部品や描画に変えた注釈と合わせて、重なり順に書く
        list = info.leaves.filter((l) => !wasLeaves.has(l.id)).concat([...nowLeaves.values()].filter((l) => annotOf(l) === undefined && wasLeaves.has(l.id)), extra);
        list.sort((a, b) => a.order - b.order);
      }
      for (const l of list) parts.push(emitLeaf(await settle(l), sink, fontRefs));
      const newStream = ctx.register(ctx.flateStream(latin1Bytes(parts.join('\n'))));

      if (bodyChanged) {
        const old = refsOf(node);
        node.set(nm('Contents'), newStream);
        // 消した内容がファイルに残らないよう、使われなくなった古いストリームを削除する。
        // 配列が中身を参照しているので、配列、中身の順に調べる
        old.forEach(dropUnused);
        node.set(nm('Resources'), sink.dict());
      } else if (extra.length) {
        // 元の命令列で q と Q の数が合っていなくても、書き足しに座標のずれを持ち込まない
        const open = ctx.register(ctx.flateStream('q\n'.repeat(1 + info.track.under))), close = ctx.register(ctx.flateStream('\n' + 'Q\n'.repeat(1 + info.track.open)));
        const raw = node.get(nm('Contents'));
        const v = deref(ctx, raw);
        const old = v instanceof L().PDFArray ? v.asArray() : raw ? [raw] : [];
        node.set(nm('Contents'), ctx.obj([open, ...old, close, newStream]));
        node.set(nm('Resources'), sink.dict());
      }
      kept.forEach((t, k) => shiftAnnot(ctx, deref(ctx, deref(ctx, node.get(nm('Annots'))).get(k)), t));
      if (touched.size) {
        const list = deref(ctx, node.get(nm('Annots'))).asArray();
        const drop = new Set();
        touched.forEach((k) => {
          drop.add(list[k]);
          const d = deref(ctx, list[k]);
          const pop = d && d.get(nm('Popup'));
          if (pop) drop.add(pop);
        });
        node.set(nm('Annots'), ctx.obj(list.filter((r) => !drop.has(r))));
        const apRefs = [];
        drop.forEach((r) => {
          const d = deref(ctx, r);
          const ap = d && d.get ? dictGet(ctx, d, 'AP') : null;
          if (ap && ap.values) apRefs.push(...ap.values());
          if (r instanceof L().PDFRef) ctx.delete(r);
        });
        apRefs.forEach(dropUnused);
      }
    }
    sweep();
    const out = await doc.save({ updateFieldAppearances: false, useObjectStreams: true });
    return { bytes: out, changed };
  }

  function addPageTo(doc, box, content, sink) {
    const ctx = doc.context;
    const p = doc.addPage([1, 1]);
    p.node.set(nm('MediaBox'), ctx.obj(box));
    p.node.delete(nm('CropBox'));
    p.node.set(nm('Contents'), ctx.register(ctx.stream(latin1Bytes(content))));
    p.node.set(nm('Resources'), sink.dict());
    return doc.getPageCount();
  }
  const freeLeaves = (info) => info.leaves.filter((l) => !l.locked);

  /**
   * 表示と文字の読み取りに使う派生 PDF。1 回の書き出しで次の 3 種類をまとめて作る。
   *   各ページ: 背景だけを残したもの / rasters: 画像部品を 1 つずつ描くページ / probes: 文字の幅と輪郭を調べるページ
   * ページを書き直すときは固定した文字の位置も要るので、動かせる部品のあるページと、
   * 書き足しでも書き直すページ（余分な Q がある）では、固定した文字も含めて調べる。
   */
  async function buildWorkPdf(bytes, pages) {
    const doc = await L().PDFDocument.load(bytes, { updateMetadata: false });
    const ctx = doc.context;
    const own = doc.getPages();                     // ページを足すたびに一覧が作り直されるので、先に取っておく
    const rasters = [], probes = [];
    let seen = 0;
    const probe = (info, leaves) => {
      const texts = leaves.filter((l) => l.kind === 'text' && !l.st.font.fixed);
      if (!texts.length) return;
      const sink = new ResourceSink(ctx);
      const c = texts.map((l) => 'BT /' + sink.use('Font', l.st.font.name, l.st.font.raw) + ' ' + num(l.st.fs || 1) + ' Tf ' + serTok(l.show) + ' TJ ET').join('\n');
      probes.push({ pageNo: addPageTo(doc, [0, 0, 100, 100], c, sink), texts, index: info.index });
    };
    for (const info of pages) {
      if (++seen % 8 === 0) await new Promise((r) => setTimeout(r, 0));      // 長い PDF でも画面を止めない
      const free = freeLeaves(info), noted = info.annots.flatMap((a) => a.leaves);
      const node = own[info.index].node;
      const base = node.Resources();
      if (info.annots.length) {
        const hide = new Set(info.annots.map((a) => a.k));
        node.set(nm('Annots'), ctx.obj(deref(ctx, node.get(nm('Annots'))).asArray().filter((_, k) => !hide.has(k))));
      }
      if (free.length) {
        const sink = new ResourceSink(ctx, base);
        const content = info.leaves.filter((l) => l.locked).map((l) => emitLeaf(l, sink)).join('\n');
        node.set(nm('Contents'), ctx.register(ctx.stream(latin1Bytes(content))));
        node.set(nm('Resources'), sink.dict());
      }
      for (const l of free.concat(noted)) {
        if (!l.raster || l.kind === 'text') continue;
        const b = rawBox(l, info.box);
        if (!b || b[2] - b[0] <= 0 || b[3] - b[1] <= 0) continue;
        const sink = new ResourceSink(ctx, base);
        rasters.push({ pageNo: addPageTo(doc, b, emitLeaf(l, sink), sink), leaf: l, box: b, index: info.index });
      }
      if (!info.lock && (free.length || info.track.under > 0)) probe(info, info.leaves);
      probe(info, noted);
    }
    return { bytes: await doc.save({ updateFieldAppearances: false, useObjectStreams: false }), rasters, probes };
  }

  /** フォント辞書から、文字コードの幅（バイト数）と名前を調べる */
  function fontInfo(pdfDoc, raw) {
    const ctx = pdfDoc.context;
    const d = deref(ctx, raw);
    if (!d || !d.get) return { bytes: 0, name: '', embedded: false };
    const sub = nameOf(dictGet(ctx, d, 'Subtype'));
    const enc = dictGet(ctx, d, 'Encoding');
    const name = nameOf(dictGet(ctx, d, 'BaseFont')).replace(/^[A-Z]{6}\+/, '');
    const kids = dictGet(ctx, d, 'DescendantFonts');
    const desc = dictGet(ctx, kids instanceof L().PDFArray ? deref(ctx, kids.get(0)) : d, 'FontDescriptor');
    const embedded = sub === 'Type3' || ['FontFile', 'FontFile2', 'FontFile3'].some((k) => dictGet(ctx, desc, k));
    if (sub === 'Type0') return { bytes: nameOf(enc) === 'Identity-H' ? 2 : 0, name, embedded };
    return { bytes: sub === 'Type3' ? 0 : 1, name, embedded };
  }

  global.PdfEditModel = {
    I, WHITE, mul, inv, apply, scaleOf, isIdentity, transformBox, unionBox, area, contains, bboxOfPoints,
    stringBytes, parsePage, buildObjects, groupLeaves, makeObj, rawBox, leafBox, objBox, fullCtm, lineScale,
    segsD, mapSegs, flatten, transformObj, moveShape, lineKind, lineSpan, segEnds, setSegEnds, stretchLine, shapeLeaf, cloneObj, setWidthObj,
    bakePath, thinH, isContainer, mainColor, canDash, setDashObj, dashOf, imageLeaf, textState, reorder, INITIAL,
    savePdf, buildWorkPdf, lostComments, coveredAnnots, fontInfo, plainState, withAlpha, deref, dictGet, nameOf, nextLeafId: () => ++leafSeq,
    /** 復元した部品の番号と重ならないように、次の番号を進める */
    skipLeafIds: (n) => { leafSeq = Math.max(leafSeq, n); }
  };
})(typeof window !== 'undefined' ? window : globalThis);
