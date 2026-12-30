/* Make 10 Mini App UI Controller v3.5.0 */
(function (global) {
  'use strict';

  const APP_VERSION = '3.5.0';
  const SETTINGS_KEY = 'make10:settings:v1';
  const PAGE_SIZE = 50;
  const PLAYBACK_STEP_MS = 38;
  const MAX_PLAYBACK_LINES = 16;

  const Solver = global.Make10Solver;
  if (!Solver) {
    console.error('[Make 10] Make10Solver is not loaded.');
    return;
  }

  const DEFAULT_SETTINGS = {
    concat: 'adjacent',
    allowSqrt: true,
    allowSquare: true,
    showSignal: false,
    instantReveal: false,
    randomDigits: 4,
    randomIncludeUnsolvable: false
  };

  function loadSettings() {
    try {
      const raw = global.localStorage.getItem(SETTINGS_KEY);
      if (!raw) return Object.assign({}, DEFAULT_SETTINGS);
      const parsed = JSON.parse(raw);
      return {
        concat: ['none', 'adjacent', 'free'].includes(parsed.concat) ? parsed.concat : 'adjacent',
        allowSqrt: parsed.allowSqrt !== false,
        allowSquare: parsed.allowSquare !== false,
        showSignal: parsed.showSignal === true,
        instantReveal: parsed.instantReveal === true,
        randomDigits: [2, 3, 4].includes(Number(parsed.randomDigits)) ? Number(parsed.randomDigits) : 4,
        randomIncludeUnsolvable: parsed.randomIncludeUnsolvable === true
      };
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
      allowSquare: settings.allowSquare
    });
  }

  function prefersReducedMotion() {
    return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  // DOM refs
  const el = {
    plate: document.getElementById('m10Plate'),
    input: document.getElementById('m10DigitInput'),
    clearBtn: document.getElementById('m10ClearBtn'),
    feedback: document.getElementById('m10InputFeedback'),
    signalWrap: document.getElementById('m10SignalWrap'),
    signalBtn: document.getElementById('m10SignalBtn'),
    lampGreen: document.getElementById('m10LampGreen'),
    lampYellow: document.getElementById('m10LampYellow'),
    lampRed: document.getElementById('m10LampRed'),
    signalLegend: document.getElementById('m10SignalLegend'),
    signalLegendStatus: document.getElementById('m10SignalLegendStatus'),
    solveBtn: document.getElementById('m10SolveBtn'),
    randomBtn: document.getElementById('m10RandomBtn'),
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
    openRulesBtn: document.getElementById('m10OpenRulesBtn'),
    nextAfterUnsolvedBtn: document.getElementById('m10NextAfterUnsolvedBtn'),
    allWrap: document.getElementById('m10AllWrap'),
    allToggleBtn: document.getElementById('m10AllToggleBtn'),
    allCancelBtn: document.getElementById('m10AllCancelBtn'),
    allPanel: document.getElementById('m10AllPanel'),
    allSummary: document.getElementById('m10AllSummary'),
    allGroups: document.getElementById('m10AllGroups'),
    allMoreWrap: document.getElementById('m10AllMoreWrap'),
    allMoreBtn: document.getElementById('m10AllMoreBtn'),
    settingsBtn: document.getElementById('m10SettingsBtn'),
    settingsPopover: document.getElementById('make10SettingsPopover'),
    concatSeg: document.getElementById('m10ConcatSeg'),
    sqrtToggle: document.getElementById('m10SqrtToggle'),
    squareToggle: document.getElementById('m10SquareToggle'),
    signalToggle: document.getElementById('m10SignalToggle'),
    instantToggle: document.getElementById('m10InstantToggle'),
    randDigitsSeg: document.getElementById('m10RandDigitsSeg'),
    randUnsolvableToggle: document.getElementById('m10RandUnsolvableToggle'),
    helpBtn: document.getElementById('m10HelpBtn'),
    helpModal: document.getElementById('make10HelpModal'),
    scrollArea: document.getElementById('t3-main-content')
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
    signalCache: new Map(),
    signalTimer: null,
    signalState: 'idle', // idle | pending | green | yellow | red | error
    signalStage: null,
    currentResult: null, // result from solveAsync (representative or all)
    renderedCount: 0,
    allOpen: false,
    termCollapsed: false,
    helpTrigger: null,
    lastSolveCacheHit: false,
    lastSolveTrace: null // { digits, rulesKey, events, result }
  };

  function rulesCacheKey(rules) {
    return `${rules.concat}|${rules.allowSqrt ? 1 : 0}|${rules.allowSquare ? 1 : 0}`;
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
    return `${stage} ${label}`;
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
    state.renderedCount = 0;
    state.allOpen = false;
    state.termCollapsed = false;
    state.lastSolveCacheHit = false;

    el.terminal.hidden = true;
    el.termLines.textContent = '';
    el.termMeta.textContent = '';
    el.termDot.className = 'm10-term-dot';
    el.skipBtn.hidden = true;
    el.termToggleBtn.hidden = true;
    el.termToggleBtn.setAttribute('aria-expanded', 'true');
    el.termToggleBtn.textContent = '閉じる';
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
    el.allToggleBtn.textContent = 'すべての解を見る';
    el.allToggleBtn.setAttribute('aria-expanded', 'false');
    el.allCancelBtn.hidden = true;
    el.allPanel.hidden = true;
    el.allSummary.textContent = '';
    el.allGroups.textContent = '';
    el.allMoreWrap.hidden = true;
  }

  function setSignalVisual(status, stage) {
    state.signalState = status;
    state.signalStage = stage || null;

    el.lampGreen.classList.toggle('is-on', status === 'green');
    el.lampYellow.classList.toggle('is-on', status === 'yellow');
    el.lampRed.classList.toggle('is-on', status === 'red');
    el.signalBtn.classList.toggle('is-pending', status === 'pending');

    let aria = '解ける段階の信号（未判定）';
    let legendNote = '未判定（2〜4桁を入力してください）';
    if (status === 'pending') {
      aria = '解ける段階を判定中';
      legendNote = '現在の状態: 判定中';
    } else if (status === 'green') {
      aria = '緑: 四則演算だけで解けます';
      legendNote = '現在の状態: 緑（L1 四則のみ）';
    } else if (status === 'yellow') {
      const rules = getRules(state.settings);
      const stLabel = stage ? stageBadgeText(stage, rules) : '拡張ルール';
      aria = `黄: 拡張ルール（${stLabel}）で解けます`;
      legendNote = `現在の状態: 黄（${stLabel}）`;
    } else if (status === 'red') {
      aria = '赤: 現在のルールを全探索して解なし';
      legendNote = '現在の状態: 赤（許可範囲で解なし）';
    } else if (status === 'error') {
      aria = '判定エラー（解なしとは未確定）';
      legendNote = '現在の状態: 判定エラー';
    }
    el.signalBtn.setAttribute('aria-label', aria);
    el.signalLegendStatus.textContent = legendNote;
  }

  function closeSignalLegend() {
    el.signalLegend.hidden = true;
    el.signalBtn.setAttribute('aria-expanded', 'false');
  }

  function updateSignalVisibility() {
    const show = state.settings.showSignal;
    el.signalWrap.hidden = !show;
    if (!show) {
      closeSignalLegend();
      setSignalVisual('idle', null);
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
      setSignalVisual('idle', null);
      return;
    }

    const digits = state.normalized.digits;
    const rules = getRules(state.settings);
    const cacheKey = `${digits}::${rulesCacheKey(rules)}`;
    if (state.signalCache.has(cacheKey)) {
      const cached = state.signalCache.get(cacheKey);
      setSignalVisual(cached.signal, cached.shallowestStage);
      return;
    }

    setSignalVisual('pending', null);
    const expectedRun = state.activeRunId;
    state.signalTimer = global.setTimeout(() => {
      state.signalTimer = null;
      if (state.activeRunId !== expectedRun || !state.settings.showSignal) return;
      if (!state.normalized.ok || state.normalized.digits !== digits) return;
      try {
        const check = Solver.checkSolvability(digits, rules);
        if (state.activeRunId !== expectedRun) return;
        state.signalCache.set(cacheKey, check);
        setSignalVisual(check.signal, check.shallowestStage);
      } catch (_) {
        if (state.activeRunId !== expectedRun) return;
        setSignalVisual('error', null);
      }
    }, 60);
  }

  function updateInputUI(rawValue) {
    const raw = typeof rawValue === 'string' ? rawValue : el.input.value;
    const hasText = raw.length > 0;
    el.clearBtn.hidden = !hasText;

    const norm = Solver.normalizeInput(raw);
    state.normalized = norm;
    el.solveBtn.disabled = !norm.ok;

    let feedbackMsg = '';
    let isInvalid = false;
    if (!norm.ok) {
      if (norm.reason === 'invalid_chars') {
        feedbackMsg = '数字（0〜9）と区切り記号（空白・ハイフン）のみ入力できます。';
        isInvalid = true;
      } else if (norm.reason === 'too_long') {
        feedbackMsg = `現在${norm.digits.length}桁です。2〜4桁で入力してください。`;
        isInvalid = true;
      } else if (norm.reason === 'too_short') {
        feedbackMsg = '2〜4桁で入力してください。';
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

    el.randomBtn.textContent = state.quizMode ? '次の問題' : 'ランダム';
  }

  function handleInputChange() {
    state.quizMode = false;
    cancelActiveRuns();
    resetResultView();
    updateInputUI(el.input.value);
    scheduleSignalCheck();
  }

  function syncSettingsControls() {
    const s = state.settings;
    el.concatSeg.querySelectorAll('[role="radio"]').forEach((btn) => {
      const active = btn.getAttribute('data-concat') === s.concat;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
      btn.setAttribute('tabindex', active ? '0' : '-1');
    });
    el.sqrtToggle.checked = s.allowSqrt;
    el.squareToggle.checked = s.allowSquare;
    el.signalToggle.checked = s.showSignal;
    el.instantToggle.checked = s.instantReveal;
    el.randDigitsSeg.querySelectorAll('[role="radio"]').forEach((btn) => {
      const active = Number(btn.getAttribute('data-digits')) === s.randomDigits;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
      btn.setAttribute('tabindex', active ? '0' : '-1');
    });
    el.randUnsolvableToggle.checked = s.randomIncludeUnsolvable;
  }

  function applySettingsChange(patch, opts) {
    state.settings = Object.assign({}, state.settings, patch);
    saveSettings(state.settings);
    syncSettingsControls();
    cancelActiveRuns();
    if (!(opts && opts.preserveResult)) {
      resetResultView();
    }
    scheduleSignalCheck();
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
    } else if (entry.kind === 'hit') {
      li.classList.add('is-hit');
    } else if (entry.kind === 'miss') {
      li.classList.add('is-miss');
    } else {
      li.classList.add('is-expr');
    }

    const tag = document.createElement('span');
    tag.className = 'm10-term-tag';
    tag.textContent = entry.tag;

    const text = document.createElement('span');
    text.className = 'm10-term-text';
    text.textContent = entry.text;

    li.appendChild(tag);
    li.appendChild(text);
    el.termLines.appendChild(li);

    if (el.termBody && !el.termBody.hidden) {
      el.termBody.scrollTop = el.termBody.scrollHeight;
    }
  }

  function buildPlaybackEntries(events, rules, isCached) {
    const entries = [];
    const sampleEvents = [];
    const stageMap = new Map();

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (ev.type === 'stage_start') {
        const label = ev.label || (Solver.getStageLabel ? Solver.getStageLabel(ev.stage, rules) : ev.stage);
        entries.push({ kind: 'stage', tag: ev.stage, text: `${label}を探索${isCached ? '（キャッシュ済）' : ''}` });
      } else if (ev.type === 'eval_sample') {
        if (ev.isHit) {
          entries.push({ kind: 'hit', tag: '一致', text: `${ev.expr} = ${ev.valueText}` });
        } else {
          sampleEvents.push(ev);
          if (sampleEvents.length <= MAX_PLAYBACK_LINES) {
            entries.push({ kind: 'expr', tag: ev.stage, text: `${ev.expr} = ${ev.valueText}` });
          }
        }
      } else if (ev.type === 'stage_complete') {
        stageMap.set(ev.stage, ev);
        if (!ev.solved) {
          entries.push({
            kind: 'miss',
            tag: ev.stage,
            text: `解なし（評価 ${ev.evaluatedOps} 件 / ${formatMs(ev.elapsedMs)}）`
          });
        }
      }
    }
    return entries;
  }

  function renderResultCard(result, rules) {
    el.result.hidden = false;
    el.resultNote.hidden = true;
    el.exprBreakdown.hidden = true;
    el.unsolvedActions.hidden = true;
    el.allWrap.hidden = true;

    if (result.solved && result.representative) {
      const rep = result.representative;
      const stage = rep.minStage || result.shallowestStage || 'L1';
      el.stageBadge.textContent = stageBadgeText(stage, rules);
      el.stageBadge.className = `t3-badge m10-stage-badge ${stage === 'L1' ? 'is-l1' : 'is-ext'}`;

      if (rep.isTrivialConcat) {
        el.resultNote.textContent = '連結のみ';
        el.resultNote.hidden = false;
      }

      el.exprMain.classList.remove('is-unsolved');
      el.exprMain.textContent = `${rep.expr} = 10`;

      const breakdown = Solver.formatBreakdown ? Solver.formatBreakdown(rep.ast) : null;
      if (breakdown) {
        el.exprBreakdown.textContent = breakdown;
        el.exprBreakdown.hidden = false;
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
      el.exprMain.textContent = '現在のルールでは解なし';

      const disabledHints = [];
      if (rules.concat === 'none') disabledHints.push('連結');
      else if (rules.concat === 'adjacent') disabledHints.push('自由連結');
      if (!rules.allowSqrt) disabledHints.push('√');
      if (!rules.allowSquare) disabledHints.push('二乗');
      if (disabledHints.length > 0) {
        el.resultNote.textContent = `未許可: ${disabledHints.join('・')}`;
        el.resultNote.hidden = false;
      }

      el.unsolvedActions.hidden = false;
    }

    if (state.settings.showSignal) {
      if (result.solved) {
        const sig = result.shallowestStage === 'L1' ? 'green' : 'yellow';
        setSignalVisual(sig, result.shallowestStage);
      } else {
        setSignalVisual('red', null);
      }
    }
  }

  function updateAllSolutionsButtonText(result) {
    if (state.allOpen) {
      el.allToggleBtn.textContent = 'すべての解を閉じる';
      el.allToggleBtn.setAttribute('aria-expanded', 'true');
      return;
    }
    if (result && result.allStagesEnumerated) {
      el.allToggleBtn.textContent = `すべての解を見る（${result.totalSolutions}件）`;
    } else {
      el.allToggleBtn.textContent = 'すべての解を見る';
    }
    el.allToggleBtn.setAttribute('aria-expanded', 'false');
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

    el.allSummary.textContent = `表示中 ${shown} / 全 ${total} 件（許可済み全段階・最浅優先・可換/結合と同値数字ラベルの重複除去）`;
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
      headCount.textContent = items.length === stageTotal ? `${stageTotal}件` : `${items.length} / ${stageTotal}件`;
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
      const remain = total - shown;
      el.allMoreBtn.textContent = `さらに表示（残り ${remain} 件）`;
    } else {
      el.allMoreWrap.hidden = true;
    }
  }

  function finalizeSolvePresentation(result, rules, isCached) {
    el.skipBtn.hidden = true;
    el.termToggleBtn.hidden = false;
    el.termDot.className = `m10-term-dot ${result.solved ? 'is-solved' : 'is-unsolved'}`;
    el.termTitle.textContent = isCached ? '探索記録（キャッシュ済）' : '探索完了';
    const opsText = typeof result.totalEvaluatedOps === 'number' ? `評価 ${result.totalEvaluatedOps} 件` : '';
    el.termMeta.textContent = [opsText, formatMs(result.elapsedMs)].filter(Boolean).join(' · ');

    renderResultCard(result, rules);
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
      for (let i = 0; i < entries.length; i += 1) {
        appendTermLine(entries[i]);
      }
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

  async function handleSolveClick() {
    if (!state.normalized.ok) return;

    // Close iOS keyboard explicitly before revealing terminal & result
    el.input.blur();
    closeSignalLegend();

    const digits = state.normalized.digits;
    // Reflect normalized text (e.g. 98-86 -> 9886) with no automatic hyphen
    if (el.input.value !== digits) {
      el.input.value = digits;
    }

    cancelActiveRuns();
    resetResultView();

    const rules = getRules(state.settings);
    const cacheKey = `${digits}::${rulesCacheKey(rules)}`;
    const runId = state.activeRunId;
    const abortCtrl = new AbortController();
    state.activeAbort = abortCtrl;

    el.terminal.hidden = false;
    el.termBody.hidden = false;
    el.termDot.className = 'm10-term-dot is-running';
    el.termTitle.textContent = '探索中...';
    el.termMeta.textContent = digits;
    el.termLines.textContent = '';
    scrollToElement(el.terminal, state.settings.instantReveal ? 'auto' : 'smooth');

    // Reuse trace only if exact same digits & rules already solved
    if (state.lastSolveTrace && state.lastSolveTrace.key === cacheKey && state.lastSolveTrace.result) {
      const cachedResult = state.lastSolveTrace.result;
      state.currentResult = cachedResult;
      state.lastSolveCacheHit = true;
      const entries = buildPlaybackEntries(state.lastSolveTrace.events, rules, true);
      playEntries(entries, state.settings.instantReveal, () => {
        if (state.activeRunId !== runId) return;
        state.activeAbort = null;
        finalizeSolvePresentation(cachedResult, rules, true);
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
      el.termTitle.textContent = '探索エラー';
      el.termMeta.textContent = '';
      appendTermLine({ kind: 'miss', tag: 'ERR', text: err && err.message ? err.message : '計算中にエラーが発生しました' });
      if (state.settings.showSignal) setSignalVisual('error', null);
      return;
    }

    if (state.activeRunId !== runId || !result || result.cancelled) {
      return;
    }

    state.currentResult = result;
    state.lastSolveTrace = { key: cacheKey, events: collectedEvents, result };
    if (state.settings.showSignal) {
      state.signalCache.set(cacheKey, {
        solvable: result.solved,
        shallowestStage: result.shallowestStage,
        signal: result.solved ? (result.shallowestStage === 'L1' ? 'green' : 'yellow') : 'red',
        elapsedMs: result.elapsedMs
      });
    }

    const entries = buildPlaybackEntries(collectedEvents, rules, false);
    playEntries(entries, state.settings.instantReveal, () => {
      if (state.activeRunId !== runId) return;
      state.activeAbort = null;
      finalizeSolvePresentation(result, rules, false);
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

    const rules = getRules(state.settings);
    if (state.currentResult.allStagesEnumerated) {
      state.allOpen = true;
      el.allPanel.hidden = false;
      renderAllSolutionsPanel(state.currentResult, rules, true);
      updateAllSolutionsButtonText(state.currentResult);
      scrollToElement(el.allPanel, 'smooth');
      return;
    }

    // Need full enumeration across remaining allowed stages
    const digits = state.normalized.digits;
    const cacheKey = `${digits}::${rulesCacheKey(rules)}`;
    const runId = state.activeRunId;
    const abortCtrl = new AbortController();
    state.allAbort = abortCtrl;

    el.allToggleBtn.disabled = true;
    el.allToggleBtn.textContent = '全解を探索中...';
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
      if (global.KonLabT3 && global.KonLabT3.showToast) {
        global.KonLabT3.showToast('全解の探索中にエラーが発生しました', 'warn');
      }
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
    // Keep representative trace intact so re-clicking "答えを見る" replays only the shallowest search.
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

  function handleRandomClick() {
    el.input.blur();
    closeSignalLegend();
    cancelActiveRuns();
    resetResultView();

    const prev = state.normalized.ok ? state.normalized.digits : state.lastRandomDigits;
    const prob = Solver.generateRandomProblem({
      digitCount: state.settings.randomDigits,
      includeUnsolvable: state.settings.randomIncludeUnsolvable,
      previousDigits: prev
    });
    state.quizMode = true;
    state.lastRandomDigits = prob.digits;
    el.input.value = prob.digits;
    updateInputUI(prob.digits);
    scheduleSignalCheck();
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
    el.input.addEventListener('input', handleInputChange);
    el.input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        // Enter only finishes editing (never reveals answer automatically)
        el.input.blur();
      }
    });

    el.clearBtn.addEventListener('click', () => {
      state.quizMode = false;
      cancelActiveRuns();
      resetResultView();
      el.input.value = '';
      updateInputUI('');
      scheduleSignalCheck();
      el.input.focus();
    });

    el.solveBtn.addEventListener('click', handleSolveClick);
    el.randomBtn.addEventListener('click', handleRandomClick);
    el.nextAfterUnsolvedBtn.addEventListener('click', handleRandomClick);

    el.openRulesBtn.addEventListener('click', () => {
      if (el.settingsBtn) el.settingsBtn.click();
    });

    el.skipBtn.addEventListener('click', flushPlaybackQueue);

    el.termToggleBtn.addEventListener('click', () => {
      state.termCollapsed = !state.termCollapsed;
      el.termBody.hidden = state.termCollapsed;
      el.termToggleBtn.setAttribute('aria-expanded', String(!state.termCollapsed));
      el.termToggleBtn.textContent = state.termCollapsed ? '開く' : '閉じる';
    });

    el.allToggleBtn.addEventListener('click', handleToggleAllSolutions);
    el.allCancelBtn.addEventListener('click', () => {
      if (state.allAbort) {
        state.allAbort.abort();
      }
    });
    el.allMoreBtn.addEventListener('click', () => {
      if (!state.currentResult) return;
      state.renderedCount = Math.min(state.renderedCount + PAGE_SIZE, state.currentResult.allSolutions.length);
      renderAllSolutionsPanel(state.currentResult, getRules(state.settings), false);
    });

    // Signal legend toggle & outside close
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
        }
      }
    });

    // Settings controls
    bindRadioGroup(el.concatSeg, 'data-concat', (val) => {
      applySettingsChange({ concat: val });
    });
    bindRadioGroup(el.randDigitsSeg, 'data-digits', (val) => {
      applySettingsChange({ randomDigits: Number(val) }, { preserveResult: true });
    });
    el.sqrtToggle.addEventListener('change', () => {
      applySettingsChange({ allowSqrt: el.sqrtToggle.checked });
    });
    el.squareToggle.addEventListener('change', () => {
      applySettingsChange({ allowSquare: el.squareToggle.checked });
    });
    el.signalToggle.addEventListener('change', () => {
      applySettingsChange({ showSignal: el.signalToggle.checked }, { preserveResult: true });
    });
    el.instantToggle.addEventListener('change', () => {
      applySettingsChange({ instantReveal: el.instantToggle.checked }, { preserveResult: true });
    });
    el.randUnsolvableToggle.addEventListener('change', () => {
      applySettingsChange({ randomIncludeUnsolvable: el.randUnsolvableToggle.checked }, { preserveResult: true });
    });

    // Help modal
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

    // Cancel running work on page navigation away
    global.addEventListener('pagehide', cancelActiveRuns);
  }

  function init() {
    syncSettingsControls();
    updateSignalVisibility();
    updateInputUI(el.input.value);
    bindEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
