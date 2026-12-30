import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Solver = require('../miniapps/make10/solver.js');

test('normalizeInput handles valid, full-width, hyphenated, leading zeros, and invalid strings', () => {
  assert.deepEqual(Solver.normalizeInput('9886'), { ok: true, reason: null, digits: '9886' });
  assert.deepEqual(Solver.normalizeInput('９８８６'), { ok: true, reason: null, digits: '9886' });
  assert.deepEqual(Solver.normalizeInput(' 98-86 '), { ok: true, reason: null, digits: '9886' });
  assert.deepEqual(Solver.normalizeInput('98 86'), { ok: true, reason: null, digits: '9886' });
  assert.deepEqual(Solver.normalizeInput('９８ー８６'), { ok: true, reason: null, digits: '9886' });
  assert.deepEqual(Solver.normalizeInput('012'), { ok: true, reason: null, digits: '012' });
  assert.deepEqual(Solver.normalizeInput('0986'), { ok: true, reason: null, digits: '0986' });
  assert.deepEqual(Solver.normalizeInput('0000'), { ok: true, reason: null, digits: '0000' });
  assert.deepEqual(Solver.normalizeInput('10'), { ok: true, reason: null, digits: '10' });

  assert.equal(Solver.normalizeInput('').reason, 'empty');
  assert.equal(Solver.normalizeInput('   ').reason, 'empty');
  assert.equal(Solver.normalizeInput('5').reason, 'too_short');
  assert.equal(Solver.normalizeInput('12345').reason, 'too_long');
  assert.equal(Solver.normalizeInput('12345').digits, '12345');
  assert.equal(Solver.normalizeInput('98a6').reason, 'invalid_chars');
  assert.equal(Solver.normalizeInput('+123').reason, 'invalid_chars');
  assert.equal(Solver.normalizeInput('12.3').reason, 'invalid_chars');
  assert.equal(Solver.normalizeInput('--98').reason, 'invalid_chars');
  assert.equal(Solver.normalizeInput('98--86').reason, 'invalid_chars');
  assert.equal(Solver.normalizeInput('98-').reason, 'invalid_chars');
  assert.equal(Solver.normalizeInput('-98').reason, 'invalid_chars');
});

test('Rat exact rational arithmetic and exact sqrt', () => {
  const r = Solver.Rat;
  const a = r.div(r.fromInt(1), r.fromInt(9));
  const sum = r.add(r.fromInt(1), a);
  const ten = r.mul(sum, r.fromInt(9));
  assert.equal(r.isTen(ten), true);
  assert.equal(r.div(r.fromInt(5), r.fromInt(0)), null);
  assert.equal(r.sqrt(r.fromInt(-1)), null);
  assert.equal(r.sqrt(r.fromInt(2)), null);
  assert.deepEqual(r.sqrt(r.make(9n, 4n)), { n: 3n, d: 2n });
  assert.equal(r.sqrt(r.make(9n, 2n)), null);
});

