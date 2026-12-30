import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Solver = require('../miniapps/make10/solver.js');
const Play = require('../miniapps/make10/play.js');

function createMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); }
  };
}

test('9886 block merges place result at second tile, track steps, match representative, and undo/reset cleanly', () => {
  const s0 = Play.createSession('9886', Solver.DEFAULT_RULES);
  assert.deepEqual(s0.blocks.map((b) => b.label), ['9', '8', '8', '6']);

  // 8 × 8 = 64 (id 2 * id 3 -> placed at index of id 3)
  const r1 = Play.applyBinary(s0, 2, '*', 3);
  assert.equal(r1.ok, true);
  assert.deepEqual(r1.session.blocks.map((b) => b.label), ['9', '64', '6']);
  assert.equal(r1.session.steps[0].text, '8 × 8 = 64');
  assert.equal(r1.session.outcome, null);

  // 9 × 6 = 54 (id 1 * id 4 -> placed at index of id 4)
  const id64 = r1.session.lastMergedId;
  const r2 = Play.applyBinary(r1.session, 1, '*', 4);
  assert.equal(r2.ok, true);
  assert.deepEqual(r2.session.blocks.map((b) => b.label), ['64', '54']);
  const id54 = r2.session.lastMergedId;

  // 64 − 54 = 10
  const r3 = Play.applyBinary(r2.session, id64, '-', id54);
  assert.equal(r3.ok, true);
  assert.equal(r3.session.outcome.status, 'solved');
  assert.equal(r3.session.outcome.expr, '8 × 8 − 9 × 6');
  assert.equal(r3.session.outcome.stage, 'L1');

  const match = Play.matchWithSolver(r3.session.outcome, '9886', Solver.DEFAULT_RULES);
  assert.equal(match.isRepresentative, true);
  assert.equal(match.hasShallower, false);
  assert.equal(match.shallowTotal, 2);

  // Undo restores exact prior snapshot without mutating solved session
  const undone = Play.undo(r3.session);
  assert.deepEqual(undone.blocks.map((b) => b.label), ['64', '54']);
  assert.equal(undone.outcome, null);
  assert.equal(r3.session.blocks.length, 1);

  // Reset returns fresh 4-digit blocks
  const resetS = Play.reset(r3.session);
  assert.deepEqual(resetS.blocks.map((b) => b.label), ['9', '8', '8', '6']);
  assert.equal(resetS.steps.length, 0);
  assert.equal(resetS.undoStack.length, 0);
});

test('1199 exact rational fraction merges reach 10 accurately', () => {
  const s0 = Play.createSession('1199', Object.assign({}, Solver.DEFAULT_RULES, { allowFractions: true }));
  const r1 = Play.applyBinary(s0, 1, '/', 3); // 1 / 9 = 1/9
  assert.equal(r1.ok, true);
  assert.equal(r1.session.blocks.find((b) => b.id === r1.session.lastMergedId).label, '1/9');

  const idFrac = r1.session.lastMergedId;
  const r2 = Play.applyBinary(r1.session, idFrac, '+', 2); // 1/9 + 1 = 10/9
  assert.equal(r2.ok, true);
  const idTenNinth = r2.session.lastMergedId;
  assert.equal(r2.session.blocks.find((b) => b.id === idTenNinth).label, '10/9');

  const r3 = Play.applyBinary(r2.session, idTenNinth, '*', 4); // 10/9 * 9 = 10
  assert.equal(r3.ok, true);
  assert.equal(r3.session.outcome.status, 'solved');
  assert.equal(r3.session.outcome.valueText, '10');
});

test('Division by zero is rejected without mutating state', () => {
  const s0 = Play.createSession('80', Solver.DEFAULT_RULES);
  const r = Play.applyBinary(s0, 1, '/', 2);
  assert.equal(r.ok, false);
  assert.equal(r.error, '0では割れません');
  assert.deepEqual(r.session.blocks.map((b) => b.label), ['8', '0']);
  assert.equal(r.session.steps.length, 0);
});

