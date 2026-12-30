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
  // 9886, L1: includes 8 × 8 − 9 × 6 = 10 and prefers zero-paren intuitive form
  const r9886 = Solver.solveSync('9886', { concat: 'none', allowSqrt: false, squareMode: 'off' }, { mode: 'all' });
  assert.equal(r9886.solved, true);
  assert.equal(r9886.shallowestStage, 'L1');
  assert.equal(r9886.representative.expr, '8 × 8 − 9 × 6');
  assert.equal(Solver.formatBreakdown(r9886.representative.ast), '= 64 − 54 = 10');

  // 231, L1 unsolved; square consume2 ON -> 3² + 1 = 10 (uses the single '2' as exponent)
  const r231L1 = Solver.solveSync('231', { concat: 'none', allowSqrt: false, squareMode: 'off' }, { mode: 'all' });
  assert.equal(r231L1.solved, false);
  const r231C2 = Solver.solveSync('231', { concat: 'none', allowSqrt: false, squareMode: 'consume2' }, { mode: 'all' });
  assert.equal(r231C2.solved, true);
  assert.equal(r231C2.shallowestStage, 'L3');
  assert.ok(r231C2.allSolutions.some((s) => s.expr === '3² + 1'));

  // 1100: L1 unsolved, adjacent concat ON solved
  const r1100L1 = Solver.solveSync('1100', { concat: 'none', allowSqrt: false, squareMode: 'off' }, { mode: 'all' });
  assert.equal(r1100L1.solved, false);
  const r1100Adj = Solver.solveSync('1100', { concat: 'adjacent', allowSqrt: false, squareMode: 'off' }, { mode: 'all' });
  assert.equal(r1100Adj.solved, true);
  assert.equal(r1100Adj.shallowestStage, 'L2');

  // 10: L2 trivial concat
  const r10 = Solver.solveSync('10', { concat: 'adjacent', allowSqrt: false, squareMode: 'off' }, { mode: 'all' });
  assert.equal(r10.solved, true);
  assert.equal(r10.shallowestStage, 'L2');
  assert.equal(r10.representative.expr, '10');
  assert.equal(r10.representative.isTrivialConcat, true);
  assert.equal(Solver.formatBreakdown(r10.representative.ast), null);

  // 0000: unsolved under all rules, no division by zero
  const r0000 = Solver.solveSync('0000', { concat: 'free', allowSqrt: true, squareMode: 'free' }, { mode: 'all' });
  assert.equal(r0000.solved, false);
  assert.equal(r0000.totalSolutions, 0);

  // 46: L1 6 + 4
  const r46 = Solver.solveSync('46', { concat: 'none', allowSqrt: false, squareMode: 'off' }, { mode: 'all' });
  assert.equal(r46.solved, true);
  assert.equal(r46.shallowestStage, 'L1');
  assert.equal(r46.totalSolutions, 1);
  assert.equal(Solver.Rat.isTen(Solver.evalAst(r46.representative.ast)), true);

  // 11: unsolved under all rules
  const r11 = Solver.solveSync('11', { concat: 'free', allowSqrt: true, squareMode: 'free' }, { mode: 'all' });
  assert.equal(r11.solved, false);

  // Leading zero preserved
  const r012Adj = Solver.solveSync('012', { concat: 'adjacent', allowSqrt: false, squareMode: 'off' }, { mode: 'all' });
  assert.equal(r012Adj.solved, false);
  const r012Free = Solver.solveSync('012', { concat: 'free', allowSqrt: false, squareMode: 'off' }, { mode: 'all' });
  assert.equal(r012Free.solved, false);
  const r0986 = Solver.solveSync('0986', { concat: 'none', allowSqrt: false, squareMode: 'off' }, { mode: 'representative' });
  assert.equal(r0986.digits, '0986');
  assert.equal(r0986.solved, false);
  const r0981 = Solver.solveSync('0981', { concat: 'none', allowSqrt: false, squareMode: 'off' }, { mode: 'representative' });
  assert.equal(r0981.solved, true);
  assert.ok(r0981.representative.expr.includes('0'));
});

