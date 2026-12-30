import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Solver = require('../miniapps/make10/solver.js');

const EXT_RULES = { concat: 'adjacent', allowSqrt: true, squareMode: 'consume2' };
const FREE_RULES = { concat: 'adjacent', allowSqrt: true, squareMode: 'free' };

function flattenTokens(tokens) {
  let s = '';
  for (const t of tokens) {
    if (t.children) s += flattenTokens(t.children);
    else s += t.text;
  }
  return s;
}

test('DEFAULT_RULES is pure arithmetic (no concat, no square, no sqrt)', () => {
  assert.deepEqual(Solver.DEFAULT_RULES, { concat: 'none', allowSqrt: false, squareMode: 'off' });
  assert.equal(Solver.hasExtensions(Solver.DEFAULT_RULES), false);
  assert.equal(Solver.hasExtensions(EXT_RULES), true);
  assert.deepEqual(Solver.getEnabledStages(Solver.DEFAULT_RULES), ['L1']);
});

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
  const r9886 = Solver.solveSync('9886', Solver.DEFAULT_RULES, { mode: 'all' });
  assert.equal(r9886.solved, true);
  assert.equal(r9886.shallowestStage, 'L1');
  assert.equal(r9886.representative.expr, '8 × 8 − 9 × 6');
  assert.equal(r9886.representative.arithTier, 1);
  assert.equal(Solver.formatBreakdown(r9886.representative.ast), '= 64 − 54 = 10');

  const r231L1 = Solver.solveSync('231', Solver.DEFAULT_RULES, { mode: 'all' });
  assert.equal(r231L1.solved, false);
  const r231C2 = Solver.solveSync('231', { concat: 'none', allowSqrt: false, squareMode: 'consume2' }, { mode: 'all' });
  assert.equal(r231C2.solved, true);
  assert.equal(r231C2.shallowestStage, 'L3');
  assert.ok(r231C2.allSolutions.some((s) => s.expr === '3² + 1'));

  const r1100L1 = Solver.solveSync('1100', Solver.DEFAULT_RULES, { mode: 'all' });
  assert.equal(r1100L1.solved, false);
  const r1100Adj = Solver.solveSync('1100', { concat: 'adjacent', allowSqrt: false, squareMode: 'off' }, { mode: 'all' });
  assert.equal(r1100Adj.solved, true);
  assert.equal(r1100Adj.shallowestStage, 'L2');

  const r10 = Solver.solveSync('10', { concat: 'adjacent', allowSqrt: false, squareMode: 'off' }, { mode: 'all' });
  assert.equal(r10.solved, true);
  assert.equal(r10.shallowestStage, 'L2');
  assert.equal(r10.representative.expr, '10');
  assert.equal(r10.representative.isTrivialConcat, true);
  assert.equal(Solver.formatBreakdown(r10.representative.ast), null);

  const r0000 = Solver.solveSync('0000', { concat: 'free', allowSqrt: true, squareMode: 'free' }, { mode: 'all' });
  assert.equal(r0000.solved, false);
  assert.equal(r0000.totalSolutions, 0);

  const r46 = Solver.solveSync('46', Solver.DEFAULT_RULES, { mode: 'all' });
  assert.equal(r46.solved, true);
  assert.equal(r46.representative.arithTier, 0);
  assert.equal(r46.totalSolutions, 1);

  const r11 = Solver.solveSync('11', { concat: 'free', allowSqrt: true, squareMode: 'free' }, { mode: 'all' });
  assert.equal(r11.solved, false);
});

