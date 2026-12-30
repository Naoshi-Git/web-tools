import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Solver = require('../miniapps/make10/solver.js');

const FRAC_RULES = Object.assign({}, Solver.DEFAULT_RULES, { allowFractions: true });
const EXT_RULES = { concat: 'adjacent', allowSqrt: true, squareMode: 'consume2', allowFractions: true };
const FREE_RULES = { concat: 'adjacent', allowSqrt: true, squareMode: 'free', allowFractions: true };

function flattenTokens(tokens) {
  let s = '';
  for (const t of tokens) {
    if (t.children) s += flattenTokens(t.children);
    else s += t.text;
  }
  return s;
}

test('DEFAULT_RULES is integer pure arithmetic (all 4 ops ON, fractions OFF, extensions OFF)', () => {
  assert.deepEqual(Solver.DEFAULT_RULES, {
    target: 10,
    concat: 'none',
    allowSqrt: false,
    squareMode: 'off',
    allowFractions: false,
    allowAdd: true,
    allowSub: true,
    allowMul: true,
    allowDiv: true
  });
  assert.equal(Solver.hasExtensions(Solver.DEFAULT_RULES), false);
  assert.equal(Solver.hasExtensions(FRAC_RULES), false);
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

  // 1199 requires fractions (unsolvable by default, arithTier=4 when fractions ON)
  assert.equal(Solver.solveSync('1199', Solver.DEFAULT_RULES, { mode: 'all' }).solved, false);
  const r1199 = Solver.solveSync('1199', FRAC_RULES, { mode: 'all' });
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
  const r1199 = Solver.solveSync('1199', FRAC_RULES, { mode: 'representative' });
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

test('checkSolvability returns unified pattern-based difficulty signals (green=easy, yellow=normal, red=hard, unsolved)', () => {
  // Easy (green): 1234, 627, 848
  for (const d of ['1234', '627', '848']) {
    const chk = Solver.checkSolvability(d, Solver.DEFAULT_RULES);
    assert.equal(chk.solvable, true, d);
    assert.equal(chk.difficulty, 'easy', d);
    assert.equal(chk.signal, 'green', d);
  }

  // Normal (yellow): 9886, 1114
  for (const d of ['9886', '1114']) {
    const chk = Solver.checkSolvability(d, Solver.DEFAULT_RULES);
    assert.equal(chk.solvable, true, d);
    assert.equal(chk.difficulty, 'normal', d);
    assert.equal(chk.signal, 'yellow', d);
  }

  // Hard (red): 9999 (default), 1199 / 3478 (fractions ON)
  const p9999 = Solver.checkSolvability('9999', Solver.DEFAULT_RULES);
  assert.equal(p9999.solvable, true);
  assert.equal(p9999.difficulty, 'hard');
  assert.equal(p9999.signal, 'red');
  for (const d of ['1199', '3478']) {
    const chk = Solver.checkSolvability(d, FRAC_RULES);
    assert.equal(chk.solvable, true, d);
    assert.equal(chk.difficulty, 'hard', d);
    assert.equal(chk.signal, 'red', d);
  }

  // Unsolved: 7788, 1199 (default), 231 (default)
  for (const d of ['7788', '1199', '231']) {
    const chk = Solver.checkSolvability(d, Solver.DEFAULT_RULES);
    assert.equal(chk.solvable, false, d);
    assert.equal(chk.difficulty, 'unsolved', d);
    assert.equal(chk.signal, 'unsolved', d);
  }

  // Extension mode promotes stage accurately
  const e231 = Solver.checkSolvability('231', EXT_RULES);
  assert.equal(e231.solvable, true);
  assert.equal(e231.shallowestStage, 'L3');
  const e1199 = Solver.checkSolvability('1199', EXT_RULES);
  assert.equal(e1199.solvable, true);
  assert.equal(e1199.shallowestStage, 'L1');
  assert.equal(e1199.difficulty, 'hard');
  assert.equal(e1199.signal, 'red');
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

test('Orthogonal random difficulty respects pattern tiers and excludeComboKeys avoids permutations', () => {
  for (const dc of [2, 3, 4]) {
    for (const difficulty of ['easy', 'normal', 'hard', 'any']) {
      let prev = null;
      const seenCombos = new Set();
      for (let i = 0; i < 6; i += 1) {
        const p = Solver.generateRandomProblem({
          digitCount: dc,
          difficulty,
          rules: Solver.DEFAULT_RULES,
          previousDigits: prev,
          excludeComboKeys: seenCombos
        });
        assert.equal(p.digits.length, dc);
        if (prev && dc === 4) {
          assert.notEqual(Solver.comboKey(p.digits), Solver.comboKey(prev));
        }
        if (prev && dc === 3 && difficulty !== 'hard') {
          assert.notEqual(Solver.comboKey(p.digits), Solver.comboKey(prev));
        }
        if (difficulty !== 'any') {
          const res = Solver.solveSync(p.digits, Solver.DEFAULT_RULES, { mode: 'representative' });
          assert.equal(res.solved, true);
          if (dc === 4) {
            assert.equal(Solver.evaluateDifficulty(res).tier, difficulty);
          }
        }
        seenCombos.add(Solver.comboKey(p.digits));
        prev = p.digits;
      }
    }
  }
  // With extensions enabled, easy stays easy and hard stays solvable under EXT_RULES
  const extHard = Solver.generateRandomProblem({ digitCount: 4, difficulty: 'hard', rules: EXT_RULES });
  assert.equal(Solver.checkSolvability(extHard.digits, EXT_RULES).solvable, true);
  assert.equal(Solver.checkSolvability(extHard.digits, EXT_RULES).difficulty, 'hard');
  const extEasy = Solver.generateRandomProblem({ digitCount: 4, difficulty: 'easy', rules: EXT_RULES });
  assert.equal(Solver.checkSolvability(extEasy.digits, EXT_RULES).difficulty, 'easy');
});

test('buildHints provides non-spoiler staged hints across arithmetic and extension cases', () => {
  // 9886: 8 × 8 − 9 × 6 (3 ops) -> 3 hints
  const r9886 = Solver.solveSync('9886', Solver.DEFAULT_RULES, { mode: 'representative' });
  const h9886 = Solver.buildHints(r9886.representative, Solver.DEFAULT_RULES);
  assert.equal(h9886.length, 3);
  assert.deepEqual(h9886[0], { kind: 'ops', ops: ['−', '×'], tags: [] });
  assert.deepEqual(h9886[1], { kind: 'frame', text: '□ − □ = 10' });
  assert.deepEqual(h9886[2], { kind: 'first', expr: '8 × 8', valueText: '64' });

  // 1199: (1 ÷ 9 + 1) × 9 (3 ops, fraction) -> 3 hints (with allowFractions: true)
  const r1199 = Solver.solveSync('1199', FRAC_RULES, { mode: 'representative' });
  const h1199 = Solver.buildHints(r1199.representative, FRAC_RULES);
  assert.equal(h1199.length, 3);
  assert.equal(h1199[0].kind, 'ops');
  assert.deepEqual(h1199[0].ops, ['+', '×', '÷']);
  assert.ok(h1199[0].tags.includes('分数'));
  assert.deepEqual(h1199[1], { kind: 'frame', text: '□ × 9 = 10' });
  assert.deepEqual(h1199[2], { kind: 'first', expr: '1 ÷ 9', valueText: '1/9' });

  // 3478 & 1158: 3 hints, no spoilers, no undef (with allowFractions: true)
  for (const d of ['3478', '1158']) {
    const res = Solver.solveSync(d, FRAC_RULES, { mode: 'representative' });
    const hints = Solver.buildHints(res.representative, FRAC_RULES);
    assert.equal(hints.length, 3);
    assert.equal(hints[1].kind, 'frame');
    assert.ok(hints[1].text.includes('□'));
    assert.notEqual(hints[1].text, `${res.representative.expr} = 10`);
    assert.equal(hints[2].kind, 'first');
    assert.notEqual(hints[2].expr, res.representative.expr);
    assert.notEqual(hints[2].valueText, 'undef');
  }

  // 1234: pure flat + chain -> 1 hint with のみ
  const r1234 = Solver.solveSync('1234', Solver.DEFAULT_RULES, { mode: 'representative' });
  const h1234 = Solver.buildHints(r1234.representative, Solver.DEFAULT_RULES);
  assert.deepEqual(h1234, [{ kind: 'ops', ops: ['+'], tags: ['のみ'] }]);

  // 46: single op -> 1 hint only
  const r46 = Solver.solveSync('46', Solver.DEFAULT_RULES, { mode: 'representative' });
  const h46 = Solver.buildHints(r46.representative, Solver.DEFAULT_RULES);
  assert.equal(h46.length, 1);
  assert.equal(h46[0].kind, 'ops');

  // 231 with consume2: 3² + 1 (2 ops) -> 2 hints
  const r231 = Solver.solveSync('231', EXT_RULES, { mode: 'representative' });
  const h231 = Solver.buildHints(r231.representative, EXT_RULES);
  assert.equal(h231.length, 2);
  assert.deepEqual(h231[0], { kind: 'ops', ops: ['+', 'x²'], tags: ['2を指数'] });
  assert.deepEqual(h231[1], { kind: 'frame', text: '□ + 1 = 10' });

  // 10 with adjacent concat: trivial concat -> 1 hint
  const r10 = Solver.solveSync('10', { concat: 'adjacent', allowSqrt: false, squareMode: 'off' }, { mode: 'representative' });
  const h10 = Solver.buildHints(r10.representative, EXT_RULES);
  assert.deepEqual(h10, [{ kind: 'ops', ops: [], tags: ['そのまま連結'] }]);

  // Null safety
  assert.deepEqual(Solver.buildHints(null, Solver.DEFAULT_RULES), []);

  // 500-case sweep across pure and extension rules
  let checked = 0;
  for (let n = 1000; n < 1500; n += 1) {
    const d = String(n);
    const rules = n % 2 === 0 ? Solver.DEFAULT_RULES : EXT_RULES;
    const res = Solver.solveSync(d, rules, { mode: 'representative' });
    if (!res.solved) continue;
    checked += 1;
    const hints = Solver.buildHints(res.representative, rules);
    assert.ok(hints.length >= 1 && hints.length <= 3, `${d}: invalid hint count ${hints.length}`);
    for (const h of hints) {
      if (h.kind === 'frame') {
        assert.ok(h.text.includes('□'), `${d}: frame missing □: ${h.text}`);
        assert.notEqual(h.text, `${res.representative.expr} = 10`, `${d}: frame leaks full expr`);
        assert.equal(/undef|NaN/.test(h.text), false, `${d}: frame invalid value`);
      } else if (h.kind === 'first') {
        assert.notEqual(h.expr, res.representative.expr, `${d}: first hint leaks full expr`);
        assert.equal(/undef|NaN/.test(h.expr) || /undef|NaN/.test(h.valueText), false, `${d}: first hint invalid value`);
      }
    }
  }
  assert.ok(checked >= 350, `Expected >=350 solved cases in sweep, got ${checked}`);
});

test('Individual arithmetic operator toggles work accurately across solver, solvability, and random generation', () => {
  const only = (patch) => Object.assign({}, Solver.DEFAULT_RULES, {
    allowAdd: false,
    allowSub: false,
    allowMul: false,
    allowDiv: false
  }, patch);

  // + only: 1234 solvable, 9886 unsolvable
  const addOnly = only({ allowAdd: true });
  assert.equal(Solver.getStageLabel('L1', addOnly), '+');
  assert.equal(Solver.checkSolvability('1234', addOnly).solvable, true);
  assert.equal(Solver.solveSync('1234', addOnly, { mode: 'representative' }).solved, true);
  assert.equal(Solver.checkSolvability('9886', addOnly).solvable, false);
  assert.equal(Solver.solveSync('9886', addOnly, { mode: 'all' }).solved, false);

  // − only: 109 solvable via 9 − (0 − 1), no 2-digit solvable
  const subOnly = only({ allowSub: true });
  assert.equal(Solver.getStageLabel('L1', subOnly), '−');
  assert.equal(Solver.checkSolvability('109', subOnly).solvable, true);
  assert.equal(Solver.solveSync('109', subOnly, { mode: 'representative' }).solved, true);
  for (let v = 10; v <= 99; v += 1) {
    assert.equal(Solver.checkSolvability(String(v), subOnly).solvable, false);
  }

  // × only: 25 solvable, 46 unsolvable
  const mulOnly = only({ allowMul: true });
  assert.equal(Solver.getStageLabel('L1', mulOnly), '×');
  assert.equal(Solver.checkSolvability('25', mulOnly).solvable, true);
  assert.equal(Solver.solveSync('25', mulOnly, { mode: 'representative' }).solved, true);
  assert.equal(Solver.checkSolvability('46', mulOnly).solvable, false);

  // ÷ only: unsolvable without fractions; 125 solvable via 5 ÷ (1 ÷ 2) with fractions ON
  const divNoFrac = only({ allowDiv: true, allowFractions: false });
  const divWithFrac = only({ allowDiv: true, allowFractions: true });
  assert.equal(Solver.checkSolvability('125', divNoFrac).solvable, false);
  assert.equal(Solver.solveSync('125', divNoFrac, { mode: 'all' }).solved, false);
  assert.equal(Solver.checkSolvability('125', divWithFrac).solvable, true);
  assert.equal(Solver.solveSync('125', divWithFrac, { mode: 'representative' }).solved, true);

  // + − × (÷ OFF): 1167 unsolvable, 9886 solvable
  const noDiv = Object.assign({}, Solver.DEFAULT_RULES, { allowDiv: false });
  assert.equal(Solver.getStageLabel('L1', noDiv), '+−×');
  assert.equal(Solver.checkSolvability('1167', noDiv).solvable, false);
  assert.equal(Solver.solveSync('1167', noDiv, { mode: 'all' }).solved, false);
  assert.equal(Solver.checkSolvability('9886', noDiv).solvable, true);

  // All 4 ops OFF: normal unsolvable; concat ON solves '10'
  const allOff = only({});
  assert.equal(Solver.getStageLabel('L1', allOff), '四則なし');
  assert.equal(Solver.checkSolvability('9886', allOff).solvable, false);
  assert.equal(Solver.solveSync('9886', allOff, { mode: 'all' }).solved, false);
  const allOffConcat = Object.assign({}, allOff, { concat: 'adjacent' });
  assert.equal(Solver.checkSolvability('10', allOffConcat).solvable, true);
  assert.equal(Solver.solveSync('10', allOffConcat, { mode: 'representative' }).solved, true);

  // generateRandomProblem must never hang and must return valid digit lengths across extreme subsets
  for (const rules of [allOff, divNoFrac, divWithFrac, addOnly, subOnly, mulOnly, noDiv]) {
    for (const dc of [2, 3, 4]) {
      for (const difficulty of ['easy', 'normal', 'hard', 'any']) {
        const t0 = performance.now();
        const p = Solver.generateRandomProblem({ digitCount: dc, difficulty, rules });
        const elapsed = performance.now() - t0;
        assert.equal(p.digits.length, dc);
        assert.ok(elapsed < 500, `Random generation too slow (${elapsed}ms) for ${dc}/${difficulty}`);
        if (p.isL1Guaranteed) {
          assert.equal(Solver.checkSolvability(p.digits, rules).solvable, true, `${p.digits} marked guaranteed but unsolvable`);
        }
      }
    }
  }
});

test('allowFractions false blocks intermediate fractions, keeps exact integer div, promotes L3, and random sampling stays compliant', () => {
  const noFrac = { concat: 'none', allowSqrt: false, squareMode: 'off', allowFractions: false };

  // Classic fraction-only 4-digit cases become unsolvable in pure arithmetic without fractions
  for (const d of ['1199', '1158', '3478', '1337']) {
    const res = Solver.solveSync(d, noFrac, { mode: 'all' });
    assert.equal(res.solved, false, `${d} should be unsolvable without fractions`);
    const chk = Solver.checkSolvability(d, noFrac);
    assert.equal(chk.solvable, false, `${d} checkSolvability should be false`);
    assert.equal(chk.signal, 'unsolved', `${d} signal should be unsolved`);
  }

  // Exact integer division (6 / 3 + 8 = 10 -> arithTier 2) remains solvable with zero fractions
  const r638 = Solver.solveSync('638', noFrac, { mode: 'all' });
  assert.equal(r638.solved, true);
  assert.ok(r638.allSolutions.every((s) => s.fractionCount === 0));
  assert.ok(r638.allSolutions.some((s) => s.arithTier === 2));

  // Promotion: 1199 with allowSqrt: true and allowFractions: false promotes to L3 (√9 + 9 - 1 - 1 = 10)
  const sqrtNoFrac = { concat: 'none', allowSqrt: true, squareMode: 'off', allowFractions: false };
  const chk1199 = Solver.checkSolvability('1199', sqrtNoFrac);
  assert.equal(chk1199.solvable, true);
  assert.equal(chk1199.shallowestStage, 'L3');
  assert.equal(chk1199.difficulty, 'easy');
  assert.equal(chk1199.signal, 'green');
  const r1199L3 = Solver.solveSync('1199', sqrtNoFrac, { mode: 'all' });
  assert.equal(r1199L3.solved, true);
  assert.equal(r1199L3.shallowestStage, 'L3');
  assert.ok(r1199L3.allSolutions.every((s) => s.fractionCount === 0));

  // Random sampling with allowFractions: false across 2/3/4 digits x easy/normal/hard/any
  for (const dc of [2, 3, 4]) {
    for (const difficulty of ['easy', 'normal', 'hard', 'any']) {
      let prev = null;
      for (let i = 0; i < 4; i += 1) {
        const p = Solver.generateRandomProblem({ digitCount: dc, difficulty, rules: noFrac, previousDigits: prev });
        assert.equal(p.digits.length, dc);
        assert.notEqual(p.digits, prev);
        if (difficulty !== 'any') {
          const res = Solver.solveSync(p.digits, noFrac, { mode: 'representative' });
          assert.equal(res.solved, true, `${dc}/${difficulty}/${p.digits} must be solvable`);
          assert.equal(res.representative.fractionCount, 0, `${dc}/${difficulty}/${p.digits} must have 0 fractions`);
        }
        prev = p.digits;
      }
    }
  }
});

test('conceptKey collapses sign-flips, unit/zero-absorption, and subtraction reassociation while keeping distinct concepts', () => {
  // (-2) * (-5) and 2 * 5
  const negProd = {
    type: 'bin', op: '*',
    left: { type: 'bin', op: '-', left: { type: 'num', text: '1' }, right: { type: 'num', text: '3' } },
    right: { type: 'bin', op: '-', left: { type: 'num', text: '1' }, right: { type: 'num', text: '6' } }
  };
  const posProd = {
    type: 'bin', op: '*',
    left: { type: 'bin', op: '-', left: { type: 'num', text: '3' }, right: { type: 'num', text: '1' } },
    right: { type: 'bin', op: '-', left: { type: 'num', text: '6' }, right: { type: 'num', text: '1' } }
  };
  assert.equal(Solver.conceptKey(negProd), Solver.conceptKey(posProd));

  // a - (b - c) === a - b + c
  const subGroup = {
    type: 'bin', op: '-',
    left: { type: 'num', text: '9' },
    right: { type: 'bin', op: '-', left: { type: 'num', text: '3' }, right: { type: 'num', text: '4' } }
  };
  const subFlat = {
    type: 'bin', op: '+',
    left: { type: 'bin', op: '-', left: { type: 'num', text: '9' }, right: { type: 'num', text: '3' } },
    right: { type: 'num', text: '4' }
  };
  assert.equal(Solver.conceptKey(subGroup), Solver.conceptKey(subFlat));

  // (-x)^2 === x^2
  const sqNeg = { type: 'sq', arg: { type: 'bin', op: '-', left: { type: 'num', text: '1' }, right: { type: 'num', text: '4' } } };
  const sqPos = { type: 'sq', arg: { type: 'bin', op: '-', left: { type: 'num', text: '4' }, right: { type: 'num', text: '1' } } };
  assert.equal(Solver.conceptKey(sqNeg), Solver.conceptKey(sqPos));

  // x * 1 === x / 1
  const mul1 = { type: 'bin', op: '*', left: { type: 'num', text: '5' }, right: { type: 'bin', op: '-', left: { type: 'num', text: '3' }, right: { type: 'num', text: '2' } } };
  const div1 = { type: 'bin', op: '/', left: { type: 'num', text: '5' }, right: { type: 'bin', op: '-', left: { type: 'num', text: '3' }, right: { type: 'num', text: '2' } } };
  assert.equal(Solver.conceptKey(mul1), Solver.conceptKey(div1));

  // Integrated dedup inside solveSync: 9980 -> 1 concept, 1905 -> 1 concept, 9886 keeps 2 distinct concepts
  assert.equal(Solver.solveSync('9980', Solver.DEFAULT_RULES, { mode: 'all' }).totalSolutions, 1);
  assert.equal(Solver.solveSync('1905', Solver.DEFAULT_RULES, { mode: 'all' }).totalSolutions, 1);
  assert.equal(Solver.solveSync('9886', Solver.DEFAULT_RULES, { mode: 'all' }).totalSolutions, 2);
});

test('generateCombinations and classifyCatalogItem produce exact sorted unique multisets and classifications', () => {
  const c2 = Solver.generateCombinations(2);
  const c3 = Solver.generateCombinations(3);
  const c4 = Solver.generateCombinations(4);
  assert.equal(c2.length, 55);
  assert.equal(c3.length, 220);
  assert.equal(c4.length, 715);
  assert.equal(new Set(c4).size, 715);
  assert.equal(c4[0], '0000');
  assert.equal(c4[c4.length - 1], '9999');

  const item6889 = Solver.classifyCatalogItem('6889', Solver.DEFAULT_RULES);
  assert.equal(item6889.solved, true);
  assert.equal(item6889.difficulty, 'normal');
  assert.equal(item6889.expr, '8 × 8 − 9 × 6');

  const item0000 = Solver.classifyCatalogItem('0000', Solver.DEFAULT_RULES);
  assert.equal(item0000.solved, false);
  assert.equal(item0000.difficulty, 'unsolved');
  assert.equal(item0000.expr, null);
});

test('Permutation-invariant representative selection and difficulty scoring prefer smaller intermediates', () => {
  const pairs = [
    ['3335', '5333'],
    ['4458', '8544'],
    ['5777', '7775'],
    ['5888', '8885'],
    ['5999', '9995'],
    ['458', '845']
  ];
  for (const [a, b] of pairs) {
    const ca = Solver.checkSolvability(a, Solver.DEFAULT_RULES);
    const cb = Solver.checkSolvability(b, Solver.DEFAULT_RULES);
    const ra = Solver.solveSync(a, Solver.DEFAULT_RULES, { mode: 'representative' });
    const rb = Solver.solveSync(b, Solver.DEFAULT_RULES, { mode: 'representative' });
    assert.equal(ca.difficulty, cb.difficulty, `${a} vs ${b} difficulty mismatch`);
    assert.equal(ca.difficultyScore, cb.difficultyScore, `${a} vs ${b} score mismatch`);
    assert.equal(ra.representative.expr, rb.representative.expr, `${a} vs ${b} representative mismatch`);
  }
  const r5777 = Solver.solveSync('5777', Solver.DEFAULT_RULES, { mode: 'representative' });
  assert.equal(r5777.representative.expr, '(7 + 7) ÷ 7 × 5');
  const r458 = Solver.solveSync('458', Solver.DEFAULT_RULES, { mode: 'representative' });
  assert.equal(r458.representative.expr, '8 ÷ 4 × 5');
});

test('Custom targets (12, 24, 15, 17, 1, 100) work consistently across solver, solvability, hints, invariance, and random sampling', () => {
  // normalizeTarget boundary cases
  assert.equal(Solver.normalizeTarget(undefined), 10);
  assert.equal(Solver.normalizeTarget(null), 10);
  assert.equal(Solver.normalizeTarget(''), 10);
  assert.equal(Solver.normalizeTarget('0'), 10);
  assert.equal(Solver.normalizeTarget('-5'), 10);
  assert.equal(Solver.normalizeTarget('1000'), 10);
  assert.equal(Solver.normalizeTarget('abc'), 10);
  assert.equal(Solver.normalizeTarget('１２'), 12);
  assert.equal(Solver.normalizeTarget(24), 24);
  assert.equal(Solver.normalizeTarget('1'), 1);
  assert.equal(Solver.normalizeTarget('999'), 999);

  // rulesKey backward compatibility
  const k10 = Solver.rulesKey(Solver.DEFAULT_RULES);
  assert.equal(k10, 'none|0|off|0|1111');
  assert.equal(Solver.rulesKey({ ...Solver.DEFAULT_RULES, target: 12 }), 'none|0|off|0|1111|t12');

  // Target solvability parity on 715 4-digit combos (Make 12 = 542, Make 24 = 459)
  const combos4 = Solver.generateCombinations(4);
  for (const [target, expectedSolved] of [[12, 542], [24, 459], [15, 475], [17, 375], [100, 96]]) {
    const rules = { ...Solver.DEFAULT_RULES, target };
    let solvedCount = 0;
    for (const d of combos4) {
      const fast = Solver.isSolvableFast(d, rules);
      if (fast) solvedCount += 1;
      // Spot-check first 30 combos against solveSync
      if (d < '0129') {
        const res = Solver.solveSync(d, rules, { mode: 'representative' });
        assert.equal(fast, res.solved, `target=${target} digits=${d} fast/sync mismatch`);
        if (res.solved) {
          const val = Solver.evalAst(res.representative.ast);
          assert.equal(val.d, 1n);
          assert.equal(val.n, BigInt(target));
        }
      }
    }
    assert.equal(solvedCount, expectedSolved, `target=${target} 4d solved count mismatch`);
  }

  // Exact value & breakdown/hints for Make 12 / Make 24 / Make 1 (including div-only <= 9)
  const r12 = Solver.solveSync('1234', { ...Solver.DEFAULT_RULES, target: 12 }, { mode: 'representative' });
  assert.equal(r12.solved, true);
  assert.equal(Solver.evalAst(r12.representative.ast).n, 12n);
  const b12 = Solver.formatBreakdown(r12.representative.ast, 12);
  if (b12) assert.ok(b12.endsWith('= 12'), `breakdown should end with = 12, got ${b12}`);
  const h12 = Solver.buildHints(r12.representative, { ...Solver.DEFAULT_RULES, target: 12 });
  const frame12 = h12.find((h) => h.kind === 'frame');
  if (frame12) assert.ok(frame12.text.endsWith('= 12'), `hint frame should end with = 12, got ${frame12.text}`);

  const r24 = Solver.solveSync('1234', { ...Solver.DEFAULT_RULES, target: 24 }, { mode: 'representative' });
  assert.equal(r24.solved, true);
  assert.equal(Solver.evalAst(r24.representative.ast).n, 24n);

  // div-only with target=1 (e.g. 4 / 4 = 1) must NOT be treated as guaranteed empty
  const divOnly1 = { ...Solver.DEFAULT_RULES, target: 1, allowAdd: false, allowSub: false, allowMul: false, allowDiv: true, allowFractions: false };
  assert.equal(Solver.isSolvableFast('44', divOnly1), true);
  const p1 = Solver.generateRandomProblem({ digitCount: 2, difficulty: 'easy', rules: divOnly1 });
  assert.equal(Solver.solveSync(p1.digits, divOnly1, { mode: 'representative' }).solved, true);

  // Permutation invariance for Make 12 on sample multisets
  for (const [a, b] of [['1234', '4321'], ['2345', '5432'], ['5777', '7775']]) {
    const r = { ...Solver.DEFAULT_RULES, target: 12 };
    const ca = Solver.checkSolvability(a, r);
    const cb = Solver.checkSolvability(b, r);
    assert.equal(ca.difficulty, cb.difficulty);
    assert.equal(ca.difficultyScore, cb.difficultyScore);
  }

  // Random sampling for Make 12 & Make 24 returns exact target-solvable digits
  for (const target of [12, 24]) {
    const rules = { ...Solver.DEFAULT_RULES, target };
    for (const difficulty of ['easy', 'normal', 'hard']) {
      const p = Solver.generateRandomProblem({ digitCount: 4, difficulty, rules });
      const chk = Solver.checkSolvability(p.digits, rules);
      assert.equal(chk.solvable, true);
      assert.equal(chk.difficulty, difficulty, `target=${target} difficulty=${difficulty} got ${chk.difficulty} for ${p.digits}`);
    }
  }

  // Shared catalog cache round-trip
  const r12Def = { ...Solver.DEFAULT_RULES, target: 12 };
  const items12 = Solver.generateCombinations(2).map((d) => Solver.classifyCatalogItem(d, r12Def));
  Solver.setCatalogCache(2, r12Def, items12);
  assert.equal(Solver.getCatalogCache(2, r12Def).length, 55);
  assert.equal(Solver.getCatalogCache(2, Solver.DEFAULT_RULES), null);
});
