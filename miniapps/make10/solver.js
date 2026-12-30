/* Make 10 Exact Rational Solver v3.5.5
 * Classic JS IIFE — works in browser (window.Make10Solver) and Node (module.exports).
 */
(function (global) {
  'use strict';

  const APP_VERSION = '3.5.5';

  const DEFAULT_RULES = Object.freeze({
    concat: 'none', // 'none' | 'adjacent' | 'free'
    allowSqrt: false,
    squareMode: 'off', // 'off' | 'consume2' | 'free'
    allowFractions: true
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
      allowSquare: squareMode !== 'off',
      allowFractions: typeof src.allowFractions === 'boolean' ? src.allowFractions : DEFAULT_RULES.allowFractions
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

  function formatGoalFrame(ast) {
    if (!ast || ast.type === 'num') return null;
    if (ast.type === 'sqrt') return '\u221a\u25a1 = 10';
    if (ast.type === 'sq') return '(\u25a1)\u00b2 = 10';
    const [leftNode, rightNode] = orderBinaryChildren(ast);
    const lStr = (leftNode.type === 'num' && leftNode.text.length === 1) ? leftNode.text : '\u25a1';
    const rStr = (rightNode.type === 'num' && rightNode.text.length === 1) ? rightNode.text : '\u25a1';
    const opSym = ast.op === '+' ? '+'
      : ast.op === '-' ? MINUS_SIGN
      : ast.op === '*' ? MULT_SIGN
      : DIV_SIGN;
    return `${lStr} ${opSym} ${rStr} = 10`;
  }

  function buildHints(rep, rulesInput) {
    void rulesInput;
    if (!rep || !rep.ast) return [];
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

    const frameText = formatGoalFrame(ast);
    if (frameText && frameText.includes('\u25a1') && frameText !== `${rep.expr} = 10`) {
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

  function checkStageExists(digits, stageConcat, allowSqrt, squareMode, allowFractions) {
    const n = digits.length;
    const totalMasks = 1 << n;
    const fullMask = totalMasks - 1;
    const sqMode = squareMode === 'consume2' || squareMode === 'free' ? squareMode : (squareMode === true ? 'free' : 'off');
    const allowFrac = allowFractions !== false;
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
                    if (allowFrac || r.d === 1n) {
                      k = Rat.key(r);
                      if (!out.has(k)) out.set(k, r);
                    }
                  }
                  if (a.n !== 0n) {
                    r = Rat.div(b, a);
                    if (allowFrac || r.d === 1n) {
                      k = Rat.key(r);
                      if (!out.has(k)) out.set(k, r);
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
      if (dp[fullMask][u].has('10')) return true;
    }
    return false;
  }

  // Fast check for non-negative integer (+, -, *) L1 solvability (no division, no negative intermediates)
  function checkBasicL1Exists(digits) {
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
                out.add(a + b);
                if (a >= b) out.add(a - b);
                else out.add(b - a);
                out.add(a * b);
              }
            }
          }
        }
        sub = (sub - 1) & mask;
      }
    }
    return dp[fullMask].has(10);
  }

  function checkSolvability(digitsInput, rulesInput) {
    const start = nowMs();
    const norm = normalizeInput(digitsInput);
    if (!norm.ok) {
      throw new Error(`Invalid input digits: ${digitsInput}`);
    }
    const digits = norm.digits;
    const rules = normalizeRules(rulesInput);
    const extEnabled = hasExtensions(rules);

    if (!extEnabled) {
      // Pure arithmetic mode: green = (+−× integer >= 0), yellow = (÷ / negative / fraction), red = unsolved
      if (checkBasicL1Exists(digits)) {
        return {
          solvable: true,
          shallowestStage: 'L1',
          subTier: 'basic',
          signalMode: 'arithmetic',
          signal: 'green',
          elapsedMs: nowMs() - start
        };
      }
      if (checkStageExists(digits, 'none', false, 'off', rules.allowFractions)) {
        return {
          solvable: true,
          shallowestStage: 'L1',
          subTier: 'advanced',
          signalMode: 'arithmetic',
          signal: 'yellow',
          elapsedMs: nowMs() - start
        };
      }
      return {
        solvable: false,
        shallowestStage: null,
        subTier: null,
        signalMode: 'arithmetic',
        signal: 'red',
        elapsedMs: nowMs() - start
      };
    }

    // L1: basic arithmetic
    if (checkStageExists(digits, 'none', false, 'off', rules.allowFractions)) {
      return {
        solvable: true,
        shallowestStage: 'L1',
        subTier: null,
        signalMode: 'extension',
        signal: 'green',
        elapsedMs: nowMs() - start
      };
    }

    // L2: concat
    if (rules.concat !== 'none') {
      if (checkStageExists(digits, rules.concat, false, 'off', rules.allowFractions)) {
        return {
          solvable: true,
          shallowestStage: 'L2',
          subTier: null,
          signalMode: 'extension',
          signal: 'yellow',
          elapsedMs: nowMs() - start
        };
      }
    }

    // L3: unary (sqrt / square) + allowed concat
    if (rules.allowSqrt || rules.squareMode !== 'off') {
      if (checkStageExists(digits, rules.concat, rules.allowSqrt, rules.squareMode, rules.allowFractions)) {
        return {
          solvable: true,
          shallowestStage: 'L3',
          subTier: null,
          signalMode: 'extension',
          signal: 'yellow',
          elapsedMs: nowMs() - start
        };
      }
    }

    return {
      solvable: false,
      shallowestStage: null,
      subTier: null,
      signalMode: 'extension',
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
      mulCount: 0,
      trivialUnaryCount: 0,
      complexity: 0
    };
    meta.arithTier = 0;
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
      mulCount: arg.mulCount,
      trivialUnaryCount: arg.trivialUnaryCount + (isTrivialUnaryArg(arg.val) ? 1 : 0),
      complexity
    };
    meta.arithTier = computeArithTier(meta);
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
      isTrivialConcat: st.ast.type === 'num' && st.ast.text === '10',
      complexity: st.complexity,
      parens: fmt.parens,
      inversions: st.inversions
    };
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

  // Sampling helper: selects genuine diverse partials & near-10 full misses without faking
  function createStageSampler(stage, maxPartial, maxFullMiss) {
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
          if (Rat.isTen(val)) return;
          missSeen += 1;
          const diff = val.n - 10n * val.d;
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
    if (stage === 'L1') {
      return { stage: 'L1', concat: 'none', allowSqrt: false, squareMode: 'off', allowFractions: rules.allowFractions, label: getStageLabel('L1', rules) };
    }
    if (stage === 'L2') {
      return { stage: 'L2', concat: rules.concat, allowSqrt: false, squareMode: 'off', allowFractions: rules.allowFractions, label: getStageLabel('L2', rules) };
    }
    return {
      stage: 'L3',
      concat: rules.concat,
      allowSqrt: rules.allowSqrt,
      squareMode: rules.squareMode,
      allowFractions: rules.allowFractions,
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
                if (cfg.allowFractions || val.d === 1n) {
                  st = makeBinState('/', left, right, val);
                  evaluatedOps += 1;
                  insertCandidate(out, st);
                  sampler.record(st.ast, val, isFull);
                }
              }

              // / (right / left)
              if (left.val.n !== 0n) {
                val = Rat.div(right.val, left.val);
                if (cfg.allowFractions || val.d === 1n) {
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
            if (val !== null && (cfg.allowFractions || val.d === 1n)) {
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
          valueText: '10',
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
          valueText: '10',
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

  const _twoDigitDifficultyCache = new Map();
  function getTwoDigitPool(difficulty, rules) {
    const key = `${difficulty}|${rules.concat}|${rules.allowSqrt ? 1 : 0}|${rules.squareMode}|${rules.allowFractions ? 1 : 0}`;
    if (_twoDigitDifficultyCache.has(key)) return _twoDigitDifficultyCache.get(key);
    const list = [];
    for (let v = 10; v <= 99; v += 1) {
      const d = String(v);
      if (matchesDifficulty(d, 2, difficulty, rules)) list.push(d);
    }
    _twoDigitDifficultyCache.set(key, list);
    return list;
  }

  function matchesDifficulty(digits, digitCount, difficulty, rules) {
    if (difficulty === 'any') return true;
    const res = solveSync(digits, rules, { mode: 'representative' });
    if (!res.solved || !res.representative) return false;
    const rep = res.representative;
    const shallowCount = res.solutionsByStage[rep.minStage].length;
    const extEnabled = hasExtensions(rules);

    if (!extEnabled) {
      if (difficulty === 'easy') return rep.arithTier === 0;
      if (difficulty === 'normal') return rep.arithTier === 1 && (digitCount !== 4 || shallowCount >= 3);
      if (difficulty === 'hard') return rep.arithTier >= 2 || (digitCount === 4 && shallowCount <= 2 && rep.arithTier >= 1);
      return true;
    }

    if (difficulty === 'easy') {
      return rep.minStage === 'L1' && rep.arithTier === 0;
    }
    if (difficulty === 'normal') {
      if (rep.minStage === 'L1' && rep.arithTier === 0) return false;
      if (rep.arithTier >= 2) return false;
      if (rep.minStage === 'L1' && digitCount === 4) return shallowCount >= 3;
      return true;
    }
    if (difficulty === 'hard') {
      return rep.arithTier >= 2 || (shallowCount <= 2 && !(rep.minStage === 'L1' && rep.arithTier === 0));
    }
    return true;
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
      if (pool.length === 0) {
        pool = getTwoDigitPool('easy', rules);
      }
      const filtered = previousDigits ? pool.filter((d) => d !== previousDigits) : pool;
      const list = filtered.length ? filtered : pool;
      if (list.length > 0) {
        const idx = Math.floor(rng() * list.length) % list.length;
        return { digits: list[idx], digitCount: 2, difficulty, isL1Guaranteed: !hasExtensions(rules) };
      }
      return { digits: '46', digitCount: 2, difficulty, isL1Guaranteed: true };
    }

    // 3 or 4 digits: bounded rejection sampling + deterministic linear fallback
    for (let attempt = 0; attempt < 160; attempt += 1) {
      const candidate = String(minVal + (Math.floor(rng() * span) % span));
      if (candidate === previousDigits) continue;
      if (matchesDifficulty(candidate, digitCount, difficulty, rules)) {
        return { digits: candidate, digitCount, difficulty, isL1Guaranteed: !hasExtensions(rules) };
      }
    }

    const startOffset = Math.floor(rng() * span) % span;
    for (let i = 0; i < span; i += 1) {
      const candidate = String(minVal + ((startOffset + i) % span));
      if (candidate === previousDigits) continue;
      if (matchesDifficulty(candidate, digitCount, difficulty, rules)) {
        return { digits: candidate, digitCount, difficulty, isL1Guaranteed: !hasExtensions(rules) };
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
    hasExtensions,
    getEnabledStages,
    getStageLabel,
    getSubStageLabel,
    evalAst,
    canonicalKey,
    formatExpression,
    formatBreakdown,
    buildHighlightPlan,
    buildHints,
    compareSolutions: compareCandidates,
    checkBasicL1Exists,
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
