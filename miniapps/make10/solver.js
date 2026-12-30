/* Make 10 Exact Rational Solver v3.5.1
 * Classic JS IIFE — works in browser (window.Make10Solver) and Node (module.exports).
 */
(function (global) {
  'use strict';

  const APP_VERSION = '3.5.1';

  const DEFAULT_RULES = Object.freeze({
    concat: 'adjacent', // 'none' | 'adjacent' | 'free'
    allowSqrt: true,
    squareMode: 'consume2' // 'off' | 'consume2' | 'free'
  });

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
      return makeRat(a.n * b.d + b.n * a.d, a.d * b.d);
    },
    sub(a, b) {
      return makeRat(a.n * b.d - b.n * a.d, a.d * b.d);
    },
    mul(a, b) {
      return makeRat(a.n * b.n, a.d * b.d);
    },
    div(a, b) {
      if (b.n === 0n) return null;
      return makeRat(a.n * b.d, a.d * b.n);
    },
    square(a) {
      return makeRat(a.n * a.n, a.d * a.d);
    },
    sqrt(a) {
      if (a.n < 0n) return null;
      const sn = isqrtExact(a.n);
      if (sn === null) return null;
      const sd = isqrtExact(a.d);
      if (sd === null) return null;
      return { n: sn, d: sd };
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
      concat,
      allowSqrt: typeof src.allowSqrt === 'boolean' ? src.allowSqrt : DEFAULT_RULES.allowSqrt,
      squareMode,
      allowSquare: squareMode !== 'off'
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
    if (stage === 'L1') return '+−×÷';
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

  function evalAst(node) {
    if (!node || typeof node !== 'object') return null;
    switch (node.type) {
      case 'num': {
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

  function formatBreakdown(node) {
    if (!node || node.type === 'num') return null;
    const ops = countOperations(node);
    if (ops <= 1) return null;

    if (node.type === 'bin') {
      const [leftNode, rightNode] = orderBinaryChildren(node);
      const lStr = formatStepChild(leftNode, node.op, false);
      const rStr = formatStepChild(rightNode, node.op, true);
      const opSym = node.op === '+' ? '+'
        : node.op === '-' ? MINUS_SIGN
        : node.op === '*' ? MULT_SIGN
        : DIV_SIGN;
      const mid = `${lStr} ${opSym} ${rStr}`;
      return `= ${mid} = 10`;
    }
    if (node.type === 'sq') {
      const aStr = formatStepChild(node.arg, 'sq', false);
      return `= ${aStr}\u00b2 = 10`;
    }
    if (node.type === 'sqrt') {
      const aStr = formatStepChild(node.arg, 'sqrt', false);
      return `= \u221a${aStr} = 10`;
    }
    return null;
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

  function compareCandidates(a, b) {
    if (a.ruleTier !== b.ruleTier) return a.ruleTier - b.ruleTier;
    if (a.unaryCount !== b.unaryCount) return a.unaryCount - b.unaryCount;
    if (a.usesFreeConcat !== b.usesFreeConcat) return a.usesFreeConcat - b.usesFreeConcat;
    if (a.concatCount !== b.concatCount) return a.concatCount - b.concatCount;
    // Intuitive ranking: integer & non-negative intermediate steps strictly ahead of fractions/negatives
    const aHasFrac = a.fractionCount > 0 ? 1 : 0;
    const bHasFrac = b.fractionCount > 0 ? 1 : 0;
    if (aHasFrac !== bHasFrac) return aHasFrac - bHasFrac;
    if (a.fractionCount !== b.fractionCount) return a.fractionCount - b.fractionCount;
    const aHasNeg = a.negativeCount > 0 ? 1 : 0;
    const bHasNeg = b.negativeCount > 0 ? 1 : 0;
    if (aHasNeg !== bHasNeg) return aHasNeg - bHasNeg;
    if (a.negativeCount !== b.negativeCount) return a.negativeCount - b.negativeCount;
    if (a.trivialUnaryCount !== b.trivialUnaryCount) return a.trivialUnaryCount - b.trivialUnaryCount;
    if (a.divCount !== b.divCount) return a.divCount - b.divCount;
    if (a.parens !== b.parens) return a.parens - b.parens;
    if (a.complexity !== b.complexity) return a.complexity - b.complexity;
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
    const aHasFrac = a.fractionCount > 0 ? 1 : 0;
    const bHasFrac = b.fractionCount > 0 ? 1 : 0;
    if (aHasFrac !== bHasFrac) return aHasFrac - bHasFrac;
    if (a.fractionCount !== b.fractionCount) return a.fractionCount - b.fractionCount;
    const aHasNeg = a.negativeCount > 0 ? 1 : 0;
    const bHasNeg = b.negativeCount > 0 ? 1 : 0;
    if (aHasNeg !== bHasNeg) return aHasNeg - bHasNeg;
    if (a.negativeCount !== b.negativeCount) return a.negativeCount - b.negativeCount;
    if (a.trivialUnaryCount !== b.trivialUnaryCount) return a.trivialUnaryCount - b.trivialUnaryCount;
    if (a.divCount !== b.divCount) return a.divCount - b.divCount;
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

  function checkStageExists(digits, stageConcat, allowSqrt, squareMode) {
    const n = digits.length;
    const totalMasks = 1 << n;
    const fullMask = totalMasks - 1;
    const sqMode = squareMode === 'consume2' || squareMode === 'free' ? squareMode : (squareMode === true ? 'free' : 'off');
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
                  let r = Rat.add(a, b);
                  let k = Rat.key(r);
                  if (!out.has(k)) out.set(k, r);

                  r = Rat.sub(a, b);
                  k = Rat.key(r);
                  if (!out.has(k)) out.set(k, r);

                  r = Rat.sub(b, a);
                  k = Rat.key(r);
                  if (!out.has(k)) out.set(k, r);

                  r = Rat.mul(a, b);
                  k = Rat.key(r);
                  if (!out.has(k)) out.set(k, r);

                  if (b.n !== 0n) {
                    r = Rat.div(a, b);
                    k = Rat.key(r);
                    if (!out.has(k)) out.set(k, r);
                  }
                  if (a.n !== 0n) {
                    r = Rat.div(b, a);
                    k = Rat.key(r);
                    if (!out.has(k)) out.set(k, r);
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
              if (sr !== null) {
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
      if (dp[fullMask][u].has('10')) return true;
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

    // L1: basic arithmetic
    if (checkStageExists(digits, 'none', false, 'off')) {
      return {
        solvable: true,
        shallowestStage: 'L1',
        signal: 'green',
        elapsedMs: nowMs() - start
      };
    }

    // L2: concat
    if (rules.concat !== 'none') {
      if (checkStageExists(digits, rules.concat, false, 'off')) {
        return {
          solvable: true,
          shallowestStage: 'L2',
          signal: 'yellow',
          elapsedMs: nowMs() - start
        };
      }
    }

    // L3: unary (sqrt / square) + allowed concat
    if (rules.allowSqrt || rules.squareMode !== 'off') {
      if (checkStageExists(digits, rules.concat, rules.allowSqrt, rules.squareMode)) {
        return {
          solvable: true,
          shallowestStage: 'L3',
          signal: 'yellow',
          elapsedMs: nowMs() - start
        };
      }
    }

    return {
      solvable: false,
      shallowestStage: null,
      signal: 'red',
      elapsedMs: nowMs() - start
    };
  }

  // Construct state entry from AST
  function makeLeafState(leaf) {
    const ast = { type: 'num', text: leaf.text };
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
      trivialUnaryCount: 0,
      complexity: 0
    };
    meta.ruleTier = classifyRuleTier(meta);
    return meta;
  }

  function makeBinState(op, left, right, val) {
    const ast = { type: 'bin', op, left: left.ast, right: right.ast };
    const canon = canonicalKey(ast);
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
      trivialUnaryCount: left.trivialUnaryCount + right.trivialUnaryCount,
      complexity
    };
    meta.ruleTier = classifyRuleTier(meta);
    return meta;
  }

  function makeUnaryState(kind, arg, val, consumedBitIdx) {
    const consumesTwo = typeof consumedBitIdx === 'number';
    const ast = consumesTwo
      ? { type: kind, arg: arg.ast, consumesTwo: true }
      : { type: kind, arg: arg.ast };
    const canon = canonicalKey(ast);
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
      trivialUnaryCount: arg.trivialUnaryCount + (isTrivialUnaryArg(arg.val) ? 1 : 0),
      complexity
    };
    meta.ruleTier = classifyRuleTier(meta);
    return meta;
  }

  function finalizeSolution(st) {
    const fmt = formatExpressionRaw(st.ast, null, false);
    const minStage = classifyMinStage(st);
    return {
      expr: fmt.text,
      ast: st.ast,
      canonicalKey: st.canon,
      minStage,
      ruleTier: st.ruleTier,
      unaryCount: st.unaryCount,
      usesAdjConcat: st.usesAdjConcat === 1,
      usesFreeConcat: st.usesFreeConcat === 1,
      concatCount: st.concatCount,
      usesSqrt: st.usesSqrt === 1,
      usesSquare: st.usesSquare === 1,
      fractionCount: st.fractionCount,
      negativeCount: st.negativeCount,
      divCount: st.divCount,
      trivialUnaryCount: st.trivialUnaryCount,
      isTrivialConcat: st.ast.type === 'num' && st.ast.text === '10',
      complexity: st.complexity,
      parens: fmt.parens,
      inversions: st.inversions
    };
  }

  // Sampling helper: collects genuine partial & full-miss expressions without faking
  function createStageSampler(stage, maxPartial, maxFullMiss) {
    const partials = [];
    const fullMisses = [];
    const seenPartialExpr = new Set();
    const seenMissExpr = new Set();
    let partialSeen = 0;
    let missSeen = 0;

    return {
      record(ast, val, isFull) {
        if (isFull) {
          if (Rat.isTen(val)) return;
          missSeen += 1;
          if (fullMisses.length >= maxFullMiss) {
            // Deterministic stride replacement to cover later masks/ops naturally
            if (missSeen % 17 !== 0) return;
          }
          const expr = formatExpression(ast);
          if (seenMissExpr.has(expr)) return;
          seenMissExpr.add(expr);
          const item = { stage, expr, valueText: Rat.toString(val), isFull: true, isHit: false };
          if (fullMisses.length < maxFullMiss) fullMisses.push(item);
          else fullMisses[missSeen % maxFullMiss] = item;
        } else {
          if (ast.type === 'num') return;
          partialSeen += 1;
          if (partials.length >= maxPartial) {
            if (partialSeen % 13 !== 0) return;
          }
          const expr = formatExpression(ast);
          if (seenPartialExpr.has(expr)) return;
          seenPartialExpr.add(expr);
          const item = { stage, expr, valueText: Rat.toString(val), isFull: false, isHit: false };
          if (partials.length < maxPartial) partials.push(item);
          else partials[partialSeen % maxPartial] = item;
        }
      },
      flush() {
        return partials.concat(fullMisses);
      }
    };
  }

  function createRunId() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function stageConfigFor(stage, rules) {
    if (stage === 'L1') {
      return { stage: 'L1', concat: 'none', allowSqrt: false, squareMode: 'off', label: getStageLabel('L1', rules) };
    }
    if (stage === 'L2') {
      return { stage: 'L2', concat: rules.concat, allowSqrt: false, squareMode: 'off', label: getStageLabel('L2', rules) };
    }
    return {
      stage: 'L3',
      concat: rules.concat,
      allowSqrt: rules.allowSqrt,
      squareMode: rules.squareMode,
      label: getStageLabel('L3', rules)
    };
  }

  function makeStageRunner(digits, cfg, runId, globalSeenCanon, globalByStage, sampleLimitPerStage) {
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
      const st = makeLeafState(leaves[i]);
      const bucket = dp[leaves[i].mask][0];
      const prev = bucket.get(st.canon);
      if (!prev || compareSubStates(st, prev) < 0) bucket.set(st.canon, st);
    }

    const maxPartial = Math.max(4, Math.floor((sampleLimitPerStage || 14) * 0.6));
    const maxMiss = Math.max(3, Math.floor((sampleLimitPerStage || 14) * 0.4));
    const sampler = createStageSampler(cfg.stage, maxPartial, maxMiss);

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

    function stepPair(leftMask, rightMask) {
      const isFull = (leftMask | rightMask) === fullMask;
      for (let u1 = 0; u1 <= maxU; u1 += 1) {
        const b1 = dp[leftMask][u1];
        if (b1.size === 0) continue;
        const arr1 = Array.from(b1.values());
        for (let u2 = 0; u2 <= maxU - u1; u2 += 1) {
          const b2 = dp[rightMask][u2];
          if (b2.size === 0) continue;
          const arr2 = Array.from(b2.values());
          const out = dp[mask][u1 + u2];
          for (let i = 0; i < arr1.length; i += 1) {
            const left = arr1[i];
            for (let j = 0; j < arr2.length; j += 1) {
              const right = arr2[j];

              // +
              let val = Rat.add(left.val, right.val);
              let st = makeBinState('+', left, right, val);
              evaluatedOps += 1;
              insertCandidate(out, st);
              sampler.record(st.ast, val, isFull);

              // - (left - right)
              val = Rat.sub(left.val, right.val);
              st = makeBinState('-', left, right, val);
              evaluatedOps += 1;
              insertCandidate(out, st);
              sampler.record(st.ast, val, isFull);

              // - (right - left)
              val = Rat.sub(right.val, left.val);
              st = makeBinState('-', right, left, val);
              evaluatedOps += 1;
              insertCandidate(out, st);
              sampler.record(st.ast, val, isFull);

              // *
              val = Rat.mul(left.val, right.val);
              st = makeBinState('*', left, right, val);
              evaluatedOps += 1;
              insertCandidate(out, st);
              sampler.record(st.ast, val, isFull);

              // / (left / right)
              if (right.val.n !== 0n) {
                val = Rat.div(left.val, right.val);
                st = makeBinState('/', left, right, val);
                evaluatedOps += 1;
                insertCandidate(out, st);
                sampler.record(st.ast, val, isFull);
              }

              // / (right / left)
              if (left.val.n !== 0n) {
                val = Rat.div(right.val, left.val);
                st = makeBinState('/', right, left, val);
                evaluatedOps += 1;
                insertCandidate(out, st);
                sampler.record(st.ast, val, isFull);
              }
            }
          }
        }
      }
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
            const val = Rat.square(arg.val);
            const st = makeUnaryState('sq', arg, val);
            evaluatedOps += 1;
            insertCandidate(dst, st);
            sampler.record(st.ast, val, isFull);
          }
          if (cfg.allowSqrt) {
            const val = Rat.sqrt(arg.val);
            if (val !== null) {
              const st = makeUnaryState('sqrt', arg, val);
              evaluatedOps += 1;
              insertCandidate(dst, st);
              sampler.record(st.ast, val, isFull);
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
            const val = Rat.square(arg.val);
            const st = makeUnaryState('sq', arg, val, bIdx);
            evaluatedOps += 1;
            insertCandidate(dst, st);
            sampler.record(st.ast, val, isFull);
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
          if (!Rat.isTen(st.val)) continue;
          totalAtStage += 1;
          const prev = globalSeenCanon.get(st.canon);
          if (!prev) {
            const sol = finalizeSolution(st);
            globalSeenCanon.set(st.canon, sol);
            globalByStage[sol.minStage].push(sol);
            addedAtStage.push(sol);
          } else {
            const cand = finalizeSolution(st);
            if (compareCandidates(cand, prev) < 0) {
              // Replace with strictly shallower/simpler representation and re-bucket
              const oldArr = globalByStage[prev.minStage];
              const idx = oldArr.indexOf(prev);
              if (idx >= 0) oldArr.splice(idx, 1);
              globalSeenCanon.set(st.canon, cand);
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
      const samples = sampler.flush();
      const stageHit = globalByStage[cfg.stage].length > 0 ? globalByStage[cfg.stage][0] : null;
      return {
        evaluatedOps,
        uniqueSolutions: globalByStage[cfg.stage].length,
        totalUniqueAtStage: totalAtStage,
        elapsedMs: stageElapsed,
        solved: globalSeenCanon.size > 0,
        samples,
        hitSample: stageHit
          ? { stage: cfg.stage, expr: stageHit.expr, valueText: '10', isFull: true, isHit: true }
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

      const runner = makeStageRunner(digits, cfg, runId, globalSeenCanon, globalByStage, sampleLimitPerStage);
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
          isHit: false
        });
      }
      if (info.hitSample) {
        emit(onEvent, {
          type: 'eval_sample',
          runId,
          stage: info.hitSample.stage,
          expr: info.hitSample.expr,
          valueText: '10',
          isFull: true,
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
    const sampleLimitPerStage = opts.sampleLimitPerStage || 14;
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

      const runner = makeStageRunner(digits, cfg, runId, globalSeenCanon, globalByStage, sampleLimitPerStage);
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
          isHit: false
        });
      }
      if (info.hitSample) {
        emit(onEvent, {
          type: 'eval_sample',
          runId,
          stage: info.hitSample.stage,
          expr: info.hitSample.expr,
          valueText: '10',
          isFull: true,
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

  const _twoDigitDifficultyCache = new Map();
  function getTwoDigitPool(difficulty, rules) {
    const key = `${difficulty}|${rules.concat}|${rules.allowSqrt ? 1 : 0}|${rules.squareMode}`;
    if (_twoDigitDifficultyCache.has(key)) return _twoDigitDifficultyCache.get(key);
    const list = [];
    for (let v = 10; v <= 99; v += 1) {
      const d = String(v);
      if (matchesDifficulty(d, 2, difficulty, rules)) list.push(d);
    }
    _twoDigitDifficultyCache.set(key, list);
    return list;
  }

  function hasEasyL1Solution(digits, minCount) {
    const res = solveSync(digits, { concat: 'none', allowSqrt: false, squareMode: 'off' }, { mode: 'representative' });
    if (!res.solved) return false;
    const l1 = res.solutionsByStage.L1;
    if (l1.length < minCount) return false;
    return l1.some((s) => s.fractionCount === 0 && s.negativeCount === 0 && s.divCount === 0);
  }

  function isHardProblem(digits, digitCount, rules) {
    const l1 = solveSync(digits, { concat: 'none', allowSqrt: false, squareMode: 'off' }, { mode: 'representative' });
    if (!l1.solved) {
      // Extension-only (L2/L3) solvable under current rules
      return checkSolvability(digits, rules).solvable;
    }
    if (digitCount === 2) {
      // Prefer extension-only when extensions are enabled
      return false;
    }
    const best = l1.representative;
    const fewThreshold = digitCount === 4 ? 2 : 1;
    if (l1.solutionsByStage.L1.length <= fewThreshold) return true;
    return best.fractionCount > 0 || best.negativeCount > 0 || best.divCount > 0;
  }

  function matchesDifficulty(digits, digitCount, difficulty, rules) {
    if (difficulty === 'any') return true;
    if (difficulty === 'normal') return checkStageExists(digits, 'none', false, 'off');
    if (difficulty === 'easy') return hasEasyL1Solution(digits, digitCount === 4 ? 4 : 1);
    if (difficulty === 'hard') return isHardProblem(digits, digitCount, rules);
    return checkStageExists(digits, 'none', false, 'off');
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
    const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;

    const minVal = digitCount === 2 ? 10 : digitCount === 3 ? 100 : 1000;
    const maxVal = digitCount === 2 ? 99 : digitCount === 3 ? 999 : 9999;
    const span = maxVal - minVal + 1;

    if (difficulty === 'any') {
      let picked = String(minVal + (Math.floor(rng() * span) % span));
      if (picked === previousDigits) {
        const nextNum = Number(picked) + 1;
        picked = String(nextNum > maxVal ? minVal : nextNum);
      }
      return { digits: picked, digitCount, difficulty, isL1Guaranteed: false };
    }

    if (digitCount === 2) {
      let pool = getTwoDigitPool(difficulty, rules);
      if (pool.length === 0 && difficulty === 'hard') {
        pool = getTwoDigitPool('normal', rules);
      }
      const filtered = previousDigits ? pool.filter((d) => d !== previousDigits) : pool;
      const list = filtered.length ? filtered : pool;
      if (list.length > 0) {
        const idx = Math.floor(rng() * list.length) % list.length;
        return { digits: list[idx], digitCount: 2, difficulty, isL1Guaranteed: difficulty === 'easy' || difficulty === 'normal' };
      }
      return { digits: '46', digitCount: 2, difficulty, isL1Guaranteed: true };
    }

    // 3 or 4 digits: bounded rejection sampling + deterministic linear fallback
    for (let attempt = 0; attempt < 128; attempt += 1) {
      const candidate = String(minVal + (Math.floor(rng() * span) % span));
      if (candidate === previousDigits) continue;
      if (matchesDifficulty(candidate, digitCount, difficulty, rules)) {
        return { digits: candidate, digitCount, difficulty, isL1Guaranteed: difficulty === 'easy' || difficulty === 'normal' };
      }
    }

    const startOffset = Math.floor(rng() * span) % span;
    for (let i = 0; i < span; i += 1) {
      const candidate = String(minVal + ((startOffset + i) % span));
      if (candidate === previousDigits) continue;
      if (matchesDifficulty(candidate, digitCount, difficulty, rules)) {
        return { digits: candidate, digitCount, difficulty, isL1Guaranteed: difficulty === 'easy' || difficulty === 'normal' };
      }
    }

    return { digits: digitCount === 3 ? '127' : '9886', digitCount, difficulty, isL1Guaranteed: true };
  }

  // Silence unused lint hint for helpers kept for clarity
  void computeLeafPenalty;

  const api = {
    VERSION: APP_VERSION,
    DEFAULT_RULES,
    STAGE_META,
    RULE_TIER,
    Rat,
    normalizeInput,
    normalizeRules,
    getEnabledStages,
    getStageLabel,
    evalAst,
    canonicalKey,
    formatExpression,
    formatBreakdown,
    compareSolutions: compareCandidates,
    checkSolvability,
    solveSync,
    solveAsync,
    generateRandomProblem
  };

  global.Make10Solver = api;
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