test('Arithmetic tier ordering: (+−) < (+−×) < (int ÷) < (negative) < (fraction)', () => {
  // 1234 has pure add+sub 4+3+2+1=10 (arithTier=0)
  const r1234 = Solver.solveSync('1234', Solver.DEFAULT_RULES, { mode: 'all' });
  assert.equal(r1234.representative.arithTier, 0);
  assert.equal(r1234.representative.mulCount, 0);
  assert.equal(r1234.representative.divCount, 0);
  assert.equal(r1234.representative.negativeCount, 0);
  assert.equal(r1234.representative.fractionCount, 0);

  // 1199 requires fractions (arithTier=4)
  const r1199 = Solver.solveSync('1199', Solver.DEFAULT_RULES, { mode: 'all' });
  assert.equal(r1199.representative.arithTier, 4);
  assert.ok(r1199.representative.fractionCount > 0);

  // Monotonic arithTier check across all solutions of representative numbers
  for (const d of ['1234', '9886', '2468', '3478', '1346', '1199']) {
    const res = Solver.solveSync(d, EXT_RULES, { mode: 'all' });
    for (const st of ['L1', 'L2', 'L3']) {
      const list = res.solutionsByStage[st];
      for (let i = 1; i < list.length; i += 1) {
        const prev = list[i - 1];
        const curr = list[i];
        if (prev.ruleTier === curr.ruleTier && prev.unaryCount === curr.unaryCount && prev.usesFreeConcat === curr.usesFreeConcat && prev.concatCount === curr.concatCount) {
          assert.ok(prev.arithTier <= curr.arithTier, `${d}/${st}: arithTier out of order ${prev.expr}(${prev.arithTier}) vs ${curr.expr}(${curr.arithTier})`);
        }
      }
    }
  }
});

test('buildHighlightPlan returns exact aligned token groups and skips flat chains', () => {
  // 9886 -> 8 × 8 − 9 × 6 -> main flattens to exact expression, steps show 64 and 54
  const r9886 = Solver.solveSync('9886', Solver.DEFAULT_RULES, { mode: 'representative' });
  const p9886 = Solver.buildHighlightPlan(r9886.representative.ast);
  assert.ok(p9886 !== null);
  assert.equal(flattenTokens(p9886.mainTokens), r9886.representative.expr);
  assert.equal(flattenTokens(p9886.steps[0]), '64 − 54');

  // 1199 -> fraction multi-step (no undef, exact operand order preserved, fraction wrapped in mul)
  const r1199 = Solver.solveSync('1199', Solver.DEFAULT_RULES, { mode: 'representative' });
  const p1199 = Solver.buildHighlightPlan(r1199.representative.ast);
  assert.ok(p1199 !== null);
  assert.equal(flattenTokens(p1199.mainTokens), r1199.representative.expr);
  assert.equal(flattenTokens(p1199.steps[0]), '(1/9 + 1) × 9');
  assert.equal(flattenTokens(p1199.steps[1]), '(10/9) × 9');
  for (const st of p1199.steps) {
    assert.equal(flattenTokens(st).includes('undef'), false);
  }

  // 1234 -> 4 + 3 + 2 + 1 (pure flat + chain) => null (no distracting highlight)
  const r1234 = Solver.solveSync('1234', Solver.DEFAULT_RULES, { mode: 'representative' });
  assert.equal(Solver.buildHighlightPlan(r1234.representative.ast), null);

  // 231 with consume2 -> 3² + 1 => [3²] + 1 -> [9] + 1
  const r231 = Solver.solveSync('231', EXT_RULES, { mode: 'representative' });
  const p231 = Solver.buildHighlightPlan(r231.representative.ast);
  assert.ok(p231 !== null);
  assert.equal(flattenTokens(p231.mainTokens), '3² + 1');
  assert.equal(flattenTokens(p231.steps[0]), '9 + 1');

  // 46 -> single op => null
  const r46 = Solver.solveSync('46', Solver.DEFAULT_RULES, { mode: 'representative' });
  assert.equal(Solver.buildHighlightPlan(r46.representative.ast), null);
});

test('squareMode consume2 consumes one input 2 digit, while free allows symbol reuse', () => {
  const r263C2 = Solver.solveSync('263', { concat: 'none', allowSqrt: false, squareMode: 'consume2' }, { mode: 'all' });
  assert.equal(r263C2.solved, false);
  const r263Free = Solver.solveSync('263', { concat: 'none', allowSqrt: false, squareMode: 'free' }, { mode: 'all' });
  assert.equal(r263Free.solved, true);
  assert.ok(r263Free.allSolutions.some((s) => s.expr === '6² ÷ 3 − 2'));
  const r2263 = Solver.solveSync('2263', { concat: 'none', allowSqrt: false, squareMode: 'consume2' }, { mode: 'all' });
  assert.equal(r2263.solved, true);
  assert.ok(r2263.allSolutions.some((s) => s.expr === '6² ÷ 3 − 2'));
});