test('sqrt budget, non-square rejection, and 554 single-remaining can_unary -> solved', () => {
  const rules = { concat: 'none', allowSqrt: true, squareMode: 'off' };
  const s0 = Play.createSession('554', rules);

  // Non-square 5 rejected
  const bad = Play.applyUnary(s0, 1, 'sqrt');
  assert.equal(bad.ok, false);
  assert.equal(bad.error, '有理数の平方根になりません');

  // 5 * 5 = 25 -> 25 * 4 = 100 (1 tile left, can_unary!)
  const r1 = Play.applyBinary(s0, 1, '*', 2);
  const r2 = Play.applyBinary(r1.session, r1.session.lastMergedId, '*', 3);
  assert.equal(r2.ok, true);
  assert.equal(r2.session.blocks.length, 1);
  assert.equal(r2.session.outcome.status, 'can_unary');
  assert.equal(r2.session.outcome.valueText, '100');
  assert.equal(Play.getAllowedOpsForTile(r2.session, r2.session.blocks[0].id).sqrt, true);

  // √100 = 10
  const r3 = Play.applyUnary(r2.session, r2.session.blocks[0].id, 'sqrt');
  assert.equal(r3.ok, true);
  assert.equal(r3.session.outcome.status, 'solved');
  assert.equal(r3.session.outcome.stage, 'L3');

  // Unary budget 1: second sqrt rejected
  const s2 = Play.createSession('44', rules);
  const u1 = Play.applyUnary(s2, 1, 'sqrt');
  assert.equal(u1.ok, true);
  const u2 = Play.applyUnary(u1.session, 2, 'sqrt');
  assert.equal(u2.ok, false);
  assert.equal(u2.error, '√・x² は式全体で1回までです');
});

test('squareMode consume2 consumes another raw 2 tile, while free mode does not', () => {
  const c2 = { concat: 'none', allowSqrt: false, squareMode: 'consume2' };
  const s231 = Play.createSession('231', c2);
  const sq = Play.applyUnary(s231, 2, 'sq'); // 3² consuming 2 -> [9, 1]
  assert.equal(sq.ok, true);
  assert.deepEqual(sq.session.blocks.map((b) => b.label), ['9', '1']);
  const done = Play.applyBinary(sq.session, sq.session.lastMergedId, '+', 3);
  assert.equal(done.session.outcome.status, 'solved');
  assert.equal(done.session.outcome.expr, '3² + 1');

  // 263 under consume2: 6² consumes the only 2, leaving [36, 3] (cannot reach 10)
  const s263 = Play.createSession('263', c2);
  const sq263 = Play.applyUnary(s263, 2, 'sq');
  assert.equal(sq263.ok, true);
  assert.deepEqual(sq263.session.blocks.map((b) => b.label), ['36', '3']);
  assert.equal(Play.canApplyUnary(sq263.session, sq263.session.lastMergedId, 'sq').ok, false);

  // Squaring a lone 2 tile under consume2 fails (needs a separate raw 2)
  const s29 = Play.createSession('29', c2);
  assert.equal(Play.applyUnary(s29, 1, 'sq').ok, false);

  // 2263 under consume2 allows 6² ÷ 3 − 2 = 10
  const s2263 = Play.createSession('2263', c2);
  const a1 = Play.applyUnary(s2263, 3, 'sq'); // consumes first 2 -> [2, 36, 3]
  assert.equal(a1.ok, true);
  assert.deepEqual(a1.session.blocks.map((b) => b.label), ['2', '36', '3']);
  const a2 = Play.applyBinary(a1.session, a1.session.lastMergedId, '/', 4);
  const a3 = Play.applyBinary(a2.session, a2.session.lastMergedId, '-', 2);
  assert.equal(a3.session.outcome.status, 'solved');

  // free mode keeps all digits
  const sFree = Play.createSession('263', { concat: 'none', allowSqrt: false, squareMode: 'free' });
  const f1 = Play.applyUnary(sFree, 2, 'sq');
  assert.equal(f1.ok, true);
  assert.deepEqual(f1.session.blocks.map((b) => b.label), ['2', '36', '3']);
  const f2 = Play.applyBinary(f1.session, f1.session.lastMergedId, '/', 3);
  const f3 = Play.applyBinary(f2.session, f2.session.lastMergedId, '-', 1);
  assert.equal(f3.session.outcome.status, 'solved');
});

