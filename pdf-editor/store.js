/* PDF 注釈エディター 作業の保管（自動保存・復元・JSON バックアップ） v3.4.1 */
/*
 * 元の PDF はそのまま、編集は「読み込んだ直後の部品との差」として保管する。
 * 部品は元の PDF の中身を参照しているので、変わっていない部分は「何ページの何番目の部品のどこ」という印に置き換え、
 * 復元するときに同じ PDF をもう一度解析して、その場所につなぎ直す。
 */
(() => {
  'use strict';

  const M = window.PdfEditModel, PE = window.PdfEditor;
  const { app, bus, emit, toast, hooks } = PE;
  const $ = (id) => document.getElementById(id);
  const suite = () => window.KonLabT3 && window.KonLabT3.Cache;

  /* ================= 端末の中の保管場所 ================= */
  const STORES = { parts: true, fonts: true, files: false, works: false, sessions: false };   // true: 番号を自動で振る
  let opening = null;
  function openDb() {
    if (!opening) opening = new Promise((res, rej) => {
      const r = indexedDB.open('web-tools-pdf-editor', 2);
      r.onupgradeneeded = () => { for (const n of Object.keys(STORES)) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n, { keyPath: 'id', autoIncrement: STORES[n] }); };
      r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = null; }; r.result.onclose = () => { opening = null; }; res(r.result); };
      r.onerror = () => { opening = null; rej(r.error); };
      r.onblocked = () => { opening = null; rej(new Error('ほかのタブを閉じてから、もう一度開いてください')); };
    });
    return opening;
  }
  /** fn に object store を渡して 1 回の処理をする。結果は最後の要求の値 */
  async function db(mode, fn, name = 'parts') {
    const d = await openDb();
    return new Promise((res, rej) => {
      const t = d.transaction(name, mode), q = fn(t.objectStore(name));
      t.oncomplete = () => res(q && q.result);
      t.onerror = t.onabort = () => rej(t.error || new Error('保存できませんでした'));
    });
  }
  const readAll = (name) => db('readonly', (s) => s.getAll(), name);

  /* ================= 編集内容 ⇄ データ ================= */
  const allLeaves = (info) => info.leaves.concat(info.annots.flatMap((a) => a.leaves));
  /** 解析のしかたが変わって番号がずれていないかを確かめるための目印 */
  function printOf(info, objs) {
    let h = 7;
    const add = (v) => { h = (h * 31 + v) | 0; };
    for (const l of allLeaves(info)) { add(l.kind.charCodeAt(0)); add(l.st.ctm.reduce((a, v) => a + Math.round(v * 8), 0)); add(l.segs ? l.segs.length : 0); }
    for (const o of objs) add(o.leaves.length);
    return `${allLeaves(info).length}.${objs.length}.${h >>> 0}`;
  }
  const isPdfObj = (v) => v instanceof PDFLib.PDFObject;
  const SKIP = new Set(['id', '_raw', '_box', '_span']);
  const plain = (v) => v && typeof v === 'object' && !isPdfObj(v) && !(v instanceof Uint8Array) && !(v instanceof Map);

  function encoder(doc) {
    const known = new Map(), pages = new Set(), urls = new Map(), blobs = [], images = new Map(), used = new Set(), ids = new Map();
    const learn = (v, path, depth) => {
      if (!v || typeof v !== 'object' || known.has(v)) return;
      known.set(v, path);
      if (depth > 4 || !plain(v)) return;
      for (const k of Object.keys(v)) if (!SKIP.has(k) && k !== 'fm') learn(v[k], path.concat(k), depth + 1);
    };
    /** そのページの、元の部品とその中身を引けるようにする */
    const index = (k) => {
      if (pages.has(k) || !doc.infos[k]) return;
      pages.add(k);
      allLeaves(doc.infos[k]).forEach((l, i) => {
        ids.set(l.id, [k, i]);
        if (l.url) urls.set(l.url, [k, i]);
        for (const key of Object.keys(l)) if (!SKIP.has(key) && key !== 'fm') {
          const v = l[key];
          if (key === 'segs' || key === 'chars' || key === 'show') { if (v && !known.has(v)) known.set(v, [k, i, key]); } else learn(v, [k, i, key], 0);
        }
      });
    };
    const font = new Map([...doc.fontMaps].map(([key, fm]) => [fm, key]));
    const ref = (path) => { used.add(path[0]); return { $r: path }; };
    const value = (v) => {
      if (v === undefined) return { $u: 1 };
      if (v === null || typeof v !== 'object') return Number.isFinite(v) || typeof v !== 'number' ? v : null;
      if (known.has(v)) return ref(known.get(v));
      if (font.has(v)) return { $f: font.get(v) };
      if (v instanceof PDFLib.PDFRef) return { $p: [v.objectNumber, v.generationNumber] };
      if (v instanceof Uint8Array) { blobs.push(v); return { $b: blobs.length - 1 }; }
      if (isPdfObj(v) || v instanceof Map) throw new Error('保存できない部品があります');
      if (Array.isArray(v)) return v.map(value);
      const out = {};
      for (const k of Object.keys(v)) if (!SKIP.has(k) && v[k] !== undefined) out[k] = value(v[k]);
      return out;
    };
    const image = (img) => { if (!images.has(img)) images.set(img, { $i: value(img.bytes).$b, type: img.type }); return images.get(img); };
    const idRef = (id) => { const at = ids.get(id); if (at) used.add(at[0]); return at || null; };
    const leaf = (l, k) => {
      const at = ids.get(l.id), orig = at && allLeaves(doc.infos[at[0]])[at[1]];
      if (orig === l) return { b: ref(at).$r };
      const v = {};
      for (const key of Object.keys(l)) {
        if (SKIP.has(key) || l[key] === undefined) continue;
        if (key === 'img') v.img = image(l.img);
        else if (key === 'url') { if (!l.img && urls.has(l.url)) v.url = { $o: ref(urls.get(l.url)).$r }; } else if (key === 'from') v.from = { $l: l.from.map(idRef).filter(Boolean) };
        else v[key] = value(l[key]);
      }
      return at ? { b: ref(at).$r, v } : { v };
    };
    return {
      page(k) {
        index(k);
        const was = doc.initial[k], at = new Map(was.map((o, i) => [o.id, i]));
        const objs = doc.state[k].map((o) => {
          if (was[at.get(o.id)] === o) return at.get(o.id);
          // ほかのページから写した部品は、写した元のページの中身を指していることがある
          o.leaves.forEach((l) => { if (l.home !== undefined) index(l.home); });
          const out = { l: o.leaves.map((l) => leaf(l, k)) };
          if (at.has(o.id)) out.i = at.get(o.id);
          if (o.added) out.added = true;
          if (o.annot !== undefined) out.annot = o.annot;
          if (o.parts) { const pos = new Map(o.leaves.map((l, i) => [l.id, i])); out.parts = o.parts.map((p) => p.map((id) => pos.get(id)).filter((x) => x !== undefined)); }
          return out;
        });
        return { k, objs };
      },
      prints: () => [...used].map((k) => [k, printOf(doc.infos[k], doc.initial[k])]),
      blobs
    };
  }
  /** 文書の編集内容。編集がなければ null */
  function encode(doc) {
    if (!doc.loaded) return doc.edits;
    const changed = doc.state.map((s, k) => (s !== doc.initial[k] ? k : -1)).filter((k) => k >= 0);
    if (!changed.length && !doc.hidden.size && !doc.locked.size) return doc.lostEdits || null;
    const e = encoder(doc), pages = changed.map((k) => e.page(k));
    const marks = (set) => doc.state.flatMap((objs, k) => objs.map((o, i) => (set.has(o.id) ? [k, i] : null)).filter(Boolean));
    const flags = { hidden: marks(doc.hidden), locked: marks(doc.locked) };
    const need = new Map(e.prints());
    changed.concat(flags.hidden.map((x) => x[0]), flags.locked.map((x) => x[0])).forEach((k) => { if (doc.ready[k]) need.set(k, printOf(doc.infos[k], doc.initial[k])); });
    return { v: 1, prints: [...need], pages, ...flags, dirty: doc.state !== doc.savedState, blobs: e.blobs };
  }

  /** 解析し直した文書に、保管していた編集を戻す */
  async function restore(doc) {
    const e = doc.edits;
    doc.edits = null;
    try {
      const all = new Map(), lost = [];                           // 中身の合わないページは all に入れず、そこを使う編集だけを諦める
      for (const [k, print] of e.prints) {
        if (!doc.infos[k]) continue;
        await PE.resolvePage(doc, k);
        if (printOf(doc.infos[k], doc.initial[k]) === print) all.set(k, allLeaves(doc.infos[k]));
      }
      const at = (path) => path.slice(1).reduce((v, key) => v[key], all.get(path[0]));
      const images = new Map();
      let top = 0;
      const value = (v) => {
        if (v === null || typeof v !== 'object') return v;
        if (Array.isArray(v)) return v.map(value);
        if (v.$u) return undefined;
        if (v.$r) return at(v.$r);
        if (v.$f !== undefined) return doc.fontMaps.get(v.$f);
        if (v.$p) return PDFLib.PDFRef.of(...v.$p);
        if (v.$b !== undefined) return e.blobs[v.$b];
        const out = {};
        for (const k of Object.keys(v)) out[k] = value(v[k]);
        return out;
      };
      const image = (q) => {
        if (!images.has(q.$i)) { const bytes = e.blobs[q.$i]; images.set(q.$i, { bytes, type: q.type, url: URL.createObjectURL(new Blob([bytes], { type: q.type })) }); }
        return images.get(q.$i);
      };
      const leaf = (q) => {
        const orig = q.b ? at(q.b) : null;
        if (orig && !q.v) return orig;
        const out = { id: orig ? orig.id : M.nextLeafId() };
        for (const key of Object.keys(q.v)) {
          const v = q.v[key];
          if (key === 'img') { out.img = image(v); out.url = out.img.url; } else if (key === 'url') out.url = at(v.$o).url;
          else if (key === 'from') out.from = v.$l.map((p) => at(p).id);
          else out[key] = value(v);
        }
        if (out.order > 1e9) top = Math.max(top, out.order - 1e9);
        return out;
      };
      const state = doc.state.slice();
      const page = ({ k, objs }) => {
        const was = doc.initial[k];
        if (!all.has(k)) throw new Error('mismatch');
        return objs.map((q) => {
          if (typeof q === 'number') return was[q];
          const leaves = q.l.map(leaf), extra = {};
          if (q.added) extra.added = true;
          if (q.annot !== undefined) extra.annot = q.annot;
          if (q.parts) extra.parts = q.parts.map((p) => p.map((i) => leaves[i].id));
          const o = M.makeObj(leaves, extra);
          if (q.i !== undefined) o.id = was[q.i].id;
          return o;
        });
      };
      for (const p of e.pages) { try { state[p.k] = page(p); } catch (err) { if (e.baked) throw err; console.warn(`${p.k + 1} ページ目の編集を戻せませんでした`, err); lost.push(p); } }
      if (lost.length && lost.length === e.pages.length) throw new Error('mismatch');
      M.skipLeafIds(Math.ceil(top) + 1);                          // このあと足す部品が、必ず手前に来るようにする
      if (e.pages.length) doc.state = state;
      if (lost.length) {
        doc.lostEdits = { ...e, pages: lost, hidden: [], locked: [] };
        toast(`「${doc.name}」の ${lost.map((p) => p.k + 1).join('、')} ページ目は、前回の編集を戻せませんでした。戻せなかった分は「最近の作業」に残します`, 'error', 8000);
      }
      doc.savedState = e.dirty ? doc.savedState : doc.state;
      for (const key of ['hidden', 'locked']) doc[key] = new Set((e[key] || []).filter(([k]) => all.has(k)).map(([k, i]) => state[k][i] && state[k][i].id).filter(Boolean));
      doc.kept = { state: doc.state, flags: flagsOf(doc) };
    } catch (err) {
      console.warn('編集を戻せませんでした', err);
      // 解析のしかたが変わって番号が合わないときは、できあがりの PDF があればそれを開く
      if (e.baked) { doc.bytes = e.baked; doc.sha = null; throw Object.assign(new Error('rebuild'), { rebuild: true }); }
      doc.lostEdits = e;
      toast(`「${doc.name}」の前回の編集は、このツールの更新により戻せませんでした。元の PDF を開きます`, 'error', 8000);
    }
  }
  hooks.restore = restore;
  const flagsOf = (doc) => [...doc.hidden].join() + '|' + [...doc.locked].join();

  /* ================= 自動保存 ================= */
  const KEEP = { mb: 300, days: 14 };
  const conf = () => ({ on: true, reopen: true, ...KEEP, ...PE.prefs().keep });
  const stemOf = (n) => PE.units.stem(n);
  const setConf = (x) => { PE.savePrefs({ keep: { ...conf(), ...x } }); tell({}); };
  const enabled = () => conf().on && !!window.indexedDB && !(suite() && !suite().isEnabled());
  // 設定を変えたり残した作業を消したりしたことを、ほかのタブにも知らせる
  const radio = window.BroadcastChannel ? new BroadcastChannel('pdf-editor') : null;
  const tell = (x) => { if (radio) radio.postMessage({ keep: conf(), ...x }); };
  const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let session = null, ready = null, trouble = '';
  async function sha(bytes) {
    if (!crypto.subtle) return `${bytes.length}-${uid()}`;
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  // 1 つのタブが 1 つの作業を受け持つ。開いているタブの作業を、別のタブが横取りしないようにする
  async function claim(id, tries = 1) {
    if (!navigator.locks) return true;
    const got = await new Promise((res) => { navigator.locks.request('pdf-editor-' + id, { ifAvailable: true }, (l) => { res(!!l); return l ? new Promise(() => {}) : null; }).catch(() => res(true)); });
    if (got || tries < 2) return got;
    await new Promise((r) => setTimeout(r, 150));               // 読み直した直後は、前のページがまだ手放していないことがある
    return claim(id, tries - 1);
  }
  async function begin() {
    let mine = null;
    try { mine = sessionStorage.getItem('pdf-editor-session'); } catch (_) { /* 使えなくても続ける */ }
    const list = enabled() ? (await readAll('sessions')).filter((s) => s.docs.length || s.refs.length).sort((a, b) => b.updated - a.updated) : [];
    const own = list.find((s) => s.id === mine), last = own || list[0];
    const found = last && await claim(last.id, own ? 8 : 1) ? last : null;
    session = found ? found.id : uid();
    if (!found) await claim(session);
    try { sessionStorage.setItem('pdf-editor-session', session); } catch (_) { /* 使えなくても続ける */ }
    return found;
  }

  /** 端末に残すもの。編集を文書ごとに、並びをまとめて書く */
  let timer = 0, running = null, again = false, holding = 0;     // holding: 前回の続きを開いている途中。並びがそろうまで書かない
  const touch = (ms = 700) => { clearTimeout(timer); timer = setTimeout(flush, ms); };
  async function flush() {
    clearTimeout(timer);
    if (holding) return;
    if (!session || !enabled()) { report(); return; }
    if (running) { again = true; return running; }
    running = (async () => {
      do { again = false; await alone(write); } while (again);
    })().catch((e) => { console.warn('自動保存できませんでした', e); trouble = e.name === 'QuotaExceededError' ? 'ブラウザの保存領域が足りないため、自動保存を止めています' : '自動保存できませんでした'; }).finally(() => { running = null; report(); });
    return running;
  }
  /** 別のタブの書き込みや片付けと重ならないようにする */
  const alone = (fn) => (navigator.locks ? navigator.locks.request('pdf-editor-write', fn) : fn());
  /** ほかのタブで開いている作業 */
  async function others() {
    if (!navigator.locks) return new Set();
    const held = new Set((await navigator.locks.query()).held.map((l) => l.name.replace('pdf-editor-', '')));
    return new Set((await readAll('sessions')).filter((s) => s.id !== session && held.has(s.id)).flatMap((s) => s.docs.concat(s.refs)));
  }
  const sizeOf = (d) => d.size || (d.bytes ? d.bytes.length : d.file.size);
  let warned = false;
  async function write() {
    if (!enabled()) return;                                     // 順番を待つ間に切られたら、何も残さない
    const limit = conf().mb * 1048576, items = app.docs.map((d) => [d, 'edit']).concat((PE.refs ? PE.refs.list() : []).map((r) => [r, 'ref']));
    const saved = new Map((await db('readonly', (s) => s.getAllKeys(), 'files')).map((k) => [k, 1]));
    const known = new Set(await db('readonly', (s) => s.getAllKeys(), 'works'));
    let total = 0, left = 0, risky = 0;
    trouble = '';
    const docs = [], refs = [], fits = new Set();
    // 上限に収まらないときは、保存していない編集のあるものを先に残す
    for (const [d] of items.slice().sort((a, b) => PE.isDirty(b[0]) - PE.isDirty(a[0]))) { const size = sizeOf(d); if (total + size <= limit) { total += size; fits.add(d); } }
    for (const [d, role] of items) {
      if (d.closed) continue;
      if (!d.uid) d.uid = uid();
      if (d.loading) { (role === 'edit' ? docs : refs).push(d.uid); touch(); continue; }      // 編集を戻している途中のものは、終わってから
      const size = sizeOf(d);
      if (!fits.has(d)) { left++; if (PE.isDirty(d)) risky++; d.kept = null; continue; }
      if (!d.sha) d.sha = await sha(await PE.units.rawBytes(d));
      if (!saved.has(d.sha)) { const bytes = await PE.units.rawBytes(d); await db('readwrite', (s) => s.put({ id: d.sha, bytes, size, used: Date.now() }), 'files'); saved.set(d.sha, 1); }
      const flags = d.hidden ? flagsOf(d) : '', key = [d.name, d.sections, d.marks, d.role, !!d.unsaved, PE.isDirty(d)];
      const same = known.has(d.uid) && d.kept && d.kept.state === d.state && d.kept.flags === flags && d.kept.key && key.every((v, k) => v === d.kept.key[k]);
      if (!same) {
        const state = d.state, edits = role === 'edit' ? encode(d) : null;
        const rec = { id: d.uid, sha: d.sha, kind: role, role: d.role || '', name: d.name, srcName: d.srcName || d.name, type: d.type || 'application/pdf', size, handle: d.handle || null, stamp: d.stamp || null, sections: d.sections || null, marks: d.marks || null, unsaved: !!d.unsaved, hand: !!d.hand, edits, updated: Date.now() };
        // 戻せなかった編集は、新しい編集で上書きせず、別の作業として残す
        if (d.lostEdits && edits !== d.lostEdits) { const old = { ...rec, id: uid(), name: `${stemOf(d.name)}（戻せなかった編集）`, handle: null, edits: d.lostEdits }; await db('readwrite', (s) => s.put(old), 'works'); d.lostEdits = null; }
        await db('readwrite', (s) => s.put(rec), 'works').catch(async (e) => { if (!rec.handle || e.name !== 'DataCloneError') throw e; rec.handle = null; await db('readwrite', (s) => s.put(rec), 'works'); });
        d.kept = { state, flags, key };
      }
      (role === 'edit' ? docs : refs).push(d.uid);
    }
    if (risky && !warned) toast(`自動保存の上限（${conf().mb} MB）を超えるため、編集中の ${risky} 件を残せません。設定で上限を上げるか、早めに保存してください`, 'warn', 9000);
    warned = risky > 0;
    if (left) trouble = `上限（${conf().mb} MB）を超えるため、${left} 件は残していません`;
    await db('readwrite', (s) => s.put({ id: session, docs, refs, active: app.doc.uid || null, view: PE.refs ? PE.refs.view() : null, updated: Date.now() }), 'sessions');
    await sweep();
  }
  /** 期限の過ぎたものと、上限を超えた分を古い順に消す。開いている作業は消さない */
  async function sweep() {
    const { mb, days } = conf(), now = Date.now();
    const [works, sessions, keys] = await Promise.all([readAll('works'), readAll('sessions'), db('readonly', (s) => s.getAllKeys(), 'files')]);
    const open = new Set(app.docs.concat(PE.refs ? PE.refs.list() : []).map((d) => d.uid));
    const busy = navigator.locks ? new Set((await navigator.locks.query()).held.map((l) => l.name.replace('pdf-editor-', ''))) : new Set();
    const oldS = sessions.filter((s) => s.id !== session && !busy.has(s.id) && now - s.updated > days * 864e5).map((s) => s.id);
    const held = new Set(sessions.filter((s) => s.id === session || busy.has(s.id)).flatMap((s) => s.docs.concat(s.refs)));
    const live = new Set(sessions.filter((s) => !oldS.includes(s.id)).flatMap((s) => s.docs.concat(s.refs)));
    const dead = works.filter((w) => !open.has(w.id) && !held.has(w.id) && (now - w.updated > days * 864e5 || (!live.has(w.id) && !w.unsaved && !(w.hand && w.kind === 'edit') && !(w.edits && w.edits.pages.length))));
    const keep = works.filter((w) => !dead.includes(w)).sort((a, b) => (open.has(b.id) || held.has(b.id)) - (open.has(a.id) || held.has(a.id)) || b.updated - a.updated);
    const files = new Set();
    let total = 0;
    for (const w of keep) {
      const extra = files.has(w.sha) ? 0 : w.size;
      if (total + extra > mb * 1048576 && !open.has(w.id) && !held.has(w.id)) { dead.push(w); continue; }
      files.add(w.sha);
      total += extra;
    }
    if (dead.length) await db('readwrite', (s) => { let q; dead.forEach((w) => { q = s.delete(w.id); }); return q; }, 'works');
    if (oldS.length) await db('readwrite', (s) => { let q; oldS.forEach((id) => { q = s.delete(id); }); return q; }, 'sessions');
    const lost = keys.filter((k) => !files.has(k) && !app.docs.some((d) => d.sha === k));
    if (lost.length) await db('readwrite', (s) => { let q; lost.forEach((k) => { q = s.delete(k); }); return q; }, 'files');
    stats = { total, n: keep.length - dead.filter((w) => keep.includes(w)).length };
  }
  let stats = null;

  /* ---------- 復元 ---------- */
  async function fileOf(id) { const f = await db('readonly', (s) => s.get(id), 'files'); return f ? f.bytes : null; }
  /** 保管した記録から文書を作る。編集は、その文書を表示するときに戻す */
  async function revive(w) {
    const bytes = await fileOf(w.sha);
    // 続けて押されたときも二重に開かないよう、加える直前に確かめる
    if (!bytes || app.docs.some((d) => d.uid === w.id)) return null;
    const doc = PE.addDoc({ bytes, name: w.name, handle: w.handle, stamp: w.stamp });
    Object.assign(doc, { uid: w.id, sha: w.sha, srcName: w.srcName, sections: w.sections, marks: w.marks, edits: w.edits, unsaved: !!w.unsaved, hand: !!w.hand, probed: !!w.sections });
    doc.kept = { state: doc.state, flags: '', key: [w.name, w.sections, w.marks, undefined, !!w.unsaved, PE.isDirty(doc)] };
    return doc;
  }
  async function reopen(s) {
    holding++;
    try { if (running) await running; return await reopenAll(s); } finally { holding--; touch(); }
  }
  async function reopenAll(s) {
    const works = new Map((await readAll('works')).map((w) => [w.id, w])), made = [], used = await others();
    app.docs.forEach((d) => used.add(d.uid));                    // ほかのタブで開いているものは、二重に開かない
    for (const id of s.docs) if (works.has(id) && !used.has(id)) { const d = await revive(works.get(id)); if (d) made.push(d); }
    for (const id of s.refs) { const w = works.get(id), bytes = w && await fileOf(w.sha); if (bytes) PE.refs.add({ uid: used.has(id) ? undefined : w.id, sha: w.sha, name: w.name, role: w.role, type: w.type, bytes, sections: w.sections, marks: w.marks }); }
    if (s.view && PE.refs) PE.refs.setView(s.view);
    if (!made.length) { emit('docs'); return 0; }
    await PE.activate(made.find((d) => d.uid === s.active) || made[0]);
    return made.length;
  }
  async function reopenWork(id) {
    const had = app.docs.find((d) => d.uid === id);
    if (had) { PE.activate(had); return; }
    if ((await others()).has(id)) { toast('この作業は、別のタブで開いています', 'warn'); listRecent(); return; }
    const w = (await readAll('works')).find((x) => x.id === id), d = w && await revive(w);
    if (d) { touch(0); await PE.activate(d); } else if (!app.docs.some((x) => x.uid === id)) toast('この作業はもう残っていません', 'warn');
    listRecent();
  }
  async function forget(ids) {
    await alone(async () => {
      const used = await others();
      if (ids.some((id) => used.has(id))) { toast('この作業は、別のタブで開いているため消せません', 'warn'); return; }
      await db('readwrite', (s) => { let q; ids.forEach((id) => { q = s.delete(id); }); return q; }, 'works');
      await sweep();
    });
    listRecent();
    report();
  }

  /* ---------- 画面 ---------- */
  const when = (t) => new Date(t).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  async function listRecent() {
    const { h, iconBtn, mb } = PE.panel;
    let list = [], used = new Set();
    try { if (enabled()) used = await others(); if (enabled()) list = (await readAll('works')).filter((w) => w.kind === 'edit' && !app.docs.some((d) => d.uid === w.id)).sort((a, b) => b.updated - a.updated); } catch (_) { /* 読めなければ出さない */ }
    $('pe-recent').hidden = !list.length;
    $('pe-recent-count').textContent = `最近の作業（${list.length}）`;
    $('pe-recent-list').replaceChildren(...list.slice(0, 40).map((w) => h('div', { class: 'pe-doc' },
      h('button', { type: 'button', class: 'pe-doc-open', title: w.name, disabled: used.has(w.id), onclick: () => reopenWork(w.id) }, h('span', { class: 'pe-doc-name' }, w.name), h('small', {}, [used.has(w.id) ? '別のタブで使用中' : when(w.updated), mb(w.size), w.edits && w.edits.pages.length ? `${w.edits.pages.length} ページ編集` : null].filter(Boolean).join('・'))),
      used.has(w.id) ? null : iconBtn('close', `「${w.name}」を最近の作業から消す`, () => forget([w.id])))));
  }
  function report() {
    const c = conf(), on = enabled(), size = stats ? `${(stats.total / 1048576).toFixed(1)} MB / ${c.mb} MB・${stats.n} 件` : '';
    $('pe-keep-status').textContent = trouble || (!window.indexedDB ? 'このブラウザでは使えません' : !c.on ? '自動保存は切ってあります' : !on ? 'Web Tools の設定で「ローカルキャッシュ保管」が切れています' : size);
    $('pe-keep-status').classList.toggle('is-swap', !!trouble);
  }
  function syncConf() {
    const c = conf();
    $('pe-keep-on').checked = c.on;
    $('pe-keep-reopen').checked = c.reopen;
    $('pe-keep-mb').value = String(c.mb);
    $('pe-keep-days').value = String(c.days);
  }
  const unkeep = () => app.docs.concat(PE.refs ? PE.refs.list() : []).forEach((d) => { d.kept = null; });
  const clear = async () => { for (const n of ['works', 'files', 'sessions']) await db('readwrite', (s) => s.clear(), n); stats = null; unkeep(); };
  const wipe = () => alone(clear).then(() => tell({ wiped: true }));
  if (radio) radio.onmessage = async ({ data }) => {
    PE.savePrefs({ keep: data.keep });
    syncConf();
    if (data.wiped) unkeep();                                    // 残っていないので、閉じる前の確認が要る
    // 切る知らせと行き違いに書いた分も残さない
    if (!conf().on && running) { await running; await alone(async () => { if (!conf().on) await clear(); }).catch(() => {}); }
    touch();
    listRecent();
  };
  $('pe-keep-on').addEventListener('change', async (e) => {
    const on = e.currentTarget.checked;
    setConf({ on });
    if (!on) { await wipe().catch(() => {}); toast('自動保存を切り、残っていた作業を消しました'); }
    await flush();
    listRecent();
  });
  $('pe-keep-reopen').addEventListener('change', (e) => setConf({ reopen: e.currentTarget.checked }));
  $('pe-keep-mb').addEventListener('change', (e) => { setConf({ mb: +e.currentTarget.value }); flush().then(listRecent); });
  $('pe-keep-days').addEventListener('change', (e) => { setConf({ days: +e.currentTarget.value }); flush().then(listRecent); });
  $('pe-keep-clear').addEventListener('click', async () => {
    if (!window.confirm('この端末に残した作業をすべて消します。いま開いているファイルは閉じませんが、保存していない編集は、このタブを閉じると失われます。消しますか？')) return;
    const was = enabled();
    if (was) { setConf({ on: false }); syncConf(); }
    await wipe().catch(() => {});
    if (was) { toast('残した作業を消しました。自動保存は切ってあります', 'success', 5000); }
    listRecent();
    report();
  });
  document.addEventListener('konlab:cacheclear', () => { wipe().then(() => { touch(); listRecent(); }).catch(() => {}); });
  document.addEventListener('konlab:cachetoggle', () => { touch(0); listRecent(); });

  /* ================= JSON バックアップ ================= */
  const b64 = (bytes) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => rej(r.error); r.readAsDataURL(new Blob([bytes])); });
  const unb64 = (s) => { if (Uint8Array.fromBase64) return Uint8Array.fromBase64(s); const t = atob(s), out = new Uint8Array(t.length); for (let k = 0; k < t.length; k++) out[k] = t.charCodeAt(k); return out; };
  /** 開いているものを 1 つの JSON にまとめる。withPdf が false なら、PDF 本体を入れずに編集だけを残す */
  async function backup(withPdf) {
    const parts = [], put = (v) => parts.push(typeof v === 'string' ? v : JSON.stringify(v));
    const files = new Map(), docs = [];
    const items = app.docs.map((d) => [d, 'edit']).concat(PE.refs.list().map((r) => [r, 'ref']));
    for (const [d, kind] of items) {
      const bytes = await PE.units.rawBytes(d);
      if (!d.sha) d.sha = await sha(bytes);
      if (withPdf) files.set(d.sha, bytes);
      const edits = kind === 'edit' ? encode(d) : null, out = { kind, role: d.role || undefined, name: d.name, srcName: d.srcName, type: d.type, sha256: d.sha, size: bytes.length, sections: d.sections, marks: d.marks, hand: d.hand || undefined };
      if (edits) {
        out.edits = { ...edits, baked: undefined, blobs: await Promise.all(edits.blobs.map(b64)) };
        // 解析のしかたが変わったあとの版でも開けるよう、できあがりの PDF も入れておく
        if (withPdf && edits.pages.length) { const id = 'edited:' + (d.uid || docs.length); files.set(id, await PE.prepare(d)); out.edited = id; }
      }
      docs.push(out);
    }
    put(`{"tool":"PDF 注釈エディター","schema":"pdf-editor-work/1","version":${JSON.stringify(document.body.dataset.appVersion)},"savedAt":${JSON.stringify(new Date().toISOString())},\n"docs":`);
    put(docs);
    put(',\n"files":{');
    let first = true;
    for (const [id, bytes] of files) { put(`${first ? '' : ',\n'}${JSON.stringify(id)}:"`); put(await b64(bytes)); put('"'); first = false; }
    put('}}');
    return new Blob(parts, { type: 'application/json' });
  }
  async function load(file) {
    let data;
    try { data = JSON.parse(await file.text()); } catch (_) { throw new Error('JSON として読み込めませんでした'); }
    if (!data || !/^pdf-editor-work\//.test(data.schema)) throw new Error('この JSON は、作業のバックアップではありません');
    if (data.schema !== 'pdf-editor-work/1') throw new Error('新しい版で作られたバックアップです。ページを読み直してから開いてください');
    // 途中まで追加してから失敗しないよう、先に全部を確かめる
    const broken = new Error('バックアップの中身が壊れているため、開けませんでした'), made = [], miss = [], files = data.files || {}, ready = [];
    if (!Array.isArray(data.docs)) throw broken;
    try {
      for (const q of data.docs) {
        const bytes = files[q.sha256] ? unb64(files[q.sha256]) : null, e = q.edits;
        if (bytes && crypto.subtle && /^[0-9a-f]{64}$/.test(q.sha256) && await sha(bytes) !== q.sha256) throw broken;
        if (e && !(Array.isArray(e.prints) && Array.isArray(e.pages) && Array.isArray(e.blobs))) throw broken;
        if (q.sections && !(Array.isArray(q.sections) && q.sections.every((s, k) => Number.isInteger(s.start) && s.start >= 0 && (k ? s.start > q.sections[k - 1].start : s.start === 0)))) throw broken;
        ready.push([q, bytes, e ? { ...e, blobs: e.blobs.map(unb64), baked: q.edited && files[q.edited] ? unb64(files[q.edited]) : null } : null]);
      }
    } catch (e) { console.warn(e); throw broken; }
    for (const [q, own, edits] of ready) {
      let bytes = own;
      if (!bytes) { for (const d of app.docs) { if (!d.sha) d.sha = await sha(await PE.units.rawBytes(d)); if (d.sha === q.sha256) { bytes = d.bytes; break; } } }
      if (!bytes) bytes = await fileOf(q.sha256).catch(() => null);
      if (!bytes) { miss.push(q.srcName || q.name); continue; }
      if (q.kind === 'ref') { PE.refs.add({ name: q.name, role: q.role, type: q.type, bytes, sha: q.sha256, sections: q.sections, marks: q.marks }); continue; }
      const doc = PE.addDoc({ bytes, name: q.name });
      Object.assign(doc, { srcName: q.srcName || q.name, sha: q.sha256, sections: q.sections || null, marks: q.marks || null, hand: !!q.hand, edits, probed: !!q.sections });
      made.push(doc);
    }
    if (made.length) await PE.activate(made[0]); else emit('docs');
    if (miss.length) toast(`PDF 本体の入っていないバックアップです。先に ${miss.slice(0, 3).map((n) => `「${n}」`).join('')}${miss.length > 3 ? ` ほか ${miss.length - 3} 件` : ''}を開いてから、もう一度読み込んでください`, 'warn', 9000);
    else if (!made.length || made[0].loaded) toast('バックアップを開きました', 'success');
  }
  $('pe-backup-save').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    if (!app.docs.length) { toast('先に PDF を開いてください', 'warn'); return; }
    b.disabled = true;
    try {
      const blob = await PE.withLoading('作業をまとめています…', () => backup($('pe-backup-pdf').checked));
      const base = app.docs.length === 1 ? PE.units.stem(app.docs[0].name) : `PDF ${app.docs.length} 件`;
      PE.download(blob, `${base}_作業_${new Date().toLocaleDateString('sv').replace(/-/g, '')}.json`);
      toast(`作業を JSON に書き出しました（${PE.panel.mb(blob.size)}）`, 'success');
    } catch (err) { console.warn(err); toast(err.message && /[ぁ-ん]/.test(err.message) ? err.message : '作業を書き出せませんでした', 'error'); } finally { b.disabled = false; }
  });
  $('pe-backup-open').addEventListener('click', () => $('pe-backup-file').click());
  $('pe-backup-file').addEventListener('change', async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openBackup(f); });
  async function openBackup(f) { if (!await window.PdfRichEditor.settle()) return; try { await PE.withLoading('作業を読み込んでいます…', () => load(f)); } catch (err) { toast(err.message, 'error', 6000); } }
  hooks.json = openBackup;

  /* ================= 始まり ================= */
  bus.addEventListener('change', () => touch());
  bus.addEventListener('docs', () => { touch(); listRecent(); });
  bus.addEventListener('units', () => touch());
  bus.addEventListener('refs', () => touch());
  bus.addEventListener('closed', ({ detail: { doc } }) => { if (doc.kept && doc.kept.state === doc.state && doc.uid && doc.state !== doc.savedState) toast(`「${doc.name}」の編集は「最近の作業」に残っています`, 'info', 4500); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); else listRecent(); });
  window.addEventListener('focus', () => listRecent());          // 別のタブが閉じていれば、その作業を開けるようにする
  window.addEventListener('pagehide', () => flush());
  function start() {
    syncConf();
    ready = (async () => {
      const last = await begin();
      if (last && conf().reopen && !app.docs.length) {
        const n = await PE.withLoading('前回の続きを開いています…', () => reopen(last));
        if (n) toast(`前回の続きを開きました${n > 1 ? `（${n} 件）` : ''}`);
      } else if (last) { $('pe-resume').hidden = false; $('pe-resume').textContent = `前回の続きを開く（${last.docs.length} 件）`; $('pe-resume').onclick = () => PE.withLoading('前回の続きを開いています…', () => reopen(last)); }
      await listRecent();
      await alone(sweep);
      report();
    })().catch((e) => { console.warn('前回の作業を読めませんでした', e); trouble = '自動保存を使えません'; if (!session) session = uid(); report(); });
    return ready;
  }

  PE.store = { db, start, flush, encode, backup, load, conf, get ready() { return ready; }, get session() { return session; } };
})();