test('Spec §8 table cases match exact expectations', () => {
  // 9886, L1: includes 8 × 8 − 9 × 6 = 10
  const r9886 = Solver.solveSync('9886', { concat: 'none', allowSqrt: false, allowSquare: false }, { mode: 'all' });
  assert.equal(r9886.solved, true);
  assert.equal(r9886.shallowestStage, 'L1');
  assert.ok(r9886.allSolutions.some((s) => s.expr === '8 × 8 − 9 × 6'), '9886 should include 8 × 8 − 9 × 6');

  // 231, L1 unsolved; square ON solved
  const r231L1 = Solver.solveSync('231', { concat: 'none', allowSqrt: false, allowSquare: false }, { mode: 'all' });
  assert.equal(r231L1.solved, false);
  const r231Sq = Solver.solveSync('231', { concat: 'none', allowSqrt: false, allowSquare: true }, { mode: 'all' });
  assert.equal(r231Sq.solved, true);
  assert.equal(r231Sq.shallowestStage, 'L3');
  assert.ok(r231Sq.allSolutions.some((s) => s.expr.includes('3²')));

  // 1100: L1 unsolved, adjacent concat ON solved
  const r1100L1 = Solver.solveSync('1100', { concat: 'none', allowSqrt: false, allowSquare: false }, { mode: 'all' });
  assert.equal(r1100L1.solved, false);
  const r1100Adj = Solver.solveSync('1100', { concat: 'adjacent', allowSqrt: false, allowSquare: false }, { mode: 'all' });
  assert.equal(r1100Adj.solved, true);
  assert.equal(r1100Adj.shallowestStage, 'L2');

  // 10: L2 trivial concat
  const r10 = Solver.solveSync('10', { concat: 'adjacent', allowSqrt: false, allowSquare: false }, { mode: 'all' });
  assert.equal(r10.solved, true);
  assert.equal(r10.shallowestStage, 'L2');
  assert.equal(r10.representative.expr, '10');
  assert.equal(r10.representative.isTrivialConcat, true);
  assert.equal(Solver.formatBreakdown(r10.representative.ast), null);

  // 0000: unsolved under all rules, no division by zero
  const r0000 = Solver.solveSync('0000', { concat: 'free', allowSqrt: true, allowSquare: true }, { mode: 'all' });
  assert.equal(r0000.solved, false);
  assert.equal(r0000.totalSolutions, 0);

  // 46: L1 4 + 6 (or 6 + 4)
  const r46 = Solver.solveSync('46', { concat: 'none', allowSqrt: false, allowSquare: false }, { mode: 'all' });
  assert.equal(r46.solved, true);
  assert.equal(r46.shallowestStage, 'L1');
  assert.equal(r46.totalSolutions, 1);
  assert.equal(Solver.Rat.isTen(Solver.evalAst(r46.representative.ast)), true);

  // 11: unsolved under all rules
  const r11 = Solver.solveSync('11', { concat: 'free', allowSqrt: true, allowSquare: true }, { mode: 'all' });
  assert.equal(r11.solved, false);

  // Leading zero preserved: 012 & 0986
  const r012Adj = Solver.solveSync('012', { concat: 'adjacent', allowSqrt: false, allowSquare: false }, { mode: 'all' });
  assert.equal(r012Adj.solved, false); // 01, 012 forbidden; 12+0=12, 12-0=12, 12*0=0
  const r012Free = Solver.solveSync('012', { concat: 'free', allowSqrt: false, allowSquare: false }, { mode: 'all' });
  assert.equal(r012Free.solved, false); // 10±2=12/8, 20÷1=20, 21±0=21, 12±0=12 -> none equals 10
  const r0986 = Solver.solveSync('0986', { concat: 'none', allowSqrt: false, allowSquare: false }, { mode: 'representative' });
  assert.equal(r0986.digits, '0986');
  assert.equal(r0986.solved, false); // 9,8,6,0 with L1 only has no solution; check with square ON:
  const r0986Ext = Solver.solveSync('0986', { concat: 'none', allowSqrt: true, allowSquare: true }, { mode: 'representative' });
  assert.equal(r0986Ext.solved, true);
  assert.ok(r0986Ext.allSolutions.every((s) => s.expr.includes('0')), '0986 must preserve leading 0');
  const r0981 = Solver.solveSync('0981', { concat: 'none', allowSqrt: false, allowSquare: false }, { mode: 'representative' });
  assert.equal(r0981.digits, '0981');
  assert.equal(r0981.solved, true);
  assert.ok(r0981.representative.expr.includes('0'), '0981 must preserve leading 0');
});