test('concat adjacent/free rules, leading-zero block, and calculated-tile guard', () => {
  const adj = { concat: 'adjacent', allowSqrt: false, squareMode: 'off' };
  const s10 = Play.createSession('10', adj);
  const c10 = Play.applyConcat(s10, 1, 2);
  assert.equal(c10.ok, true);
  assert.equal(c10.session.outcome.status, 'solved');
  assert.equal(c10.session.outcome.stage, 'L2');

  // Leading zero rejected
  const s012 = Play.createSession('012', adj);
  const badZero = Play.applyConcat(s012, 1, 2);
  assert.equal(badZero.ok, false);
  assert.equal(badZero.error, '先頭0の連結はできません');

  // Reverse or non-adjacent rejected under adjacent
  const s123 = Play.createSession('123', adj);
  assert.equal(Play.applyConcat(s123, 2, 1).ok, false);
  assert.equal(Play.applyConcat(s123, 1, 3).ok, false);

  // Calculated tile cannot be concatenated
  const m1 = Play.applyBinary(s123, 1, '+', 2);
  assert.equal(Play.applyConcat(m1.session, m1.session.lastMergedId, 3).ok, false);

  // Free concat allows non-adjacent and reverse order (1 then 0 -> 10)
  const free = { concat: 'free', allowSqrt: false, squareMode: 'off' };
  const s01 = Play.createSession('01', free);
  const ok10 = Play.applyConcat(s01, 2, 1);
  assert.equal(ok10.ok, true);
  assert.equal(ok10.session.outcome.status, 'solved');
  assert.equal(Play.applyConcat(s01, 1, 2).ok, false);
});

test('History helpers deduplicate, preserve status rank, strip pending expr, cap at 40, and recover from corrupt JSON', () => {
  const storage = createMockStorage({ [Play.HISTORY_KEY]: '{broken-json' });
  assert.deepEqual(Play.History.loadHistory(storage), []);

  let list = [];
  list = Play.History.upsertEntry(list, {
    digits: '9886',
    rules: Solver.DEFAULT_RULES,
    source: 'manual',
    status: 'pending',
    expr: 'should-be-stripped',
    timestamp: 100
  });
  assert.equal(list.length, 1);
  assert.equal(list[0].expr, null);

  // Upgrade pending -> played
  list = Play.History.upsertEntry(list, {
    digits: '9886',
    rules: Solver.DEFAULT_RULES,
    source: 'manual',
    status: 'played',
    expr: '8 × 8 − 9 × 6',
    stage: 'L1',
    timestamp: 200
  });
  assert.equal(list[0].status, 'played');
  assert.equal(list[0].expr, '8 × 8 − 9 × 6');

  // Re-submitting pending or solved must NOT downgrade played
  list = Play.History.upsertEntry(list, {
    digits: '9886',
    rules: Solver.DEFAULT_RULES,
    source: 'random',
    status: 'pending',
    timestamp: 300
  });
  assert.equal(list[0].status, 'played');
  assert.equal(list[0].expr, '8 × 8 − 9 × 6');

  // Cap at 40 entries, newest first (use 45 distinct sorted combinations so permutation dedup doesn't shrink below 40)
  const combos45 = Solver.generateCombinations(4).slice(0, 45);
  for (let i = 0; i < combos45.length; i += 1) {
    list = Play.History.upsertEntry(list, {
      digits: combos45[i],
      rules: Solver.DEFAULT_RULES,
      source: 'random',
      status: 'pending',
      timestamp: 1000 + i
    });
  }
  assert.equal(list.length, 40);
  assert.equal(list[0].digits, combos45[44]);

  // Persist & reload
  assert.equal(Play.History.saveHistory(storage, list), true);
  const reloaded = Play.History.loadHistory(storage);
  assert.equal(reloaded.length, 40);
  assert.equal(reloaded[0].digits, combos45[44]);

  // Remove one & clear all
  const afterDel = Play.History.removeEntry(reloaded, reloaded[0].id);
  assert.equal(afterDel.length, 39);
  assert.deepEqual(Play.History.clearHistory(), []);

  // pending strips stage as well as expr
  const pWithStage = Play.History.normalizeEntry({
    digits: '1100',
    rules: Solver.DEFAULT_RULES,
    source: 'manual',
    status: 'pending',
    stage: 'L2',
    expr: '10 × 1 + 0',
    timestamp: 500
  });
  assert.equal(pWithStage.stage, null);
  assert.equal(pWithStage.expr, null);

  // loadHistory merges duplicate IDs instead of letting an older pending drop a newer played
  const dupStorage = createMockStorage({
    [Play.HISTORY_KEY]: JSON.stringify([
      { digits: '9886', rules: Solver.DEFAULT_RULES, source: 'manual', status: 'pending', stage: 'L1', timestamp: 100 },
      { digits: '9886', rules: Solver.DEFAULT_RULES, source: 'manual', status: 'played', stage: 'L1', expr: '8 × 8 − 9 × 6', timestamp: 200 }
    ])
  });
  const mergedDup = Play.History.loadHistory(dupStorage);
  assert.equal(mergedDup.length, 1);
  assert.equal(mergedDup[0].status, 'played');
  assert.equal(mergedDup[0].expr, '8 × 8 − 9 × 6');
  assert.equal(mergedDup[0].timestamp, 200);
});

