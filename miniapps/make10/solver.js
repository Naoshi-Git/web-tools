/* Make 10 Exact Rational Solver v3.5.7
 * Classic JS IIFE — works in browser (window.Make10Solver) and Node (module.exports).
 */
(function (global) {
  'use strict';

  const APP_VERSION = '3.5.7';

  const DEFAULT_TARGET = 10;
  const MIN_TARGET = 1;
  const MAX_TARGET = 999;
  const TARGET_PRESETS = Object.freeze([10, 12, 24]);

  const DEFAULT_RULES = Object.freeze({
    target: DEFAULT_TARGET,
    concat: 'none', // 'none' | 'adjacent' | 'free'
    allowSqrt: false,
    squareMode: 'off', // 'off' | 'consume2' | 'free'
    allowFractions: false,
    allowAdd: true,
    allowSub: true,
    allowMul: true,
    allowDiv: true
  });

  const SAFE_PAIR_LIMIT = 1e7; // (1e7)^2 = 1e14 < Number.MAX_SAFE_INTEGER
  const SAFE_INT_LIMIT = 1e14;
  const FAST_OVERFLOW = Object.freeze({ overflow: true });

  function gcdInt(a, b) {
    let x = a < 0 ? -a : a;
    let y = b < 0 ? -b : b;
    while (y !== 0) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x;
  }

  function normalizeTarget(raw) {
    if (raw === null || raw === undefined || raw === '') return DEFAULT_TARGET;
    let s = String(raw);
    s = s.replace(/[\uff10-\uff19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
    s = s.trim();
    if (!/^[0-9]+$/.test(s)) return DEFAULT_TARGET;
    const v = Number(s);
    if (!Number.isInteger(v) || v < MIN_TARGET || v > MAX_TARGET) return DEFAULT_TARGET;
    return v;
  }

  function makeTargetInfo(target) {
    const num = normalizeTarget(target);
    const big = BigInt(num);
    const sqBig = big * big;
    const sqrtInt = isqrtExact(big);
    return { num, str: String(num), big, sqBig, sqrtIntBig: sqrtInt };
  }

  function rulesKey(rulesInput) {
    const r = normalizeRules(rulesInput);
    const base = `${r.concat}|${r.allowSqrt ? 1 : 0}|${r.squareMode}|${r.allowFractions ? 1 : 0}|${r.allowAdd ? 1 : 0}${r.allowSub ? 1 : 0}${r.allowMul ? 1 : 0}${r.allowDiv ? 1 : 0}`;
    return r.target === DEFAULT_TARGET ? base : `${base}|t${r.target}`;
  }

  const STAGE_META = Object.freeze({
    L1: Object.freeze({ id: 'L1', order: 1, defaultLabel: '+−×÷' }),
    L2: Object.freeze({ id: 'L2', order: 2, defaultLabel: '連結' }),
    L3: Object.freeze({ id: 'L3', order: 3, defaultLabel: '√ · x²' })
  });

  const RULE_TIER = Object.freeze({
    L1: 0,
    L2_ADJ: 1,
    L2_FREE: 2,
    L3_NONE: 3,
    L3_ADJ: 4,
    L3_FREE: 5
  });

  const MINUS_SIGN = '\u2212';
  const MULT_SIGN = '\u00d7';
  const DIV_SIGN = '\u00f7';

  function nowMs() {
    if (global && global.performance && typeof global.performance.now === 'function') {
      return global.performance.now();
    }
    return Date.now();
  }

  function gcdBig(a, b) {
    let x = a < 0n ? -a : a;
    let y = b < 0n ? -b : b;
    while (y !== 0n) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x;
  }

  function isqrtExact(v) {
    if (v < 0n) return null;
    if (v === 0n) return 0n;
    if (v === 1n) return 1n;
    let x = v;
    let y = (x + 1n) >> 1n;
    while (y < x) {
      x = y;
      y = (x + v / x) >> 1n;
    }
    return x * x === v ? x : null;
  }

  function makeRat(n, d) {
    if (d === 0n) return null;
    if (n === 0n) return { n: 0n, d: 1n };
    let num = n;
    let den = d;
    if (den < 0n) {
      num = -num;
      den = -den;
    }
    if (den === 1n) return { n: num, d: 1n };
    const g = gcdBig(num, den);
    if (g > 1n) {
      num /= g;
      den /= g;
    }
    return { n: num, d: den };
  }

  const Rat = Object.freeze({
    fromInt(x) {
      return { n: BigInt(x), d: 1n };
    },
    make: makeRat,
    add(a, b) {
      if (a.d === 1n && b.d === 1n) return { n: a.n + b.n, d: 1n };
      return makeRat(a.n * b.d + b.n * a.d, a.d * b.d);
    },
    sub(a, b) {
      if (a.d === 1n && b.d === 1n) return { n: a.n - b.n, d: 1n };
      return makeRat(a.n * b.d - b.n * a.d, a.d * b.d);
    },
    mul(a, b) {
      if (a.d === 1n && b.d === 1n) return { n: a.n * b.n, d: 1n };
      return makeRat(a.n * b.n, a.d * b.d);
    },
    div(a, b) {
      if (b.n === 0n) return null;
      return makeRat(a.n * b.d, a.d * b.n);
    },
    divExact(a, b) {
      if (b.n === 0n) return null;
      if (a.d === 1n && b.d === 1n) {
        if (a.n % b.n !== 0n) return null;
        return { n: a.n / b.n, d: 1n };
      }
      const r = makeRat(a.n * b.d, a.d * b.n);
      return r.d === 1n ? r : null;
    },
    square(a) {
      // Reduced fractions stay reduced when squared: gcd(n, d) = 1 => gcd(n^2, d^2) = 1
      return { n: a.n * a.n, d: a.d * a.d };
    },
    sqrt(a) {
      if (a.n < 0n) return null;
      const sn = isqrtExact(a.n);
      if (sn === null) return null;
      const sd = isqrtExact(a.d);
      if (sd === null) return null;
      return { n: sn, d: sd };
    },
    isTarget(r, targetBig) {
      return !!r && r.d === 1n && r.n === targetBig;
    },
    isTen(r) {
      return !!r && r.d === 1n && r.n === 10n;
    },
    key(r) {
      return r.d === 1n ? r.n.toString() : `${r.n.toString()}/${r.d.toString()}`;
    },
    toString(r) {
      if (!r) return 'undef';
      if (r.d === 1n) {
        return r.n < 0n ? `${MINUS_SIGN}${(-r.n).toString()}` : r.n.toString();
      }
      return r.n < 0n
        ? `${MINUS_SIGN}${(-r.n).toString()}/${r.d.toString()}`
        : `${r.n.toString()}/${r.d.toString()}`;
    }
  });

  function normalizeInput(raw) {
    if (raw == null) return { ok: false, reason: 'empty', digits: '' };
    let s = String(raw);
    // Full-width digits -> ASCII digits
    s = s.replace(/[\uff10-\uff19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
    // Full-width space -> ASCII space
    s = s.replace(/\u3000/g, ' ');
    // Various dashes/hyphens -> ASCII hyphen
    s = s.replace(/[\uff0d\u30fc\u2015\u2010\u2011\u2012\u2013\u2014\u2212]/g, '-');
    s = s.trim();
    if (!s) return { ok: false, reason: 'empty', digits: '' };

    // Only ASCII digits, spaces, and single separators between digits are allowed
    if (!/^[0-9 -]+$/.test(s)) {
      return { ok: false, reason: 'invalid_chars', digits: '' };
    }
    if (s.startsWith('-') || s.endsWith('-') || /--/.test(s) || /-\s+-/.test(s)) {
      return { ok: false, reason: 'invalid_chars', digits: '' };
    }
    // Disallow leading/trailing/repeated hyphen around spaces like "98 - - 86"
    const compact = s.replace(/[ ]+/g, '');
    if (compact.startsWith('-') || compact.endsWith('-') || /--/.test(compact)) {
      return { ok: false, reason: 'invalid_chars', digits: '' };
    }

    const digits = s.replace(/[ -]+/g, '');
    if (!digits) return { ok: false, reason: 'invalid_chars', digits: '' };
    if (digits.length < 2) return { ok: false, reason: 'too_short', digits };
    if (digits.length > 4) return { ok: false, reason: 'too_long', digits };
    return { ok: true, reason: null, digits };
  }

  function normalizeRules(opts) {
    const src = opts || {};
    const concat = src.concat === 'none' || src.concat === 'adjacent' || src.concat === 'free'
      ? src.concat
      : DEFAULT_RULES.concat;
    let squareMode = DEFAULT_RULES.squareMode;
    if (src.squareMode === 'off' || src.squareMode === 'consume2' || src.squareMode === 'free') {
      squareMode = src.squareMode;
    } else if (typeof src.allowSquare === 'boolean') {
      squareMode = src.allowSquare ? 'free' : 'off';
    }
    return {
      target: normalizeTarget(src.target),
      concat,
      allowSqrt: typeof src.allowSqrt === 'boolean' ? src.allowSqrt : DEFAULT_RULES.allowSqrt,
      squareMode,
      allowSquare: squareMode !== 'off',
      allowFractions: typeof src.allowFractions === 'boolean' ? src.allowFractions : DEFAULT_RULES.allowFractions,
      allowAdd: typeof src.allowAdd === 'boolean' ? src.allowAdd : DEFAULT_RULES.allowAdd,
      allowSub: typeof src.allowSub === 'boolean' ? src.allowSub : DEFAULT_RULES.allowSub,
      allowMul: typeof src.allowMul === 'boolean' ? src.allowMul : DEFAULT_RULES.allowMul,
      allowDiv: typeof src.allowDiv === 'boolean' ? src.allowDiv : DEFAULT_RULES.allowDiv
    };
  }

  function getEnabledStages(rulesInput) {
    const rules = normalizeRules(rulesInput);
    const stages = ['L1'];
    if (rules.concat !== 'none') stages.push('L2');
    if (rules.allowSqrt || rules.squareMode !== 'off') stages.push('L3');
    return stages;
  }

  function getStageLabel(stage, rulesInput) {
    const rules = normalizeRules(rulesInput);
    if (stage === 'L1') {
      const syms = [];
      if (rules.allowAdd) syms.push('+');
      if (rules.allowSub) syms.push(MINUS_SIGN);
      if (rules.allowMul) syms.push(MULT_SIGN);
      if (rules.allowDiv) syms.push(DIV_SIGN);
      return syms.length ? syms.join('') : '四則なし';
    }
    if (stage === 'L2') {
      if (rules.concat === 'free') return '自由連結';
      if (rules.concat === 'adjacent') return '連結';
      return '連結';
    }
    if (stage === 'L3') {
      const hasSq = rules.squareMode !== 'off';
      if (rules.allowSqrt && hasSq) return '√ · x²';
      if (rules.allowSqrt) return '√';
      if (hasSq) return 'x²';
      return '√ · x²';
    }
    return stage || '';
  }

  function hasExtensions(rulesInput) {
    const r = normalizeRules(rulesInput);
    return r.concat !== 'none' || r.allowSqrt || r.squareMode !== 'off';
  }

  function getSubStageLabel(sol, rulesInput) {
    if (!sol) return '解なし';
    if (sol.minStage === 'L1') {
      if (sol.arithTier === 0) return '+ −';
      if (sol.arithTier === 1) return '+ − ×';
      if (sol.arithTier === 2) return '+ − × ÷';
      if (sol.arithTier === 3) return '負数含む';
      return '分数含む';
    }
    return getStageLabel(sol.minStage, rulesInput);
  }

  function evalAst(node) {
    if (!node || typeof node !== 'object') return null;
    if (node._val && typeof node._val.n === 'bigint' && typeof node._val.d === 'bigint') return node._val;
    switch (node.type) {
      case 'num': {
        if (node.val && typeof node.val.n === 'bigint' && typeof node.val.d === 'bigint') return node.val;
        if (typeof node.text !== 'string' || !/^[0-9]+$/.test(node.text)) return null;
        return Rat.fromInt(node.text);
      }
      case 'bin': {
        const l = evalAst(node.left);
        const r = evalAst(node.right);
        if (!l || !r) return null;
        if (node.op === '+') return Rat.add(l, r);
        if (node.op === '-') return Rat.sub(l, r);
        if (node.op === '*') return Rat.mul(l, r);
        if (node.op === '/') return Rat.div(l, r);
        return null;
      }
      case 'sq': {
        const a = evalAst(node.arg);
        return a ? Rat.square(a) : null;
      }
      case 'sqrt': {
        const a = evalAst(node.arg);
        return a ? Rat.sqrt(a) : null;
      }
      default:
        return null;
    }
  }

  function comboKey(digits) {
    return String(digits).split('').sort().join('');
  }

  function collectLeavesForZero(node, out) {
    if (!node) return;
    if (node.type === 'num') {
      out.push(node.text);
      return;
    }
    if (node.type === 'sq' || node.type === 'sqrt') {
      collectLeavesForZero(node.arg, out);
      return;
    }
    collectLeavesForZero(node.left, out);
    collectLeavesForZero(node.right, out);
  }

  function signedForm(node) {
    const v = evalAst(node);
    const isZero = !!(v && v.n === 0n);
    const isOne = !!(v && v.d === 1n && (v.n === 1n || v.n === -1n));
    if (node.type === 'num') {
      return { sign: 1, absKey: node.text, isZero, isOne };
    }
    if (node.type === 'sq') {
      return { sign: 1, absKey: `(sq:${signedForm(node.arg).absKey})`, isZero, isOne };
    }
    if (node.type === 'sqrt') {
      return { sign: 1, absKey: `(sqrt:${signedForm(node.arg).absKey})`, isZero, isOne };
    }
    if (node.op === '+' || node.op === '-') {
      const terms = [];
      function collectAdd(n, sgn) {
        if (n.type === 'bin' && (n.op === '+' || n.op === '-')) {
          collectAdd(n.left, sgn);
          collectAdd(n.right, n.op === '+' ? sgn : -sgn);
          return;
        }
        const sf = signedForm(n);
        if (sf.isZero) terms.push({ sgn: 0, key: sf.absKey });
        else terms.push({ sgn: sgn * sf.sign, key: sf.absKey });
      }
      collectAdd(node, 1);
      const posA = terms.filter((t) => t.sgn > 0).map((t) => t.key).sort();
      const negA = terms.filter((t) => t.sgn < 0).map((t) => t.key).sort();
      const zerA = terms.filter((t) => t.sgn === 0).map((t) => t.key).sort();
      const keyPos = `(+:${posA.join(',')}|-:${negA.join(',')}|0:${zerA.join(',')})`;
      const keyNeg = `(+:${negA.join(',')}|-:${posA.join(',')}|0:${zerA.join(',')})`;
      if (keyNeg < keyPos) {
        return { sign: isZero ? 1 : -1, absKey: keyNeg, isZero, isOne };
      }
      return { sign: 1, absKey: keyPos, isZero, isOne };
    }
    if (node.op === '*' || node.op === '/') {
      if (isZero) {
        const leaves = [];
        collectLeavesForZero(node, leaves);
        leaves.sort();
        return { sign: 1, absKey: `(z:${leaves.join(',')})`, isZero: true, isOne: false };
      }
      const num = [];
      const den = [];
      const units = [];
      let overallSign = 1;
      function collectMul(n, isDen) {
        if (n.type === 'bin' && (n.op === '*' || n.op === '/')) {
          collectMul(n.left, isDen);
          collectMul(n.right, n.op === '*' ? isDen : !isDen);
          return;
        }
        const sf = signedForm(n);
        overallSign *= sf.sign;
        if (sf.isOne) units.push(sf.absKey);
        else if (isDen) den.push(sf.absKey);
        else num.push(sf.absKey);
      }
      collectMul(node, false);
      num.sort();
      den.sort();
      units.sort();
      return { sign: overallSign, absKey: `(*:${num.join(',')}|/:${den.join(',')}|1:${units.join(',')})`, isZero: false, isOne };
    }
    return { sign: 1, absKey: canonicalKey(node), isZero, isOne };
  }

  // NOTE: absKey drops the overall root sign (e.g. 2 - 5 and 5 - 2 collide).
  // Use only on expressions already known to share the same value (such as Rat.isTen(val) solutions).
  function conceptKey(node) {
    return signedForm(node).absKey;
  }

  function analyzePattern(ast, targetInput) {
    const target = normalizeTarget(targetInput);
    const scale = Math.max(1, target / 10);
    const bigDivThreshold = Math.round(30 * scale);
    let maxVal = 0;
    let hasDivByExpr = false;
    let hasBigDivTarget = false;
    let hasZeroAbsorb = false;
    function walk(n) {
      if (!n) return;
      const v = evalAst(n);
      if (v) {
        const av = Math.abs(Number(v.n) / Number(v.d));
        if (av > maxVal) maxVal = av;
      }
      if (n.type === 'num') return;
      if (n.type === 'sq' || n.type === 'sqrt') {
        walk(n.arg);
        return;
      }
      if (n.op === '*' || n.op === '/') {
        const lv = evalAst(n.left);
        const rv = evalAst(n.right);
        if ((lv && lv.n === 0n) || (rv && rv.n === 0n)) hasZeroAbsorb = true;
        if (n.op === '/') {
          if (n.right.type !== 'num') hasDivByExpr = true;
          if (lv && Math.abs(Number(lv.n) / Number(lv.d)) >= bigDivThreshold && n.left.type !== 'num') hasBigDivTarget = true;
        }
      }
      walk(n.left);
      walk(n.right);
    }
    walk(ast);
    let bothCompound = false;
    if (ast && ast.type === 'bin' && ast.op === '*') {
      let compoundFactors = 0;
      const stack = [ast];
      while (stack.length) {
        const cur = stack.pop();
        if (cur.type === 'bin' && cur.op === '*') {
          stack.push(cur.right, cur.left);
        } else if (cur.type !== 'num') {
          compoundFactors += 1;
        }
      }
      bothCompound = compoundFactors >= 2;
    } else if (ast && ast.type === 'bin' && ast.op === '/') {
      bothCompound = ast.left.type !== 'num' && ast.right.type !== 'num';
    }
    return { maxVal, hasDivByExpr, hasBigDivTarget, hasZeroAbsorb, bothCompound };
  }

  function evaluateDifficulty(res) {
    if (!res || !res.solved || !res.representative) {
      return { tier: 'unsolved', score: 999, conceptCount: 0 };
    }
    const rep = res.representative;
    const target = normalizeTarget(res.rules && res.rules.target);
    const scale = Math.max(1, target / 10);
    const maxHigh = Math.round(40 * scale);
    const maxMid = Math.round(25 * scale);
    const stageBucket = (res.solutionsByStage && res.solutionsByStage[rep.minStage]) || [];
    const conceptCount = stageBucket.length;
    const p = analyzePattern(rep.ast, target);

    let score = 0;
    if (rep.fractionCount > 0) score += 7;
    if (rep.negativeCount > 0) score += 3.5;
    if (rep.divCount > 0) score += 1.5;
    if (rep.divCount >= 2) score += 2;
    if (p.hasDivByExpr) score += 2;
    if (p.hasBigDivTarget) score += 2.5;
    if (rep.mulCount > 0 && !p.hasZeroAbsorb) score += 0.8;
    if (rep.mulCount >= 2) score += 1.5;
    if (rep.parens === 1) score += 1.5;
    if (rep.parens >= 2) score += 2.5;
    if (p.bothCompound && (rep.ast.op === '*' || rep.ast.op === '/')) score += 1;
    if (p.maxVal >= maxHigh) score += 1.5;
    else if (p.maxVal >= maxMid) score += 0.5;
    if (rep.minStage === 'L2') score += 2.5;
    if (rep.minStage === 'L3') score += 3.5;
    if (rep.isTrivialConcat) score = 1;

    const isTrivial = rep.minStage === 'L1'
      && rep.divCount === 0
      && rep.parens === 0
      && rep.negativeCount === 0
      && (rep.mulCount === 0 || p.hasZeroAbsorb);
    const len = typeof res.digits === 'string' ? res.digits.length : 4;
    if (len >= 4) {
      if (conceptCount === 1 && !isTrivial) score += 1.5;
      else if (conceptCount === 2 && !isTrivial) score += 0.5;
      else if (conceptCount >= 6) score -= 1.5;
      else if (conceptCount >= 4) score -= 0.7;
    } else if (len === 3) {
      if (conceptCount === 1 && !isTrivial && score >= 2) score += 0.8;
      else if (conceptCount >= 3) score -= 0.8;
    }

    const rounded = Number(score.toFixed(1));
    let tier = 'easy';
    if (rounded >= 6.8) tier = 'hard';
    else if (rounded >= 2.2) tier = 'normal';
    return { tier, score: rounded, conceptCount };
  }

  function canonicalKey(node) {
    if (node.type === 'num') return node.text;
    if (node.type === 'sq') return `(sq:${canonicalKey(node.arg)})`;
    if (node.type === 'sqrt') return `(sqrt:${canonicalKey(node.arg)})`;
    if (node.op === '+' || node.op === '*') {
      const flat = [];
      const stack = [node];
      while (stack.length) {
        const cur = stack.pop();
        if (cur.type === 'bin' && cur.op === node.op) {
          stack.push(cur.right, cur.left);
        } else {
          flat.push(canonicalKey(cur));
        }
      }
      flat.sort();
      return `(${node.op}:${flat.join(',')})`;
    }
    return `(${node.op}:${canonicalKey(node.left)},${canonicalKey(node.right)})`;
  }

  function precedence(node) {
    if (node.type === 'num') return 5;
    if (node.type === 'sq' || node.type === 'sqrt') return 4;
    if (node.op === '*' || node.op === '/') return 2;
    if (node.op === '+' || node.op === '-') return 1;
    return 0;
  }

  function termDisplayWeight(node) {
    // Prefer larger/composite terms first in commutative displays (e.g. 8 × 8 − 9 × 6, 3² + 2 − 1)
    if (node.type === 'num') return Number(node.text) || 0;
    if (node.type === 'sq') return 1000 + termDisplayWeight(node.arg);
    if (node.type === 'sqrt') return 900 + termDisplayWeight(node.arg);
    if (node.op === '*' || node.op === '/') return 500 + termDisplayWeight(node.left) * 10 + termDisplayWeight(node.right);
    return 100 + termDisplayWeight(node.left) + termDisplayWeight(node.right);
  }

  function orderBinaryChildren(node) {
    let leftNode = node.left;
    let rightNode = node.right;
    if (node.op === '+' || node.op === '*') {
      const wl = termDisplayWeight(leftNode);
      const wr = termDisplayWeight(rightNode);
      if (wr > wl) {
        const tmp = leftNode;
        leftNode = rightNode;
        rightNode = tmp;
      } else if (wl === wr) {
        const kl = canonicalKey(leftNode);
        const kr = canonicalKey(rightNode);
        if (kr > kl) {
          const tmp = leftNode;
          leftNode = rightNode;
          rightNode = tmp;
        }
      }
    }
    return [leftNode, rightNode];
  }

  function formatExpressionRaw(node, parentOp, isRight) {
    let parens = 0;
    if (node.type === 'num') {
      return { text: node.text, parens: 0 };
    }
    if (node.type === 'sqrt') {
      const inner = formatExpressionRaw(node.arg, 'sqrt', false);
      const innerVal = evalAst(node.arg);
      const argIsBin = node.arg.type === 'bin';
      const isNeg = innerVal && innerVal.n < 0n;
      const isFrac = innerVal && innerVal.d !== 1n;
      const wrap = argIsBin || isNeg || isFrac || node.arg.type === 'sq';
      const text = wrap ? `\u221a(${inner.text})` : `\u221a${inner.text}`;
      return { text, parens: inner.parens + (wrap ? 1 : 0) };
    }
    if (node.type === 'sq') {
      const inner = formatExpressionRaw(node.arg, 'sq', false);
      const wrap = node.arg.type !== 'num';
      const text = wrap ? `(${inner.text})\u00b2` : `${inner.text}\u00b2`;
      return { text, parens: inner.parens + (wrap ? 1 : 0) };
    }

    // Binary op
    const [leftNode, rightNode] = orderBinaryChildren(node);

    const myPrec = precedence(node);
    const lFmt = formatExpressionRaw(leftNode, node.op, false);
    const rFmt = formatExpressionRaw(rightNode, node.op, true);

    let lText = lFmt.text;
    let rText = rFmt.text;
    parens = lFmt.parens + rFmt.parens;

    const lPrec = precedence(leftNode);
    const rPrec = precedence(rightNode);

    if (lPrec < myPrec) {
      lText = `(${lText})`;
      parens += 1;
    }
    if (rPrec < myPrec) {
      rText = `(${rText})`;
      parens += 1;
    } else if (rPrec === myPrec && (node.op === '-' || node.op === '/')) {
      rText = `(${rText})`;
      parens += 1;
    } else if (node.op === '/' && rightNode.type === 'bin' && (rightNode.op === '*' || rightNode.op === '/')) {
      rText = `(${rText})`;
      parens += 1;
    }

    const opSym = node.op === '+' ? '+'
      : node.op === '-' ? MINUS_SIGN
      : node.op === '*' ? MULT_SIGN
      : DIV_SIGN;
    const text = `${lText} ${opSym} ${rText}`;
    void parentOp;
    void isRight;
    return { text, parens };
  }

  function formatExpression(node) {
    return formatExpressionRaw(node, null, false).text;
  }

  function countOperations(node) {
    if (!node || node.type === 'num') return 0;
    if (node.type === 'sq' || node.type === 'sqrt') return 1 + countOperations(node.arg);
    return 1 + countOperations(node.left) + countOperations(node.right);
  }

  function formatStepChild(child, parentOp, isRight) {
    const val = evalAst(child);
    if (!val) return '?';
    const raw = Rat.toString(val);
    if (child.type === 'num') return child.text;
    const isNeg = val.n < 0n;
    const isFrac = val.d !== 1n;
    if (parentOp === 'sq') return (isNeg || isFrac) ? `(${raw})` : raw;
    if (parentOp === 'sqrt') return isFrac ? `(${raw})` : raw;
    if (isRight && isNeg && (parentOp === '+' || parentOp === '-' || parentOp === '*' || parentOp === '/')) {
      return `(${raw})`;
    }
    if (isFrac && (parentOp === '*' || parentOp === '/')) {
      return `(${raw})`;
    }
    return raw;
  }

  function formatBreakdown(node, targetInput) {
    if (!node || node.type === 'num') return null;
    const ops = countOperations(node);
    if (ops <= 1) return null;
    const targetStr = String(normalizeTarget(targetInput));

    if (node.type === 'bin') {
      const [leftNode, rightNode] = orderBinaryChildren(node);
      const lStr = formatStepChild(leftNode, node.op, false);
      const rStr = formatStepChild(rightNode, node.op, true);
      const opSym = node.op === '+' ? '+'
        : node.op === '-' ? MINUS_SIGN
        : node.op === '*' ? MULT_SIGN
        : DIV_SIGN;
      const mid = `${lStr} ${opSym} ${rStr}`;
      return `= ${mid} = ${targetStr}`;
    }
    if (node.type === 'sq') {
      const aStr = formatStepChild(node.arg, 'sq', false);
      return `= ${aStr}\u00b2 = ${targetStr}`;
    }
    if (node.type === 'sqrt') {
      const aStr = formatStepChild(node.arg, 'sqrt', false);
      return `= \u221a${aStr} = ${targetStr}`;
    }
    return null;
  }

  function isPureFlatChain(node, targetOp) {
    if (!node) return false;
    if (node.type === 'num') return true;
    if (node.type === 'bin' && node.op === targetOp) {
      return isPureFlatChain(node.left, targetOp) && isPureFlatChain(node.right, targetOp);
    }
    return false;
  }

  function formatHighlightTokens(node, groupMap, isRoot) {
    if (node.type === 'num') {
      if (groupMap.has(node)) {
        return [{ text: node.text, group: groupMap.get(node) }];
      }
      return [{ text: node.text }];
    }
    let tokens;
    if (node.type === 'sqrt') {
      const innerVal = evalAst(node.arg);
      const argIsBin = node.arg.type === 'bin';
      const isNeg = innerVal && innerVal.n < 0n;
      const isFrac = innerVal && innerVal.d !== 1n;
      const wrap = argIsBin || isNeg || isFrac || node.arg.type === 'sq';
      const inner = formatHighlightTokens(node.arg, groupMap, false);
      tokens = wrap
        ? [{ text: '\u221a(' }].concat(inner, [{ text: ')' }])
        : [{ text: '\u221a' }].concat(inner);
    } else if (node.type === 'sq') {
      const innerVal = node.arg.type === 'num' ? node.arg.val : null;
      const isLitNegOrFrac = !!(innerVal && (innerVal.n < 0n || innerVal.d !== 1n));
      const wrap = node.arg.type !== 'num' || isLitNegOrFrac;
      const inner = formatHighlightTokens(node.arg, groupMap, false);
      tokens = wrap
        ? [{ text: '(' }].concat(inner, [{ text: ')\u00b2' }])
        : inner.concat([{ text: '\u00b2' }]);
    } else {
      const [leftNode, rightNode] = node.keepOrder ? [node.left, node.right] : orderBinaryChildren(node);
      const myPrec = precedence(node);
      let lToks = formatHighlightTokens(leftNode, groupMap, false);
      let rToks = formatHighlightTokens(rightNode, groupMap, false);
      const lPrec = precedence(leftNode);
      const rPrec = precedence(rightNode);
      const lVal = leftNode.type === 'num' ? leftNode.val : null;
      const rVal = rightNode.type === 'num' ? rightNode.val : null;
      const lWrapLit = !!(lVal && ((lVal.d !== 1n && (node.op === '*' || node.op === '/')) || (lVal.n < 0n && (node.op === '*' || node.op === '/'))));
      const rWrapLit = !!(rVal && ((rVal.d !== 1n && (node.op === '*' || node.op === '/')) || rVal.n < 0n));
      if (lPrec < myPrec || lWrapLit) lToks = [{ text: '(' }].concat(lToks, [{ text: ')' }]);
      if (rPrec < myPrec || rWrapLit || (rPrec === myPrec && (node.op === '-' || node.op === '/')) || (node.op === '/' && rightNode.type === 'bin' && (rightNode.op === '*' || rightNode.op === '/'))) {
        rToks = [{ text: '(' }].concat(rToks, [{ text: ')' }]);
      }
      const opSym = node.op === '+' ? '+'
        : node.op === '-' ? MINUS_SIGN
        : node.op === '*' ? MULT_SIGN
        : DIV_SIGN;
      tokens = lToks.concat([{ text: ` ${opSym} ` }], rToks);
    }

    if (!isRoot && groupMap.has(node)) {
      return [{ group: groupMap.get(node), children: tokens }];
    }
    return tokens;
  }

  function replaceNodesWithValues(node, targets, groupMap) {
    if (targets.has(node)) {
      const v = evalAst(node);
      const raw = Rat.toString(v);
      const leaf = { type: 'num', text: raw, val: v };
      if (groupMap.has(node)) groupMap.set(leaf, groupMap.get(node));
      return { node: leaf, changed: true };
    }
    if (node.type === 'num') return { node, changed: false };
    if (node.type === 'sq' || node.type === 'sqrt') {
      const sub = replaceNodesWithValues(node.arg, targets, groupMap);
      if (!sub.changed) return { node, changed: false };
      const cloned = node.consumesTwo
        ? { type: node.type, arg: sub.node, consumesTwo: true }
        : { type: node.type, arg: sub.node };
      if (groupMap.has(node)) groupMap.set(cloned, groupMap.get(node));
      return { node: cloned, changed: true };
    }
    const [orderedL, orderedR] = node.keepOrder ? [node.left, node.right] : orderBinaryChildren(node);
    const lRes = replaceNodesWithValues(orderedL, targets, groupMap);
    const rRes = replaceNodesWithValues(orderedR, targets, groupMap);
    if (!lRes.changed && !rRes.changed) return { node, changed: false };
    const cloned = { type: 'bin', op: node.op, left: lRes.node, right: rRes.node, keepOrder: true };
    if (groupMap.has(node)) groupMap.set(cloned, groupMap.get(node));
    return { node: cloned, changed: true };
  }

  function collectInnermostOpNodes(node, isRoot, out) {
    if (!node || node.type === 'num') return;
    if (node.type === 'sq' || node.type === 'sqrt') {
      if (node.arg.type === 'num') {
        if (!isRoot) out.push(node);
      } else {
        collectInnermostOpNodes(node.arg, false, out);
      }
      return;
    }
    const [leftNode, rightNode] = node.keepOrder ? [node.left, node.right] : orderBinaryChildren(node);
    if (leftNode.type === 'num' && rightNode.type === 'num') {
      if (!isRoot) out.push(node);
      return;
    }
    collectInnermostOpNodes(leftNode, false, out);
    collectInnermostOpNodes(rightNode, false, out);
  }

  function buildHighlightPlan(ast) {
    if (!ast || ast.type === 'num') return null;
    if (countOperations(ast) <= 1) return null;
    if (isPureFlatChain(ast, '+') || isPureFlatChain(ast, '*')) return null;

    // Step 1: innermost non-root groups on original AST
    const stage1Targets = [];
    collectInnermostOpNodes(ast, true, stage1Targets);
    if (stage1Targets.length === 0) return null;

    const groupMap = new Map();
    const targetSet1 = new Set();
    let nextGroup = 0;
    for (let i = 0; i < stage1Targets.length && i < 3; i += 1) {
      const target = stage1Targets[i];
      groupMap.set(target, nextGroup);
      targetSet1.add(target);
      nextGroup = (nextGroup + 1) % 3;
    }

    const mainTokens = formatHighlightTokens(ast, groupMap, true);
    const steps = [];

    // Produce reduced AST after step 1 (keeping parent node group colors when step 2 exists)
    const r1 = replaceNodesWithValues(ast, targetSet1, groupMap);
    if (!r1.changed) return null;

    const step1Ast = r1.node;
    const opsAfter1 = countOperations(step1Ast);
    const stage2Targets = [];
    if (opsAfter1 > 1) {
      collectInnermostOpNodes(step1Ast, true, stage2Targets);
    }

    if (stage2Targets.length > 0 && opsAfter1 > 1) {
      // Only show up to 2 reduced steps cleanly
      const targetSet2 = new Set();
      const s2GroupMap = new Map();
      // Preserve stage1 result pill colors so user traces [1 ÷ 9] -> [1/9]
      for (const [k, v] of groupMap.entries()) s2GroupMap.set(k, v);
      for (let i = 0; i < stage2Targets.length && i < 2; i += 1) {
        const t = stage2Targets[i];
        if (!s2GroupMap.has(t)) {
          s2GroupMap.set(t, nextGroup);
          nextGroup = (nextGroup + 1) % 3;
        }
        targetSet2.add(t);
      }
      steps.push(formatHighlightTokens(step1Ast, s2GroupMap, true));

      const r2 = replaceNodesWithValues(step1Ast, targetSet2, s2GroupMap);
      if (r2.changed && countOperations(r2.node) >= 1) {
        steps.push(formatHighlightTokens(r2.node, s2GroupMap, true));
      }
    } else {
      steps.push(formatHighlightTokens(step1Ast, groupMap, true));
    }

    return {
      mainTokens,
      steps
    };
  }

  function collectUsedOps(node) {
    const flags = {
      add: false,
      sub: false,
      mul: false,
      div: false,
      sqrt: false,
      sq: false,
      usesConsume2: false
    };
    function walk(cur) {
      if (!cur || cur.type === 'num') return;
      if (cur.type === 'sqrt') {
        flags.sqrt = true;
        walk(cur.arg);
        return;
      }
      if (cur.type === 'sq') {
        flags.sq = true;
        if (cur.consumesTwo) flags.usesConsume2 = true;
        walk(cur.arg);
        return;
      }
      if (cur.op === '+') flags.add = true;
      else if (cur.op === '-') flags.sub = true;
      else if (cur.op === '*') flags.mul = true;
      else if (cur.op === '/') flags.div = true;
      walk(cur.left);
      walk(cur.right);
    }
    walk(node);
    const ops = [];
    if (flags.add) ops.push('+');
    if (flags.sub) ops.push(MINUS_SIGN);
    if (flags.mul) ops.push(MULT_SIGN);
    if (flags.div) ops.push(DIV_SIGN);
    if (flags.sqrt) ops.push('\u221a');
    if (flags.sq) ops.push('x\u00b2');
    return { ops, usesConsume2: flags.usesConsume2 };
  }

  function formatGoalFrame(ast, targetInput) {
    if (!ast || ast.type === 'num') return null;
    const targetStr = String(normalizeTarget(targetInput));
    if (ast.type === 'sqrt') return `\u221a\u25a1 = ${targetStr}`;
    if (ast.type === 'sq') return `(\u25a1)\u00b2 = ${targetStr}`;
    const [leftNode, rightNode] = orderBinaryChildren(ast);
    const lStr = (leftNode.type === 'num' && leftNode.text.length === 1) ? leftNode.text : '\u25a1';
    const rStr = (rightNode.type === 'num' && rightNode.text.length === 1) ? rightNode.text : '\u25a1';
    const opSym = ast.op === '+' ? '+'
      : ast.op === '-' ? MINUS_SIGN
      : ast.op === '*' ? MULT_SIGN
      : DIV_SIGN;
    return `${lStr} ${opSym} ${rStr} = ${targetStr}`;
  }

  function buildHints(rep, rulesInput) {
    if (!rep || !rep.ast) return [];
    const target = normalizeTarget((rulesInput && rulesInput.target !== undefined) ? rulesInput.target : rep.target);
    if (rep.isTrivialConcat) {
      return [{ kind: 'ops', ops: [], tags: ['そのまま連結'] }];
    }

    const ast = rep.ast;
    const opsCount = countOperations(ast);
    const used = collectUsedOps(ast);
    const tags = [];
    if (rep.usesFreeConcat) tags.push('自由連結');
    else if (rep.usesAdjConcat) tags.push('連結');
    if (used.usesConsume2) tags.push('2を指数');
    if (rep.arithTier === 4) tags.push('分数');
    else if (rep.arithTier === 3) tags.push('負数');

    const isFlatAdd = isPureFlatChain(ast, '+');
    const isFlatMul = isPureFlatChain(ast, '*');
    if (isFlatAdd || isFlatMul) {
      tags.push('のみ');
      return [{ kind: 'ops', ops: used.ops, tags }];
    }

    const hints = [{ kind: 'ops', ops: used.ops, tags }];
    if (opsCount <= 1) return hints;

    const frameText = formatGoalFrame(ast, target);
    if (frameText && frameText.includes('\u25a1') && frameText !== `${rep.expr} = ${target}`) {
      hints.push({ kind: 'frame', text: frameText });
    }

    if (opsCount >= 3) {
      const targets = [];
      collectInnermostOpNodes(ast, true, targets);
      if (targets.length > 0) {
        const t = targets[0];
        const firstExpr = formatExpression(t);
        const firstVal = Rat.toString(evalAst(t));
        if (firstExpr && firstExpr !== rep.expr && firstVal !== 'undef') {
          hints.push({ kind: 'first', expr: firstExpr, valueText: firstVal });
        }
      }
    }

    return hints;
  }

  function countInversions(seq) {
    let inv = 0;
    for (let i = 0; i < seq.length; i += 1) {
      for (let j = i + 1; j < seq.length; j += 1) {
        if (seq[i] > seq[j]) inv += 1;
      }
    }
    return inv;
  }

  function computeLeafPenalty(node) {
    return 0;
  }

  function computeNodeComplexity(node, val) {
    let score = 0;
    if (val) {
      const absN = val.n < 0n ? -val.n : val.n;
      const absD = val.d;
      if (absN > 1000n * absD) score += 25;
      else if (absN > 100n * absD) score += 10;
    }
    if (node.type === 'bin') {
      if (node.op === '/') score += 4;
      else if (node.op === '*') score += 2;
      else if (node.op === '-') score += 1;
    }
    return score;
  }

  function isTrivialUnaryArg(argVal) {
    return !!(argVal && argVal.d === 1n && (argVal.n === 0n || argVal.n === 1n));
  }

  function classifyRuleTier(meta) {
    if (meta.unaryCount > 0) {
      if (meta.usesFreeConcat) return RULE_TIER.L3_FREE;
      if (meta.usesAdjConcat) return RULE_TIER.L3_ADJ;
      return RULE_TIER.L3_NONE;
    }
    if (meta.usesFreeConcat) return RULE_TIER.L2_FREE;
    if (meta.usesAdjConcat) return RULE_TIER.L2_ADJ;
    return RULE_TIER.L1;
  }

  function classifyMinStage(meta) {
    if (meta.unaryCount > 0) return 'L3';
    if (meta.usesFreeConcat || meta.usesAdjConcat) return 'L2';
    return 'L1';
  }

  function computeArithTier(meta) {
    if (meta.fractionCount > 0) return 4;
    if (meta.negativeCount > 0) return 3;
    if (meta.divCount > 0) return 2;
    if (meta.mulCount > 0) return 1;
    return 0;
  }

  function compareCandidates(a, b) {
    if (a.ruleTier !== b.ruleTier) return a.ruleTier - b.ruleTier;
    if (a.unaryCount !== b.unaryCount) return a.unaryCount - b.unaryCount;
    if (a.usesFreeConcat !== b.usesFreeConcat) return a.usesFreeConcat - b.usesFreeConcat;
    if (a.concatCount !== b.concatCount) return a.concatCount - b.concatCount;
    // Explicit arithmetic tier ordering: (+−) < (+−×) < (int ÷) < (negative) < (fraction)
    if (a.arithTier !== b.arithTier) return a.arithTier - b.arithTier;
    if (a.fractionCount !== b.fractionCount) return a.fractionCount - b.fractionCount;
    if (a.negativeCount !== b.negativeCount) return a.negativeCount - b.negativeCount;
    if (a.trivialUnaryCount !== b.trivialUnaryCount) return a.trivialUnaryCount - b.trivialUnaryCount;
    if (a.divCount !== b.divCount) return a.divCount - b.divCount;
    if (a.parens !== b.parens) return a.parens - b.parens;
    if (a.mulCount !== b.mulCount) return a.mulCount - b.mulCount;
    if (a.complexity !== b.complexity) return a.complexity - b.complexity;
    if ((a.hasBigDivTarget || 0) !== (b.hasBigDivTarget || 0)) return (a.hasBigDivTarget || 0) - (b.hasBigDivTarget || 0);
    if ((a.hasDivByExpr || 0) !== (b.hasDivByExpr || 0)) return (a.hasDivByExpr || 0) - (b.hasDivByExpr || 0);
    if ((a.hasBothCompoundMulDiv || 0) !== (b.hasBothCompoundMulDiv || 0)) return (a.hasBothCompoundMulDiv || 0) - (b.hasBothCompoundMulDiv || 0);
    if ((a.hasZeroAbsorb || 0) !== (b.hasZeroAbsorb || 0)) return (b.hasZeroAbsorb || 0) - (a.hasZeroAbsorb || 0);
    if ((a.maxVal || 0) !== (b.maxVal || 0)) return (a.maxVal || 0) - (b.maxVal || 0);
    if (a.expr.length !== b.expr.length) return a.expr.length - b.expr.length;
    if (a.inversions !== b.inversions) return a.inversions - b.inversions;
    if (a.expr !== b.expr) return a.expr < b.expr ? -1 : 1;
    return 0;
  }

  function compareSubStates(a, b) {
    if (a.ruleTier !== b.ruleTier) return a.ruleTier - b.ruleTier;
    if (a.unaryCount !== b.unaryCount) return a.unaryCount - b.unaryCount;
    if (a.usesFreeConcat !== b.usesFreeConcat) return a.usesFreeConcat - b.usesFreeConcat;
    if (a.concatCount !== b.concatCount) return a.concatCount - b.concatCount;
    if (a.arithTier !== b.arithTier) return a.arithTier - b.arithTier;
    if (a.fractionCount !== b.fractionCount) return a.fractionCount - b.fractionCount;
    if (a.negativeCount !== b.negativeCount) return a.negativeCount - b.negativeCount;
    if (a.trivialUnaryCount !== b.trivialUnaryCount) return a.trivialUnaryCount - b.trivialUnaryCount;
    if (a.divCount !== b.divCount) return a.divCount - b.divCount;
    if (a.mulCount !== b.mulCount) return a.mulCount - b.mulCount;
    if (a.complexity !== b.complexity) return a.complexity - b.complexity;
    if (a.inversions !== b.inversions) return a.inversions - b.inversions;
    return 0;
  }

  function buildConcatLeaves(digits, concatMode) {
    const n = digits.length;
    const leaves = [];
    // Single-digit leaves (always allowed)
    for (let i = 0; i < n; i += 1) {
      leaves.push({
        mask: 1 << i,
        text: digits[i],
        val: Rat.fromInt(digits[i]),
        order: [i],
        usesAdjConcat: 0,
        usesFreeConcat: 0,
        concatCount: 0
      });
    }

    if (concatMode === 'adjacent') {
      for (let i = 0; i < n; i += 1) {
        for (let j = i + 2; j <= n; j += 1) {
          const sub = digits.slice(i, j);
          if (sub[0] === '0') continue; // Multi-digit leading zero forbidden
          let mask = 0;
          const order = [];
          for (let k = i; k < j; k += 1) {
            mask |= 1 << k;
            order.push(k);
          }
          leaves.push({
            mask,
            text: sub,
            val: Rat.fromInt(sub),
            order,
            usesAdjConcat: 1,
            usesFreeConcat: 0,
            concatCount: j - i - 1
          });
        }
      }
    } else if (concatMode === 'free') {
      const totalMasks = 1 << n;
      for (let mask = 1; mask < totalMasks; mask += 1) {
        if ((mask & (mask - 1)) === 0) continue; // skip single-digit
        const idxs = [];
        for (let i = 0; i < n; i += 1) {
          if ((mask >> i) & 1) idxs.push(i);
        }
        const used = new Array(idxs.length).fill(false);
        const cur = [];
        const seenBest = new Map(); // text -> { order, isContiguousLeftToRight, inversions }

        function isContiguousLR(ord) {
          for (let t = 1; t < ord.length; t += 1) {
            if (ord[t] !== ord[t - 1] + 1) return false;
          }
          return true;
        }

        function permute() {
          if (cur.length === idxs.length) {
            const firstChar = digits[cur[0]];
            if (firstChar === '0') return; // Multi-digit leading zero forbidden
            let text = '';
            for (let t = 0; t < cur.length; t += 1) text += digits[cur[t]];
            const adj = isContiguousLR(cur) ? 1 : 0;
            const inv = countInversions(cur);
            const prev = seenBest.get(text);
            if (!prev || (adj > prev.adj) || (adj === prev.adj && inv < prev.inv)) {
              seenBest.set(text, { order: cur.slice(), adj, inv });
            }
            return;
          }
          for (let p = 0; p < idxs.length; p += 1) {
            if (used[p]) continue;
            used[p] = true;
            cur.push(idxs[p]);
            permute();
            cur.pop();
            used[p] = false;
          }
        }

        permute();
        for (const [text, info] of seenBest.entries()) {
          const isAdj = info.adj === 1;
          leaves.push({
            mask,
            text,
            val: Rat.fromInt(text),
            order: info.order,
            usesAdjConcat: isAdj ? 1 : 0,
            usesFreeConcat: isAdj ? 0 : 1,
            concatCount: idxs.length - 1
          });
        }
      }
    }

    return leaves;
  }

  function checkStageExistsBig(digits, stageConcat, allowSqrt, sqMode, allowFrac, ops, targetInfo) {
    const n = digits.length;
    const totalMasks = 1 << n;
    const fullMask = totalMasks - 1;
    const allowAdd = ops.allowAdd !== false;
    const allowSub = ops.allowSub !== false;
    const allowMul = ops.allowMul !== false;
    const allowDiv = ops.allowDiv !== false;
    const allowUnary = allowSqrt || sqMode !== 'off';
    const maxU = allowUnary ? 1 : 0;
    const dp = new Array(totalMasks);
    for (let m = 0; m < totalMasks; m += 1) {
      dp[m] = maxU === 1 ? [new Map(), new Map()] : [new Map()];
    }

    const leaves = buildConcatLeaves(digits, stageConcat);
    for (let i = 0; i < leaves.length; i += 1) {
      const leaf = leaves[i];
      const key = Rat.key(leaf.val);
      if (!dp[leaf.mask][0].has(key)) dp[leaf.mask][0].set(key, leaf.val);
    }

    for (let mask = 1; mask < totalMasks; mask += 1) {
      let sub = (mask - 1) & mask;
      while (sub > 0) {
        const other = mask ^ sub;
        if (sub < other) {
          for (let u1 = 0; u1 <= maxU; u1 += 1) {
            const m1 = dp[sub][u1];
            if (m1.size === 0) continue;
            for (let u2 = 0; u2 <= maxU - u1; u2 += 1) {
              const m2 = dp[other][u2];
              if (m2.size === 0) continue;
              const out = dp[mask][u1 + u2];
              for (const a of m1.values()) {
                for (const b of m2.values()) {
                  let r;
                  let k;
                  if (allowAdd) {
                    r = Rat.add(a, b);
                    k = Rat.key(r);
                    if (!out.has(k)) out.set(k, r);
                  }
                  if (allowSub) {
                    r = Rat.sub(a, b);
                    k = Rat.key(r);
                    if (!out.has(k)) out.set(k, r);
                    r = Rat.sub(b, a);
                    k = Rat.key(r);
                    if (!out.has(k)) out.set(k, r);
                  }
                  if (allowMul) {
                    r = Rat.mul(a, b);
                    k = Rat.key(r);
                    if (!out.has(k)) out.set(k, r);
                  }
                  if (allowDiv) {
                    if (b.n !== 0n) {
                      r = allowFrac ? Rat.div(a, b) : Rat.divExact(a, b);
                      if (r !== null) {
                        k = Rat.key(r);
                        if (!out.has(k)) out.set(k, r);
                      }
                    }
                    if (a.n !== 0n) {
                      r = allowFrac ? Rat.div(b, a) : Rat.divExact(b, a);
                      if (r !== null) {
                        k = Rat.key(r);
                        if (!out.has(k)) out.set(k, r);
                      }
                    }
                  }
                }
              }
            }
          }
        }
        sub = (sub - 1) & mask;
      }

      if (allowUnary) {
        const dst = dp[mask][1];
        if (sqMode === 'free' || allowSqrt) {
          const src = dp[mask][0];
          for (const a of src.values()) {
            if (sqMode === 'free') {
              const sq = Rat.square(a);
              const k = Rat.key(sq);
              if (!dst.has(k)) dst.set(k, sq);
            }
            if (allowSqrt) {
              const sr = Rat.sqrt(a);
              if (sr !== null && (allowFrac || sr.d === 1n)) {
                const k = Rat.key(sr);
                if (!dst.has(k)) dst.set(k, sr);
              }
            }
          }
        }
        if (sqMode === 'consume2') {
          for (let i = 0; i < n; i += 1) {
            if (digits[i] !== '2') continue;
            const bit = 1 << i;
            if ((mask & bit) === 0) continue;
            const baseMask = mask ^ bit;
            if (baseMask === 0) continue;
            const src = dp[baseMask][0];
            if (src.size === 0) continue;
            for (const a of src.values()) {
              const sq = Rat.square(a);
              const k = Rat.key(sq);
              if (!dst.has(k)) dst.set(k, sq);
            }
          }
        }
      }
    }

    for (let u = 0; u <= maxU; u += 1) {
      if (dp[fullMask][u].has(targetInfo.str)) return true;
    }
    return false;
  }

  function checkStageExistsIntFast(digits, stageConcat, allowSqrt, sqMode, ops, targetNum) {
    const n = digits.length;
    const totalMasks = 1 << n;
    const fullMask = totalMasks - 1;
    const allowAdd = ops.allowAdd !== false;
    const allowSub = ops.allowSub !== false;
    const allowMul = ops.allowMul !== false;
    const allowDiv = ops.allowDiv !== false;
    const allowUnary = allowSqrt || sqMode !== 'off';
    const maxU = allowUnary ? 1 : 0;
    const dp = new Array(totalMasks);
    for (let m = 0; m < totalMasks; m += 1) {
      dp[m] = maxU === 1 ? [new Set(), new Set()] : [new Set()];
    }

    const leaves = buildConcatLeaves(digits, stageConcat);
    for (let i = 0; i < leaves.length; i += 1) {
      const leaf = leaves[i];
      const v = Number(leaf.text);
      if (v > SAFE_INT_LIMIT) return FAST_OVERFLOW;
      dp[leaf.mask][0].add(v);
    }

    for (let mask = 1; mask < totalMasks; mask += 1) {
      let sub = (mask - 1) & mask;
      while (sub > 0) {
        const other = mask ^ sub;
        if (sub < other) {
          for (let u1 = 0; u1 <= maxU; u1 += 1) {
            const s1 = dp[sub][u1];
            if (s1.size === 0) continue;
            for (let u2 = 0; u2 <= maxU - u1; u2 += 1) {
              const s2 = dp[other][u2];
              if (s2.size === 0) continue;
              const out = dp[mask][u1 + u2];
              for (const a of s1) {
                for (const b of s2) {
                  if (allowAdd) {
                    const r = a + b;
                    if (r > SAFE_INT_LIMIT || r < -SAFE_INT_LIMIT) return FAST_OVERFLOW;
                    out.add(r);
                  }
                  if (allowSub) {
                    const r1 = a - b;
                    if (r1 > SAFE_INT_LIMIT || r1 < -SAFE_INT_LIMIT) return FAST_OVERFLOW;
                    out.add(r1);
                    const r2 = b - a;
                    out.add(r2);
                  }
                  if (allowMul) {
                    const r = a * b;
                    if (r > SAFE_INT_LIMIT || r < -SAFE_INT_LIMIT) return FAST_OVERFLOW;
                    out.add(r);
                  }
                  if (allowDiv) {
                    if (b !== 0 && a % b === 0) out.add(a / b);
                    if (a !== 0 && b % a === 0) out.add(b / a);
                  }
                }
              }
            }
          }
        }
        sub = (sub - 1) & mask;
      }

      if (allowUnary) {
        const dst = dp[mask][1];
        if (sqMode === 'free' || allowSqrt) {
          const src = dp[mask][0];
          for (const a of src) {
            if (sqMode === 'free') {
              if (a > SAFE_PAIR_LIMIT || a < -SAFE_PAIR_LIMIT) return FAST_OVERFLOW;
              dst.add(a * a);
            }
            if (allowSqrt && a >= 0) {
              const s = Math.round(Math.sqrt(a));
              if (s * s === a) dst.add(s);
            }
          }
        }
        if (sqMode === 'consume2') {
          for (let i = 0; i < n; i += 1) {
            if (digits[i] !== '2') continue;
            const bit = 1 << i;
            if ((mask & bit) === 0) continue;
            const baseMask = mask ^ bit;
            if (baseMask === 0) continue;
            const src = dp[baseMask][0];
            for (const a of src) {
              if (a > SAFE_PAIR_LIMIT || a < -SAFE_PAIR_LIMIT) return FAST_OVERFLOW;
              dst.add(a * a);
            }
          }
        }
      }
    }

    for (let u = 0; u <= maxU; u += 1) {
      if (dp[fullMask][u].has(targetNum)) return true;
    }
    return false;
  }

  function checkStageExistsFracFast(digits, stageConcat, allowSqrt, sqMode, ops, targetNum) {
    const n = digits.length;
    const totalMasks = 1 << n;
    const fullMask = totalMasks - 1;
    const allowAdd = ops.allowAdd !== false;
    const allowSub = ops.allowSub !== false;
    const allowMul = ops.allowMul !== false;
    const allowDiv = ops.allowDiv !== false;
    const allowUnary = allowSqrt || sqMode !== 'off';
    const maxU = allowUnary ? 1 : 0;
    const dp = new Array(totalMasks);
    for (let m = 0; m < totalMasks; m += 1) {
      dp[m] = maxU === 1 ? [new Map(), new Map()] : [new Map()];
    }

    function addRatFast(map, num, den) {
      if (den === 0) return;
      if (num === 0) {
        if (!map.has('0')) map.set('0', [0, 1]);
        return;
      }
      if (den < 0) {
        num = -num;
        den = -den;
      }
      if (den > 1) {
        const g = gcdInt(num, den);
        if (g > 1) {
          num /= g;
          den /= g;
        }
      }
      if (num > SAFE_PAIR_LIMIT || num < -SAFE_PAIR_LIMIT || den > SAFE_PAIR_LIMIT) {
        throw FAST_OVERFLOW;
      }
      const k = den === 1 ? String(num) : `${num}/${den}`;
      if (!map.has(k)) map.set(k, [num, den]);
    }

    try {
      const leaves = buildConcatLeaves(digits, stageConcat);
      for (let i = 0; i < leaves.length; i += 1) {
        const v = Number(leaves[i].text);
        if (v > SAFE_PAIR_LIMIT) return FAST_OVERFLOW;
        const k = String(v);
        if (!dp[leaves[i].mask][0].has(k)) dp[leaves[i].mask][0].set(k, [v, 1]);
      }

      for (let mask = 1; mask < totalMasks; mask += 1) {
        let sub = (mask - 1) & mask;
        while (sub > 0) {
          const other = mask ^ sub;
          if (sub < other) {
            for (let u1 = 0; u1 <= maxU; u1 += 1) {
              const m1 = dp[sub][u1];
              if (m1.size === 0) continue;
              const arr1 = Array.from(m1.values());
              for (let u2 = 0; u2 <= maxU - u1; u2 += 1) {
                const m2 = dp[other][u2];
                if (m2.size === 0) continue;
                const arr2 = Array.from(m2.values());
                const out = dp[mask][u1 + u2];
                for (let i = 0; i < arr1.length; i += 1) {
                  const an = arr1[i][0];
                  const ad = arr1[i][1];
                  for (let j = 0; j < arr2.length; j += 1) {
                    const bn = arr2[j][0];
                    const bd = arr2[j][1];
                    const den = ad * bd;
                    if (allowAdd) {
                      addRatFast(out, an * bd + bn * ad, den);
                    }
                    if (allowSub) {
                      const d1 = an * bd - bn * ad;
                      addRatFast(out, d1, den);
                      addRatFast(out, -d1, den);
                    }
                    if (allowMul) {
                      addRatFast(out, an * bn, den);
                    }
                    if (allowDiv) {
                      if (bn !== 0) addRatFast(out, an * bd, ad * bn);
                      if (an !== 0) addRatFast(out, bn * ad, bd * an);
                    }
                  }
                }
              }
            }
          }
          sub = (sub - 1) & mask;
        }

        if (allowUnary) {
          const dst = dp[mask][1];
          if (sqMode === 'free' || allowSqrt) {
            for (const pair of dp[mask][0].values()) {
              const an = pair[0];
              const ad = pair[1];
              if (sqMode === 'free') {
                addRatFast(dst, an * an, ad * ad);
              }
              if (allowSqrt && an >= 0) {
                const sn = Math.round(Math.sqrt(an));
                if (sn * sn === an) {
                  const sd = Math.round(Math.sqrt(ad));
                  if (sd * sd === ad) addRatFast(dst, sn, sd);
                }
              }
            }
          }
          if (sqMode === 'consume2') {
            for (let i = 0; i < n; i += 1) {
              if (digits[i] !== '2') continue;
              const bit = 1 << i;
              if ((mask & bit) === 0) continue;
              const baseMask = mask ^ bit;
              if (baseMask === 0) continue;
              for (const pair of dp[baseMask][0].values()) {
                addRatFast(dst, pair[0] * pair[0], pair[1] * pair[1]);
              }
            }
          }
        }
      }

      const targetStr = String(targetNum);
      for (let u = 0; u <= maxU; u += 1) {
        if (dp[fullMask][u].has(targetStr)) return true;
      }
      return false;
    } catch (err) {
      if (err === FAST_OVERFLOW) return FAST_OVERFLOW;
      throw err;
    }
  }

  function checkStageExists(digits, stageConcat, allowSqrt, squareMode, allowFractions, arithOps) {
    const sqMode = squareMode === 'consume2' || squareMode === 'free' ? squareMode : (squareMode === true ? 'free' : 'off');
    const allowFrac = allowFractions !== false;
    const ops = arithOps || DEFAULT_RULES;
    const targetInfo = makeTargetInfo(ops.target);
    const fast = allowFrac
      ? checkStageExistsFracFast(digits, stageConcat, allowSqrt, sqMode, ops, targetInfo.num)
      : checkStageExistsIntFast(digits, stageConcat, allowSqrt, sqMode, ops, targetInfo.num);
    if (fast !== FAST_OVERFLOW) return fast;
    return checkStageExistsBig(digits, stageConcat, allowSqrt, sqMode, allowFrac, ops, targetInfo);
  }

  // Fast check for non-negative integer (+, -, *) L1 solvability (no division, no negative intermediates)
  function checkBasicL1Exists(digits, rulesInput) {
    const rules = normalizeRules(rulesInput);
    if (!rules.allowAdd && !rules.allowSub && !rules.allowMul) return false;
    const n = digits.length;
    const totalMasks = 1 << n;
    const fullMask = totalMasks - 1;
    const dp = new Array(totalMasks);
    for (let m = 0; m < totalMasks; m += 1) dp[m] = new Set();
    for (let i = 0; i < n; i += 1) dp[1 << i].add(Number(digits[i]));

    for (let mask = 1; mask < totalMasks; mask += 1) {
      const out = dp[mask];
      let sub = (mask - 1) & mask;
      while (sub > 0) {
        const other = mask ^ sub;
        if (sub < other) {
          const s1 = dp[sub];
          const s2 = dp[other];
          if (s1.size > 0 && s2.size > 0) {
            for (const a of s1) {
              for (const b of s2) {
                if (rules.allowAdd) out.add(a + b);
                if (rules.allowSub) {
                  if (a >= b) out.add(a - b);
                  else out.add(b - a);
                }
                if (rules.allowMul) out.add(a * b);
              }
            }
          }
        }
        sub = (sub - 1) & mask;
      }
    }
    return dp[fullMask].has(rules.target);
  }

  function isSolvableFast(digits, rulesInput) {
    const rules = normalizeRules(rulesInput);
    if (checkStageExists(digits, 'none', false, 'off', rules.allowFractions, rules)) {
      return true;
    }
    if (rules.concat !== 'none') {
      if (checkStageExists(digits, rules.concat, false, 'off', rules.allowFractions, rules)) {
        return true;
      }
    }
    if (rules.allowSqrt || rules.squareMode !== 'off') {
      if (checkStageExists(digits, rules.concat, rules.allowSqrt, rules.squareMode, rules.allowFractions, rules)) {
        return true;
      }
    }
    return false;
  }

  function checkSolvability(digitsInput, rulesInput) {
    const start = nowMs();
    const norm = normalizeInput(digitsInput);
    if (!norm.ok) {
      throw new Error(`Invalid input digits: ${digitsInput}`);
    }
    const digits = norm.digits;
    const rules = normalizeRules(rulesInput);

    if (!isSolvableFast(digits, rules)) {
      return {
        solvable: false,
        shallowestStage: null,
        difficulty: 'unsolved',
        difficultyScore: 999,
        conceptCount: 0,
        signal: 'unsolved',
        elapsedMs: nowMs() - start
      };
    }

    const res = solveSync(digits, rules, { mode: 'representative' });
    const diff = evaluateDifficulty(res);
    const signal = diff.tier === 'hard'
      ? 'red'
      : (diff.tier === 'normal' ? 'yellow' : (diff.tier === 'easy' ? 'green' : 'unsolved'));
    return {
      solvable: res.solved,
      shallowestStage: res.shallowestStage,
      difficulty: diff.tier,
      difficultyScore: diff.score,
      conceptCount: diff.conceptCount,
      signal,
      elapsedMs: nowMs() - start
    };
  }

  // Construct state entry from AST
  function makeLeafState(leaf) {
    const ast = { type: 'num', text: leaf.text, _val: leaf.val };
    const canon = leaf.text;
    const meta = {
      ast,
      val: leaf.val,
      valKey: Rat.key(leaf.val),
      canon,
      order: leaf.order,
      inversions: countInversions(leaf.order),
      unaryCount: 0,
      usesAdjConcat: leaf.usesAdjConcat,
      usesFreeConcat: leaf.usesFreeConcat,
      concatCount: leaf.concatCount,
      usesSqrt: 0,
      usesSquare: 0,
      fractionCount: 0,
      negativeCount: 0,
      divCount: 0,
      mulCount: 0,
      trivialUnaryCount: 0,
      complexity: 0
    };
    meta.arithTier = 0;
    meta.ruleTier = classifyRuleTier(meta);
    return meta;
  }

  function makeBinState(op, left, right, val) {
    const ast = { type: 'bin', op, left: left.ast, right: right.ast, _val: val };
    let canon;
    if (op === '-' || op === '/') {
      canon = `(${op}:${left.canon},${right.canon})`;
    } else if (
      !(left.ast.type === 'bin' && left.ast.op === op)
      && !(right.ast.type === 'bin' && right.ast.op === op)
    ) {
      canon = left.canon <= right.canon
        ? `(${op}:${left.canon},${right.canon})`
        : `(${op}:${right.canon},${left.canon})`;
    } else {
      canon = canonicalKey(ast);
    }
    const usesAdjConcat = (left.usesAdjConcat || right.usesAdjConcat) ? 1 : 0;
    const usesFreeConcat = (left.usesFreeConcat || right.usesFreeConcat) ? 1 : 0;
    const concatCount = left.concatCount + right.concatCount;
    const unaryCount = left.unaryCount + right.unaryCount;
    const order = left.order.concat(right.order);
    const complexity = left.complexity + right.complexity + computeNodeComplexity(ast, val);
    const meta = {
      ast,
      val,
      valKey: Rat.key(val),
      canon,
      order,
      inversions: countInversions(order),
      unaryCount,
      usesAdjConcat,
      usesFreeConcat,
      concatCount,
      usesSqrt: (left.usesSqrt || right.usesSqrt) ? 1 : 0,
      usesSquare: (left.usesSquare || right.usesSquare) ? 1 : 0,
      fractionCount: left.fractionCount + right.fractionCount + (val && val.d !== 1n ? 1 : 0),
      negativeCount: left.negativeCount + right.negativeCount + (val && val.n < 0n ? 1 : 0),
      divCount: left.divCount + right.divCount + (op === '/' ? 1 : 0),
      mulCount: left.mulCount + right.mulCount + (op === '*' ? 1 : 0),
      trivialUnaryCount: left.trivialUnaryCount + right.trivialUnaryCount,
      complexity
    };
    meta.arithTier = computeArithTier(meta);
    meta.ruleTier = classifyRuleTier(meta);
    return meta;
  }

  function makeUnaryState(kind, arg, val, consumedBitIdx) {
    const consumesTwo = typeof consumedBitIdx === 'number';
    const ast = consumesTwo
      ? { type: kind, arg: arg.ast, consumesTwo: true, _val: val }
      : { type: kind, arg: arg.ast, _val: val };
    const canon = `(${kind}:${arg.canon})`;
    const order = consumesTwo ? arg.order.concat([consumedBitIdx]) : arg.order;
    const complexity = arg.complexity + computeNodeComplexity(ast, val);
    const meta = {
      ast,
      val,
      valKey: Rat.key(val),
      canon,
      order,
      inversions: consumesTwo ? countInversions(order) : arg.inversions,
      unaryCount: arg.unaryCount + 1,
      usesAdjConcat: arg.usesAdjConcat,
      usesFreeConcat: arg.usesFreeConcat,
      concatCount: arg.concatCount,
      usesSqrt: kind === 'sqrt' ? 1 : arg.usesSqrt,
      usesSquare: kind === 'sq' ? 1 : arg.usesSquare,
      fractionCount: arg.fractionCount + (val && val.d !== 1n ? 1 : 0),
      negativeCount: arg.negativeCount + (val && val.n < 0n ? 1 : 0),
      divCount: arg.divCount,
      mulCount: arg.mulCount,
      trivialUnaryCount: arg.trivialUnaryCount + (isTrivialUnaryArg(arg.val) ? 1 : 0),
      complexity
    };
    meta.arithTier = computeArithTier(meta);
    meta.ruleTier = classifyRuleTier(meta);
    return meta;
  }

  function finalizeSolution(st, ck, targetInfo) {
    const targetNum = targetInfo ? targetInfo.num : DEFAULT_TARGET;
    const targetStr = targetInfo ? targetInfo.str : String(DEFAULT_TARGET);
    const fmt = formatExpressionRaw(st.ast, null, false);
    const minStage = classifyMinStage(st);
    const pat = analyzePattern(st.ast, targetNum);
    return {
      target: targetNum,
      expr: fmt.text,
      ast: st.ast,
      canonicalKey: st.canon,
      conceptKey: ck || conceptKey(st.ast),
      minStage,
      ruleTier: st.ruleTier,
      arithTier: st.arithTier,
      unaryCount: st.unaryCount,
      usesAdjConcat: st.usesAdjConcat === 1,
      usesFreeConcat: st.usesFreeConcat === 1,
      concatCount: st.concatCount,
      usesSqrt: st.usesSqrt === 1,
      usesSquare: st.usesSquare === 1,
      fractionCount: st.fractionCount,
      negativeCount: st.negativeCount,
      divCount: st.divCount,
      mulCount: st.mulCount,
      trivialUnaryCount: st.trivialUnaryCount,
      isTrivialConcat: st.ast.type === 'num' && st.ast.text === targetStr,
      complexity: st.complexity,
      hasBigDivTarget: pat.hasBigDivTarget ? 1 : 0,
      hasDivByExpr: pat.hasDivByExpr ? 1 : 0,
      hasBothCompoundMulDiv: (pat.bothCompound && (st.ast.op === '*' || st.ast.op === '/')) ? 1 : 0,
      hasZeroAbsorb: pat.hasZeroAbsorb ? 1 : 0,
      maxVal: pat.maxVal,
      parens: fmt.parens,
      inversions: st.inversions
    };
  }

  function canReachTargetFromFull(val, uSum, cfg, targetInfo) {
    if (!val || val.d !== 1n) return false;
    if (val.n === targetInfo.big) return true;
    if (uSum === 0) {
      if (cfg.allowSqrt && val.n === targetInfo.sqBig) return true;
      if (cfg.squareMode === 'free' && targetInfo.sqrtIntBig !== null) {
        if (val.n === targetInfo.sqrtIntBig || val.n === -targetInfo.sqrtIntBig) return true;
      }
    }
    return false;
  }

  function detectNotableTag(ast) {
    if (!ast) return null;
    if (ast.type === 'sqrt') return 'sqrt';
    if (ast.type === 'sq') return 'sq';
    if (ast.type === 'num' && ast.text.length >= 2) return 'concat';
    if (ast.type === 'bin') {
      if (ast.op === '/') return 'div';
      if (ast.op === '*') return 'mul';
    }
    return null;
  }

  // Sampling helper: selects genuine diverse partials & near-target full misses without faking
  function createStageSampler(stage, maxPartial, maxFullMiss, targetInfo) {
    const tInfo = targetInfo || makeTargetInfo(DEFAULT_TARGET);
    const partials = [];
    const closeMisses = [];
    const farMisses = [];
    const seenPartialExpr = new Set();
    const seenMissExpr = new Set();
    let partialSeen = 0;
    let missSeen = 0;

    return {
      record(ast, val, isFull) {
        if (isFull) {
          if (Rat.isTarget(val, tInfo.big)) return;
          missSeen += 1;
          const diff = val.n - tInfo.big * val.d;
          const absDiff = diff < 0n ? -diff : diff;
          const isClose = absDiff <= 3n * val.d && val.d <= 4n;
          if (isClose) {
            if (closeMisses.length >= maxFullMiss) return;
            const expr = formatExpression(ast);
            if (seenMissExpr.has(expr)) return;
            seenMissExpr.add(expr);
            closeMisses.push({ stage, expr, valueText: Rat.toString(val), isFull: true, isHit: false, isClose: true, notable: detectNotableTag(ast) });
          } else {
            if (closeMisses.length >= maxFullMiss) return;
            if (farMisses.length >= maxFullMiss && missSeen % 19 !== 0) return;
            const expr = formatExpression(ast);
            if (seenMissExpr.has(expr)) return;
            seenMissExpr.add(expr);
            const item = { stage, expr, valueText: Rat.toString(val), isFull: true, isHit: false, isClose: false, notable: detectNotableTag(ast) };
            if (farMisses.length < maxFullMiss) farMisses.push(item);
            else farMisses[missSeen % maxFullMiss] = item;
          }
        } else {
          if (ast.type === 'num') return;
          partialSeen += 1;
          if (partials.length >= maxPartial && partialSeen % 13 !== 0) return;
          const notable = detectNotableTag(ast);
          if (partials.length >= maxPartial && !notable) return;
          const expr = formatExpression(ast);
          if (seenPartialExpr.has(expr)) return;
          seenPartialExpr.add(expr);
          const item = { stage, expr, valueText: Rat.toString(val), isFull: false, isHit: false, isClose: false, notable };
          if (partials.length < maxPartial) partials.push(item);
          else partials[partialSeen % maxPartial] = item;
        }
      },
      flush() {
        const misses = closeMisses.concat(farMisses).slice(0, maxFullMiss);
        return partials.concat(misses);
      }
    };
  }

  function createRunId() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function stageConfigFor(stage, rules) {
    const ops = {
      target: rules.target,
      allowFractions: rules.allowFractions,
      allowAdd: rules.allowAdd,
      allowSub: rules.allowSub,
      allowMul: rules.allowMul,
      allowDiv: rules.allowDiv
    };
    if (stage === 'L1') {
      return Object.assign({ stage: 'L1', concat: 'none', allowSqrt: false, squareMode: 'off', label: getStageLabel('L1', rules) }, ops);
    }
    if (stage === 'L2') {
      return Object.assign({ stage: 'L2', concat: rules.concat, allowSqrt: false, squareMode: 'off', label: getStageLabel('L2', rules) }, ops);
    }
    return Object.assign({
      stage: 'L3',
      concat: rules.concat,
      allowSqrt: rules.allowSqrt,
      squareMode: rules.squareMode,
      label: getStageLabel('L3', rules)
    }, ops);
  }

  function makeStageRunner(digits, cfg, runId, globalSeenCanon, globalByStage, sampleLimitPerStage, collectSamples) {
    const targetInfo = makeTargetInfo(cfg.target);
    const n = digits.length;
    const totalMasks = 1 << n;
    const fullMask = totalMasks - 1;
    const allowUnary = cfg.allowSqrt || cfg.squareMode !== 'off';
    const maxU = allowUnary ? 1 : 0;

    // dp[mask][u] = Map<canonKey, state>
    const dp = new Array(totalMasks);
    for (let m = 0; m < totalMasks; m += 1) {
      dp[m] = maxU === 1 ? [new Map(), new Map()] : [new Map()];
    }

    const leaves = buildConcatLeaves(digits, cfg.concat);
    for (let i = 0; i < leaves.length; i += 1) {
      const leaf = leaves[i];
      if (leaf.mask === fullMask && !canReachTargetFromFull(leaf.val, 0, cfg, targetInfo)) continue;
      const st = makeLeafState(leaf);
      const bucket = dp[leaf.mask][0];
      const prev = bucket.get(st.canon);
      if (!prev || compareSubStates(st, prev) < 0) bucket.set(st.canon, st);
    }

    const maxPartial = Math.max(4, Math.floor((sampleLimitPerStage || 14) * 0.6));
    const maxMiss = Math.max(3, Math.floor((sampleLimitPerStage || 14) * 0.4));
    const sampler = collectSamples ? createStageSampler(cfg.stage, maxPartial, maxMiss, targetInfo) : null;

    const startTime = nowMs();
    let evaluatedOps = 0;

    // Precompute mask iteration state
    let mask = 1;
    let subList = [];
    let subIdx = 0;
    let unaryPending = false;
    let done = false;

    function prepareMask(m) {
      subList = [];
      let s = (m - 1) & m;
      while (s > 0) {
        const other = m ^ s;
        if (s < other) subList.push([s, other]);
        s = (s - 1) & m;
      }
      subIdx = 0;
      unaryPending = allowUnary;
    }

    prepareMask(mask);

    function insertCandidate(bucket, st) {
      const prev = bucket.get(st.canon);
      if (!prev || compareSubStates(st, prev) < 0) {
        bucket.set(st.canon, st);
      }
    }

    function emitBinOp(op, left, right, val, out, isFull, uSum) {
      evaluatedOps += 1;
      if (isFull && !canReachTargetFromFull(val, uSum, cfg, targetInfo)) {
        if (sampler) sampler.record({ type: 'bin', op, left: left.ast, right: right.ast, _val: val }, val, true);
        return;
      }
      const st = makeBinState(op, left, right, val);
      insertCandidate(out, st);
      if (sampler) sampler.record(st.ast, val, isFull);
    }

    function stepPair(leftMask, rightMask) {
      const isFull = (leftMask | rightMask) === fullMask;
      const allowFrac = cfg.allowFractions;
      for (let u1 = 0; u1 <= maxU; u1 += 1) {
        const b1 = dp[leftMask][u1];
        if (b1.size === 0) continue;
        const arr1 = Array.from(b1.values());
        for (let u2 = 0; u2 <= maxU - u1; u2 += 1) {
          const b2 = dp[rightMask][u2];
          if (b2.size === 0) continue;
          const arr2 = Array.from(b2.values());
          const uSum = u1 + u2;
          const out = dp[mask][uSum];
          for (let i = 0; i < arr1.length; i += 1) {
            const left = arr1[i];
            const lv = left.val;
            for (let j = 0; j < arr2.length; j += 1) {
              const right = arr2[j];
              const rv = right.val;

              if (cfg.allowAdd) {
                emitBinOp('+', left, right, Rat.add(lv, rv), out, isFull, uSum);
              }
              if (cfg.allowSub) {
                emitBinOp('-', left, right, Rat.sub(lv, rv), out, isFull, uSum);
                emitBinOp('-', right, left, Rat.sub(rv, lv), out, isFull, uSum);
              }
              if (cfg.allowMul) {
                emitBinOp('*', left, right, Rat.mul(lv, rv), out, isFull, uSum);
              }
              if (cfg.allowDiv) {
                if (rv.n !== 0n) {
                  const val = allowFrac ? Rat.div(lv, rv) : Rat.divExact(lv, rv);
                  if (val !== null) {
                    emitBinOp('/', left, right, val, out, isFull, uSum);
                  }
                }
                if (lv.n !== 0n) {
                  const val = allowFrac ? Rat.div(rv, lv) : Rat.divExact(rv, lv);
                  if (val !== null) {
                    emitBinOp('/', right, left, val, out, isFull, uSum);
                  }
                }
              }
            }
          }
        }
      }
    }

    function emitUnaryOp(kind, arg, val, dst, isFull, consumedBitIdx) {
      evaluatedOps += 1;
      if (isFull && !Rat.isTarget(val, targetInfo.big)) {
        if (sampler) {
          const astLite = typeof consumedBitIdx === 'number'
            ? { type: kind, arg: arg.ast, consumesTwo: true, _val: val }
            : { type: kind, arg: arg.ast, _val: val };
          sampler.record(astLite, val, true);
        }
        return;
      }
      const st = makeUnaryState(kind, arg, val, consumedBitIdx);
      insertCandidate(dst, st);
      if (sampler) sampler.record(st.ast, val, isFull);
    }

    function stepUnary() {
      const isFull = mask === fullMask;
      const dst = dp[mask][1];
      if (cfg.squareMode === 'free' || cfg.allowSqrt) {
        const src = dp[mask][0];
        const arr = Array.from(src.values());
        for (let i = 0; i < arr.length; i += 1) {
          const arg = arr[i];
          if (cfg.squareMode === 'free') {
            emitUnaryOp('sq', arg, Rat.square(arg.val), dst, isFull);
          }
          if (cfg.allowSqrt) {
            const val = Rat.sqrt(arg.val);
            if (val !== null && (cfg.allowFractions || val.d === 1n)) {
              emitUnaryOp('sqrt', arg, val, dst, isFull);
            }
          }
        }
      }
      if (cfg.squareMode === 'consume2') {
        for (let bIdx = 0; bIdx < n; bIdx += 1) {
          if (digits[bIdx] !== '2') continue;
          const bit = 1 << bIdx;
          if ((mask & bit) === 0) continue;
          const baseMask = mask ^ bit;
          if (baseMask === 0) continue;
          const src = dp[baseMask][0];
          if (src.size === 0) continue;
          const arr = Array.from(src.values());
          for (let i = 0; i < arr.length; i += 1) {
            const arg = arr[i];
            emitUnaryOp('sq', arg, Rat.square(arg.val), dst, isFull, bIdx);
          }
        }
      }
    }

    function stepOnce() {
      if (done) return true;
      if (subIdx < subList.length) {
        const pair = subList[subIdx];
        subIdx += 1;
        stepPair(pair[0], pair[1]);
        return false;
      }
      if (unaryPending) {
        unaryPending = false;
        stepUnary();
        return false;
      }
      mask += 1;
      if (mask >= totalMasks) {
        done = true;
        return true;
      }
      prepareMask(mask);
      return false;
    }

    function finish() {
      const addedAtStage = [];
      let totalAtStage = 0;
      for (let u = 0; u <= maxU; u += 1) {
        for (const st of dp[fullMask][u].values()) {
          if (!Rat.isTarget(st.val, targetInfo.big)) continue;
          totalAtStage += 1;
          const ck = conceptKey(st.ast);
          const prev = globalSeenCanon.get(ck);
          if (!prev) {
            const sol = finalizeSolution(st, ck, targetInfo);
            globalSeenCanon.set(ck, sol);
            globalByStage[sol.minStage].push(sol);
            addedAtStage.push(sol);
          } else {
            const cand = finalizeSolution(st, ck, targetInfo);
            if (compareCandidates(cand, prev) < 0) {
              // Replace with strictly shallower/simpler representation and re-bucket
              const oldArr = globalByStage[prev.minStage];
              const idx = oldArr.indexOf(prev);
              if (idx >= 0) oldArr.splice(idx, 1);
              globalSeenCanon.set(ck, cand);
              globalByStage[cand.minStage].push(cand);
              if (cand.minStage === cfg.stage) addedAtStage.push(cand);
            }
          }
        }
      }

      // Sort stage buckets deterministically
      for (const stKey of ['L1', 'L2', 'L3']) {
        globalByStage[stKey].sort(compareCandidates);
      }

      const stageElapsed = nowMs() - startTime;
      const samples = sampler ? sampler.flush() : [];
      const stageHit = globalByStage[cfg.stage].length > 0 ? globalByStage[cfg.stage][0] : null;
      return {
        evaluatedOps,
        uniqueSolutions: globalByStage[cfg.stage].length,
        totalUniqueAtStage: totalAtStage,
        elapsedMs: stageElapsed,
        solved: globalSeenCanon.size > 0,
        samples,
        hitSample: stageHit
          ? { stage: cfg.stage, expr: stageHit.expr, valueText: targetInfo.str, isFull: true, isHit: true }
          : null,
        runId,
        addedCount: addedAtStage.length
      };
    }

    return {
      cfg,
      stepOnce,
      isDone: () => done,
      finish
    };
  }

  function assembleFinalResult(digits, rules, runId, globalByStage, allStagesEnumerated, totalEvaluatedOps, totalStartMs) {
    const allSolutions = [];
    for (const st of ['L1', 'L2', 'L3']) {
      const bucket = globalByStage[st];
      for (let i = 0; i < bucket.length; i += 1) {
        allSolutions.push(bucket[i]);
      }
    }
    const solved = allSolutions.length > 0;
    const representative = solved ? allSolutions[0] : null;
    const shallowestStage = representative ? representative.minStage : null;
    return {
      runId,
      digits,
      rules,
      solved,
      shallowestStage,
      representative,
      solutionsByStage: {
        L1: globalByStage.L1.slice(),
        L2: globalByStage.L2.slice(),
        L3: globalByStage.L3.slice()
      },
      allSolutions,
      totalSolutions: allSolutions.length,
      allStagesEnumerated,
      totalEvaluatedOps,
      elapsedMs: nowMs() - totalStartMs,
      cancelled: false
    };
  }

  function emit(onEvent, payload) {
    if (typeof onEvent === 'function') {
      try {
        onEvent(payload);
      } catch (_) {
        // Ignore listener errors so solver remains pure
      }
    }
  }

  function solveSync(digitsInput, rulesInput, options) {
    const opts = options || {};
    const norm = normalizeInput(digitsInput);
    if (!norm.ok) throw new Error(`Invalid input digits: ${digitsInput}`);
    const digits = norm.digits;
    const rules = normalizeRules(rulesInput);
    const mode = opts.mode === 'all' ? 'all' : 'representative';
    const runId = opts.runId || createRunId();
    const onEvent = opts.onEvent;
    const sampleLimitPerStage = opts.sampleLimitPerStage || 14;
    const stages = getEnabledStages(rules);

    const totalStart = nowMs();
    const globalSeenCanon = new Map();
    const globalByStage = { L1: [], L2: [], L3: [] };
    let totalEvaluatedOps = 0;
    let stagesRun = 0;

    for (let sIdx = 0; sIdx < stages.length; sIdx += 1) {
      const cfg = stageConfigFor(stages[sIdx], rules);
      emit(onEvent, { type: 'stage_start', runId, stage: cfg.stage, label: cfg.label, isAdditional: mode === 'all' && sIdx > 0 });

      const runner = makeStageRunner(digits, cfg, runId, globalSeenCanon, globalByStage, sampleLimitPerStage, typeof onEvent === 'function');
      while (!runner.isDone()) runner.stepOnce();
      const info = runner.finish();
      stagesRun += 1;
      totalEvaluatedOps += info.evaluatedOps;

      for (let i = 0; i < info.samples.length; i += 1) {
        const sp = info.samples[i];
        emit(onEvent, {
          type: 'eval_sample',
          runId,
          stage: sp.stage,
          expr: sp.expr,
          valueText: sp.valueText,
          isFull: sp.isFull,
          isClose: !!sp.isClose,
          notable: sp.notable || null,
          isHit: false
        });
      }
      if (info.hitSample) {
        emit(onEvent, {
          type: 'eval_sample',
          runId,
          stage: info.hitSample.stage,
          expr: info.hitSample.expr,
          valueText: String(rules.target),
          isFull: true,
          isClose: false,
          notable: null,
          isHit: true
        });
      }
      emit(onEvent, {
        type: 'stage_complete',
        runId,
        stage: cfg.stage,
        label: cfg.label,
        evaluatedOps: info.evaluatedOps,
        uniqueSolutions: info.uniqueSolutions,
        totalUniqueAtStage: info.totalUniqueAtStage,
        elapsedMs: info.elapsedMs,
        solved: info.solved
      });

      if (mode === 'representative' && globalSeenCanon.size > 0) {
        break;
      }
    }

    const allStagesEnumerated = stagesRun === stages.length;
    const result = assembleFinalResult(digits, rules, runId, globalByStage, allStagesEnumerated, totalEvaluatedOps, totalStart);
    emit(onEvent, Object.assign({ type: 'search_complete' }, result));
    return result;
  }

  function yieldTick() {
    return new Promise((resolve) => {
      global.setTimeout(resolve, 0);
    });
  }

  async function solveAsync(digitsInput, rulesInput, options) {
    const opts = options || {};
    const norm = normalizeInput(digitsInput);
    if (!norm.ok) throw new Error(`Invalid input digits: ${digitsInput}`);
    const digits = norm.digits;
    const rules = normalizeRules(rulesInput);
    const mode = opts.mode === 'all' ? 'all' : 'representative';
    const runId = opts.runId || createRunId();
    const signal = opts.signal || null;
    const onEvent = opts.onEvent;
    const chunkBudgetMs = typeof opts.chunkBudgetMs === 'number' && opts.chunkBudgetMs > 0 ? opts.chunkBudgetMs : 10;
    const sampleLimitPerStage = opts.sampleLimitPerStage || 10;
    const stages = getEnabledStages(rules);

    const totalStart = nowMs();
    const globalSeenCanon = new Map();
    const globalByStage = { L1: [], L2: [], L3: [] };
    let totalEvaluatedOps = 0;
    let stagesRun = 0;

    function cancelledResult() {
      emit(onEvent, { type: 'cancelled', runId });
      return { cancelled: true, runId, elapsedMs: nowMs() - totalStart };
    }

    if (signal && signal.aborted) return cancelledResult();

    for (let sIdx = 0; sIdx < stages.length; sIdx += 1) {
      if (signal && signal.aborted) return cancelledResult();
      const cfg = stageConfigFor(stages[sIdx], rules);
      emit(onEvent, { type: 'stage_start', runId, stage: cfg.stage, label: cfg.label, isAdditional: mode === 'all' && sIdx > 0 });

      const runner = makeStageRunner(digits, cfg, runId, globalSeenCanon, globalByStage, sampleLimitPerStage, typeof onEvent === 'function');
      let sliceStart = nowMs();
      while (!runner.isDone()) {
        runner.stepOnce();
        if (nowMs() - sliceStart >= chunkBudgetMs) {
          await yieldTick();
          if (signal && signal.aborted) return cancelledResult();
          sliceStart = nowMs();
        }
      }

      const info = runner.finish();
      stagesRun += 1;
      totalEvaluatedOps += info.evaluatedOps;

      for (let i = 0; i < info.samples.length; i += 1) {
        const sp = info.samples[i];
        emit(onEvent, {
          type: 'eval_sample',
          runId,
          stage: sp.stage,
          expr: sp.expr,
          valueText: sp.valueText,
          isFull: sp.isFull,
          isClose: !!sp.isClose,
          notable: sp.notable || null,
          isHit: false
        });
      }
      if (info.hitSample) {
        emit(onEvent, {
          type: 'eval_sample',
          runId,
          stage: info.hitSample.stage,
          expr: info.hitSample.expr,
          valueText: String(rules.target),
          isFull: true,
          isClose: false,
          notable: null,
          isHit: true
        });
      }
      emit(onEvent, {
        type: 'stage_complete',
        runId,
        stage: cfg.stage,
        label: cfg.label,
        evaluatedOps: info.evaluatedOps,
        uniqueSolutions: info.uniqueSolutions,
        totalUniqueAtStage: info.totalUniqueAtStage,
        elapsedMs: info.elapsedMs,
        solved: info.solved
      });

      if (mode === 'representative' && globalSeenCanon.size > 0) {
        break;
      }
    }

    const allStagesEnumerated = stagesRun === stages.length;
    const result = assembleFinalResult(digits, rules, runId, globalByStage, allStagesEnumerated, totalEvaluatedOps, totalStart);
    emit(onEvent, Object.assign({ type: 'search_complete' }, result));
    return result;
  }

  function isGuaranteedEmptyPool(rules) {
    if (hasExtensions(rules)) return false;
    if (!rules.allowAdd && !rules.allowSub && !rules.allowMul && !rules.allowDiv) {
      return true;
    }
    if (!rules.allowAdd && !rules.allowSub && !rules.allowMul && rules.allowDiv && !rules.allowFractions && rules.target >= 10) {
      return true;
    }
    return false;
  }

  const _catalogCache = new Map();
  const _comboDifficultyCache = new Map();

  function catalogCacheKey(digitCount, rulesInput) {
    return `${digitCount}::${rulesKey(rulesInput)}`;
  }

  function buildPoolsFromItems(items) {
    const pools = { easy: [], normal: [], hard: [], solvable: [] };
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item || !item.solved) continue;
      pools.solvable.push(item.digits);
      if (item.difficulty === 'easy' || item.difficulty === 'normal' || item.difficulty === 'hard') {
        pools[item.difficulty].push(item.digits);
      }
    }
    return pools;
  }

  function getCatalogCache(digitCount, rulesInput) {
    const key = catalogCacheKey(digitCount, rulesInput);
    return _catalogCache.has(key) ? _catalogCache.get(key) : null;
  }

  function setCatalogCache(digitCount, rulesInput, items) {
    const key = catalogCacheKey(digitCount, rulesInput);
    if (_catalogCache.size >= 16 && !_catalogCache.has(key)) {
      _catalogCache.delete(_catalogCache.keys().next().value);
    }
    _catalogCache.set(key, items);
    if (_comboDifficultyCache.size >= 24 && !_comboDifficultyCache.has(key)) {
      _comboDifficultyCache.delete(_comboDifficultyCache.keys().next().value);
    }
    _comboDifficultyCache.set(key, buildPoolsFromItems(items));
  }

  function getComboPool(digitCount, rules) {
    const key = catalogCacheKey(digitCount, rules);
    if (_comboDifficultyCache.has(key)) return _comboDifficultyCache.get(key);
    const cachedItems = _catalogCache.get(key);
    if (cachedItems) {
      const pools = buildPoolsFromItems(cachedItems);
      _comboDifficultyCache.set(key, pools);
      return pools;
    }
    const combos = generateCombinations(digitCount);
    const items = new Array(combos.length);
    for (let i = 0; i < combos.length; i += 1) {
      items[i] = classifyCatalogItem(combos[i], rules);
    }
    const pools = buildPoolsFromItems(items);
    if (_catalogCache.size >= 16) _catalogCache.delete(_catalogCache.keys().next().value);
    _catalogCache.set(key, items);
    if (_comboDifficultyCache.size >= 24) _comboDifficultyCache.delete(_comboDifficultyCache.keys().next().value);
    _comboDifficultyCache.set(key, pools);
    return pools;
  }

  function shuffleDigits(digits, rng) {
    const chars = String(digits).split('');
    for (let i = chars.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1)) % (i + 1);
      const tmp = chars[i];
      chars[i] = chars[j];
      chars[j] = tmp;
    }
    if (chars.length >= 3 && chars[0] === '0') {
      const nz = [];
      for (let i = 1; i < chars.length; i += 1) {
        if (chars[i] !== '0') nz.push(i);
      }
      if (nz.length > 0) {
        const pick = nz[Math.floor(rng() * nz.length) % nz.length];
        const tmp = chars[0];
        chars[0] = chars[pick];
        chars[pick] = tmp;
      }
    }
    return chars.join('');
  }

  const _twoDigitDifficultyCache = new Map();
  function getTwoDigitPool(difficulty, rules) {
    const key = `${difficulty}|${rulesKey(rules)}`;
    if (_twoDigitDifficultyCache.has(key)) return _twoDigitDifficultyCache.get(key);
    const list = [];
    for (let v = 10; v <= 99; v += 1) {
      const d = String(v);
      if (difficulty === 'solvable') {
        if (isSolvableFast(d, rules)) list.push(d);
      } else if (isSolvableFast(d, rules) && matchesDifficulty(d, 2, difficulty, rules)) {
        list.push(d);
      }
    }
    _twoDigitDifficultyCache.set(key, list);
    return list;
  }

  function matchesDifficulty(digits, digitCount, difficulty, rules) {
    void digitCount;
    if (difficulty === 'any') return true;
    if (!isSolvableFast(digits, rules)) return false;
    const res = solveSync(digits, rules, { mode: 'representative' });
    if (!res.solved || !res.representative) return false;
    return evaluateDifficulty(res).tier === difficulty;
  }

  function generateCombinations(digitCount) {
    const dc = digitCount === 2 || digitCount === 3 || digitCount === 4 ? digitCount : 4;
    const out = [];
    function rec(start, left, cur) {
      if (left === 0) {
        out.push(cur);
        return;
      }
      for (let d = start; d <= 9; d += 1) {
        rec(d, left - 1, cur + d);
      }
    }
    rec(0, dc, '');
    return out;
  }

  function classifyCatalogItem(digitsInput, rulesInput) {
    const norm = normalizeInput(digitsInput);
    if (!norm.ok) throw new Error(`Invalid input digits: ${digitsInput}`);
    const digits = norm.digits;
    const rules = normalizeRules(rulesInput);
    if (!isSolvableFast(digits, rules)) {
      return {
        digits,
        solved: false,
        difficulty: 'unsolved',
        score: 999,
        expr: null,
        stage: null,
        conceptCount: 0
      };
    }
    const res = solveSync(digits, rules, { mode: 'representative' });
    const diff = evaluateDifficulty(res);
    return {
      digits,
      solved: res.solved,
      difficulty: diff.tier,
      score: diff.score,
      expr: res.representative ? res.representative.expr : null,
      stage: res.shallowestStage,
      conceptCount: diff.conceptCount
    };
  }

  function generateRandomProblem(options) {
    const opts = options || {};
    const rawCount = Number(opts.digitCount);
    const digitCount = rawCount === 2 || rawCount === 3 || rawCount === 4 ? rawCount : 4;
    const rules = normalizeRules(opts.rules);
    let difficulty = opts.difficulty;
    if (difficulty !== 'easy' && difficulty !== 'normal' && difficulty !== 'hard' && difficulty !== 'any') {
      difficulty = opts.includeUnsolvable === true ? 'any' : 'normal';
    }
    const previousDigits = typeof opts.previousDigits === 'string' ? opts.previousDigits : null;
    const prevComboKey = previousDigits ? comboKey(previousDigits) : null;
    const excludeSet = new Set();
    if (opts.excludeComboKeys) {
      for (const k of opts.excludeComboKeys) {
        if (typeof k === 'string' && k) excludeSet.add(comboKey(k));
      }
    }
    const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;

    const minVal = digitCount === 2 ? 10 : digitCount === 3 ? 100 : 1000;
    const maxVal = digitCount === 2 ? 99 : digitCount === 3 ? 999 : 9999;
    const span = maxVal - minVal + 1;

    function pickRandomDigits() {
      for (let i = 0; i < 40; i += 1) {
        const cand = String(minVal + (Math.floor(rng() * span) % span));
        const ck = comboKey(cand);
        if (ck !== prevComboKey && !excludeSet.has(ck)) return cand;
      }
      let picked = String(minVal + (Math.floor(rng() * span) % span));
      if (comboKey(picked) === prevComboKey) {
        const nextNum = Number(picked) + 1;
        picked = String(nextNum > maxVal ? minVal : nextNum);
      }
      return picked;
    }

    if (difficulty === 'any' || isGuaranteedEmptyPool(rules)) {
      return { digits: pickRandomDigits(), digitCount, difficulty, isL1Guaranteed: false };
    }

    if (digitCount === 2) {
      let pool = getTwoDigitPool(difficulty, rules);
      if (pool.length === 0 && difficulty === 'hard') pool = getTwoDigitPool('normal', rules);
      if (pool.length === 0) pool = getTwoDigitPool('easy', rules);
      if (pool.length === 0) pool = getTwoDigitPool('solvable', rules);
      const fresh = pool.filter((d) => {
        const ck = comboKey(d);
        return ck !== prevComboKey && !excludeSet.has(ck);
      });
      const fallback = prevComboKey ? pool.filter((d) => comboKey(d) !== prevComboKey) : pool;
      const list = fresh.length ? fresh : (fallback.length ? fallback : pool);
      if (list.length > 0) {
        const idx = Math.floor(rng() * list.length) % list.length;
        return { digits: list[idx], digitCount: 2, difficulty, isL1Guaranteed: !hasExtensions(rules) };
      }
      return { digits: pickRandomDigits(), digitCount: 2, difficulty, isL1Guaranteed: false };
    }

    // For permutation-invariant rules (concat !== 'adjacent'), sample exact combo pools
    // so rare tiers such as 4-digit 'hard' (21/715) are always found deterministically.
    if (rules.concat !== 'adjacent') {
      const pools = getComboPool(digitCount, rules);
      let pool = pools[difficulty];
      if (!pool || pool.length === 0) {
        if (difficulty === 'hard') pool = pools.normal;
        if (!pool || pool.length === 0) pool = pools.easy;
        if (!pool || pool.length === 0) pool = pools.solvable;
      }
      if (pool && pool.length > 0) {
        const fresh = pool.filter((d) => {
          const ck = comboKey(d);
          return ck !== prevComboKey && !excludeSet.has(ck);
        });
        const fallback = prevComboKey ? pool.filter((d) => comboKey(d) !== prevComboKey) : pool;
        const list = fresh.length ? fresh : (fallback.length ? fallback : pool);
        const pickedCombo = list[Math.floor(rng() * list.length) % list.length];
        let digitsOut = pickedCombo;
        if (rules.concat === 'free') {
          for (let tries = 0; tries < 16; tries += 1) {
            const cand = shuffleDigits(pickedCombo, rng);
            if (matchesDifficulty(cand, digitCount, difficulty, rules)) {
              digitsOut = cand;
              break;
            }
          }
        } else {
          digitsOut = shuffleDigits(pickedCombo, rng);
        }
        return { digits: digitsOut, digitCount, difficulty, isL1Guaranteed: !hasExtensions(rules) };
      }
      return { digits: pickRandomDigits(), digitCount, difficulty, isL1Guaranteed: false };
    }

    let softMatch = null;
    let softNormal = null;
    // adjacent concat: bounded rejection sampling preferring unseen combinations
    for (let attempt = 0; attempt < 240; attempt += 1) {
      const candidate = String(minVal + (Math.floor(rng() * span) % span));
      const ck = comboKey(candidate);
      if (ck === prevComboKey) continue;
      if (isSolvableFast(candidate, rules)) {
        const res = solveSync(candidate, rules, { mode: 'representative' });
        const tier = res.solved && res.representative ? evaluateDifficulty(res).tier : 'unsolved';
        if (tier === difficulty) {
          if (!excludeSet.has(ck)) {
            return { digits: candidate, digitCount, difficulty, isL1Guaranteed: !hasExtensions(rules) };
          }
          if (!softMatch) softMatch = candidate;
        } else if (difficulty === 'hard' && tier === 'normal' && !softNormal && !excludeSet.has(ck)) {
          softNormal = candidate;
        }
      }
    }
    if (softMatch) {
      return { digits: softMatch, digitCount, difficulty, isL1Guaranteed: !hasExtensions(rules) };
    }

    const startOffset = Math.floor(rng() * span) % span;
    const deadline = nowMs() + 120;
    for (let i = 0; i < span && nowMs() < deadline; i += 1) {
      const candidate = String(minVal + ((startOffset + i) % span));
      const ck = comboKey(candidate);
      if (ck === prevComboKey) continue;
      if (isSolvableFast(candidate, rules)) {
        const res = solveSync(candidate, rules, { mode: 'representative' });
        const tier = res.solved && res.representative ? evaluateDifficulty(res).tier : 'unsolved';
        if (tier === difficulty) {
          if (!excludeSet.has(ck)) {
            return { digits: candidate, digitCount, difficulty, isL1Guaranteed: !hasExtensions(rules) };
          }
          if (!softMatch) softMatch = candidate;
        } else if (difficulty === 'hard' && tier === 'normal' && !softNormal && !excludeSet.has(ck)) {
          softNormal = candidate;
        }
      }
    }
    if (softMatch) {
      return { digits: softMatch, digitCount, difficulty, isL1Guaranteed: !hasExtensions(rules) };
    }
    if (softNormal) {
      return { digits: softNormal, digitCount, difficulty, isL1Guaranteed: !hasExtensions(rules) };
    }

    // Fallback: any solvable problem under the current rules (bounded time)
    const fbOffset = Math.floor(rng() * span) % span;
    const fbDeadline = nowMs() + 60;
    let softSolvable = null;
    for (let i = 0; i < span && nowMs() < fbDeadline; i += 1) {
      const candidate = String(minVal + ((fbOffset + i) % span));
      const ck = comboKey(candidate);
      if (ck === prevComboKey) continue;
      if (isSolvableFast(candidate, rules)) {
        if (!excludeSet.has(ck)) {
          return { digits: candidate, digitCount, difficulty, isL1Guaranteed: !hasExtensions(rules) };
        }
        if (!softSolvable) softSolvable = candidate;
      }
    }
    if (softSolvable) {
      return { digits: softSolvable, digitCount, difficulty, isL1Guaranteed: !hasExtensions(rules) };
    }

    return { digits: pickRandomDigits(), digitCount, difficulty, isL1Guaranteed: false };
  }

  // Silence unused lint hint for helpers kept for clarity
  void computeLeafPenalty;

  const api = {
    VERSION: APP_VERSION,
    DEFAULT_TARGET,
    TARGET_PRESETS,
    MIN_TARGET,
    MAX_TARGET,
    DEFAULT_RULES,
    STAGE_META,
    RULE_TIER,
    Rat,
    normalizeTarget,
    normalizeInput,
    normalizeRules,
    rulesKey,
    hasExtensions,
    getEnabledStages,
    getStageLabel,
    getSubStageLabel,
    evalAst,
    comboKey,
    canonicalKey,
    conceptKey,
    evaluateDifficulty,
    formatExpression,
    formatBreakdown,
    buildHighlightPlan,
    buildHints,
    compareSolutions: compareCandidates,
    checkBasicL1Exists,
    isSolvableFast,
    checkSolvability,
    generateCombinations,
    classifyCatalogItem,
    getCatalogCache,
    setCatalogCache,
    solveSync,
    solveAsync,
    generateRandomProblem
  };

  global.Make10Solver = api;
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