test('Leading zero rules for multi-digit concatenation', () => {
  // 01 with adjacent concat must not allow 01 (=1), and 10 is reverse so adjacent forbids it
  const adj01 = Solver.solveSync('01', { concat: 'adjacent', allowSqrt: false, allowSquare: false }, { mode: 'all' });
  assert.equal(adj01.solved, false);
  // 01 with free concat DOES allow 10
  const free01 = Solver.solveSync('01', { concat: 'free', allowSqrt: false, allowSquare: false }, { mode: 'all' });
  assert.equal(free01.solved, true);
  assert.equal(free01.representative.expr, '10');
});

test('Fractional intermediate values work (e.g. 1199 -> (1 + 1 ÷ 9) × 9)', () => {
  const res = Solver.solveSync('1199', { concat: 'none', allowSqrt: false, allowSquare: false }, { mode: 'all' });
  assert.equal(res.solved, true);
  assert.equal(res.shallowestStage, 'L1');
  for (const sol of res.allSolutions) {
    assert.equal(Solver.Rat.isTen(Solver.evalAst(sol.ast)), true, `AST failed eval: ${sol.expr}`);
  }
});

test('Unary limit is at most 1 total across entire expression', () => {
  // Check 99 with sqrt only: sqrt(9)=3 -> cannot make 10 with one sqrt (3+9=12, 9-3=6).
  // Check 41 with sqrt only: sqrt(4)=2 -> 2+1=3 (no).
  // Check 16 -> sqrt(16)=4 (no). Check 25 -> wait 100 -> 10! (100 is 3 digits)
  // 001 with adjacent: 100 -> sqrt(100) = 10! (free concat)
  const r001 = Solver.solveSync('001', { concat: 'free', allowSqrt: true, allowSquare: false }, { mode: 'all' });
  assert.equal(r001.solved, true);
  assert.ok(r001.allSolutions.some((s) => s.expr === '√100'));

  // All returned solutions have unaryCount <= 1 and evalAst === 10
  for (const digits of ['9886', '231', '1199', '3478']) {
    const res = Solver.solveSync(digits, { concat: 'adjacent', allowSqrt: true, allowSquare: true }, { mode: 'all' });
    const keys = new Set();
    for (const sol of res.allSolutions) {
      assert.ok(sol.unaryCount <= 1, `${digits} exceeded unary limit: ${sol.expr}`);
      assert.equal(Solver.Rat.isTen(Solver.evalAst(sol.ast)), true, `${digits} AST eval mismatch: ${sol.expr}`);
      assert.equal(keys.has(sol.canonicalKey), false, `${digits} duplicate canonicalKey: ${sol.canonicalKey}`);
      keys.add(sol.canonicalKey);
    }
    // No cross-stage duplication
    const sumBuckets = res.solutionsByStage.L1.length + res.solutionsByStage.L2.length + res.solutionsByStage.L3.length;
    assert.equal(sumBuckets, res.totalSolutions);
  }
});

test('checkSolvability hides expressions and matches solveSync signal', () => {
  const cases = [
    ['9886', 'green', 'L1'],
    ['231', 'yellow', 'L3'],
    ['1100', 'yellow', 'L2'],
    ['0000', 'red', null],
    ['11', 'red', null]
  ];
  for (const [digits, expectedSignal, expectedStage] of cases) {
    const chk = Solver.checkSolvability(digits, Solver.DEFAULT_RULES);
    assert.equal(chk.signal, expectedSignal, `${digits} signal`);
    assert.equal(chk.shallowestStage, expectedStage, `${digits} stage`);
    assert.equal('representative' in chk, false);
    assert.equal('expr' in chk, false);
    assert.equal('ast' in chk, false);
  }
});