test('squareMode consume2 consumes one input 2 digit, while free allows symbol reuse', () => {
  // 263: cannot do 6² ÷ 3 − 2 under consume2 because only one '2' exists
  const r263C2 = Solver.solveSync('263', { concat: 'none', allowSqrt: false, squareMode: 'consume2' }, { mode: 'all' });
  assert.equal(r263C2.solved, false);
  const r263C2Full = Solver.solveSync('263', Solver.DEFAULT_RULES, { mode: 'all' });
  assert.equal(r263C2Full.allSolutions.some((s) => s.expr === '6² ÷ 3 − 2'), false);

  // 263 under free mode DOES allow 6² ÷ 3 − 2
  const r263Free = Solver.solveSync('263', { concat: 'none', allowSqrt: false, squareMode: 'free' }, { mode: 'all' });
  assert.equal(r263Free.solved, true);
  assert.ok(r263Free.allSolutions.some((s) => s.expr === '6² ÷ 3 − 2'));

  // 246 under consume2 -> 4² − 6 = 10
  const r246 = Solver.solveSync('246', { concat: 'none', allowSqrt: false, squareMode: 'consume2' }, { mode: 'all' });
  assert.equal(r246.solved, true);
  assert.ok(r246.allSolutions.some((s) => s.expr === '4² − 6'));

  // 2263 under consume2 -> 6² ÷ 3 − 2 = 10 (uses both '2's: one as exponent, one as -2)
  const r2263 = Solver.solveSync('2263', { concat: 'none', allowSqrt: false, squareMode: 'consume2' }, { mode: 'all' });
  assert.equal(r2263.solved, true);
  assert.ok(r2263.allSolutions.some((s) => s.expr === '6² ÷ 3 − 2'));

  // Digit multiset check for consume2 solutions
  function countUsedDigits(node, map) {
    if (node.type === 'num') {
      for (const ch of node.text) map[ch] = (map[ch] || 0) + 1;
    } else if (node.type === 'bin') {
      countUsedDigits(node.left, map);
      countUsedDigits(node.right, map);
    } else if (node.type === 'sq') {
      if (node.consumesTwo) map['2'] = (map['2'] || 0) + 1;
      countUsedDigits(node.arg, map);
    } else if (node.type === 'sqrt') {
      countUsedDigits(node.arg, map);
    }
    return map;
  }
  function expectedCounts(digits) {
    const map = {};
    for (const ch of digits) map[ch] = (map[ch] || 0) + 1;
    return map;
  }
  for (const d of ['231', '246', '2263', '263', '2579']) {
    const res = Solver.solveSync(d, { concat: 'adjacent', allowSqrt: true, squareMode: 'consume2' }, { mode: 'all' });
    const exp = expectedCounts(d);
    for (const sol of res.allSolutions) {
      assert.deepEqual(countUsedDigits(sol.ast, {}), exp, `${d} digit multiset mismatch in ${sol.expr}`);
      assert.equal(Solver.Rat.isTen(Solver.evalAst(sol.ast)), true, `${d} AST eval failed: ${sol.expr}`);
    }
  }
});

test('Intuitive ranking strictly prefers integer non-negative solutions over fractions and negatives', () => {
  for (const d of ['9886', '1234', '2468', '3478', '1346']) {
    const res = Solver.solveSync(d, Solver.DEFAULT_RULES, { mode: 'all' });
    for (const st of ['L1', 'L2', 'L3']) {
      const list = res.solutionsByStage[st];
      for (let i = 1; i < list.length; i += 1) {
        const prev = list[i - 1];
        const curr = list[i];
        if (prev.unaryCount === curr.unaryCount && prev.usesFreeConcat === curr.usesFreeConcat && prev.concatCount === curr.concatCount) {
          const pFrac = prev.fractionCount > 0 ? 1 : 0;
          const cFrac = curr.fractionCount > 0 ? 1 : 0;
          assert.ok(pFrac <= cFrac, `${d}/${st}: fraction came before integer: ${prev.expr} vs ${curr.expr}`);
          if (pFrac === cFrac && prev.fractionCount === curr.fractionCount) {
            const pNeg = prev.negativeCount > 0 ? 1 : 0;
            const cNeg = curr.negativeCount > 0 ? 1 : 0;
            assert.ok(pNeg <= cNeg, `${d}/${st}: negative came before non-negative: ${prev.expr} vs ${curr.expr}`);
          }
        }
      }
    }
  }
});

test('Leading zero rules for multi-digit concatenation', () => {
  const adj01 = Solver.solveSync('01', { concat: 'adjacent', allowSqrt: false, squareMode: 'off' }, { mode: 'all' });
  assert.equal(adj01.solved, false);
  const free01 = Solver.solveSync('01', { concat: 'free', allowSqrt: false, squareMode: 'off' }, { mode: 'all' });
  assert.equal(free01.solved, true);
  assert.equal(free01.representative.expr, '10');
});

