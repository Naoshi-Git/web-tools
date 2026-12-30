/* Make 10 Mini App UI Controller v3.5.3 */
(function (global) {
  'use strict';

  const APP_VERSION = '3.5.3';
  const SETTINGS_KEY = 'make10:settings:v2';
  const LEGACY_SETTINGS_KEY = 'make10:settings:v1';
  const TEMP_EXT_RULES = { concat: 'adjacent', allowSqrt: true, squareMode: 'consume2' };
  const PAGE_SIZE = 50;
  const PLAYBACK_STEP_MS = 38;
  const MAX_PLAYBACK_LINES = 14;

  const Solver = global.Make10Solver;
  if (!Solver) {
    console.error('[Make 10] Make10Solver is not loaded.');
    return;
  }

  const DEFAULT_SETTINGS = {
    concat: 'none',
    squareMode: 'off', // 'off' | 'consume2' | 'free'
    allowSqrt: false,
    showSignal: false,
    showHint: true,
    instantReveal: false,
    randomDigits: 4,
    randomDifficulty: 'normal' // 'easy' | 'normal' | 'hard' | 'any'
  };

  function loadSettings() {
    try {
      const raw = global.localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        let squareMode = DEFAULT_SETTINGS.squareMode;
        if (parsed.squareMode === 'off' || parsed.squareMode === 'consume2' || parsed.squareMode === 'free') {
          squareMode = parsed.squareMode;
        }
        const randomDifficulty = ['easy', 'normal', 'hard', 'any'].includes(parsed.randomDifficulty)
          ? parsed.randomDifficulty
          : 'normal';
        return {
          concat: ['none', 'adjacent', 'free'].includes(parsed.concat) ? parsed.concat : 'none',
          squareMode,
          allowSqrt: parsed.allowSqrt === true,
          showSignal: parsed.showSignal === true,
          showHint: parsed.showHint !== false,
          instantReveal: parsed.instantReveal === true,
          randomDigits: [2, 3, 4].includes(Number(parsed.randomDigits)) ? Number(parsed.randomDigits) : 4,
          randomDifficulty
        };
      }
      // Migrate display/random prefs only; rule defaults start at pure arithmetic
      const legacyRaw = global.localStorage.getItem(LEGACY_SETTINGS_KEY);
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw);
        return Object.assign({}, DEFAULT_SETTINGS, {
          showSignal: legacy.showSignal === true,
          instantReveal: legacy.instantReveal === true,
          randomDigits: [2, 3, 4].includes(Number(legacy.randomDigits)) ? Number(legacy.randomDigits) : 4,
          randomDifficulty: ['easy', 'normal', 'hard', 'any'].includes(legacy.randomDifficulty) ? legacy.randomDifficulty : 'normal'
        });
      }
      return Object.assign({}, DEFAULT_SETTINGS);
    } catch (_) {
      return Object.assign({}, DEFAULT_SETTINGS);
    }
  }

  function saveSettings(next) {
    try {
      global.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch (_) {
      // ignore storage errors
    }
  }

  function getRules(settings) {
    return Solver.normalizeRules({
      concat: settings.concat,
      allowSqrt: settings.allowSqrt,
      squareMode: settings.squareMode
    });
  }

  function prefersReducedMotion() {
    return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  // DOM refs
  const el = {
    scrollContainer: document.getElementById('t3-main-content'),
    plate: document.getElementById('m10Plate'),
    input: document.getElementById('m10DigitInput'),
    roulette: document.getElementById('m10Roulette'),
    clearBtn: document.getElementById('m10ClearBtn'),
    feedback: document.getElementById('m10InputFeedback'),
    signalWrap: document.getElementById('m10SignalWrap'),
    signalBtn: document.getElementById('m10SignalBtn'),
    lampGreen: document.getElementById('m10LampGreen'),
    lampYellow: document.getElementById('m10LampYellow'),
    lampRed: document.getElementById('m10LampRed'),
    signalLegend: document.getElementById('m10SignalLegend'),
    legendGreenText: document.getElementById('m10LegendGreenText'),
    legendYellowText: document.getElementById('m10LegendYellowText'),
    actions: document.getElementById('m10Actions'),
    hintBtn: document.getElementById('m10HintBtn'),
    hintBadge: document.getElementById('m10HintBadge'),
    solveBtn: document.getElementById('m10SolveBtn'),
    randomBtn: document.getElementById('m10RandomBtn'),
    randomBtnLabel: document.getElementById('m10RandomBtnLabel'),
    hintCard: document.getElementById('m10HintCard'),
    hintDots: document.getElementById('m10HintDots'),
    hintNote: document.getElementById('m10HintNote'),
    hintMoreBtn: document.getElementById('m10HintMoreBtn'),
    hintCloseBtn: document.getElementById('m10HintCloseBtn'),
    hintList: document.getElementById('m10HintList'),
    hintUnsolved: document.getElementById('m10HintUnsolved'),
    hintUnsolvedText: document.getElementById('m10HintUnsolvedText'),
    hintTryExtBtn: document.getElementById('m10HintTryExtBtn'),
    terminal: document.getElementById('m10Terminal'),
    termDot: document.getElementById('m10TermDot'),
    termTitle: document.getElementById('m10TermTitle'),
    termMeta: document.getElementById('m10TermMeta'),
    skipBtn: document.getElementById('m10SkipBtn'),
    termToggleBtn: document.getElementById('m10TermToggleBtn'),
    termBody: document.getElementById('m10TermBody'),
    termLines: document.getElementById('m10TermLines'),
    result: document.getElementById('m10Result'),
    stageBadge: document.getElementById('m10StageBadge'),
    resultNote: document.getElementById('m10ResultNote'),
    exprMain: document.getElementById('m10ExprMain'),
    exprBreakdown: document.getElementById('m10ExprBreakdown'),
    unsolvedActions: document.getElementById('m10UnsolvedActions'),
    tryExtBtn: document.getElementById('m10TryExtBtn'),
    openRulesBtn: document.getElementById('m10OpenRulesBtn'),
    allWrap: document.getElementById('m10AllWrap'),
    allToggleBtn: document.getElementById('m10AllToggleBtn'),
    allToggleLabel: document.getElementById('m10AllToggleLabel'),
    allCancelBtn: document.getElementById('m10AllCancelBtn'),
    allPanel: document.getElementById('m10AllPanel'),
    allSummary: document.getElementById('m10AllSummary'),
    allGroups: document.getElementById('m10AllGroups'),
    allMoreWrap: document.getElementById('m10AllMoreWrap'),
    allMoreBtn: document.getElementById('m10AllMoreBtn'),
    nextBar: document.getElementById('m10NextBar'),
    nextInputBtn: document.getElementById('m10NextInputBtn'),
    nextRandomBtn: document.getElementById('m10NextRandomBtn'),
    nextRandomLabel: document.getElementById('m10NextRandomLabel'),
    settingsBtn: document.getElementById('m10SettingsBtn'),
    concatSeg: document.getElementById('m10ConcatSeg'),
    squareSeg: document.getElementById('m10SquareSeg'),
    sqrtToggle: document.getElementById('m10SqrtToggle'),
    signalToggle: document.getElementById('m10SignalToggle'),
    hintToggle: document.getElementById('m10HintToggle'),
    instantToggle: document.getElementById('m10InstantToggle'),
    randDigitsSeg: document.getElementById('m10RandDigitsSeg'),
    randDiffSeg: document.getElementById('m10RandDiffSeg'),
    helpBtn: document.getElementById('m10HelpBtn'),
    helpModal: document.getElementById('make10HelpModal')
  };

  // State
  const state = {
    settings: loadSettings(),
    normalized: { ok: false, reason: 'empty', digits: '' },
    quizMode: false,
    lastRandomDigits: null,
    activeRunId: 0,
    activeAbort: null,
    allAbort: null,
    playbackTimer: null,
    playbackQueue: [],
    playbackDoneCb: null,
    rouletteTimer: null,
    rouletteSeq: 0,
    signalCache: new Map(),
    signalTimer: null,
    signalState: 'idle',
    signalStage: null,
    hintCache: new Map(),
    hintSession: null,
    currentResult: null,
    renderedCount: 0,
    allOpen: false,
    termCollapsed: false,
    helpTrigger: null,
    lastSolveTrace: null,
    activeRulesOverride: null
  };

  function rulesCacheKey(rules) {
    return `${rules.concat}|${rules.allowSqrt ? 1 : 0}|${rules.squareMode}`;
  }

  function formatMs(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '0 ms';
    if (ms < 1) return '<1 ms';
    if (ms < 100) return `${ms.toFixed(1)} ms`;
    return `${Math.round(ms)} ms`;
  }

  function stageBadgeText(stage, rules) {
    if (!stage) return '解なし';
    const label = Solver.getStageLabel ? Solver.getStageLabel(stage, rules) : stage;
    return stage === 'L1' ? label : `${stage} ${label}`;
  }

  function stopRoulette() {
    state.rouletteSeq += 1;
    if (state.rouletteTimer != null) {
      global.clearTimeout(state.rouletteTimer);
      state.rouletteTimer = null;
    }
    el.plate.classList.remove('is-spinning');
    el.roulette.hidden = true;
    el.roulette.textContent = '';
  }

  function clearPlayback() {
    if (state.playbackTimer != null) {
      global.clearTimeout(state.playbackTimer);
      state.playbackTimer = null;
    }
    state.playbackQueue = [];
    state.playbackDoneCb = null;
  }

  function cancelActiveRuns() {
    state.activeRunId += 1;
    stopRoulette();
    if (state.activeAbort) {
      state.activeAbort.abort();
      state.activeAbort = null;
    }
    if (state.allAbort) {
      state.allAbort.abort();
      state.allAbort = null;
    }
    if (state.signalTimer != null) {
      global.clearTimeout(state.signalTimer);
      state.signalTimer = null;
    }
    clearPlayback();
  }

  function resetResultView() {
    state.currentResult = null;
    state.activeRulesOverride = null;
    state.renderedCount = 0;
    state.allOpen = false;
    state.termCollapsed = false;

    el.terminal.hidden = true;
    el.termLines.textContent = '';
    el.termMeta.textContent = '';
    el.termTitle.textContent = 'log';
    el.termDot.className = 'm10-term-dot';
    el.skipBtn.hidden = true;
    el.termToggleBtn.hidden = true;
    el.termToggleBtn.setAttribute('aria-expanded', 'true');
    el.termBody.hidden = false;

    el.result.hidden = true;
    el.stageBadge.textContent = '';
    el.stageBadge.className = 't3-badge m10-stage-badge';
    el.resultNote.hidden = true;
    el.resultNote.textContent = '';
    el.exprMain.textContent = '';
    el.exprMain.classList.remove('is-unsolved');
    el.exprBreakdown.hidden = true;
    el.exprBreakdown.textContent = '';
    el.unsolvedActions.hidden = true;

    el.allWrap.hidden = true;
    el.allToggleBtn.hidden = false;
    el.allToggleBtn.disabled = false;
    el.allToggleLabel.textContent = '全解';
    el.allToggleBtn.setAttribute('aria-expanded', 'false');
    el.allCancelBtn.hidden = true;
    el.allPanel.hidden = true;
    el.allSummary.textContent = '';
    el.allGroups.textContent = '';
    el.allMoreWrap.hidden = true;
    el.nextBar.hidden = true;
  }

  function closeHintCardOnly() {
    el.hintCard.hidden = true;
    el.hintBtn.classList.remove('is-active');
    el.hintBtn.setAttribute('aria-expanded', 'false');
  }

  function resetHintView() {
    state.hintSession = null;
    closeHintCardOnly();
    el.hintBadge.hidden = true;
    el.hintBadge.textContent = '';
    el.hintDots.textContent = '';
    el.hintNote.hidden = true;
    el.hintNote.textContent = '';
    el.hintMoreBtn.hidden = true;
    el.hintList.textContent = '';
    el.hintUnsolved.hidden = true;
    el.hintTryExtBtn.hidden = true;
  }

  function updateHintVisibility() {
    const show = state.settings.showHint !== false;
    el.hintBtn.hidden = !show;
    el.actions.classList.toggle('no-hint', !show);
    if (!show) {
      resetHintView();
    }
  }

  function computeHintSession(digits, rules, isTempExt) {
    const baseRules = getRules(state.settings);
    const baseKey = `${digits}::${rulesCacheKey(baseRules)}`;
    const cacheKey = `${digits}::${rulesCacheKey(rules)}`;

    let entry = state.hintCache.get(cacheKey);
    if (!entry) {
      let res = null;
      if (state.lastSolveTrace && state.lastSolveTrace.key === cacheKey && state.lastSolveTrace.result) {
        res = state.lastSolveTrace.result;
      } else {
        res = Solver.solveSync(digits, rules, { mode: 'representative' });
      }
      const hints = (res.solved && res.representative && Solver.buildHints)
        ? Solver.buildHints(res.representative, rules)
        : [];
      entry = {
        solved: !!(res.solved && hints.length > 0),
        hints
      };
      state.hintCache.set(cacheKey, entry);
    }

    return {
      baseKey,
      rules,
      isTempExt: !!isTempExt,
      solved: entry.solved,
      hints: entry.hints,
      revealed: entry.solved ? 1 : 0
    };
  }

  function renderHintFrame(container, frameText) {
    const wrap = document.createElement('span');
    wrap.className = 'm10-hint-frame';
    const parts = frameText.split(/\s*(\u25a1)\s*/);
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (!part) continue;
      if (part === '\u25a1') {
        const box = document.createElement('span');
        box.className = 'm10-hint-box';
        box.setAttribute('role', 'img');
        box.setAttribute('aria-label', '式の一部');
        wrap.appendChild(box);
      } else {
        wrap.appendChild(document.createTextNode(part));
      }
    }
    container.appendChild(wrap);
  }

  function renderHintCard() {
    const session = state.hintSession;
    if (!session) {
      resetHintView();
      return;
    }

    el.hintCard.hidden = false;
    el.hintBtn.classList.add('is-active');
    el.hintBtn.setAttribute('aria-expanded', 'true');

    if (session.isTempExt) {
      el.hintNote.textContent = '一時拡張';
      el.hintNote.hidden = false;
    } else {
      el.hintNote.textContent = '';
      el.hintNote.hidden = true;
    }

    el.hintDots.textContent = '';
    el.hintList.textContent = '';

    if (!session.solved) {
      el.hintBadge.hidden = true;
      el.hintBadge.textContent = '';
      el.hintMoreBtn.hidden = true;
      const hasExt = Solver.hasExtensions(session.rules);
      el.hintUnsolvedText.textContent = hasExt ? '現在のルールでは解なし' : '四則のみでは解なし';
      const userRules = getRules(state.settings);
      const canExpand = !session.isTempExt && (userRules.concat === 'none' || !userRules.allowSqrt || userRules.squareMode === 'off');
      el.hintTryExtBtn.hidden = !canExpand;
      el.hintUnsolved.hidden = false;
      return;
    }

    el.hintUnsolved.hidden = true;
    el.hintTryExtBtn.hidden = true;

    const total = session.hints.length;
    const shown = Math.max(1, Math.min(session.revealed, total));
    session.revealed = shown;

    el.hintBadge.textContent = String(shown);
    el.hintBadge.hidden = false;

    for (let i = 0; i < total; i += 1) {
      const dot = document.createElement('span');
      dot.className = `m10-hint-dot${i < shown ? ' is-filled' : ''}`;
      el.hintDots.appendChild(dot);
    }

    for (let i = 0; i < shown; i += 1) {
      const h = session.hints[i];
      const li = document.createElement('li');
      li.className = 'm10-hint-item';

      const num = document.createElement('span');
      num.className = 'm10-hint-num';
      num.textContent = String(i + 1);

      const content = document.createElement('div');
      content.className = 'm10-hint-content';

      if (h.kind === 'ops') {
        if (h.ops && h.ops.length > 0) {
          for (let j = 0; j < h.ops.length; j += 1) {
            const chip = document.createElement('span');
            chip.className = 'm10-hint-chip';
            chip.textContent = h.ops[j];
            content.appendChild(chip);
          }
        }
        if (h.tags && h.tags.length > 0) {
          for (let j = 0; j < h.tags.length; j += 1) {
            const tag = document.createElement('span');
            tag.className = 'm10-hint-tag';
            tag.textContent = h.tags[j];
            content.appendChild(tag);
          }
        }
      } else if (h.kind === 'frame') {
        renderHintFrame(content, h.text);
      } else if (h.kind === 'first') {
        const first = document.createElement('span');
        first.className = 'm10-hint-first';
        first.appendChild(document.createTextNode(h.expr));
        const valSpan = document.createElement('span');
        valSpan.className = 'm10-hint-first-val';
        valSpan.textContent = ` = ${h.valueText}`;
        first.appendChild(valSpan);
        content.appendChild(first);
      }

      li.appendChild(num);
      li.appendChild(content);
      el.hintList.appendChild(li);
    }

    el.hintMoreBtn.hidden = shown >= total;
  }

  function handleHintClick() {
    if (!state.normalized.ok) return;
    el.input.blur();
    closeSignalLegend();

    const digits = state.normalized.digits;
    const baseRules = getRules(state.settings);
    const baseKey = `${digits}::${rulesCacheKey(baseRules)}`;

    if (state.hintSession && state.hintSession.baseKey === baseKey) {
      if (el.hintCard.hidden) {
        renderHintCard();
        scrollToElement(el.hintCard, 'smooth');
        return;
      }
      if (state.hintSession.solved && state.hintSession.revealed < state.hintSession.hints.length) {
        state.hintSession.revealed += 1;
        renderHintCard();
        scrollToElement(el.hintCard, 'smooth');
        return;
      }
      closeHintCardOnly();
      return;
    }

    state.hintSession = computeHintSession(digits, baseRules, false);
    renderHintCard();
    scrollToElement(el.hintCard, 'smooth');
  }

  function handleHintMoreClick() {
    if (!state.hintSession || !state.hintSession.solved) return;
    if (state.hintSession.revealed < state.hintSession.hints.length) {
      state.hintSession.revealed += 1;
      renderHintCard();
      scrollToElement(el.hintCard, 'smooth');
    }
  }

  function handleHintTryExt() {
    if (!state.normalized.ok) return;
    const digits = state.normalized.digits;
    const extRules = Solver.normalizeRules(TEMP_EXT_RULES);
    state.hintSession = computeHintSession(digits, extRules, true);
    renderHintCard();
    scrollToElement(el.hintCard, 'smooth');
  }

  function updateSignalLegendTexts() {
    const rules = getRules(state.settings);
    const ext = Solver.hasExtensions(rules);
    if (!ext) {
      el.legendGreenText.textContent = '+ − ×';
      el.legendYellowText.textContent = '÷ · 分数';
      return;
    }
    el.legendGreenText.textContent = '+ − × ÷';
    const parts = [];
    if (rules.concat !== 'none') parts.push('連結');
    if (rules.allowSqrt) parts.push('√');
    if (rules.squareMode !== 'off') parts.push('x²');
    el.legendYellowText.textContent = parts.join(' · ') || '拡張';
  }

  function setSignalVisual(status, stage, subTier) {
    state.signalState = status;
    state.signalStage = stage || null;

    updateSignalLegendTexts();

    el.lampGreen.classList.toggle('is-on', status === 'green');
    el.lampYellow.classList.toggle('is-on', status === 'yellow');
    el.lampRed.classList.toggle('is-on', status === 'red');
    el.signalBtn.classList.toggle('is-pending', status === 'pending');

    el.signalLegend.querySelectorAll('.m10-legend-row').forEach((row) => {
      row.classList.toggle('is-current', row.getAttribute('data-legend-lamp') === status);
    });

    let aria = '信号（未判定）';
    if (status === 'pending') aria = '判定中';
    else if (status === 'green') aria = subTier === 'basic' ? '緑: + − × で解ける' : '緑: 四則で解ける';
    else if (status === 'yellow') {
      if (subTier === 'advanced') aria = '黄: ÷ や分数・負数が必要';
      else {
        const stLabel = stage ? stageBadgeText(stage, getRules(state.settings)) : '拡張';
        aria = `黄: ${stLabel}`;
      }
    } else if (status === 'red') aria = '赤: 解なし';
    else if (status === 'error') aria = '判定エラー';
    el.signalBtn.setAttribute('aria-label', aria);
  }

  function closeSignalLegend() {
    el.signalLegend.hidden = true;
    el.signalBtn.setAttribute('aria-expanded', 'false');
  }

  function updateSignalVisibility() {
    const show = state.settings.showSignal;
    el.signalWrap.hidden = !show;
    updateSignalLegendTexts();
    if (!show) {
      closeSignalLegend();
      setSignalVisual('idle', null, null);
    }
  }

  function scheduleSignalCheck() {
    if (state.signalTimer != null) {
      global.clearTimeout(state.signalTimer);
      state.signalTimer = null;
    }
    updateSignalVisibility();
    if (!state.settings.showSignal) return;
    if (!state.normalized.ok) {
      setSignalVisual('idle', null, null);
      return;
    }

    const digits = state.normalized.digits;
    const rules = getRules(state.settings);
    const cacheKey = `${digits}::${rulesCacheKey(rules)}`;
    if (state.signalCache.has(cacheKey)) {
      const cached = state.signalCache.get(cacheKey);
      setSignalVisual(cached.signal, cached.shallowestStage, cached.subTier);
      return;
    }

    setSignalVisual('pending', null, null);
    const expectedRun = state.activeRunId;
    state.signalTimer = global.setTimeout(() => {
      state.signalTimer = null;
      if (state.activeRunId !== expectedRun || !state.settings.showSignal) return;
      if (!state.normalized.ok || state.normalized.digits !== digits) return;
      try {
        const check = Solver.checkSolvability(digits, rules);
        if (state.activeRunId !== expectedRun) return;
        state.signalCache.set(cacheKey, check);
        setSignalVisual(check.signal, check.shallowestStage, check.subTier);
      } catch (_) {
        if (state.activeRunId !== expectedRun) return;
        setSignalVisual('error', null, null);
      }
    }, 60);
  }

  function updateInputUI(rawValue) {
    const raw = typeof rawValue === 'string' ? rawValue : el.input.value;
    el.clearBtn.hidden = raw.length === 0;

    const norm = Solver.normalizeInput(raw);
    state.normalized = norm;
    el.solveBtn.disabled = !norm.ok;
    el.hintBtn.disabled = !norm.ok;

    let feedbackMsg = '';
    let isInvalid = false;
    if (!norm.ok) {
      if (norm.reason === 'invalid_chars') {
        feedbackMsg = '数字のみ入力できます';
        isInvalid = true;
      } else if (norm.reason === 'too_long') {
        feedbackMsg = '2〜4桁';
        isInvalid = true;
      }
    }

    el.plate.classList.toggle('is-invalid', isInvalid);
    if (feedbackMsg) {
      el.feedback.textContent = feedbackMsg;
      el.feedback.hidden = false;
    } else {
      el.feedback.textContent = '';
      el.feedback.hidden = true;
    }

    el.randomBtnLabel.textContent = state.quizMode ? '次へ' : 'ランダム';
  }

  function handleInputChange() {
    state.quizMode = false;
    cancelActiveRuns();
    resetResultView();
    resetHintView();
    updateInputUI(el.input.value);
    scheduleSignalCheck();
  }

  function setRadioUI(container, attrName, value) {
    if (!container) return;
    container.querySelectorAll('[role="radio"]').forEach((btn) => {
      const active = btn.getAttribute(attrName) === String(value);
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
      btn.setAttribute('tabindex', active ? '0' : '-1');
    });
  }

  function syncSettingsControls() {
    const s = state.settings;
    setRadioUI(el.concatSeg, 'data-concat', s.concat);
    setRadioUI(el.squareSeg, 'data-sq', s.squareMode);
    el.sqrtToggle.checked = s.allowSqrt;
    el.signalToggle.checked = s.showSignal;
    el.hintToggle.checked = s.showHint !== false;
    el.instantToggle.checked = s.instantReveal;
    setRadioUI(el.randDigitsSeg, 'data-digits', s.randomDigits);
    setRadioUI(el.randDiffSeg, 'data-diff', s.randomDifficulty);
  }

  function applySettingsChange(patch, opts) {
    state.settings = Object.assign({}, state.settings, patch);
    saveSettings(state.settings);
    syncSettingsControls();
    cancelActiveRuns();
    if (!(opts && opts.preserveResult)) {
      resetResultView();
      resetHintView();
    }
    updateHintVisibility();
    scheduleSignalCheck();
  }

  function scrollToPlateTop(instant) {
    const behavior = (instant || prefersReducedMotion()) ? 'auto' : 'smooth';
    if (el.scrollContainer && typeof el.scrollContainer.scrollTo === 'function') {
      el.scrollContainer.scrollTo({ top: 0, behavior });
    } else if (el.scrollContainer) {
      el.scrollContainer.scrollTop = 0;
    }
    if (typeof global.scrollTo === 'function') {
      global.scrollTo({ top: 0, behavior });
    }
  }

  function scrollToElement(target, behavior) {
    if (!target || typeof target.scrollIntoView !== 'function') return;
    const smooth = behavior !== 'auto' && !prefersReducedMotion() && !state.settings.instantReveal;
    target.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'nearest' });
  }

  function appendTermLine(entry) {
    const li = document.createElement('li');
    li.className = 'm10-term-line';
    if (entry.kind === 'stage') {
      li.classList.add('is-stage');
      const text = document.createElement('span');
      text.className = 'm10-term-text';
      text.textContent = entry.text;
      li.appendChild(text);
    } else {
      if (entry.kind === 'hit') li.classList.add('is-hit');
      else if (entry.kind === 'miss') li.classList.add('is-miss');
      else {
        li.classList.add('is-expr');
        if (entry.isClose) li.classList.add('is-close');
        else if (entry.isNotable) li.classList.add('is-notable');
      }

      const gutter = document.createElement('span');
      gutter.className = 'm10-term-gutter';
      gutter.textContent = entry.gutter;

      const text = document.createElement('span');
      text.className = 'm10-term-text';
      text.textContent = entry.text;

      li.appendChild(gutter);
      li.appendChild(text);
    }
    el.termLines.appendChild(li);

    if (el.termBody && !el.termBody.hidden) {
      el.termBody.scrollTop = el.termBody.scrollHeight;
    }
  }

  function buildPlaybackEntries(events, rules, isCached) {
    const entries = [];
    const sampleEvents = [];
    let lastStageHeader = null;
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (ev.type === 'stage_start') {
        const label = ev.label || (Solver.getStageLabel ? Solver.getStageLabel(ev.stage, rules) : ev.stage);
        if (label !== lastStageHeader) {
          entries.push({ kind: 'stage', text: isCached ? `${label} (cache)` : label });
          lastStageHeader = label;
        }
      } else if (ev.type === 'eval_sample') {
        if (ev.isHit) {
          entries.push({ kind: 'hit', gutter: '\u2713', text: `${ev.expr} = ${ev.valueText}` });
        } else {
          sampleEvents.push(ev);
          if (sampleEvents.length <= MAX_PLAYBACK_LINES) {
            let gutter = ev.isFull ? '\u203a' : '\u00b7';
            let isNotable = false;
            if (ev.isClose) {
              gutter = '~';
            } else if (ev.notable === 'sqrt') {
              gutter = '\u221a';
              isNotable = true;
            } else if (ev.notable === 'sq') {
              gutter = '\u00b2';
              isNotable = true;
            } else if (ev.notable === 'concat') {
              gutter = '\u2016';
              isNotable = true;
            }
            entries.push({
              kind: 'expr',
              gutter,
              isClose: !!ev.isClose,
              isNotable,
              text: `${ev.expr} = ${ev.valueText}`
            });
          }
        }
      } else if (ev.type === 'stage_complete') {
        if (!ev.solved) {
          entries.push({
            kind: 'miss',
            gutter: '\u00d7',
            text: `0 (${ev.evaluatedOps.toLocaleString()} ops · ${formatMs(ev.elapsedMs)})`
          });
        }
      }
    }
    return entries;
  }

  function hasNestedGroup(tokens) {
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (typeof tok.group === 'number') return true;
      if (tok.children && hasNestedGroup(tok.children)) return true;
    }
    return false;
  }

  function appendTokens(container, tokens) {
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok.children) {
        const span = document.createElement('span');
        span.className = `m10-hl m10-hl-${tok.group % 3}${hasNestedGroup(tok.children) ? ' is-outer' : ''}`;
        appendTokens(span, tok.children);
        container.appendChild(span);
      } else if (typeof tok.group === 'number') {
        const span = document.createElement('span');
        span.className = `m10-hl m10-hl-${tok.group % 3}`;
        span.textContent = tok.text;
        container.appendChild(span);
      } else {
        container.appendChild(document.createTextNode(tok.text));
      }
    }
  }

  function updateNextBar() {
    el.nextBar.hidden = false;
    if (state.quizMode) {
      el.nextRandomBtn.classList.add('t3-btn-primary');
      el.nextInputBtn.classList.remove('t3-btn-primary');
      el.nextRandomLabel.textContent = '次の問題';
    } else {
      el.nextInputBtn.classList.add('t3-btn-primary');
      el.nextRandomBtn.classList.remove('t3-btn-primary');
      el.nextRandomLabel.textContent = 'ランダム';
    }
  }

  function renderResultCard(result, rules, isTempExt) {
    el.result.hidden = false;
    el.resultNote.hidden = true;
    el.exprBreakdown.hidden = true;
    el.exprBreakdown.textContent = '';
    el.unsolvedActions.hidden = true;
    el.tryExtBtn.hidden = true;
    el.allWrap.hidden = true;

    if (result.solved && result.representative) {
      const rep = result.representative;
      const stage = rep.minStage || result.shallowestStage || 'L1';
      el.stageBadge.textContent = Solver.getSubStageLabel ? Solver.getSubStageLabel(rep, rules) : stageBadgeText(stage, rules);
      el.stageBadge.className = `t3-badge m10-stage-badge ${stage === 'L1' && rep.arithTier <= 1 ? 'is-l1' : 'is-ext'}`;

      if (isTempExt) {
        el.resultNote.textContent = '一時拡張';
        el.resultNote.hidden = false;
      } else if (rep.isTrivialConcat) {
        el.resultNote.textContent = '連結のみ';
        el.resultNote.hidden = false;
      }

      el.exprMain.classList.remove('is-unsolved');
      el.exprMain.textContent = '';
      const plan = Solver.buildHighlightPlan ? Solver.buildHighlightPlan(rep.ast) : null;
      if (plan) {
        appendTokens(el.exprMain, plan.mainTokens);
        el.exprMain.appendChild(document.createTextNode(' = 10'));
        if (plan.steps && plan.steps.length > 0) {
          for (let s = 0; s < plan.steps.length; s += 1) {
            const line = document.createElement('div');
            line.className = 'm10-step-line';
            line.appendChild(document.createTextNode('= '));
            appendTokens(line, plan.steps[s]);
            if (s === plan.steps.length - 1) {
              line.appendChild(document.createTextNode(' = 10'));
            }
            el.exprBreakdown.appendChild(line);
          }
          el.exprBreakdown.hidden = false;
        }
      } else {
        el.exprMain.textContent = `${rep.expr} = 10`;
        const breakdown = Solver.formatBreakdown ? Solver.formatBreakdown(rep.ast) : null;
        if (breakdown) {
          el.exprBreakdown.textContent = breakdown;
          el.exprBreakdown.hidden = false;
        }
      }

      el.allWrap.hidden = false;
      el.allToggleBtn.hidden = false;
      el.allToggleBtn.disabled = false;
      el.allCancelBtn.hidden = true;
      updateAllSolutionsButtonText(result);
    } else {
      el.stageBadge.textContent = '解なし';
      el.stageBadge.className = 't3-badge m10-stage-badge is-none';
      el.exprMain.classList.add('is-unsolved');
      el.exprMain.textContent = '解なし';
      const userRules = getRules(state.settings);
      const canExpand = !isTempExt && (userRules.concat === 'none' || !userRules.allowSqrt || userRules.squareMode === 'off');
      el.tryExtBtn.hidden = !canExpand;
      el.unsolvedActions.hidden = false;
    }

    updateNextBar();

    if (state.settings.showSignal && !isTempExt) {
      if (result.solved) {
        const ext = Solver.hasExtensions(rules);
        if (!ext) {
          const isBasic = result.representative && result.representative.arithTier <= 1;
          setSignalVisual(isBasic ? 'green' : 'yellow', 'L1', isBasic ? 'basic' : 'advanced');
        } else {
          setSignalVisual(result.shallowestStage === 'L1' ? 'green' : 'yellow', result.shallowestStage, null);
        }
      } else {
        setSignalVisual('red', null, null);
      }
    }
  }

  function updateAllSolutionsButtonText(result) {
    el.allToggleBtn.setAttribute('aria-expanded', String(state.allOpen));
    if (result && result.allStagesEnumerated) {
      el.allToggleLabel.textContent = `全解 (${result.totalSolutions})`;
    } else {
      el.allToggleLabel.textContent = '全解';
    }
  }

  function renderAllSolutionsPanel(result, rules, resetPaging) {
    if (resetPaging) {
      state.renderedCount = Math.min(PAGE_SIZE, result.allSolutions.length);
    } else {
      state.renderedCount = Math.min(state.renderedCount || PAGE_SIZE, result.allSolutions.length);
    }

    const total = result.allSolutions.length;
    const shown = state.renderedCount;
    const stageOrder = ['L1', 'L2', 'L3'];
    const slice = result.allSolutions.slice(0, shown);

    el.allSummary.textContent = shown < total ? `${shown} / ${total}` : `${total} 件`;
    el.allGroups.textContent = '';

    for (let sIdx = 0; sIdx < stageOrder.length; sIdx += 1) {
      const st = stageOrder[sIdx];
      const stageTotal = (result.solutionsByStage && result.solutionsByStage[st])
        ? result.solutionsByStage[st].length
        : 0;
      const items = slice.filter((sol) => sol.minStage === st);
      if (!items.length) continue;

      const group = document.createElement('div');
      const head = document.createElement('div');
      head.className = 'm10-sol-group-head';
      const headTitle = document.createElement('span');
      headTitle.textContent = stageBadgeText(st, rules);
      const headCount = document.createElement('span');
      headCount.textContent = items.length === stageTotal ? `${stageTotal}` : `${items.length}/${stageTotal}`;
      head.appendChild(headTitle);
      head.appendChild(headCount);

      const ul = document.createElement('ul');
      ul.className = 'm10-sol-list';
      for (let i = 0; i < items.length; i += 1) {
        const li = document.createElement('li');
        li.className = 'm10-sol-item';
        li.textContent = `${items[i].expr} = 10`;
        ul.appendChild(li);
      }

      group.appendChild(head);
      group.appendChild(ul);
      el.allGroups.appendChild(group);
    }

    if (shown < total) {
      el.allMoreWrap.hidden = false;
      el.allMoreBtn.textContent = `+${total - shown}`;
    } else {
      el.allMoreWrap.hidden = true;
    }
  }

  function finalizeSolvePresentation(result, rules, isCached, isTempExt) {
    el.skipBtn.hidden = true;
    el.termToggleBtn.hidden = false;
    el.termDot.className = `m10-term-dot ${result.solved ? 'is-solved' : 'is-unsolved'}`;
    el.termTitle.textContent = isCached ? 'cache' : 'done';
    const opsText = typeof result.totalEvaluatedOps === 'number' ? `${result.totalEvaluatedOps.toLocaleString()} ops` : '';
    el.termMeta.textContent = [opsText, formatMs(result.elapsedMs)].filter(Boolean).join(' · ');

    renderResultCard(result, rules, !!isTempExt);
    scrollToElement(el.result, 'smooth');
  }

  function flushPlaybackQueue() {
    while (state.playbackQueue.length > 0) {
      appendTermLine(state.playbackQueue.shift());
    }
    const cb = state.playbackDoneCb;
    clearPlayback();
    if (typeof cb === 'function') cb();
  }

  function playEntries(entries, instant, onDone) {
    clearPlayback();
    el.termLines.textContent = '';

    if (instant || prefersReducedMotion() || entries.length === 0) {
      for (let i = 0; i < entries.length; i += 1) appendTermLine(entries[i]);
      onDone();
      return;
    }

    state.playbackQueue = entries.slice();
    state.playbackDoneCb = onDone;
    el.skipBtn.hidden = false;

    const tick = () => {
      if (!state.playbackQueue.length) {
        const cb = state.playbackDoneCb;
        clearPlayback();
        if (typeof cb === 'function') cb();
        return;
      }
      appendTermLine(state.playbackQueue.shift());
      state.playbackTimer = global.setTimeout(tick, PLAYBACK_STEP_MS);
    };
    tick();
  }

  async function handleSolveClick(overrideRules) {
    if (!state.normalized.ok) return;

    const isTempExt = !!overrideRules;
    el.input.blur();
    closeSignalLegend();

    const digits = state.normalized.digits;
    if (el.input.value !== digits) {
      el.input.value = digits;
    }

    cancelActiveRuns();
    resetResultView();
    resetHintView();

    const rules = Solver.normalizeRules(overrideRules || getRules(state.settings));
    state.activeRulesOverride = isTempExt ? rules : null;
    const cacheKey = `${digits}::${rulesCacheKey(rules)}`;
    const runId = state.activeRunId;
    const abortCtrl = new AbortController();
    state.activeAbort = abortCtrl;

    el.terminal.hidden = false;
    el.termBody.hidden = false;
    el.termDot.className = 'm10-term-dot is-running';
    el.termTitle.textContent = 'search';
    el.termMeta.textContent = digits;
    el.termLines.textContent = '';
    scrollToElement(el.terminal, state.settings.instantReveal ? 'auto' : 'smooth');

    if (state.lastSolveTrace && state.lastSolveTrace.key === cacheKey && state.lastSolveTrace.result) {
      const cachedResult = state.lastSolveTrace.result;
      state.currentResult = cachedResult;
      const entries = buildPlaybackEntries(state.lastSolveTrace.events, rules, true);
      playEntries(entries, state.settings.instantReveal, () => {
        if (state.activeRunId !== runId) return;
        state.activeAbort = null;
        finalizeSolvePresentation(cachedResult, rules, true, isTempExt);
      });
      return;
    }

    const collectedEvents = [];
    let result;
    try {
      result = await Solver.solveAsync(digits, rules, {
        mode: 'representative',
        runId: String(runId),
        signal: abortCtrl.signal,
        chunkBudgetMs: 10,
        onEvent: (ev) => {
          collectedEvents.push(ev);
        }
      });
    } catch (err) {
      if (state.activeRunId !== runId) return;
      state.activeAbort = null;
      el.termDot.className = 'm10-term-dot is-unsolved';
      el.termTitle.textContent = 'error';
      el.termMeta.textContent = '';
      appendTermLine({ kind: 'miss', gutter: '!', text: err && err.message ? err.message : 'error' });
      if (state.settings.showSignal && !isTempExt) setSignalVisual('error', null, null);
      return;
    }

    if (state.activeRunId !== runId || !result || result.cancelled) {
      return;
    }

    state.currentResult = result;
    state.lastSolveTrace = { key: cacheKey, events: collectedEvents, result };
    if (state.settings.showSignal && !isTempExt) {
      const ext = Solver.hasExtensions(rules);
      const isBasic = !ext && result.representative && result.representative.arithTier <= 1;
      state.signalCache.set(cacheKey, {
        solvable: result.solved,
        shallowestStage: result.shallowestStage,
        subTier: ext ? null : (result.solved ? (isBasic ? 'basic' : 'advanced') : null),
        signal: result.solved ? ((!ext && !isBasic) || (ext && result.shallowestStage !== 'L1') ? 'yellow' : 'green') : 'red',
        elapsedMs: result.elapsedMs
      });
    }

    const entries = buildPlaybackEntries(collectedEvents, rules, false);
    playEntries(entries, state.settings.instantReveal, () => {
      if (state.activeRunId !== runId) return;
      state.activeAbort = null;
      finalizeSolvePresentation(result, rules, false, isTempExt);
    });
  }

  async function handleToggleAllSolutions() {
    if (!state.currentResult || !state.currentResult.solved) return;

    if (state.allOpen) {
      state.allOpen = false;
      el.allPanel.hidden = true;
      updateAllSolutionsButtonText(state.currentResult);
      return;
    }

    const rules = state.activeRulesOverride || getRules(state.settings);
    if (state.currentResult.allStagesEnumerated) {
      state.allOpen = true;
      el.allPanel.hidden = false;
      renderAllSolutionsPanel(state.currentResult, rules, true);
      updateAllSolutionsButtonText(state.currentResult);
      scrollToElement(el.allPanel, 'smooth');
      return;
    }

    const digits = state.normalized.digits;
    const cacheKey = `${digits}::${rulesCacheKey(rules)}`;
    const runId = state.activeRunId;
    const abortCtrl = new AbortController();
    state.allAbort = abortCtrl;

    el.allToggleBtn.disabled = true;
    el.allToggleLabel.textContent = '...';
    el.allCancelBtn.hidden = false;

    const extraEvents = [];
    let fullResult;
    try {
      fullResult = await Solver.solveAsync(digits, rules, {
        mode: 'all',
        runId: `${runId}-all`,
        signal: abortCtrl.signal,
        chunkBudgetMs: 10,
        onEvent: (ev) => {
          extraEvents.push(ev);
        }
      });
    } catch (_) {
      if (state.activeRunId !== runId) return;
      state.allAbort = null;
      el.allToggleBtn.disabled = false;
      el.allCancelBtn.hidden = true;
      updateAllSolutionsButtonText(state.currentResult);
      return;
    }

    if (state.activeRunId !== runId) return;
    state.allAbort = null;
    el.allToggleBtn.disabled = false;
    el.allCancelBtn.hidden = true;

    if (!fullResult || fullResult.cancelled) {
      updateAllSolutionsButtonText(state.currentResult);
      return;
    }

    state.currentResult = fullResult;
    if (!state.lastSolveTrace || state.lastSolveTrace.key !== cacheKey) {
      state.lastSolveTrace = { key: cacheKey, events: extraEvents, result: fullResult };
    } else {
      state.lastSolveTrace.result = fullResult;
    }
    state.allOpen = true;
    el.allPanel.hidden = false;
    renderAllSolutionsPanel(fullResult, rules, true);
    updateAllSolutionsButtonText(fullResult);
    scrollToElement(el.allPanel, 'smooth');
  }

  function playRoulette(targetDigits, onComplete) {
    stopRoulette();
    const mySeq = state.rouletteSeq;
    const strips = [];
    el.roulette.textContent = '';

    for (let i = 0; i < targetDigits.length; i += 1) {
      const slot = document.createElement('div');
      slot.className = 'm10-reel-slot';
      const strip = document.createElement('div');
      strip.className = 'm10-reel-strip';

      // Spin cells (visual blur-free reel) ending with the exact target digit
      const spinCount = 8 + i * 3;
      const startDigit = Math.floor(Math.random() * 10);
      for (let k = 0; k < spinCount; k += 1) {
        const cell = document.createElement('span');
        cell.className = 'm10-reel-cell';
        cell.textContent = String((startDigit + k) % 10);
        strip.appendChild(cell);
      }
      const finalCell = document.createElement('span');
      finalCell.className = 'm10-reel-cell';
      finalCell.textContent = targetDigits[i];
      strip.appendChild(finalCell);

      slot.appendChild(strip);
      el.roulette.appendChild(slot);
      strips.push({ strip, finalIdx: spinCount, durationMs: 220 + i * 85 });
    }

    el.plate.classList.add('is-spinning');
    el.roulette.hidden = false;

    // Force layout before starting CSS transform transition
    void el.roulette.offsetHeight;

    global.requestAnimationFrame(() => {
      if (state.rouletteSeq !== mySeq) return;
      for (let i = 0; i < strips.length; i += 1) {
        const s = strips[i];
        s.strip.style.transition = `transform ${s.durationMs}ms cubic-bezier(0.18, 0.89, 0.32, 1.06)`;
        s.strip.style.transform = `translateY(-${s.finalIdx * 1.16}em)`;
      }
    });

    const totalMs = 220 + (targetDigits.length - 1) * 85 + 30;
    state.rouletteTimer = global.setTimeout(() => {
      if (state.rouletteSeq !== mySeq) return;
      stopRoulette();
      onComplete();
    }, totalMs);
  }

  function handleRandomClick() {
    el.input.blur();
    closeSignalLegend();
    cancelActiveRuns();
    resetResultView();
    resetHintView();
    scrollToPlateTop(true);

    const rules = getRules(state.settings);
    const prev = state.normalized.ok ? state.normalized.digits : state.lastRandomDigits;
    const prob = Solver.generateRandomProblem({
      digitCount: state.settings.randomDigits,
      difficulty: state.settings.randomDifficulty,
      rules,
      previousDigits: prev
    });

    state.quizMode = true;
    state.lastRandomDigits = prob.digits;
    el.input.value = prob.digits;
    el.clearBtn.hidden = false;
    el.randomBtnLabel.textContent = '次へ';

    const finishPick = () => {
      updateInputUI(prob.digits);
      scheduleSignalCheck();
    };

    if (prefersReducedMotion() || state.settings.instantReveal) {
      finishPick();
      return;
    }

    // While spinning, keep action buttons disabled & signal pending/idle
    el.solveBtn.disabled = true;
    el.hintBtn.disabled = true;
    if (state.settings.showSignal) setSignalVisual('pending', null);
    playRoulette(prob.digits, finishPick);
  }

  function handleNextRandomFromResult() {
    cancelActiveRuns();
    resetResultView();
    resetHintView();
    scrollToPlateTop(true);
    const myRunId = state.activeRunId;
    global.requestAnimationFrame(() => {
      if (state.activeRunId !== myRunId) return;
      handleRandomClick();
    });
  }

  function handleNextManualFromResult() {
    state.quizMode = false;
    cancelActiveRuns();
    resetResultView();
    resetHintView();
    el.input.value = '';
    updateInputUI('');
    scheduleSignalCheck();
    scrollToPlateTop(true);
    el.input.focus();
  }

  function openHelpModal(trigger) {
    state.helpTrigger = trigger || document.activeElement;
    el.helpModal.classList.add('open');
    document.querySelectorAll('.t3-shell').forEach((node) => node.setAttribute('inert', ''));
    const closeBtn = el.helpModal.querySelector('[data-m10-close-help]');
    if (closeBtn) closeBtn.focus();
  }

  function closeHelpModal() {
    if (!el.helpModal.classList.contains('open')) return;
    el.helpModal.classList.remove('open');
    document.querySelectorAll('.t3-shell').forEach((node) => node.removeAttribute('inert'));
    if (state.helpTrigger && typeof state.helpTrigger.focus === 'function') {
      state.helpTrigger.focus({ preventScroll: true });
    }
    state.helpTrigger = null;
  }

  function bindRadioGroup(container, attrName, onSelect) {
    if (!container) return;
    container.addEventListener('click', (e) => {
      const btn = e.target.closest('[role="radio"]');
      if (!btn) return;
      onSelect(btn.getAttribute(attrName));
    });
    container.addEventListener('keydown', (e) => {
      const radios = Array.from(container.querySelectorAll('[role="radio"]'));
      const cur = radios.indexOf(document.activeElement);
      if (cur < 0) return;
      let next = -1;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (cur + 1) % radios.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (cur - 1 + radios.length) % radios.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = radios.length - 1;
      if (next < 0) return;
      e.preventDefault();
      const target = radios[next];
      target.focus();
      onSelect(target.getAttribute(attrName));
    });
  }

  function bindEvents() {
    el.input.addEventListener('focus', () => {
      if (el.plate.classList.contains('is-spinning')) {
        stopRoulette();
        updateInputUI(el.input.value);
        scheduleSignalCheck();
      }
    });
    el.input.addEventListener('input', handleInputChange);
    el.input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        el.input.blur();
      }
    });

    el.clearBtn.addEventListener('click', () => {
      state.quizMode = false;
      cancelActiveRuns();
      resetResultView();
      resetHintView();
      el.input.value = '';
      updateInputUI('');
      scheduleSignalCheck();
      el.input.focus();
    });

    el.hintBtn.addEventListener('click', handleHintClick);
    el.hintMoreBtn.addEventListener('click', handleHintMoreClick);
    el.hintCloseBtn.addEventListener('click', () => {
      closeHintCardOnly();
      if (el.hintBtn && !el.hintBtn.hidden) {
        el.hintBtn.focus({ preventScroll: true });
      }
    });
    el.hintTryExtBtn.addEventListener('click', handleHintTryExt);

    el.solveBtn.addEventListener('click', () => handleSolveClick(null));
    el.tryExtBtn.addEventListener('click', () => handleSolveClick(TEMP_EXT_RULES));
    el.randomBtn.addEventListener('click', handleRandomClick);
    el.nextInputBtn.addEventListener('click', handleNextManualFromResult);
    el.nextRandomBtn.addEventListener('click', handleNextRandomFromResult);

    el.openRulesBtn.addEventListener('click', () => {
      if (el.settingsBtn) el.settingsBtn.click();
    });

    el.skipBtn.addEventListener('click', flushPlaybackQueue);

    el.termToggleBtn.addEventListener('click', () => {
      state.termCollapsed = !state.termCollapsed;
      el.termBody.hidden = state.termCollapsed;
      el.termToggleBtn.setAttribute('aria-expanded', String(!state.termCollapsed));
    });

    el.allToggleBtn.addEventListener('click', handleToggleAllSolutions);
    el.allCancelBtn.addEventListener('click', () => {
      if (state.allAbort) state.allAbort.abort();
    });
    el.allMoreBtn.addEventListener('click', () => {
      if (!state.currentResult) return;
      state.renderedCount = Math.min(state.renderedCount + PAGE_SIZE, state.currentResult.allSolutions.length);
      renderAllSolutionsPanel(state.currentResult, getRules(state.settings), false);
    });

    el.signalBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = el.signalLegend.hidden;
      el.signalLegend.hidden = !willOpen;
      el.signalBtn.setAttribute('aria-expanded', String(willOpen));
    });
    document.addEventListener('click', (e) => {
      if (!el.signalLegend.hidden && !el.signalWrap.contains(e.target)) {
        closeSignalLegend();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (el.helpModal.classList.contains('open')) {
          closeHelpModal();
        } else if (!el.signalLegend.hidden) {
          closeSignalLegend();
          el.signalBtn.focus({ preventScroll: true });
        } else if (!el.hintCard.hidden) {
          closeHintCardOnly();
          el.hintBtn.focus({ preventScroll: true });
        }
      }
    });

    bindRadioGroup(el.concatSeg, 'data-concat', (val) => {
      applySettingsChange({ concat: val });
    });
    bindRadioGroup(el.squareSeg, 'data-sq', (val) => {
      applySettingsChange({ squareMode: val });
    });
    bindRadioGroup(el.randDigitsSeg, 'data-digits', (val) => {
      applySettingsChange({ randomDigits: Number(val) }, { preserveResult: true });
    });
    bindRadioGroup(el.randDiffSeg, 'data-diff', (val) => {
      applySettingsChange({ randomDifficulty: val }, { preserveResult: true });
    });
    el.sqrtToggle.addEventListener('change', () => {
      applySettingsChange({ allowSqrt: el.sqrtToggle.checked });
    });
    el.signalToggle.addEventListener('change', () => {
      applySettingsChange({ showSignal: el.signalToggle.checked }, { preserveResult: true });
    });
    el.hintToggle.addEventListener('change', () => {
      applySettingsChange({ showHint: el.hintToggle.checked }, { preserveResult: true });
    });
    el.instantToggle.addEventListener('change', () => {
      applySettingsChange({ instantReveal: el.instantToggle.checked }, { preserveResult: true });
    });

    el.helpBtn.addEventListener('click', () => openHelpModal(el.helpBtn));
    el.helpModal.addEventListener('click', (e) => {
      if (e.target === el.helpModal || e.target.closest('[data-m10-close-help]')) {
        closeHelpModal();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || !el.helpModal.classList.contains('open')) return;
      const focusable = Array.from(el.helpModal.querySelectorAll('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'))
        .filter((node) => node.getClientRects().length > 0);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    });

    global.addEventListener('pagehide', cancelActiveRuns);
  }

  function init() {
    syncSettingsControls();
    updateSignalVisibility();
    updateHintVisibility();
    updateInputUI(el.input.value);
    bindEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