test('hasShallower detects when user used extensions for a problem solvable by pure arithmetic', () => {
  const extRules = { concat: 'adjacent', allowSqrt: true, squareMode: 'free' };
  // 1234 is L1-solvable (4+3+2+1), while 2² + 3 + 4 − 1 = 10 uses L3 square
  const s = Play.createSession('1234', extRules);
  const u1 = Play.applyUnary(s, 2, 'sq'); // 2² = 4 -> [1, 4, 3, 4]
  assert.equal(u1.ok, true);
  const a1 = Play.applyBinary(u1.session, u1.session.lastMergedId, '+', 3); // 4 + 3 = 7 -> [1, 7, 4]
  assert.equal(a1.ok, true);
  const a2 = Play.applyBinary(a1.session, a1.session.lastMergedId, '+', 4); // 7 + 4 = 11 -> [1, 11]
  assert.equal(a2.ok, true);
  const done = Play.applyBinary(a2.session, a2.session.lastMergedId, '-', 1); // 11 − 1 = 10
  assert.equal(done.ok, true);
  assert.equal(done.session.outcome.status, 'solved');
  assert.equal(done.session.outcome.stage, 'L3');
  const match = Play.matchWithSolver(done.session.outcome, '1234', extRules);
  assert.equal(match.shallowestStage, 'L1');
  assert.equal(match.hasShallower, true);
});

test('getAutoSelectTileId selects last merged tile, can_unary single tile, and clears on reset/solved/not_ten', () => {
  assert.equal(Play.getAutoSelectTileId(null), null);
  assert.equal(Play.getAutoSelectTileId({ blocks: [] }), null);

  const s0 = Play.createSession('1234', Solver.DEFAULT_RULES);
  assert.equal(Play.getAutoSelectTileId(s0), null);

  // 4 + 3 = 7 -> auto-select 7
  const r1 = Play.applyBinary(s0, 4, '+', 3);
  assert.equal(r1.ok, true);
  assert.equal(Play.getAutoSelectTileId(r1.session), r1.session.lastMergedId);

  // 7 + 2 = 9 -> auto-select 9
  const r2 = Play.applyBinary(r1.session, r1.session.lastMergedId, '+', 2);
  assert.equal(r2.ok, true);
  assert.equal(Play.getAutoSelectTileId(r2.session), r2.session.lastMergedId);

  // Undo restores r1 -> auto-select 7
  const undone = Play.undo(r2.session);
  assert.equal(Play.getAutoSelectTileId(undone), r1.session.lastMergedId);

  // 9 + 1 = 10 -> solved single tile -> null
  const r3 = Play.applyBinary(r2.session, r2.session.lastMergedId, '+', 1);
  assert.equal(r3.session.outcome.status, 'solved');
  assert.equal(Play.getAutoSelectTileId(r3.session), null);

  // Reset -> null
  assert.equal(Play.getAutoSelectTileId(Play.reset(r3.session)), null);

  // Single tile not_ten -> null
  const sBad = Play.createSession('11', Solver.DEFAULT_RULES);
  const b1 = Play.applyBinary(sBad, 1, '+', 2);
  assert.equal(b1.session.outcome.status, 'not_ten');
  assert.equal(Play.getAutoSelectTileId(b1.session), null);

  // Single tile can_unary -> auto-select that tile
  const sSqrt = Play.createSession('554', { concat: 'none', allowSqrt: true, squareMode: 'off' });
  const m1 = Play.applyBinary(sSqrt, 1, '*', 2);
  const m2 = Play.applyBinary(m1.session, m1.session.lastMergedId, '*', 3);
  assert.equal(m2.session.outcome.status, 'can_unary');
  assert.equal(Play.getAutoSelectTileId(m2.session), m2.session.blocks[0].id);

  // Stale lastMergedId not in blocks -> null
  assert.equal(Play.getAutoSelectTileId({ blocks: s0.blocks, lastMergedId: 999 }), null);
});

