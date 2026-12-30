/* Make 10 Mini App UI Controller v3.5.5 */
(function (global) {
  'use strict';

  const APP_VERSION = '3.5.5';
  const SETTINGS_KEY = 'make10:settings:v2';
  const LEGACY_SETTINGS_KEY = 'make10:settings:v1';
  const TEMP_EXT_RULES = { concat: 'adjacent', allowSqrt: true, squareMode: 'consume2', allowFractions: true };
  const PAGE_SIZE = 50;
  const PLAYBACK_STEP_MS = 38;
  const MAX_PLAYBACK_LINES = 14;

  const Solver = global.Make10Solver;
  const Play = global.Make10Play;
  if (!Solver || !Play) {
    console.error('[Make 10] Make10Solver / Make10Play is not loaded.');
    return;
  }

  const DEFAULT_SETTINGS = {
    concat: 'none',
    squareMode: 'off', // 'off' | 'consume2' | 'free'
    allowSqrt: false,
    allowFractions: true,
    showSignal: false,
    showHint: true,
    saveHistory: true,
    showTimer: true,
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
          allowFractions: parsed.allowFractions !== false,
          showSignal: parsed.showSignal === true,
          showHint: parsed.showHint !== false,
          saveHistory: parsed.saveHistory !== false,
          showTimer: parsed.showTimer !== false,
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
      squareMode: settings.squareMode,
      allowFractions: settings.allowFractions !== false
    });
  }

  function prefersReducedMotion() {
    return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  // DOM refs
  const el = {
    scrollContainer: document.getElementById('t3-main-content'),
    chrono: document.getElementById('m10Chrono'),
    chronoMain: document.getElementById('m10ChronoMain'),
    chronoFrac: document.getElementById('m10ChronoFrac'),
    chronoTag: document.getElementById('m10ChronoTag'),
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
    playBtn: document.getElementById('m10PlayBtn'),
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
    playCard: document.getElementById('m10PlayCard'),
    playStatus: document.getElementById('m10PlayStatus'),
    playUndoBtn: document.getElementById('m10PlayUndoBtn'),
    playResetBtn: document.getElementById('m10PlayResetBtn'),
    playCloseBtn: document.getElementById('m10PlayCloseBtn'),
    playSteps: document.getElementById('m10PlaySteps'),
    playBlocks: document.getElementById('m10PlayBlocks'),
    playOps: document.getElementById('m10PlayOps'),
    playExtOps: document.getElementById('m10PlayExtOps'),
    opConcat: document.getElementById('m10OpConcat'),
    opSqrt: document.getElementById('m10OpSqrt'),
    opSq: document.getElementById('m10OpSq'),
    playFeedback: document.getElementById('m10PlayFeedback'),
    playOutcome: document.getElementById('m10PlayOutcome'),
    playOutcomeBadge: document.getElementById('m10PlayOutcomeBadge'),
    playOutcomeNote: document.getElementById('m10PlayOutcomeNote'),
    playOutcomeExpr: document.getElementById('m10PlayOutcomeExpr'),
    playOutcomeActions: document.getElementById('m10PlayOutcomeActions'),
    playShowAllBtn: document.getElementById('m10PlayShowAllBtn'),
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
    resultCard: document.querySelector('#m10Result .m10-result-card'),
    historyBtn: document.getElementById('m10HistoryBtn'),
    historyPopover: document.getElementById('make10HistoryPopover'),
    historyCount: document.getElementById('m10HistoryCount'),
    historyClearBtn: document.getElementById('m10HistoryClearBtn'),
    historyCloseBtn: document.getElementById('m10HistoryCloseBtn'),
    historyOffNote: document.getElementById('m10HistoryOffNote'),
    historyEmpty: document.getElementById('m10HistoryEmpty'),
    historyList: document.getElementById('m10HistoryList'),
    settingsBtn: document.getElementById('m10SettingsBtn'),
    concatSeg: document.getElementById('m10ConcatSeg'),
    squareSeg: document.getElementById('m10SquareSeg'),
    sqrtToggle: document.getElementById('m10SqrtToggle'),
    fracToggle: document.getElementById('m10FracToggle'),
    signalToggle: document.getElementById('m10SignalToggle'),
    hintToggle: document.getElementById('m10HintToggle'),
    historyToggle: document.getElementById('m10HistoryToggle'),
    timerToggle: document.getElementById('m10TimerToggle'),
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
    history: Play.History.loadHistory(global.localStorage),
    playOpen: false,
    playSession: null,
    playSelectedId: null,
    playPendingOp: null,
    playFeedback: '',
    playMatch: null,
    playResultActive: false,
    suppressBlurRecord: false,
    suppressBlurTimer: null,
    currentResult: null,
    renderedCount: 0,
    allOpen: false,
    termCollapsed: false,
    helpTrigger: null,
    lastSolveTrace: null,
    activeRulesOverride: null,
    chronoStatus: 'idle', // 'idle' | 'ready' | 'running' | 'cleared' | 'stopped'
    chronoStartMs: null,
    chronoElapsedMs: null,
    chronoRafId: null,
    chronoIntervalId: null
  };

  function nowMs() {
    return (global.performance && typeof global.performance.now === 'function')
      ? global.performance.now()
      : Date.now();
  }

  function stopChronoLoop() {
    if (state.chronoRafId !== null && typeof global.cancelAnimationFrame === 'function') {
      global.cancelAnimationFrame(state.chronoRafId);
    }
    state.chronoRafId = null;
    if (state.chronoIntervalId !== null) {
      global.clearInterval(state.chronoIntervalId);
    }
    state.chronoIntervalId = null;
  }

  function renderChrono() {
    if (!el.chrono) return;
    const status = state.chronoStatus;
    if (status === 'idle' || state.settings.showTimer === false) {
      el.chrono.hidden = true;
      el.chrono.classList.remove('is-ready', 'is-running', 'is-cleared', 'is-stopped', 'is-capped');
      el.chronoTag.hidden = true;
      el.chronoTag.textContent = '';
      return;
    }

    const ms = status === 'ready'
      ? 0
      : (status === 'running' && state.chronoStartMs !== null
        ? Math.max(0, nowMs() - state.chronoStartMs)
        : (Number.isFinite(state.chronoElapsedMs) ? state.chronoElapsedMs : 0));
    const fmt = Play.formatChrono(ms);

    el.chrono.hidden = false;
    el.chrono.classList.toggle('is-ready', status === 'ready');
    el.chrono.classList.toggle('is-running', status === 'running');
    el.chrono.classList.toggle('is-cleared', status === 'cleared');
    el.chrono.classList.toggle('is-stopped', status === 'stopped');
    el.chrono.classList.toggle('is-capped', status === 'running' && fmt.capped);
    el.chronoMain.textContent = fmt.main;
    el.chronoFrac.textContent = fmt.frac;

    if (status === 'cleared') {
      el.chronoTag.textContent = 'FINISH';
      el.chronoTag.hidden = false;
    } else if (status === 'stopped') {
      el.chronoTag.textContent = 'STOP';
      el.chronoTag.hidden = false;
    } else {
      el.chronoTag.textContent = '';
      el.chronoTag.hidden = true;
    }
  }

  function startChronoTick() {
    stopChronoLoop();
    if (state.chronoStatus !== 'running' || state.settings.showTimer === false) return;
    if (document.hidden) return;

    const tick = () => {
      if (state.chronoStatus !== 'running' || state.settings.showTimer === false || document.hidden) {
        stopChronoLoop();
        return;
      }
      const elapsed = Math.max(0, nowMs() - state.chronoStartMs);
      if (elapsed >= Play.MAX_CHRONO_MS) {
        state.chronoElapsedMs = Play.MAX_CHRONO_MS;
        renderChrono();
        stopChronoLoop();
        return;
      }
      renderChrono();
      if (!prefersReducedMotion() && typeof global.requestAnimationFrame === 'function') {
        if (state.chronoIntervalId !== null) {
          global.clearInterval(state.chronoIntervalId);
          state.chronoIntervalId = null;
        }
        state.chronoRafId = global.requestAnimationFrame(tick);
      }
    };

    if (prefersReducedMotion() || typeof global.requestAnimationFrame !== 'function') {
      tick();
      if (state.chronoStatus === 'running' && (nowMs() - state.chronoStartMs) < Play.MAX_CHRONO_MS) {
        state.chronoIntervalId = global.setInterval(tick, 100);
      }
    } else {
      state.chronoRafId = global.requestAnimationFrame(tick);
    }
  }

  function resetChrono() {
    stopChronoLoop();
    state.chronoStatus = 'idle';
    state.chronoStartMs = null;
    state.chronoElapsedMs = null;
    renderChrono();
  }

  function prepareChronoReady() {
    stopChronoLoop();
    if (state.settings.showTimer === false) {
      resetChrono();
      return;
    }
    state.chronoStatus = 'ready';
    state.chronoStartMs = null;
    state.chronoElapsedMs = 0;
    renderChrono();
  }

  function startChrono() {
    stopChronoLoop();
    if (state.settings.showTimer === false) {
      resetChrono();
      return;
    }
    state.chronoStatus = 'running';
    state.chronoStartMs = nowMs();
    state.chronoElapsedMs = 0;
    renderChrono();
    startChronoTick();
  }

  function finishChrono(mode) {
    if (state.chronoStatus !== 'running') return state.chronoElapsedMs;
    stopChronoLoop();
    const raw = state.chronoStartMs !== null ? Math.max(0, nowMs() - state.chronoStartMs) : 0;
    const clamped = Math.min(Math.round(raw), Play.MAX_CHRONO_MS);
    state.chronoElapsedMs = clamped;
    state.chronoStatus = mode === 'cleared' ? 'cleared' : 'stopped';
    renderChrono();
    return clamped;
  }

  function restoreChronoCleared(ms) {
    stopChronoLoop();
    if (state.settings.showTimer === false || !Number.isFinite(ms) || ms < 0) {
      resetChrono();
      return;
    }
    state.chronoStatus = 'cleared';
    state.chronoStartMs = null;
    state.chronoElapsedMs = Math.min(Math.round(ms), Play.MAX_CHRONO_MS);
    renderChrono();
  }

  function rulesCacheKey(rules) {
    return `${rules.concat}|${rules.allowSqrt ? 1 : 0}|${rules.squareMode}|${rules.allowFractions !== false ? 1 : 0}`;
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
    if (el.playCard) el.playCard.inert = false;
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
    if (el.resultCard) el.resultCard.hidden = false;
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
    state.playResultActive = false;
  }

  /* ======================================================================
   * Interactive Block Workbench & History Helpers
   * ====================================================================== */
  function formatRuleSummary(rulesInput) {
    const r = Solver.normalizeRules(rulesInput);
    const parts = [];
    if (r.concat === 'adjacent') parts.push('連結');
    else if (r.concat === 'free') parts.push('自由連結');
    if (r.allowSqrt) parts.push('√');
    if (r.squareMode === 'consume2') parts.push('x²(2消費)');
    else if (r.squareMode === 'free') parts.push('x²');
    if (!r.allowFractions) {
      return parts.length ? `${parts.join('·')}·整数` : '整数のみ';
    }
    return parts.length ? parts.join('·') : '四則';
  }

  function recordHistory(raw) {
    if (!state.settings.saveHistory) return;
    state.history = Play.History.upsertEntry(state.history, Object.assign({
      timestamp: Date.now()
    }, raw));
    Play.History.saveHistory(global.localStorage, state.history);
    renderHistoryPopover();
  }

  function renderHistoryPopover() {
    el.historyOffNote.hidden = state.settings.saveHistory !== false;
    const list = state.history;
    el.historyCount.textContent = list.length > 0 ? String(list.length) : '';
    el.historyClearBtn.hidden = list.length === 0;
    el.historyEmpty.hidden = list.length > 0;
    el.historyList.textContent = '';

    const statusLabels = {
      played: '自力',
      solved: '解答済',
      unsolved: '解なし',
      pending: '未回答'
    };

    for (let i = 0; i < list.length; i += 1) {
      const entry = list[i];
      const li = document.createElement('li');
      li.className = 'm10-hist-row';

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'm10-hist-main';
      mainBtn.setAttribute('data-hist-id', entry.id);

      const top = document.createElement('div');
      top.className = 'm10-hist-top';

      const digitsSpan = document.createElement('span');
      digitsSpan.className = 'm10-hist-digits';
      digitsSpan.textContent = entry.digits;

      const badge = document.createElement('span');
      badge.className = `m10-hist-badge is-${entry.status}`;
      badge.textContent = statusLabels[entry.status] || '未回答';

      if (entry.source === 'random') {
        const srcSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        srcSvg.setAttribute('class', 'm10-hist-src-ico');
        srcSvg.setAttribute('viewBox', '0 0 24 24');
        srcSvg.setAttribute('fill', 'none');
        srcSvg.setAttribute('stroke', 'currentColor');
        srcSvg.setAttribute('stroke-width', '2');
        srcSvg.setAttribute('stroke-linecap', 'round');
        srcSvg.setAttribute('stroke-linejoin', 'round');
        srcSvg.setAttribute('aria-hidden', 'true');
        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('width', '18');
        rect.setAttribute('height', '18');
        rect.setAttribute('x', '3');
        rect.setAttribute('y', '3');
        rect.setAttribute('rx', '3');
        srcSvg.appendChild(rect);
        for (const [cx, cy] of [['8.5', '8.5'], ['15.5', '15.5'], ['12', '12']]) {
          const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          dot.setAttribute('cx', cx);
          dot.setAttribute('cy', cy);
          dot.setAttribute('r', '1.1');
          dot.setAttribute('fill', 'currentColor');
          dot.setAttribute('stroke', 'none');
          srcSvg.appendChild(dot);
        }
        top.appendChild(digitsSpan);
        top.appendChild(srcSvg);
      } else {
        top.appendChild(digitsSpan);
      }

      const ruleSpan = document.createElement('span');
      ruleSpan.className = 'm10-hist-rule';
      ruleSpan.textContent = formatRuleSummary(entry.rules);

      top.appendChild(badge);
      if (entry.status === 'played' && Number.isFinite(entry.solveTimeMs)) {
        const timeSpan = document.createElement('span');
        timeSpan.className = 'm10-hist-time';
        timeSpan.textContent = `${Play.formatChrono(entry.solveTimeMs).full}s`;
        top.appendChild(timeSpan);
      }
      top.appendChild(ruleSpan);
      mainBtn.appendChild(top);

      if ((entry.status === 'played' || entry.status === 'solved') && entry.expr) {
        const exprLine = document.createElement('span');
        exprLine.className = 'm10-hist-expr';
        exprLine.textContent = `${entry.expr} = 10`;
        mainBtn.appendChild(exprLine);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'm10-hist-del';
      delBtn.setAttribute('data-hist-del', entry.id);
      delBtn.setAttribute('aria-label', `${entry.digits} を削除`);
      delBtn.title = '削除';
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('aria-hidden', 'true');
      const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p1.setAttribute('d', 'M18 6 6 18');
      const p2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p2.setAttribute('d', 'm6 6 12 12');
      svg.appendChild(p1);
      svg.appendChild(p2);
      delBtn.appendChild(svg);

      li.appendChild(mainBtn);
      li.appendChild(delBtn);
      el.historyList.appendChild(li);
    }
  }

  function restoreHistoryEntry(entry) {
    if (!entry) return;
    if (el.historyPopover.classList.contains('open')) {
      el.historyCloseBtn.click();
    }

    cancelActiveRuns();
    resetResultView();
    resetHintView();
    resetPlayView();

    const curRulesKey = Play.rulesKey(getRules(state.settings));
    const targetRulesKey = Play.rulesKey(entry.rules);
    if (curRulesKey !== targetRulesKey) {
      state.settings = Object.assign({}, state.settings, {
        concat: entry.rules.concat,
        allowSqrt: entry.rules.allowSqrt,
        squareMode: entry.rules.squareMode,
        allowFractions: entry.rules.allowFractions !== false
      });
      saveSettings(state.settings);
      syncSettingsControls();
      if (global.KonLabT3 && typeof global.KonLabT3.showToast === 'function') {
        global.KonLabT3.showToast(`ルールを復元: ${formatRuleSummary(entry.rules)}`, 'info');
      }
    }

    state.quizMode = entry.source === 'random';
    el.input.value = entry.digits;
    updateInputUI(entry.digits);
    scheduleSignalCheck();
    scrollToPlateTop(true);

    if (entry.source === 'random' && state.settings.showTimer !== false) {
      if (entry.status === 'played' && Number.isFinite(entry.solveTimeMs)) {
        restoreChronoCleared(entry.solveTimeMs);
      } else if (entry.status === 'pending') {
        startChrono();
      } else {
        resetChrono();
      }
    } else {
      resetChrono();
    }

    const rules = getRules(state.settings);
    if (entry.status === 'pending') {
      return;
    }

    const res = Solver.solveSync(entry.digits, rules, { mode: 'representative' });
    state.currentResult = res;

    if (entry.status === 'played' && entry.expr) {
      el.result.hidden = false;
      if (el.resultCard) el.resultCard.hidden = false;
      el.stageBadge.textContent = '自力クリア';
      el.stageBadge.className = 't3-badge m10-stage-badge is-l1';
      el.resultNote.hidden = true;
      el.exprMain.classList.remove('is-unsolved');
      el.exprMain.textContent = `${entry.expr} = 10`;
      el.exprBreakdown.hidden = true;
      el.exprBreakdown.textContent = '';
      el.unsolvedActions.hidden = true;
      el.allWrap.hidden = !res.solved;
      el.allToggleBtn.hidden = false;
      el.allToggleBtn.disabled = false;
      el.allCancelBtn.hidden = true;
      updateAllSolutionsButtonText(res);
      updateNextBar();
      return;
    }

    renderResultCard(res, rules, false);
  }

  function closePlayCardOnly() {
    state.playOpen = false;
    el.playCard.hidden = true;
    el.playBtn.classList.remove('is-active');
    el.playBtn.setAttribute('aria-expanded', 'false');
  }

  function resetPlayView() {
    closePlayCardOnly();
    state.playSession = null;
    state.playSelectedId = null;
    state.playPendingOp = null;
    state.playFeedback = '';
    state.playMatch = null;
    if (state.playResultActive) {
      state.playResultActive = false;
      state.allOpen = false;
      el.result.hidden = true;
      if (el.resultCard) el.resultCard.hidden = false;
      el.allWrap.hidden = true;
      el.allPanel.hidden = true;
      el.allCancelBtn.hidden = true;
      el.nextBar.hidden = true;
    }
    el.playShowAllBtn.disabled = false;
    el.playSteps.hidden = true;
    el.playSteps.textContent = '';
    el.playBlocks.textContent = '';
    el.playFeedback.hidden = true;
    el.playFeedback.textContent = '';
    el.playOutcome.hidden = true;
    el.playOutcomeActions.hidden = true;
    el.playUndoBtn.disabled = true;
    el.playResetBtn.disabled = true;
  }

  function syncPlaySelection() {
    const s = state.playSession;
    if (!s) {
      state.playSelectedId = null;
      state.playPendingOp = null;
      return;
    }
    if (s.blocks.length === 1) {
      state.playSelectedId = Play.getAutoSelectTileId(s);
      state.playPendingOp = null;
      return;
    }
    if (state.playSelectedId !== null && !Play.findTile(s, state.playSelectedId)) {
      state.playSelectedId = Play.getAutoSelectTileId(s);
      state.playPendingOp = null;
    }
  }

  function renderPlayCard() {
    const s = state.playSession;
    if (!state.playOpen || !s) return;

    syncPlaySelection();

    const rules = s.rules;
    const hasConcat = rules.concat !== 'none';
    const hasSqrt = rules.allowSqrt;
    const hasSq = rules.squareMode !== 'off';
    el.playExtOps.hidden = !(hasConcat || hasSqrt || hasSq);
    el.opConcat.hidden = !hasConcat;
    el.opSqrt.hidden = !hasSqrt;
    el.opSq.hidden = !hasSq;

    el.playUndoBtn.disabled = s.undoStack.length === 0;
    el.playResetBtn.disabled = s.steps.length === 0;

    // Status text
    if (s.outcome && s.outcome.status === 'solved') {
      el.playStatus.textContent = `${s.steps.length} 手で完成`;
    } else if (s.outcome && s.outcome.status === 'not_ten') {
      el.playStatus.textContent = `結果 ${s.outcome.valueText}`;
    } else if (s.outcome && s.outcome.status === 'can_unary') {
      el.playStatus.textContent = '√ / x² が使えます';
    } else if (state.playSelectedId !== null && state.playPendingOp !== null) {
      el.playStatus.textContent = '2つ目の数字を選ぶ';
    } else if (state.playSelectedId !== null) {
      el.playStatus.textContent = '記号を選ぶ';
    } else {
      el.playStatus.textContent = `残り ${s.blocks.length} 枚`;
    }

    // Steps strip
    el.playSteps.textContent = '';
    if (s.steps.length > 0) {
      for (let i = 0; i < s.steps.length; i += 1) {
        const chip = document.createElement('span');
        chip.className = 'm10-play-step-chip';
        chip.textContent = s.steps[i].text;
        el.playSteps.appendChild(chip);
      }
      el.playSteps.hidden = false;
    } else {
      el.playSteps.hidden = true;
    }

    // Blocks grid
    el.playBlocks.style.setProperty('--m10-cols', String(Math.max(1, Math.min(4, s.blocks.length))));
    el.playBlocks.textContent = '';
    const selectedTile = state.playSelectedId !== null ? Play.findTile(s, state.playSelectedId) : null;

    for (let i = 0; i < s.blocks.length; i += 1) {
      const tile = s.blocks[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'm10-block';
      btn.setAttribute('data-tile-id', String(tile.id));
      btn.setAttribute('aria-pressed', String(tile.id === state.playSelectedId));

      if (tile.id === state.playSelectedId) btn.classList.add('is-selected');
      if (tile.id === s.lastMergedId) btn.classList.add('is-merged');
      if (s.outcome && s.outcome.status === 'solved') btn.classList.add('is-solved');
      else if (s.outcome && s.outcome.status === 'not_ten') btn.classList.add('is-not-ten');

      if (selectedTile && state.playPendingOp === 'concat' && tile.id !== selectedTile.id) {
        if (!Play.canConcatPair(selectedTile, tile, rules).ok) {
          btn.classList.add('is-dim');
        }
      }

      const valSpan = document.createElement('span');
      valSpan.className = 'm10-block-val';
      if (tile.label.length >= 6) valSpan.classList.add('is-tiny');
      else if (tile.label.length >= 4) valSpan.classList.add('is-compact');
      valSpan.textContent = tile.label;
      btn.appendChild(valSpan);

      if (tile.origin) {
        const originSpan = document.createElement('span');
        originSpan.className = 'm10-block-origin';
        originSpan.textContent = tile.origin;
        btn.appendChild(originSpan);
      }

      const ariaOrigin = tile.origin ? ` (${tile.origin})` : '';
      btn.setAttribute('aria-label', `${tile.label}${ariaOrigin}`);
      el.playBlocks.appendChild(btn);
    }

    // Operators enable/active state
    const allowed = state.playSelectedId !== null
      ? Play.getAllowedOpsForTile(s, state.playSelectedId)
      : { bin: false, concat: false, sqrt: false, sq: false };
    el.playOps.querySelectorAll('.m10-op-btn').forEach((btn) => {
      const op = btn.getAttribute('data-play-op');
      let enabled = false;
      if (op === 'concat') enabled = allowed.concat;
      else if (op === 'sqrt') enabled = allowed.sqrt;
      else if (op === 'sq') enabled = allowed.sq;
      else enabled = allowed.bin;
      btn.disabled = !enabled;
      const isActive = op === state.playPendingOp;
      btn.classList.toggle('is-active', isActive);
      if (op !== 'sqrt' && op !== 'sq') {
        btn.setAttribute('aria-pressed', String(isActive));
      }
    });

    // Inline feedback
    if (state.playFeedback) {
      el.playFeedback.textContent = state.playFeedback;
      el.playFeedback.hidden = false;
    } else {
      el.playFeedback.textContent = '';
      el.playFeedback.hidden = true;
    }

    // Outcome panel
    el.playOutcome.classList.remove('is-solved', 'is-not-ten');
    el.playOutcomeNote.hidden = true;
    el.playOutcomeActions.hidden = true;

    if (s.outcome && s.outcome.status === 'solved') {
      el.playOutcome.hidden = false;
      el.playOutcome.classList.add('is-solved');
      el.playOutcomeBadge.textContent = '10 完成';
      el.playOutcomeBadge.className = 't3-badge m10-stage-badge is-l1';
      el.playOutcomeExpr.textContent = `${s.outcome.expr} = 10`;

      const notes = [];
      if (state.quizMode && state.settings.showTimer !== false && state.chronoStatus === 'cleared' && Number.isFinite(state.chronoElapsedMs)) {
        notes.push(`${Play.formatChrono(state.chronoElapsedMs).full}s`);
      }
      if (state.playMatch) {
        if (state.playMatch.isRepresentative) notes.push('代表解と一致');
        else if (state.playMatch.hasShallower) notes.push('四則・より浅い別解あり');
        if (state.playMatch.shallowTotal > 1) notes.push(`全 ${state.playMatch.shallowTotal} 通り以上`);
      }
      if (notes.length > 0) {
        el.playOutcomeNote.textContent = notes.join(' · ');
        el.playOutcomeNote.hidden = false;
      }
      el.playOutcomeActions.hidden = false;
    } else if (s.outcome && s.outcome.status === 'not_ten') {
      el.playOutcome.hidden = false;
      el.playOutcome.classList.add('is-not-ten');
      el.playOutcomeBadge.textContent = `${s.outcome.valueText} ≠ 10`;
      el.playOutcomeBadge.className = 't3-badge m10-stage-badge is-ext';
      el.playOutcomeExpr.textContent = `${s.outcome.expr} = ${s.outcome.valueText}`;
    } else {
      el.playOutcome.hidden = true;
    }
  }

  function afterPlayMutation() {
    state.playMatch = null;
    const s = state.playSession;
    if (s && s.outcome && s.outcome.status === 'solved') {
      if (state.quizMode && state.settings.showTimer !== false && state.chronoStatus === 'running') {
        finishChrono('cleared');
      }
      const recordedTime = (state.quizMode && state.settings.showTimer !== false && state.chronoStatus === 'cleared' && Number.isFinite(state.chronoElapsedMs))
        ? state.chronoElapsedMs
        : null;
      state.playMatch = Play.matchWithSolver(s.outcome, s.digits, s.rules);
      recordHistory({
        digits: s.digits,
        rules: s.rules,
        source: state.quizMode ? 'random' : 'manual',
        status: 'played',
        expr: s.outcome.expr,
        stage: s.outcome.stage,
        solveTimeMs: recordedTime
      });
      state.playResultActive = true;
      el.result.hidden = false;
      if (el.resultCard) el.resultCard.hidden = true;
      el.allWrap.hidden = true;
      updateNextBar();
    } else if (state.playResultActive) {
      state.playResultActive = false;
      state.allOpen = false;
      if (state.allAbort) {
        state.allAbort.abort();
        state.allAbort = null;
      }
      el.result.hidden = true;
      if (el.resultCard) el.resultCard.hidden = false;
      el.allWrap.hidden = true;
      el.allPanel.hidden = true;
      el.allCancelBtn.hidden = true;
      el.playShowAllBtn.disabled = false;
      el.nextBar.hidden = true;
    }
  }

  function handlePlayToggle() {
    if (!state.normalized.ok) return;
    el.input.blur();
    closeSignalLegend();

    if (state.playOpen) {
      closePlayCardOnly();
      return;
    }

    const digits = state.normalized.digits;
    const rules = getRules(state.settings);
    recordHistory({
      digits,
      rules,
      source: state.quizMode ? 'random' : 'manual',
      status: 'pending'
    });

    if (!state.playSession || state.playSession.digits !== digits || Play.rulesKey(state.playSession.rules) !== Play.rulesKey(rules)) {
      state.playSession = Play.createSession(digits, rules);
      state.playSelectedId = null;
      state.playPendingOp = null;
      state.playFeedback = '';
      state.playMatch = null;
    }

    state.playOpen = true;
    el.playCard.hidden = false;
    el.playBtn.classList.add('is-active');
    el.playBtn.setAttribute('aria-expanded', 'true');
    renderPlayCard();
    scrollToElement(el.playCard, 'smooth');
  }

  function handlePlayTileClick(tileId) {
    const s = state.playSession;
    if (!s) return;
    state.playFeedback = '';

    if (s.blocks.length === 1) {
      renderPlayCard();
      return;
    }

    if (state.playSelectedId !== null && state.playPendingOp !== null) {
      if (tileId === state.playSelectedId) {
        state.playSelectedId = null;
        state.playPendingOp = null;
        renderPlayCard();
        return;
      }
      const res = state.playPendingOp === 'concat'
        ? Play.applyConcat(s, state.playSelectedId, tileId)
        : Play.applyBinary(s, state.playSelectedId, state.playPendingOp, tileId);
      if (!res.ok) {
        state.playFeedback = res.error || '計算できません';
        renderPlayCard();
        return;
      }
      state.playSession = res.session;
      state.playSelectedId = Play.getAutoSelectTileId(res.session);
      state.playPendingOp = null;
      afterPlayMutation();
      renderPlayCard();
      return;
    }

    if (state.playSelectedId === tileId) {
      state.playSelectedId = null;
    } else {
      state.playSelectedId = tileId;
      state.playPendingOp = null;
    }
    renderPlayCard();
  }

  function handlePlayOpClick(op) {
    const s = state.playSession;
    if (!s) return;
    state.playFeedback = '';

    if (state.playSelectedId === null) {
      if (s.blocks.length === 1) {
        state.playSelectedId = s.blocks[0].id;
      } else {
        state.playFeedback = '先に数字ブロックを選んでください';
        renderPlayCard();
        return;
      }
    }

    if (op === 'sqrt' || op === 'sq') {
      const res = Play.applyUnary(s, state.playSelectedId, op);
      if (!res.ok) {
        state.playFeedback = res.error || '適用できません';
        renderPlayCard();
        return;
      }
      state.playSession = res.session;
      state.playSelectedId = Play.getAutoSelectTileId(res.session);
      state.playPendingOp = null;
      afterPlayMutation();
      renderPlayCard();
      return;
    }

    state.playPendingOp = state.playPendingOp === op ? null : op;
    renderPlayCard();
  }

  function handlePlayUndo() {
    if (!state.playSession || state.playSession.undoStack.length === 0) return;
    state.playSession = Play.undo(state.playSession);
    state.playSelectedId = Play.getAutoSelectTileId(state.playSession);
    state.playPendingOp = null;
    state.playFeedback = '';
    afterPlayMutation();
    renderPlayCard();
  }

  function handlePlayReset() {
    if (!state.playSession) return;
    state.playSession = Play.reset(state.playSession);
    state.playSelectedId = null;
    state.playPendingOp = null;
    state.playFeedback = '';
    afterPlayMutation();
    renderPlayCard();
  }

  function handlePlayShowAll() {
    if (!state.playSession) return;
    if (state.allAbort) return;
    const digits = state.playSession.digits;
    const rules = state.playSession.rules;
    const sameProblem = state.currentResult
      && state.currentResult.digits === digits
      && Play.rulesKey(state.currentResult.rules) === Play.rulesKey(rules);
    if (state.allOpen && sameProblem && !el.allPanel.hidden) {
      scrollToElement(el.allPanel, 'smooth');
      return;
    }
    const res = sameProblem ? state.currentResult : Solver.solveSync(digits, rules, { mode: 'representative' });
    state.currentResult = res;
    state.activeRulesOverride = null;
    state.playResultActive = true;
    el.result.hidden = false;
    if (el.resultCard) el.resultCard.hidden = true;
    el.allWrap.hidden = false;
    el.allToggleBtn.hidden = false;
    el.allToggleBtn.disabled = false;
    updateAllSolutionsButtonText(res);
    updateNextBar();
    handleToggleAllSolutions();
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
      el.hintUnsolvedText.textContent = hasExt
        ? '現在のルールでは解なし'
        : (session.rules.allowFractions ? '四則のみでは解なし' : '整数四則では解なし');
      const userRules = getRules(state.settings);
      const canExpand = !session.isTempExt && (userRules.concat === 'none' || !userRules.allowSqrt || userRules.squareMode === 'off' || !userRules.allowFractions);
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

    recordHistory({
      digits,
      rules: baseRules,
      source: state.quizMode ? 'random' : 'manual',
      status: 'pending'
    });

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
      el.legendYellowText.textContent = rules.allowFractions ? '÷ · 分数' : '÷ · 負数';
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
      if (subTier === 'advanced') {
        aria = getRules(state.settings).allowFractions ? '黄: ÷ や分数・負数が必要' : '黄: ÷ や負数が必要';
      } else {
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
    el.playBtn.disabled = !norm.ok;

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
    resetChrono();
    cancelActiveRuns();
    resetResultView();
    resetHintView();
    resetPlayView();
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
    el.fracToggle.checked = s.allowFractions !== false;
    el.signalToggle.checked = s.showSignal;
    el.hintToggle.checked = s.showHint !== false;
    el.historyToggle.checked = s.saveHistory !== false;
    el.timerToggle.checked = s.showTimer !== false;
    el.instantToggle.checked = s.instantReveal;
    setRadioUI(el.randDigitsSeg, 'data-digits', s.randomDigits);
    setRadioUI(el.randDiffSeg, 'data-diff', s.randomDifficulty);
  }

  function finalizeInterruptedSpin() {
    updateInputUI(el.input.value);
    if (state.normalized.ok) {
      const rules = getRules(state.settings);
      recordHistory({
        digits: state.normalized.digits,
        rules,
        source: state.quizMode ? 'random' : 'manual',
        status: 'pending'
      });
      if (state.playOpen) {
        state.playSession = Play.createSession(state.normalized.digits, rules);
        state.playSelectedId = null;
        state.playPendingOp = null;
        state.playFeedback = '';
        state.playMatch = null;
        renderPlayCard();
      }
      if (state.quizMode && state.settings.showTimer !== false) {
        startChrono();
      } else {
        resetChrono();
      }
    } else {
      resetChrono();
    }
  }

  function applySettingsChange(patch, opts) {
    const wasSpinning = el.plate.classList.contains('is-spinning');
    state.settings = Object.assign({}, state.settings, patch);
    saveSettings(state.settings);
    syncSettingsControls();
    cancelActiveRuns();
    if (!(opts && opts.preserveResult)) {
      resetChrono();
      resetResultView();
      resetHintView();
      resetPlayView();
    } else if (wasSpinning) {
      finalizeInterruptedSpin();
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
      const canExpand = !isTempExt && (userRules.concat === 'none' || !userRules.allowSqrt || userRules.squareMode === 'off' || !userRules.allowFractions);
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
    if (!isTempExt) {
      recordHistory({
        digits: result.digits,
        rules,
        source: state.quizMode ? 'random' : 'manual',
        status: result.solved ? 'solved' : 'unsolved',
        expr: result.solved && result.representative ? result.representative.expr : null,
        stage: result.solved ? result.shallowestStage : null
      });
    }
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

    if (state.chronoStatus === 'running') {
      finishChrono('stopped');
    }

    cancelActiveRuns();
    resetResultView();
    resetHintView();
    closePlayCardOnly();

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

    const digits = (state.currentResult && state.currentResult.digits) || state.normalized.digits;
    const cacheKey = `${digits}::${rulesCacheKey(rules)}`;
    const runId = state.activeRunId;
    const abortCtrl = new AbortController();
    state.allAbort = abortCtrl;

    el.allToggleBtn.disabled = true;
    if (el.playShowAllBtn) el.playShowAllBtn.disabled = true;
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
      if (el.playShowAllBtn) el.playShowAllBtn.disabled = false;
      el.allCancelBtn.hidden = true;
      updateAllSolutionsButtonText(state.currentResult);
      return;
    }

    if (state.activeRunId !== runId) return;
    state.allAbort = null;
    el.allToggleBtn.disabled = false;
    if (el.playShowAllBtn) el.playShowAllBtn.disabled = false;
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
      recordHistory({
        digits: prob.digits,
        rules,
        source: 'random',
        status: 'pending'
      });
      if (state.playOpen) {
        state.playSession = Play.createSession(prob.digits, rules);
        state.playSelectedId = null;
        state.playPendingOp = null;
        state.playFeedback = '';
        state.playMatch = null;
        renderPlayCard();
      }
      startChrono();
    };

    if (prefersReducedMotion() || state.settings.instantReveal) {
      finishPick();
      return;
    }

    // While spinning, keep action buttons & play board inactive
    el.solveBtn.disabled = true;
    el.hintBtn.disabled = true;
    el.playBtn.disabled = true;
    prepareChronoReady();
    if (state.settings.showSignal) setSignalVisual('pending', null);
    playRoulette(prob.digits, finishPick);
    if (el.playCard && state.playOpen) el.playCard.inert = true;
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
    resetChrono();
    cancelActiveRuns();
    resetResultView();
    resetHintView();
    resetPlayView();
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
    const blurSkipTargets = [el.clearBtn, el.randomBtn, el.settingsBtn, el.historyBtn, el.helpBtn].filter(Boolean);
    const markSuppressBlur = () => {
      state.suppressBlurRecord = true;
      if (state.suppressBlurTimer != null) global.clearTimeout(state.suppressBlurTimer);
      state.suppressBlurTimer = global.setTimeout(() => {
        state.suppressBlurRecord = false;
        state.suppressBlurTimer = null;
      }, 250);
    };
    blurSkipTargets.forEach((btn) => {
      btn.addEventListener('pointerdown', markSuppressBlur);
    });

    el.input.addEventListener('focus', () => {
      if (el.plate.classList.contains('is-spinning')) {
        stopRoulette();
        finalizeInterruptedSpin();
        scheduleSignalCheck();
      }
    });
    el.input.addEventListener('input', handleInputChange);
    el.input.addEventListener('blur', (e) => {
      const skip = state.suppressBlurRecord
        || (e && e.relatedTarget && blurSkipTargets.includes(e.relatedTarget));
      state.suppressBlurRecord = false;
      if (state.suppressBlurTimer != null) {
        global.clearTimeout(state.suppressBlurTimer);
        state.suppressBlurTimer = null;
      }
      if (skip) return;
      if (state.normalized.ok && !el.plate.classList.contains('is-spinning')) {
        recordHistory({
          digits: state.normalized.digits,
          rules: getRules(state.settings),
          source: state.quizMode ? 'random' : 'manual',
          status: 'pending'
        });
      }
    });
    el.input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        el.input.blur();
      }
    });

    el.clearBtn.addEventListener('click', () => {
      state.quizMode = false;
      resetChrono();
      cancelActiveRuns();
      resetResultView();
      resetHintView();
      resetPlayView();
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

    el.playBtn.addEventListener('click', handlePlayToggle);
    el.playUndoBtn.addEventListener('click', handlePlayUndo);
    el.playResetBtn.addEventListener('click', handlePlayReset);
    el.playCloseBtn.addEventListener('click', () => {
      closePlayCardOnly();
      if (el.playBtn && !el.playBtn.hidden) {
        el.playBtn.focus({ preventScroll: true });
      }
    });
    el.playBlocks.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tile-id]');
      if (!btn) return;
      handlePlayTileClick(Number(btn.getAttribute('data-tile-id')));
    });
    el.playOps.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-play-op]');
      if (!btn || btn.disabled) return;
      handlePlayOpClick(btn.getAttribute('data-play-op'));
    });
    el.playShowAllBtn.addEventListener('click', handlePlayShowAll);

    el.historyList.addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-hist-del]');
      if (delBtn) {
        const id = delBtn.getAttribute('data-hist-del');
        state.history = Play.History.removeEntry(state.history, id);
        Play.History.saveHistory(global.localStorage, state.history);
        renderHistoryPopover();
        return;
      }
      const mainBtn = e.target.closest('[data-hist-id]');
      if (mainBtn) {
        const id = mainBtn.getAttribute('data-hist-id');
        const entry = state.history.find((item) => item.id === id);
        if (entry) restoreHistoryEntry(entry);
      }
    });
    el.historyClearBtn.addEventListener('click', () => {
      state.history = Play.History.clearHistory();
      Play.History.saveHistory(global.localStorage, state.history);
      renderHistoryPopover();
    });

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
      renderAllSolutionsPanel(state.currentResult, state.activeRulesOverride || getRules(state.settings), false);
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
          return;
        }
        if (e.defaultPrevented || document.querySelector('.t3-floating-popover.open')) {
          return;
        }
        if (!el.signalLegend.hidden) {
          closeSignalLegend();
          el.signalBtn.focus({ preventScroll: true });
        } else if (!el.hintCard.hidden) {
          closeHintCardOnly();
          el.hintBtn.focus({ preventScroll: true });
        } else if (!el.playCard.hidden) {
          closePlayCardOnly();
          el.playBtn.focus({ preventScroll: true });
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
    el.fracToggle.addEventListener('change', () => {
      applySettingsChange({ allowFractions: el.fracToggle.checked });
    });
    el.signalToggle.addEventListener('change', () => {
      applySettingsChange({ showSignal: el.signalToggle.checked }, { preserveResult: true });
    });
    el.hintToggle.addEventListener('change', () => {
      applySettingsChange({ showHint: el.hintToggle.checked }, { preserveResult: true });
    });
    el.historyToggle.addEventListener('change', () => {
      applySettingsChange({ saveHistory: el.historyToggle.checked }, { preserveResult: true });
      renderHistoryPopover();
    });
    el.timerToggle.addEventListener('change', () => {
      applySettingsChange({ showTimer: el.timerToggle.checked }, { preserveResult: true });
      if (!el.timerToggle.checked) {
        resetChrono();
      }
      if (state.playOpen) {
        renderPlayCard();
      }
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

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stopChronoLoop();
      } else if (state.chronoStatus === 'running' && state.settings.showTimer !== false) {
        renderChrono();
        startChronoTick();
      }
    });

    global.addEventListener('pagehide', () => {
      stopChronoLoop();
      cancelActiveRuns();
    });
  }

  function init() {
    syncSettingsControls();
    updateSignalVisibility();
    updateHintVisibility();
    renderHistoryPopover();
    updateInputUI(el.input.value);
    bindEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