test('Deterministic representative selection and breakdown formatting', () => {
  const a = Solver.solveSync('9886', Solver.DEFAULT_RULES, { mode: 'representative' });
  const b = Solver.solveSync('9886', Solver.DEFAULT_RULES, { mode: 'representative' });
  assert.equal(a.representative.expr, b.representative.expr);
  assert.equal(a.allStagesEnumerated, false); // L1 stopped early when mode=representative
  const bd = Solver.formatBreakdown(a.representative.ast);
  assert.ok(bd === null || bd.endsWith('= 10'));

  // Breakdown operand order must match displayed expression order (e.g. 13 -> 3² + 1 -> = 9 + 1 = 10)
  const r13 = Solver.solveSync('13', Solver.DEFAULT_RULES, { mode: 'representative' });
  assert.equal(r13.representative.expr, '3² + 1');
  assert.equal(Solver.formatBreakdown(r13.representative.ast), '= 9 + 1 = 10');
  const r54 = Solver.solveSync('54', Solver.DEFAULT_RULES, { mode: 'representative' });
  assert.equal(r54.representative.expr, '√4 × 5');
  assert.equal(Solver.formatBreakdown(r54.representative.ast), '= 2 × 5 = 10');
});

test('solveAsync emits real search events and supports AbortController cancellation', async () => {
  const events = [];
  const res = await Solver.solveAsync('9886', Solver.DEFAULT_RULES, {
    mode: 'representative',
    runId: 'test-run',
    onEvent: (ev) => events.push(ev)
  });
  assert.equal(res.solved, true);
  assert.equal(res.cancelled, false);
  assert.ok(events.some((e) => e.type === 'stage_start' && e.stage === 'L1'));
  const samples = events.filter((e) => e.type === 'eval_sample');
  assert.ok(samples.length >= 2);
  assert.ok(samples.some((e) => e.isHit && e.valueText === '10'));
  assert.ok(events.some((e) => e.type === 'stage_complete' && e.stage === 'L1'));
  assert.ok(events.some((e) => e.type === 'search_complete'));

  // Immediate abort
  const ac = new AbortController();
  ac.abort();
  const cancelledEvents = [];
  const cRes = await Solver.solveAsync('9886', Solver.DEFAULT_RULES, {
    mode: 'all',
    signal: ac.signal,
    onEvent: (ev) => cancelledEvents.push(ev)
  });
  assert.equal(cRes.cancelled, true);
  assert.ok(cancelledEvents.some((e) => e.type === 'cancelled'));
});

test('generateRandomProblem obeys digitCount, L1 solvability, and previousDigits avoidance', () => {
  let prev = null;
  for (const dc of [2, 3, 4]) {
    prev = null;
    for (let i = 0; i < 15; i += 1) {
      const p = Solver.generateRandomProblem({ digitCount: dc, previousDigits: prev });
      assert.equal(p.digits.length, dc);
      assert.notEqual(p.digits, prev);
      assert.equal(p.isL1Guaranteed, true);
      const chk = Solver.checkSolvability(p.digits, { concat: 'none', allowSqrt: false, allowSquare: false });
      assert.equal(chk.solvable, true, `${p.digits} should be L1 solvable`);
      prev = p.digits;
    }
  }
  const anyProb = Solver.generateRandomProblem({ digitCount: 4, includeUnsolvable: true, previousDigits: '1234' });
  assert.equal(anyProb.digits.length, 4);
  assert.notEqual(anyProb.digits, '1234');
  assert.equal(anyProb.isL1Guaranteed, false);
});

test('Quick benchmark for 4-digit L1 representative and L3 full enumeration', () => {
  const t0 = performance.now();
  const rep = Solver.solveSync('9886', Solver.DEFAULT_RULES, { mode: 'representative' });
  const t1 = performance.now();
  const all = Solver.solveSync('9886', Solver.DEFAULT_RULES, { mode: 'all' });
  const t2 = performance.now();
  console.log(`9886 rep: ${rep.representative.expr} (${(t1 - t0).toFixed(2)} ms)`);
  console.log(`9886 all (adj+unary): ${all.totalSolutions} unique solutions (${(t2 - t1).toFixed(2)} ms)`);
  assert.equal(rep.solved, true);
  assert.ok(all.totalSolutions > 0);
});