test('formatChrono formats centiseconds, minutes, clamping, and 99:59.99 cap accurately', () => {
  assert.deepEqual(Play.formatChrono(0), { main: '00', frac: '.00', full: '00.00', capped: false });
  assert.deepEqual(Play.formatChrono(8420), { main: '08', frac: '.42', full: '08.42', capped: false });
  assert.deepEqual(Play.formatChrono(59990), { main: '59', frac: '.99', full: '59.99', capped: false });
  assert.deepEqual(Play.formatChrono(59999), { main: '59', frac: '.99', full: '59.99', capped: false });
  assert.deepEqual(Play.formatChrono(60000), { main: '1:00', frac: '.00', full: '1:00.00', capped: false });
  assert.deepEqual(Play.formatChrono(68420), { main: '1:08', frac: '.42', full: '1:08.42', capped: false });
  assert.deepEqual(Play.formatChrono(600000), { main: '10:00', frac: '.00', full: '10:00.00', capped: false });
  assert.deepEqual(Play.formatChrono(Play.MAX_CHRONO_MS), { main: '99:59', frac: '.99', full: '99:59.99', capped: true });
  assert.deepEqual(Play.formatChrono(99999999), { main: '99:59', frac: '.99', full: '99:59.99', capped: true });
  assert.deepEqual(Play.formatChrono(-1500), { main: '00', frac: '.00', full: '00.00', capped: false });
  assert.deepEqual(Play.formatChrono(NaN), { main: '00', frac: '.00', full: '00.00', capped: false });
  assert.deepEqual(Play.formatChrono(Infinity), { main: '00', frac: '.00', full: '00.00', capped: false });
});

test('History solveTimeMs is kept on played entries, stripped on others, and preserved on merge', () => {
  for (const st of ['pending', 'unsolved', 'solved']) {
    const e = Play.History.normalizeEntry({
      digits: '9886',
      rules: Solver.DEFAULT_RULES,
      source: 'random',
      status: st,
      expr: '8 × 8 − 9 × 6',
      stage: 'L1',
      solveTimeMs: 8420,
      timestamp: 100
    });
    assert.equal(e.solveTimeMs, null);
  }

  let list = [];
  list = Play.History.upsertEntry(list, {
    digits: '9886',
    rules: Solver.DEFAULT_RULES,
    source: 'random',
    status: 'played',
    expr: '8 × 8 − 9 × 6',
    stage: 'L1',
    solveTimeMs: 8423.6,
    timestamp: 200
  });
  assert.equal(list[0].solveTimeMs, 8424);

  // Incoming played without solveTimeMs preserves existing time
  list = Play.History.upsertEntry(list, {
    digits: '9886',
    rules: Solver.DEFAULT_RULES,
    source: 'manual',
    status: 'played',
    expr: '8 × 8 − 9 × 6',
    stage: 'L1',
    timestamp: 300
  });
  assert.equal(list[0].solveTimeMs, 8424);

  // Incoming pending does not overwrite played solveTimeMs
  list = Play.History.upsertEntry(list, {
    digits: '9886',
    rules: Solver.DEFAULT_RULES,
    source: 'random',
    status: 'pending',
    solveTimeMs: 100,
    timestamp: 400
  });
  assert.equal(list[0].solveTimeMs, 8424);

  // Round-trip via storage
  const storage = createMockStorage();
  Play.History.saveHistory(storage, list);
  const reloaded = Play.History.loadHistory(storage);
  assert.equal(reloaded[0].solveTimeMs, 8424);

  // Negative or non-finite solveTimeMs stripped
  const bad = Play.History.normalizeEntry({
    digits: '1234',
    rules: Solver.DEFAULT_RULES,
    source: 'random',
    status: 'played',
    expr: '1 + 2 + 3 + 4',
    stage: 'L1',
    solveTimeMs: -50,
    timestamp: 500
  });
  assert.equal(bad.solveTimeMs, null);

  // Over-cap solveTimeMs clamped to MAX_CHRONO_MS
  const overCap = Play.History.normalizeEntry({
    digits: '1234',
    rules: Solver.DEFAULT_RULES,
    source: 'random',
    status: 'played',
    expr: '1 + 2 + 3 + 4',
    stage: 'L1',
    solveTimeMs: 99999999,
    timestamp: 600
  });
  assert.equal(overCap.solveTimeMs, Play.MAX_CHRONO_MS);
});