test('checkSolvability adapts cleanly between pure arithmetic and extension modes', () => {
  // Pure arithmetic default: green = (+−× int >= 0), yellow = (÷/neg/frac), red = unsolved
  const p9886 = Solver.checkSolvability('9886', Solver.DEFAULT_RULES);
  assert.equal(p9886.signalMode, 'arithmetic');
  assert.equal(p9886.signal, 'green');
  assert.equal(p9886.subTier, 'basic');

  const p1199 = Solver.checkSolvability('1199', Solver.DEFAULT_RULES);
  assert.equal(p1199.signalMode, 'arithmetic');
  assert.equal(p1199.signal, 'yellow');
  assert.equal(p1199.subTier, 'advanced');

  const p231 = Solver.checkSolvability('231', Solver.DEFAULT_RULES);
  assert.equal(p231.signalMode, 'arithmetic');
  assert.equal(p231.signal, 'red');

  // Extension mode: green = L1, yellow = L2/L3, red = unsolved
  const e231 = Solver.checkSolvability('231', EXT_RULES);
  assert.equal(e231.signalMode, 'extension');
  assert.equal(e231.signal, 'yellow');
  assert.equal(e231.shallowestStage, 'L3');
  const e1199 = Solver.checkSolvability('1199', EXT_RULES);
  assert.equal(e1199.signalMode, 'extension');
  assert.equal(e1199.signal, 'green');
});

test('Deterministic representative selection and breakdown formatting', () => {
  const r13 = Solver.solveSync('13', FREE_RULES, { mode: 'representative' });
  assert.equal(r13.representative.expr, '3² + 1');
  assert.equal(Solver.formatBreakdown(r13.representative.ast), '= 9 + 1 = 10');
  const r54 = Solver.solveSync('54', EXT_RULES, { mode: 'representative' });
  assert.equal(r54.representative.expr, '√4 × 5');
  assert.equal(Solver.formatBreakdown(r54.representative.ast), '= 2 × 5 = 10');
});

test('solveAsync emits real search events including isClose and supports AbortController cancellation', async () => {
  const events = [];
  const res = await Solver.solveAsync('9886', Solver.DEFAULT_RULES, {
    mode: 'representative',
    runId: 'test-run',
    onEvent: (ev) => events.push(ev)
  });
  assert.equal(res.solved, true);
  assert.equal(res.cancelled, false);
  const samples = events.filter((e) => e.type === 'eval_sample');
  assert.ok(samples.some((e) => e.isHit && e.valueText === '10'));
  assert.ok(samples.some((e) => e.isFull && !e.isHit));

  const ac = new AbortController();
  ac.abort();
  const cRes = await Solver.solveAsync('9886', Solver.DEFAULT_RULES, { mode: 'all', signal: ac.signal });
  assert.equal(cRes.cancelled, true);
});

test('Orthogonal random difficulty respects current rules (pure arithmetic vs extensions)', () => {
  for (const dc of [2, 3, 4]) {
    for (const difficulty of ['easy', 'normal', 'hard', 'any']) {
      let prev = null;
      for (let i = 0; i < 6; i += 1) {
        const p = Solver.generateRandomProblem({ digitCount: dc, difficulty, rules: Solver.DEFAULT_RULES, previousDigits: prev });
        assert.equal(p.digits.length, dc);
        assert.notEqual(p.digits, prev);
        if (difficulty === 'easy') {
          const res = Solver.solveSync(p.digits, Solver.DEFAULT_RULES, { mode: 'representative' });
          assert.equal(res.solved, true);
          assert.equal(res.representative.arithTier, 0);
        } else if (difficulty === 'normal') {
          const res = Solver.solveSync(p.digits, Solver.DEFAULT_RULES, { mode: 'representative' });
          assert.equal(res.solved, true);
          assert.equal(res.representative.arithTier, 1);
        } else if (difficulty === 'hard') {
          const res = Solver.solveSync(p.digits, Solver.DEFAULT_RULES, { mode: 'representative' });
          assert.equal(res.solved, true);
        }
        prev = p.digits;
      }
    }
  }
  // With extensions enabled, easy still uses only +− and hard stays solvable under EXT_RULES
  const extHard = Solver.generateRandomProblem({ digitCount: 4, difficulty: 'hard', rules: EXT_RULES });
  assert.equal(Solver.checkSolvability(extHard.digits, EXT_RULES).solvable, true);
  const extEasy = Solver.generateRandomProblem({ digitCount: 4, difficulty: 'easy', rules: EXT_RULES });
  assert.equal(Solver.solveSync(extEasy.digits, EXT_RULES, { mode: 'representative' }).representative.arithTier, 0);
});
