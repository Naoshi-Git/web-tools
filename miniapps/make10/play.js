/* Make 10 Interactive Play & History Engine v3.5.6
 * Classic JS IIFE — works in browser (window.Make10Play) and Node (module.exports).
 */
(function (global) {
  'use strict';

  const APP_VERSION = '3.5.6';
  const HISTORY_KEY = 'make10:history:v1';
  const MAX_HISTORY = 40;
  const MAX_CHRONO_MS = 5999990; // 99:59.99

  const Solver = (typeof module === 'object' && module.exports)
    ? require('./solver.js')
    : global.Make10Solver;

  if (!Solver) {
    throw new Error('[Make10Play] Make10Solver must be loaded before play.js');
  }

  const Rat = Solver.Rat;
  const MINUS_SIGN = '\u2212';
  const MULT_SIGN = '\u00d7';
  const DIV_SIGN = '\u00f7';
  const VALID_BIN_OPS = Object.freeze(['+', '-', '*', '/']);
  const STATUS_RANK = Object.freeze({
    pending: 0,
    unsolved: 1,
    solved: 2,
    played: 3
  });
  const STAGE_ORDER = Object.freeze({
    L1: 1,
    L2: 2,
    L3: 3
  });

  function rulesKey(rulesInput) {
    const r = Solver.normalizeRules(rulesInput);
    return `${r.concat}|${r.allowSqrt ? 1 : 0}|${r.squareMode}|${r.allowFractions ? 1 : 0}|${r.allowAdd ? 1 : 0}${r.allowSub ? 1 : 0}${r.allowMul ? 1 : 0}${r.allowDiv ? 1 : 0}`;
  }

  function opSymbol(op) {
    if (op === '+') return '+';
    if (op === '-') return MINUS_SIGN;
    if (op === '*') return MULT_SIGN;
    if (op === '/') return DIV_SIGN;
    return op;
  }

  function classifyAstStage(ast) {
    let hasUnary = false;
    let hasConcat = false;
    function walk(node) {
      if (!node) return;
      if (node.type === 'sqrt' || node.type === 'sq') {
        hasUnary = true;
        walk(node.arg);
        return;
      }
      if (node.type === 'num') {
        if (typeof node.text === 'string' && node.text.length >= 2) {
          hasConcat = true;
        }
        return;
      }
      walk(node.left);
      walk(node.right);
    }
    walk(ast);
    if (hasUnary) return 'L3';
    if (hasConcat) return 'L2';
    return 'L1';
  }

  function cloneTile(tile) {
    return {
      id: tile.id,
      val: { n: tile.val.n, d: tile.val.d },
      ast: tile.ast,
      label: tile.label,
      isRawDigit: tile.isRawDigit,
      isRawConcat: tile.isRawConcat,
      rawText: tile.rawText,
      origIndices: tile.origIndices.slice(),
      origin: tile.origin
    };
  }

  function snapshotOf(session) {
    return {
      blocks: session.blocks.map(cloneTile),
      unaryUsed: session.unaryUsed,
      steps: session.steps.map((s) => ({ text: s.text, resultId: s.resultId })),
      nextId: session.nextId,
      lastMergedId: session.lastMergedId,
      outcome: session.outcome ? Object.assign({}, session.outcome) : null
    };
  }

  function createSession(digitsInput, rulesInput) {
    const norm = Solver.normalizeInput(digitsInput);
    if (!norm.ok) {
      throw new Error(`Invalid input digits: ${digitsInput}`);
    }
    const digits = norm.digits;
    const rules = Solver.normalizeRules(rulesInput);
    const blocks = [];
    for (let i = 0; i < digits.length; i += 1) {
      const d = digits[i];
      const val = Rat.fromInt(d);
      blocks.push({
        id: i + 1,
        val,
        ast: { type: 'num', text: d, val },
        label: d,
        isRawDigit: true,
        isRawConcat: true,
        rawText: d,
        origIndices: [i],
        origin: ''
      });
    }
    return {
      digits,
      rules,
      blocks,
      unaryUsed: 0,
      steps: [],
      undoStack: [],
      nextId: digits.length + 1,
      lastMergedId: null,
      outcome: null
    };
  }

  function findTile(session, tileId) {
    if (!session || !Array.isArray(session.blocks)) return null;
    return session.blocks.find((t) => t.id === tileId) || null;
  }

  function findConsumableTwo(session, targetTileId) {
    if (!session || !Array.isArray(session.blocks)) return null;
    return session.blocks.find((t) => t.id !== targetTileId && t.isRawDigit && t.rawText === '2') || null;
  }

  function canConcatPair(tileA, tileB, rulesInput) {
    const rules = Solver.normalizeRules(rulesInput);
    if (rules.concat === 'none') {
      return { ok: false, reason: '連結は無効です' };
    }
    if (!tileA || !tileB || tileA.id === tileB.id) {
      return { ok: false, reason: '別の数字を選んでください' };
    }
    if (!tileA.isRawConcat || !tileB.isRawConcat) {
      return { ok: false, reason: '計算前の数字同士のみ連結できます' };
    }
    if (tileA.rawText[0] === '0') {
      return { ok: false, reason: '先頭0の連結はできません' };
    }
    if (rules.concat === 'adjacent') {
      const lastA = tileA.origIndices[tileA.origIndices.length - 1];
      const firstB = tileB.origIndices[0];
      if (lastA + 1 !== firstB) {
        return { ok: false, reason: '隣接する左→右の順で連結できます' };
      }
    }
    return { ok: true, reason: null };
  }

  function canApplyUnary(session, tileId, kind) {
    const tile = findTile(session, tileId);
    if (!tile) {
      return { ok: false, reason: '数字を選んでください' };
    }
    if (session.unaryUsed > 0) {
      return { ok: false, reason: '√・x² は式全体で1回までです' };
    }
    if (kind === 'sqrt') {
      if (!session.rules.allowSqrt) {
        return { ok: false, reason: '平方根は無効です' };
      }
      const sr = Rat.sqrt(tile.val);
      if (sr === null) {
        return { ok: false, reason: '有理数の平方根になりません' };
      }
      if (!session.rules.allowFractions && sr.d !== 1n) {
        return { ok: false, reason: '結果が分数になります（途中分数OFF）' };
      }
      return { ok: true, reason: null };
    }
    if (kind === 'sq') {
      if (session.rules.squareMode === 'off') {
        return { ok: false, reason: '二乗は無効です' };
      }
      if (session.rules.squareMode === 'consume2' && !findConsumableTwo(session, tileId)) {
        return { ok: false, reason: '指数に使う「2」が残っていません' };
      }
      return { ok: true, reason: null };
    }
    return { ok: false, reason: '不明な演算です' };
  }

  function getAllowedOpsForTile(session, tileId) {
    const tile = findTile(session, tileId);
    if (!tile) {
      return { bin: false, add: false, sub: false, mul: false, div: false, concat: false, sqrt: false, sq: false };
    }
    const hasPair = session.blocks.length >= 2;
    const add = hasPair && session.rules.allowAdd;
    const sub = hasPair && session.rules.allowSub;
    const mul = hasPair && session.rules.allowMul;
    const div = hasPair && session.rules.allowDiv;
    const bin = add || sub || mul || div;
    const concat = session.rules.concat !== 'none'
      && hasPair
      && session.blocks.some((other) => other.id !== tileId && canConcatPair(tile, other, session.rules).ok);
    const sqrt = canApplyUnary(session, tileId, 'sqrt').ok;
    const sq = canApplyUnary(session, tileId, 'sq').ok;
    return { bin, add, sub, mul, div, concat, sqrt, sq };
  }

  function evaluateOutcome(session) {
    if (!session || session.blocks.length !== 1) return null;
    const b = session.blocks[0];
    const expr = Solver.formatExpression(b.ast);
    if (Rat.isTen(b.val)) {
      return {
        status: 'solved',
        valueText: '10',
        expr,
        canonicalKey: Solver.canonicalKey(b.ast),
        ast: b.ast,
        stage: classifyAstStage(b.ast)
      };
    }
    if (canApplyUnary(session, b.id, 'sqrt').ok || canApplyUnary(session, b.id, 'sq').ok) {
      return {
        status: 'can_unary',
        valueText: Rat.toString(b.val),
        expr
      };
    }
    return {
      status: 'not_ten',
      valueText: Rat.toString(b.val),
      expr
    };
  }

  function applyBinary(session, idA, op, idB) {
    if (!session || !VALID_BIN_OPS.includes(op)) {
      return { ok: false, error: '不明な演算です', session };
    }
    if (idA === idB) {
      return { ok: false, error: '別のブロックを選んでください', session };
    }
    const tileA = findTile(session, idA);
    const tileB = findTile(session, idB);
    if (!tileA || !tileB) {
      return { ok: false, error: 'ブロックが見つかりません', session };
    }

    let val = null;
    if (op === '+') {
      if (!session.rules.allowAdd) return { ok: false, error: '「+」は設定でOFFです', session };
      val = Rat.add(tileA.val, tileB.val);
    } else if (op === '-') {
      if (!session.rules.allowSub) return { ok: false, error: '「−」は設定でOFFです', session };
      val = Rat.sub(tileA.val, tileB.val);
    } else if (op === '*') {
      if (!session.rules.allowMul) return { ok: false, error: '「×」は設定でOFFです', session };
      val = Rat.mul(tileA.val, tileB.val);
    } else if (op === '/') {
      if (!session.rules.allowDiv) return { ok: false, error: '「÷」は設定でOFFです', session };
      if (tileB.val.n === 0n) {
        return { ok: false, error: '0では割れません', session };
      }
      val = Rat.div(tileA.val, tileB.val);
      if (!session.rules.allowFractions && val && val.d !== 1n) {
        return { ok: false, error: '割り切れません（途中分数OFF）', session };
      }
    }
    if (!val) {
      return { ok: false, error: '計算できません', session };
    }

    const sym = opSymbol(op);
    const newLabel = Rat.toString(val);
    const newTile = {
      id: session.nextId,
      val,
      ast: { type: 'bin', op, left: tileA.ast, right: tileB.ast },
      label: newLabel,
      isRawDigit: false,
      isRawConcat: false,
      rawText: '',
      origIndices: tileA.origIndices.concat(tileB.origIndices),
      origin: `${tileA.label} ${sym} ${tileB.label}`
    };

    const nextBlocks = [];
    for (let i = 0; i < session.blocks.length; i += 1) {
      const cur = session.blocks[i];
      if (cur.id === idA) continue;
      if (cur.id === idB) nextBlocks.push(newTile);
      else nextBlocks.push(cloneTile(cur));
    }

    const nextSession = {
      digits: session.digits,
      rules: session.rules,
      blocks: nextBlocks,
      unaryUsed: session.unaryUsed,
      steps: session.steps.concat([{ text: `${tileA.label} ${sym} ${tileB.label} = ${newLabel}`, resultId: newTile.id }]),
      undoStack: session.undoStack.concat([snapshotOf(session)]),
      nextId: session.nextId + 1,
      lastMergedId: newTile.id,
      outcome: null
    };
    nextSession.outcome = evaluateOutcome(nextSession);
    return { ok: true, error: null, session: nextSession };
  }

  function applyConcat(session, idA, idB) {
    const tileA = findTile(session, idA);
    const tileB = findTile(session, idB);
    const chk = canConcatPair(tileA, tileB, session.rules);
    if (!chk.ok) {
      return { ok: false, error: chk.reason, session };
    }

    const rawText = tileA.rawText + tileB.rawText;
    const val = Rat.fromInt(rawText);
    const newTile = {
      id: session.nextId,
      val,
      ast: { type: 'num', text: rawText, val },
      label: rawText,
      isRawDigit: false,
      isRawConcat: true,
      rawText,
      origIndices: tileA.origIndices.concat(tileB.origIndices),
      origin: `${tileA.label}\u2016${tileB.label}`
    };

    const nextBlocks = [];
    for (let i = 0; i < session.blocks.length; i += 1) {
      const cur = session.blocks[i];
      if (cur.id === idA) continue;
      if (cur.id === idB) nextBlocks.push(newTile);
      else nextBlocks.push(cloneTile(cur));
    }

    const nextSession = {
      digits: session.digits,
      rules: session.rules,
      blocks: nextBlocks,
      unaryUsed: session.unaryUsed,
      steps: session.steps.concat([{ text: `${tileA.label} \u2016 ${tileB.label} = ${rawText}`, resultId: newTile.id }]),
      undoStack: session.undoStack.concat([snapshotOf(session)]),
      nextId: session.nextId + 1,
      lastMergedId: newTile.id,
      outcome: null
    };
    nextSession.outcome = evaluateOutcome(nextSession);
    return { ok: true, error: null, session: nextSession };
  }

  function applyUnary(session, tileId, kind) {
    const chk = canApplyUnary(session, tileId, kind);
    if (!chk.ok) {
      return { ok: false, error: chk.reason, session };
    }
    const tile = findTile(session, tileId);
    const isNegOrFrac = tile.val.n < 0n || tile.val.d !== 1n;

    let val = null;
    let ast = null;
    let origin = '';
    let stepText = '';
    let consumedTwoId = null;

    if (kind === 'sqrt') {
      val = Rat.sqrt(tile.val);
      ast = { type: 'sqrt', arg: tile.ast };
      const newLabel = Rat.toString(val);
      origin = tile.isRawConcat ? `\u221a${tile.label}` : `\u221a(${tile.label})`;
      stepText = `${origin} = ${newLabel}`;
    } else {
      const consumesTwo = session.rules.squareMode === 'consume2';
      if (consumesTwo) {
        const twoTile = findConsumableTwo(session, tileId);
        if (!twoTile) {
          return { ok: false, error: '指数に使う「2」が残っていません', session };
        }
        consumedTwoId = twoTile.id;
      }
      val = Rat.square(tile.val);
      ast = consumesTwo ? { type: 'sq', arg: tile.ast, consumesTwo: true } : { type: 'sq', arg: tile.ast };
      const newLabel = Rat.toString(val);
      origin = isNegOrFrac ? `(${tile.label})\u00b2` : `${tile.label}\u00b2`;
      stepText = `${origin} = ${newLabel}`;
    }

    const newLabel = Rat.toString(val);
    const newTile = {
      id: session.nextId,
      val,
      ast,
      label: newLabel,
      isRawDigit: false,
      isRawConcat: false,
      rawText: '',
      origIndices: consumedTwoId !== null
        ? tile.origIndices.concat(findTile(session, consumedTwoId).origIndices)
        : tile.origIndices.slice(),
      origin
    };

    const nextBlocks = [];
    for (let i = 0; i < session.blocks.length; i += 1) {
      const cur = session.blocks[i];
      if (consumedTwoId !== null && cur.id === consumedTwoId) continue;
      if (cur.id === tileId) nextBlocks.push(newTile);
      else nextBlocks.push(cloneTile(cur));
    }

    const nextSession = {
      digits: session.digits,
      rules: session.rules,
      blocks: nextBlocks,
      unaryUsed: session.unaryUsed + 1,
      steps: session.steps.concat([{ text: stepText, resultId: newTile.id }]),
      undoStack: session.undoStack.concat([snapshotOf(session)]),
      nextId: session.nextId + 1,
      lastMergedId: newTile.id,
      outcome: null
    };
    nextSession.outcome = evaluateOutcome(nextSession);
    return { ok: true, error: null, session: nextSession };
  }

  function undo(session) {
    if (!session || session.undoStack.length === 0) return session;
    const prevStack = session.undoStack.slice(0, -1);
    const snap = session.undoStack[session.undoStack.length - 1];
    return {
      digits: session.digits,
      rules: session.rules,
      blocks: snap.blocks.map(cloneTile),
      unaryUsed: snap.unaryUsed,
      steps: snap.steps.map((s) => ({ text: s.text, resultId: s.resultId })),
      undoStack: prevStack,
      nextId: snap.nextId,
      lastMergedId: snap.lastMergedId,
      outcome: snap.outcome ? Object.assign({}, snap.outcome) : null
    };
  }

  function reset(session) {
    if (!session) return null;
    return createSession(session.digits, session.rules);
  }

  function getAutoSelectTileId(session) {
    if (!session || !Array.isArray(session.blocks) || session.blocks.length === 0) {
      return null;
    }
    if (session.blocks.length === 1) {
      return (session.outcome && session.outcome.status === 'can_unary')
        ? session.blocks[0].id
        : null;
    }
    if (session.lastMergedId !== null && findTile(session, session.lastMergedId)) {
      return session.lastMergedId;
    }
    return null;
  }

  function formatChrono(ms) {
    const raw = (Number.isFinite(ms) && ms > 0) ? ms : 0;
    if (raw >= MAX_CHRONO_MS) {
      return { main: '99:59', frac: '.99', full: '99:59.99', capped: true };
    }
    const centis = Math.floor(raw / 10);
    const totalSec = Math.floor(centis / 100);
    const cs = centis % 100;
    const frac = `.${String(cs).padStart(2, '0')}`;
    if (totalSec < 60) {
      const main = String(totalSec).padStart(2, '0');
      return { main, frac, full: `${main}${frac}`, capped: false };
    }
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    const main = `${mins}:${String(secs).padStart(2, '0')}`;
    return { main, frac, full: `${main}${frac}`, capped: false };
  }

  function matchWithSolver(outcome, digits, rulesInput) {
    if (!outcome || outcome.status !== 'solved') return null;
    const rules = Solver.normalizeRules(rulesInput);
    const res = Solver.solveSync(digits, rules, { mode: 'representative' });
    if (!res.solved || !res.representative) {
      return {
        isRepresentative: false,
        shallowTotal: 0,
        shallowestStage: outcome.stage,
        hasShallower: false,
        representativeExpr: null
      };
    }
    const shallowestStage = res.shallowestStage;
    const shallowList = (res.solutionsByStage && res.solutionsByStage[shallowestStage]) || [];
    const hasShallower = (STAGE_ORDER[shallowestStage] || 9) < (STAGE_ORDER[outcome.stage] || 9);
    return {
      isRepresentative: Solver.conceptKey
        ? Solver.conceptKey(outcome.ast) === (res.representative.conceptKey || Solver.conceptKey(res.representative.ast))
        : outcome.canonicalKey === res.representative.canonicalKey,
      shallowTotal: shallowList.length,
      shallowestStage,
      hasShallower,
      representativeExpr: res.representative.expr
    };
  }

  /* ======================================================================
   * On-device Problem History Helpers
   * ====================================================================== */
  function normalizeHistoryRules(raw) {
    const r = Solver.normalizeRules(raw);
    return {
      concat: r.concat,
      allowSqrt: r.allowSqrt,
      squareMode: r.squareMode,
      allowFractions: r.allowFractions,
      allowAdd: r.allowAdd,
      allowSub: r.allowSub,
      allowMul: r.allowMul,
      allowDiv: r.allowDiv
    };
  }

  function normalizeEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const norm = Solver.normalizeInput(raw.digits);
    if (!norm.ok) return null;
    const rules = normalizeHistoryRules(raw.rules);
    const status = Object.prototype.hasOwnProperty.call(STATUS_RANK, raw.status)
      ? raw.status
      : 'pending';
    const source = raw.source === 'random' ? 'random' : 'manual';
    const stage = (raw.stage === 'L1' || raw.stage === 'L2' || raw.stage === 'L3')
      ? raw.stage
      : null;
    // Never store/expose an expression on pending or unsolved entries
    const expr = (status === 'played' || status === 'solved') && typeof raw.expr === 'string' && raw.expr.trim()
      ? raw.expr.trim()
      : null;
    const ts = Number.isFinite(raw.timestamp) && raw.timestamp > 0
      ? Math.floor(raw.timestamp)
      : Date.now();
    const solveTimeMs = (status === 'played' && Number.isFinite(raw.solveTimeMs) && raw.solveTimeMs >= 0)
      ? Math.min(Math.round(raw.solveTimeMs), MAX_CHRONO_MS)
      : null;
    const keyDigits = rules.concat === 'adjacent' ? norm.digits : Solver.comboKey(norm.digits);
    return {
      id: `${keyDigits}::${rulesKey(rules)}`,
      digits: norm.digits,
      rules,
      source,
      status,
      expr,
      stage: (status === 'played' || status === 'solved') ? stage : null,
      solveTimeMs,
      timestamp: ts
    };
  }

  function loadHistory(storage) {
    if (!storage || typeof storage.getItem !== 'function') return [];
    try {
      const raw = storage.getItem(HISTORY_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const normalized = [];
      for (let i = 0; i < parsed.length; i += 1) {
        const entry = normalizeEntry(parsed[i]);
        if (entry) normalized.push(entry);
      }
      // Sort oldest -> newest so upsertEntry preserves higher status rank and latest timestamp
      normalized.sort((a, b) => a.timestamp - b.timestamp);
      let merged = [];
      for (let i = 0; i < normalized.length; i += 1) {
        merged = upsertEntry(merged, normalized[i]);
      }
      merged.sort((a, b) => b.timestamp - a.timestamp);
      return merged.slice(0, MAX_HISTORY);
    } catch (_) {
      return [];
    }
  }

  function saveHistory(storage, list) {
    if (!storage || typeof storage.setItem !== 'function') return false;
    try {
      const safe = Array.isArray(list) ? list.slice(0, MAX_HISTORY) : [];
      storage.setItem(HISTORY_KEY, JSON.stringify(safe));
      return true;
    } catch (_) {
      return false;
    }
  }

  function upsertEntry(list, rawIncoming) {
    const incoming = normalizeEntry(rawIncoming);
    const current = Array.isArray(list) ? list : [];
    if (!incoming) return current.slice(0, MAX_HISTORY);

    let existing = null;
    const rest = [];
    for (let i = 0; i < current.length; i += 1) {
      const item = current[i];
      if (item && item.id === incoming.id) {
        existing = item;
      } else if (item) {
        rest.push(item);
      }
    }

    let merged = incoming;
    if (existing) {
      const exRank = STATUS_RANK[existing.status] || 0;
      const inRank = STATUS_RANK[incoming.status] || 0;
      const keepExistingStatus = exRank > inRank;
      const status = keepExistingStatus ? existing.status : incoming.status;
      const expr = keepExistingStatus
        ? existing.expr
        : (incoming.expr || (status === 'played' || status === 'solved' ? existing.expr : null));
      const stage = keepExistingStatus
        ? existing.stage
        : (incoming.stage || ((status === 'played' || status === 'solved') ? existing.stage : null));
      const solveTimeMs = status === 'played'
        ? (keepExistingStatus
          ? existing.solveTimeMs
          : (incoming.solveTimeMs !== null ? incoming.solveTimeMs : existing.solveTimeMs))
        : null;
      merged = {
        id: incoming.id,
        digits: incoming.digits,
        rules: incoming.rules,
        source: incoming.source === 'random' ? 'random' : existing.source,
        status,
        expr: (status === 'played' || status === 'solved') ? expr : null,
        stage: (status === 'played' || status === 'solved') ? stage : null,
        solveTimeMs,
        timestamp: incoming.timestamp
      };
    }

    return [merged].concat(rest).slice(0, MAX_HISTORY);
  }

  function removeEntry(list, id) {
    if (!Array.isArray(list)) return [];
    return list.filter((item) => item && item.id !== id);
  }

  function clearHistory() {
    return [];
  }

  const History = Object.freeze({
    KEY: HISTORY_KEY,
    MAX: MAX_HISTORY,
    rulesKey,
    normalizeEntry,
    loadHistory,
    saveHistory,
    upsertEntry,
    removeEntry,
    clearHistory
  });

  const api = Object.freeze({
    VERSION: APP_VERSION,
    HISTORY_KEY,
    MAX_HISTORY,
    MAX_CHRONO_MS,
    rulesKey,
    classifyAstStage,
    createSession,
    findTile,
    findConsumableTwo,
    canConcatPair,
    canApplyUnary,
    getAllowedOpsForTile,
    evaluateOutcome,
    applyBinary,
    applyConcat,
    applyUnary,
    undo,
    reset,
    getAutoSelectTileId,
    formatChrono,
    matchWithSolver,
    History
  });

  global.Make10Play = api;
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