test('allowFractions false rejects non-integer division, allows integer/negative-integer division, and isolates history IDs', () => {
  const noFrac = { concat: 'none', allowSqrt: false, squareMode: 'off', allowFractions: false };

  // 1199: 1 ÷ 9 rejected without mutating session
  const s1199 = Play.createSession('1199', noFrac);
  const badDiv = Play.applyBinary(s1199, 1, '/', 3);
  assert.equal(badDiv.ok, false);
  assert.equal(badDiv.error, '割り切れません（途中分数OFF）');
  assert.deepEqual(badDiv.session.blocks.map((b) => b.label), ['1', '1', '9', '9']);
  assert.equal(badDiv.session.steps.length, 0);

  // Exact integer division: 638 -> 6 ÷ 3 = 2 -> 2 + 8 = 10
  const s638 = Play.createSession('638', noFrac);
  const d1 = Play.applyBinary(s638, 1, '/', 2);
  assert.equal(d1.ok, true);
  assert.equal(d1.session.blocks.find((b) => b.id === d1.session.lastMergedId).label, '2');
  const d2 = Play.applyBinary(d1.session, d1.session.lastMergedId, '+', 3);
  assert.equal(d2.ok, true);
  assert.equal(d2.session.outcome.status, 'solved');

  // Negative exact integer division: (3 − 9) ÷ 3 = −2
  const s393 = Play.createSession('393', noFrac);
  const n1 = Play.applyBinary(s393, 1, '-', 2); // -6
  assert.equal(n1.ok, true);
  const n2 = Play.applyBinary(n1.session, n1.session.lastMergedId, '/', 3); // -2
  assert.equal(n2.ok, true);
  assert.equal(n2.session.outcome.valueText, '−2');

  // Fractional sqrt blocked when allowFractions: false
  const sqrtNoFrac = { concat: 'none', allowSqrt: true, squareMode: 'off', allowFractions: false };
  const s14 = Play.createSession('14', sqrtNoFrac);
  const f1 = Play.applyBinary(s14, 1, '/', 2); // blocked since 1/4 is fraction
  assert.equal(f1.ok, false);
  const sFracTile = {
    digits: '14',
    rules: Solver.normalizeRules(sqrtNoFrac),
    blocks: [{ id: 1, val: { n: 1n, d: 4n }, ast: { type: 'num', text: '1/4', val: { n: 1n, d: 4n } }, label: '1/4', isRawDigit: false, isRawConcat: false, rawText: '', origIndices: [0], origin: '' }],
    unaryUsed: 0
  };
  const badSqrt = Play.canApplyUnary(sFracTile, 1, 'sqrt');
  assert.equal(badSqrt.ok, false);
  assert.equal(badSqrt.reason, '結果が分数になります（途中分数OFF）');

  // History stores allowFractions: true and false as separate IDs, and migrates missing allowFractions -> true
  let list = [];
  list = Play.History.upsertEntry(list, {
    digits: '1199',
    rules: { concat: 'none', allowSqrt: false, squareMode: 'off', allowFractions: true },
    source: 'manual',
    status: 'solved',
    expr: '(1 ÷ 9 + 1) × 9',
    stage: 'L1',
    timestamp: 100
  });
  list = Play.History.upsertEntry(list, {
    digits: '1199',
    rules: noFrac,
    source: 'manual',
    status: 'unsolved',
    timestamp: 200
  });
  assert.equal(list.length, 2);
  assert.notEqual(list[0].id, list[1].id);
  assert.equal(list[0].rules.allowFractions, false);
  assert.equal(list[1].rules.allowFractions, true);

  // Legacy stored entry without allowFractions/arithOps migrates to fractions OFF, all 4 ops ON
  const legacyStorage = createMockStorage({
    [Play.HISTORY_KEY]: JSON.stringify([
      { digits: '1199', rules: { concat: 'none', allowSqrt: false, squareMode: 'off' }, source: 'manual', status: 'solved', expr: '(1 ÷ 9 + 1) × 9', stage: 'L1', timestamp: 150 }
    ])
  });
  const migrated = Play.History.loadHistory(legacyStorage);
  assert.equal(migrated.length, 1);
  assert.equal(migrated[0].rules.allowFractions, false);
  assert.equal(migrated[0].rules.allowAdd, true);
  assert.equal(migrated[0].rules.allowSub, true);
  assert.equal(migrated[0].rules.allowMul, true);
  assert.equal(migrated[0].rules.allowDiv, true);
  assert.equal(migrated[0].id, '1199::none|0|off|0|1111');
});

