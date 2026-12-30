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
  const s0 = Play.createSession('1199', Solver.DEFAULT_RULES);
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

  // Cap at 40 entries, newest first
  for (let i = 0; i < 45; i += 1) {
    list = Play.History.upsertEntry(list, {
      digits: String(1000 + i),
      rules: Solver.DEFAULT_RULES,
      source: 'random',
      status: 'pending',
      timestamp: 1000 + i
    });
  }
  assert.equal(list.length, 40);
  assert.equal(list[0].digits, '1044');

  // Persist & reload
  assert.equal(Play.History.saveHistory(storage, list), true);
  const reloaded = Play.History.loadHistory(storage);
  assert.equal(reloaded.length, 40);
  assert.equal(reloaded[0].digits, '1044');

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