test('Fractional intermediate values work (e.g. 1199 -> (1 + 1 ÷ 9) × 9)', () => {
  const res = Solver.solveSync('1199', { concat: 'none', allowSqrt: false, squareMode: 'off' }, { mode: 'all' });
  assert.equal(res.solved, true);
  assert.equal(res.shallowestStage, 'L1');
  for (const sol of res.allSolutions) {
    assert.equal(Solver.Rat.isTen(Solver.evalAst(sol.ast)), true, `AST failed eval: ${sol.expr}`);
  }
});

test('Unary limit is at most 1 total across entire expression', () => {
  const r001 = Solver.solveSync('001', { concat: 'free', allowSqrt: true, squareMode: 'off' }, { mode: 'all' });
  assert.equal(r001.solved, true);
  assert.ok(r001.allSolutions.some((s) => s.expr === '√100'));

  for (const digits of ['9886', '231', '1199', '3478']) {
    const res = Solver.solveSync(digits, { concat: 'adjacent', allowSqrt: true, squareMode: 'consume2' }, { mode: 'all' });
    const keys = new Set();
    for (const sol of res.allSolutions) {
      assert.ok(sol.unaryCount <= 1, `${digits} exceeded unary limit: ${sol.expr}`);
      assert.equal(Solver.Rat.isTen(Solver.evalAst(sol.ast)), true, `${digits} AST eval mismatch: ${sol.expr}`);
      assert.equal(keys.has(sol.canonicalKey), false, `${digits} duplicate canonicalKey: ${sol.canonicalKey}`);
      keys.add(sol.canonicalKey);
    }
    const sumBuckets = res.solutionsByStage.L1.length + res.solutionsByStage.L2.length + res.solutionsByStage.L3.length;
    assert.equal(sumBuckets, res.totalSolutions);
  }
});

test('checkSolvability hides expressions and matches solveSync signal', () => {
  const cases = [
    ['9886', 'green', 'L1'],
    ['231', 'yellow', 'L3'],
    ['263', 'red', null], // default consume2 forbids reusing the single 2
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
  assert.equal(a.allStagesEnumerated, false);

  const r13 = Solver.solveSync('13', { concat: 'adjacent', allowSqrt: true, squareMode: 'free' }, { mode: 'representative' });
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

test('generateRandomProblem obeys digitCount, difficulty, and previousDigits avoidance', () => {
  for (const dc of [2, 3, 4]) {
    for (const difficulty of ['easy', 'normal', 'hard', 'any']) {
      let prev = null;
      for (let i = 0; i < 6; i += 1) {
        const p = Solver.generateRandomProblem({ digitCount: dc, difficulty, rules: Solver.DEFAULT_RULES, previousDigits: prev });
        assert.equal(p.digits.length, dc);
        assert.notEqual(p.digits, prev);
        if (difficulty === 'easy') {
          const res = Solver.solveSync(p.digits, { concat: 'none', allowSqrt: false, squareMode: 'off' }, { mode: 'representative' });
          assert.equal(res.solved, true);
          assert.equal(res.representative.fractionCount, 0);
          assert.equal(res.representative.negativeCount, 0);
          assert.equal(res.representative.divCount, 0);
        } else if (difficulty === 'normal') {
          assert.equal(Solver.checkSolvability(p.digits, { concat: 'none', allowSqrt: false, squareMode: 'off' }).solvable, true);
        } else if (difficulty === 'hard') {
          assert.equal(Solver.checkSolvability(p.digits, Solver.DEFAULT_RULES).solvable, true);
        }
        prev = p.digits;
      }
    }
  }
});

test('Quick benchmark for 4-digit L1 representative, L3 full, and hard random generation', () => {
  const t0 = performance.now();
  const rep = Solver.solveSync('9886', Solver.DEFAULT_RULES, { mode: 'representative' });
  const t1 = performance.now();
  const all = Solver.solveSync('9886', Solver.DEFAULT_RULES, { mode: 'all' });
  const t2 = performance.now();
  const hard = Solver.generateRandomProblem({ digitCount: 4, difficulty: 'hard', rules: Solver.DEFAULT_RULES });
  const t3 = performance.now();
  console.log(`9886 rep: ${rep.representative.expr} (${(t1 - t0).toFixed(2)} ms)`);
  console.log(`9886 all (adj+sqrt+consume2): ${all.totalSolutions} unique solutions (${(t2 - t1).toFixed(2)} ms)`);
  console.log(`4d hard random: ${hard.digits} (${(t3 - t2).toFixed(2)} ms)`);
  assert.equal(rep.solved, true);
  assert.ok(all.totalSolutions > 0);
});