test('Individual arithmetic operator OFF rules disable ops, reject applyBinary cleanly, and isolate history IDs', () => {
  const rules = Object.assign({}, Solver.DEFAULT_RULES, { allowMul: false, allowDiv: false });
  const s = Play.createSession('9886', rules);
  const allowed = Play.getAllowedOpsForTile(s, 1);
  assert.equal(allowed.add, true);
  assert.equal(allowed.sub, true);
  assert.equal(allowed.mul, false);
  assert.equal(allowed.div, false);
  assert.equal(allowed.bin, true);

  const badMul = Play.applyBinary(s, 2, '*', 3);
  assert.equal(badMul.ok, false);
  assert.equal(badMul.error, '「×」は設定でOFFです');
  assert.deepEqual(badMul.session.blocks.map((b) => b.label), ['9', '8', '8', '6']);

  const badDiv = Play.applyBinary(s, 2, '/', 3);
  assert.equal(badDiv.ok, false);
  assert.equal(badDiv.error, '「÷」は設定でOFFです');

  const noAddSub = Object.assign({}, Solver.DEFAULT_RULES, { allowAdd: false, allowSub: false });
  const s2 = Play.createSession('12', noAddSub);
  assert.equal(Play.applyBinary(s2, 1, '+', 2).error, '「+」は設定でOFFです');
  assert.equal(Play.applyBinary(s2, 1, '-', 2).error, '「−」は設定でOFFです');

  const allOff = Object.assign({}, Solver.DEFAULT_RULES, { allowAdd: false, allowSub: false, allowMul: false, allowDiv: false });
  const sOff = Play.createSession('12', allOff);
  assert.equal(Play.getAllowedOpsForTile(sOff, 1).bin, false);

  // History ID separates operator sets
  let list = [];
  list = Play.History.upsertEntry(list, {
    digits: '9886',
    rules: Solver.DEFAULT_RULES,
    source: 'manual',
    status: 'solved',
    expr: '8 × 8 − 9 × 6',
    stage: 'L1',
    timestamp: 100
  });
  list = Play.History.upsertEntry(list, {
    digits: '9886',
    rules,
    source: 'manual',
    status: 'unsolved',
    timestamp: 200
  });
  assert.equal(list.length, 2);
  assert.notEqual(list[0].id, list[1].id);
  assert.equal(list[0].rules.allowMul, false);
  assert.equal(list[1].rules.allowMul, true);
});

test('matchWithSolver recognizes conceptually equivalent solutions and History collapses permutations unless adjacent concat', () => {
  // 9980: 9 + 9 + 0 − 8 is conceptually equivalent to representative 9 + 9 − 8 + 0
  const s = Play.createSession('9980', Solver.DEFAULT_RULES);
  const a1 = Play.applyBinary(s, 1, '+', 2); // 18
  const a2 = Play.applyBinary(a1.session, a1.session.lastMergedId, '+', 4); // 18 + 0 = 18
  const a3 = Play.applyBinary(a2.session, a2.session.lastMergedId, '-', 3); // 18 - 8 = 10
  assert.equal(a3.session.outcome.status, 'solved');
  const m = Play.matchWithSolver(a3.session.outcome, '9980', Solver.DEFAULT_RULES);
  assert.equal(m.isRepresentative, true);
  assert.equal(m.shallowTotal, 1);

  // History collapses permutations (9886 and 6889) under non-adjacent concat modes
  let list = [];
  list = Play.History.upsertEntry(list, { digits: '9886', rules: Solver.DEFAULT_RULES, source: 'random', status: 'pending', timestamp: 100 });
  list = Play.History.upsertEntry(list, { digits: '6889', rules: Solver.DEFAULT_RULES, source: 'manual', status: 'solved', expr: '8 × 8 − 9 × 6', stage: 'L1', timestamp: 200 });
  assert.equal(list.length, 1);
  assert.equal(list[0].digits, '6889');
  assert.equal(list[0].status, 'solved');

  // Adjacent concat keeps order-sensitive entries separate
  const adj = Object.assign({}, Solver.DEFAULT_RULES, { concat: 'adjacent' });
  let adjList = [];
  adjList = Play.History.upsertEntry(adjList, { digits: '1100', rules: adj, source: 'manual', status: 'pending', timestamp: 100 });
  adjList = Play.History.upsertEntry(adjList, { digits: '0011', rules: adj, source: 'manual', status: 'pending', timestamp: 200 });
  assert.equal(adjList.length, 2);
});

test('Custom targets (12, 24) work in Play outcomes, rulesKey backward compat, and History isolation', () => {
  // Backward-compatible rulesKey
  assert.equal(Play.rulesKey(Solver.DEFAULT_RULES), 'none|0|off|0|1111');
  assert.equal(Play.rulesKey({ ...Solver.DEFAULT_RULES, target: 12 }), 'none|0|off|0|1111|t12');
  assert.equal(Play.rulesKey({ ...Solver.DEFAULT_RULES, target: 24 }), 'none|0|off|0|1111|t24');

  // Make 12 play: 3 * 4 = 12 (solved)
  const rules12 = Object.assign({}, Solver.DEFAULT_RULES, { target: 12 });
  let s = Play.createSession('34', rules12);
  const r12 = Play.applyBinary(s, s.blocks[0].id, '*', s.blocks[1].id);
  assert.equal(r12.ok, true);
  assert.equal(r12.session.outcome.status, 'solved');
  assert.equal(r12.session.outcome.valueText, '12');

  // Make 12 play: 3 + 4 = 7 != 12 (not_ten)
  let sMiss = Play.createSession('34', rules12);
  const rMiss = Play.applyBinary(sMiss, sMiss.blocks[0].id, '+', sMiss.blocks[1].id);
  assert.equal(rMiss.ok, true);
  assert.equal(rMiss.session.outcome.status, 'not_ten');
  assert.equal(rMiss.session.outcome.valueText, '7');

  // Make 24 play: (1 + 2 + 3) * 4 = 24
  const rules24 = Object.assign({}, Solver.DEFAULT_RULES, { target: 24 });
  let s24 = Play.createSession('1234', rules24);
  s24 = Play.applyBinary(s24, s24.blocks[0].id, '+', s24.blocks[1].id).session; // 3
  s24 = Play.applyBinary(s24, s24.blocks[0].id, '+', s24.blocks[1].id).session; // 6
  const r24 = Play.applyBinary(s24, s24.blocks[0].id, '*', s24.blocks[1].id); // 24
  assert.equal(r24.ok, true);
  assert.equal(r24.session.outcome.status, 'solved');
  assert.equal(r24.session.outcome.valueText, '24');

  // History isolates target=10 vs target=12 and preserves legacy entries without target field
  let hist = [];
  const legacyRules = { concat: 'none', allowSqrt: false, squareMode: 'off', allowFractions: false, allowAdd: true, allowSub: true, allowMul: true, allowDiv: true };
  hist = Play.History.upsertEntry(hist, { digits: '1234', rules: legacyRules, source: 'manual', status: 'solved', expr: '1 + 2 + 3 + 4', stage: 'L1', timestamp: 100 });
  hist = Play.History.upsertEntry(hist, { digits: '1234', rules: rules12, source: 'manual', status: 'solved', expr: '(1 + 2) × 4', stage: 'L1', timestamp: 200 });
  assert.equal(hist.length, 2);
  const e10 = hist.find((e) => e.rules.target === 10);
  const e12 = hist.find((e) => e.rules.target === 12);
  assert.ok(e10 && e10.id === '1234::none|0|off|0|1111');
  assert.ok(e12 && e12.id === '1234::none|0|off|0|1111|t12');
});
