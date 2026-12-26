/* N-in-1 PDF shared runtime v3.4.2 */
(function (global) {
  'use strict';

  function notify(message, type = 'info', duration) {
    if (global.KonLabT3 && typeof global.KonLabT3.showToast === 'function') {
      global.KonLabT3.showToast(message, type, duration);
    }
  }

  function formatBytes(bytes) {
    if (global.KonLabT3 && typeof global.KonLabT3.formatBytes === 'function') {
      return global.KonLabT3.formatBytes(bytes);
    }
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function createPresetStore(storageKey, onError = () => {}) {
    return {
      read() {
        try { return JSON.parse(localStorage.getItem(storageKey)) || {}; }
        catch (_) { return {}; }
      },
      write(presets) {
        try { localStorage.setItem(storageKey, JSON.stringify(presets)); return true; }
        catch (_) { onError(); return false; }
      }
    };
  }

  function createLoadingController({ overlay, text, subtext, bar, cancelButton }) {
    let cancelHandler = null;
    return {
      show(maxProgress = 0, initialMessage = '処理中...', opts = {}) {
        overlay.classList.remove('hidden');
        bar.style.width = '0%';
        const unit = opts.unit ? ` ${opts.unit}` : '';
        text.textContent = initialMessage;
        subtext.textContent = opts.subtext || (maxProgress > 0 ? `0 / ${maxProgress}${unit}` : '処理を開始しています...');
        cancelHandler = typeof opts.onCancel === 'function' ? opts.onCancel : null;
        if (cancelButton) {
          cancelButton.classList.toggle('hidden', !cancelHandler);
          cancelButton.disabled = false;
        }
      },
      setStage(title, detail, percent) {
        if (title != null) text.textContent = title;
        if (detail != null) subtext.textContent = detail;
        if (typeof percent === 'number' && Number.isFinite(percent)) {
          bar.style.width = `${Math.max(0, Math.min(100, Math.round(percent)))}%`;
        }
      },
      update(current, max, unit = '') {
        if (max <= 0) return;
        const percent = Math.min(100, Math.round((current / max) * 100));
        const suffix = unit ? ` ${unit}` : '';
        bar.style.width = `${percent}%`;
        subtext.textContent = `${current} / ${max}${suffix} (${percent}%)`;
      },
      hide() {
        overlay.classList.add('hidden');
        cancelHandler = null;
        if (cancelButton) {
          cancelButton.classList.add('hidden');
          cancelButton.disabled = false;
        }
      },
      getCancelHandler() { return cancelHandler; }
    };
  }

  function createPageRenderer({ resolveSource, maxWidth = 800, maxScale = 1.5, maxEntries = 256 }) {
    const activeBlobUrls = new Set();
    const inFlightRenders = new Map();
    const cache = global.KonLabT3 && typeof global.KonLabT3.createLRUMap === 'function'
      ? global.KonLabT3.createLRUMap(maxEntries, (_, entry) => {
          if (entry && entry.url) {
            URL.revokeObjectURL(entry.url);
            activeBlobUrls.delete(entry.url);
          }
        })
      : new Map();
    function key(docId, pageIndex, scaleKey) { return `${docId}:${pageIndex}@${scaleKey}`; }
    function clearDocument(docId) {
      const prefix = `${docId}:`;
      for (const cacheKey of Array.from(cache.keys())) {
        if (!String(cacheKey).startsWith(prefix)) continue;
        const entry = cache.get(cacheKey);
        if (entry && entry.url) {
          URL.revokeObjectURL(entry.url);
          activeBlobUrls.delete(entry.url);
        }
        cache.delete(cacheKey);
      }
    }
    async function get(doc, pageIndex, scaleKey, width = maxWidth) {
      const cacheKey = key(doc.id, pageIndex, scaleKey);
      if (cache.has(cacheKey)) return cache.get(cacheKey);
      if (inFlightRenders.has(cacheKey)) return inFlightRenders.get(cacheKey);
      const pdfSnapshot = doc.pdfDoc;
      const promise = (async () => {
        const page = await pdfSnapshot.getPage(pageIndex + 1);
        const baseViewport = page.getViewport({ scale: 1 });
        const scale = Math.min(width / Math.max(1, baseViewport.width), maxScale);
        const viewport = page.getViewport({ scale });
        const canvasW = Math.max(1, Math.round(viewport.width));
        const canvasH = Math.max(1, Math.round(viewport.height));
        const useOffscreen = typeof OffscreenCanvas === 'function';
        const canvas = useOffscreen ? new OffscreenCanvas(canvasW, canvasH) : document.createElement('canvas');
        if (!useOffscreen) {
          canvas.width = canvasW;
          canvas.height = canvasH;
        }
        const context = canvas.getContext('2d', { alpha: false });
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvasW, canvasH);
        await page.render({ canvasContext: context, viewport }).promise;
        const blob = useOffscreen && typeof canvas.convertToBlob === 'function'
          ? await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 })
          : await new Promise((resolve, reject) => canvas.toBlob(
            (result) => result ? resolve(result) : reject(new Error('Canvas encoding failed')),
            'image/jpeg', 0.82
          ));
        canvas.width = 0;
        canvas.height = 0;
        const view = Array.isArray(page.view) ? page.view.slice() : null;
        if (typeof page.cleanup === 'function') page.cleanup();
        if (!resolveSource(doc.id, doc, pdfSnapshot)) return null;
        const url = URL.createObjectURL(blob);
        activeBlobUrls.add(url);
        const entry = { url, width: baseViewport.width, height: baseViewport.height, view };
        cache.set(cacheKey, entry);
        return entry;
      })().finally(() => inFlightRenders.delete(cacheKey));
      inFlightRenders.set(cacheKey, promise);
      return promise;
    }
    return {
      cache, activeBlobUrls, inFlightRenders,
      key,
      get,
      clearDocument,
      clear() {
        activeBlobUrls.forEach((url) => URL.revokeObjectURL(url));
        activeBlobUrls.clear();
        cache.clear();
        inFlightRenders.clear();
      }
    };
  }

  function createLazyQueue(concurrency, worker, { isValid } = {}) {
    const priorityPending = [];
    const normalPending = [];
    let active = 0;
    function nextJob() {
      if (priorityPending.length) return priorityPending.pop();
      if (normalPending.length) return normalPending.pop();
      return undefined;
    }
    function pump() {
      while (active < concurrency && (priorityPending.length || normalPending.length)) {
        const job = nextJob();
        if (typeof isValid === 'function' && !isValid(job)) continue;
        active++;
        Promise.resolve().then(() => worker(job)).catch(() => {}).finally(() => {
          active--;
          pump();
        });
      }
    }
    return {
      enqueue(job, { priority = false } = {}) {
        (priority ? priorityPending : normalPending).push(job);
        pump();
      },
      remove(predicate) {
        if (typeof predicate !== 'function') return;
        for (const queue of [priorityPending, normalPending]) {
          for (let i = queue.length - 1; i >= 0; i--) {
            if (predicate(queue[i])) queue.splice(i, 1);
          }
        }
      },
      clear() {
        priorityPending.length = 0;
        normalPending.length = 0;
      },
      get pendingCount() { return priorityPending.length + normalPending.length; }
    };
  }

  // cdnjs は cMap と標準フォントを配っていない（403）ので、npm の配布物から読む
  const PDFJS_DATA_BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174';
  async function readPdfEntries(entries, { pdfjsLib, isCurrent, onProgress, onStage, onTask, createDocument }) {
    const loaded = new Map();
    const failed = [];
    let activeTask = null;
    for (let i = 0; i < entries.length; i++) {
      if (!isCurrent()) return { loaded, failed, activeTask, cancelled: true };
      const entry = entries[i];
      onStage(entry, i, entries.length);
      try {
        const buffer = entry.file ? await entry.file.arrayBuffer() : entry.buffer;
        if (!isCurrent()) return { loaded, failed, activeTask, cancelled: true };
        activeTask = pdfjsLib.getDocument({
          data: new Uint8Array(buffer.slice(0)),
          cMapUrl: `${PDFJS_DATA_BASE}/cmaps/`, cMapPacked: true,
          standardFontDataUrl: `${PDFJS_DATA_BASE}/standard_fonts/`,
          isEvalSupported: false
        });
        if (onTask) onTask(activeTask);
        const pdfDoc = await activeTask.promise;
        if (!isCurrent()) {
          await pdfDoc.destroy().catch(() => {});
          if (onTask) onTask(null);
          return { loaded, failed, activeTask: null, cancelled: true };
        }
        const doc = createDocument(entry, buffer, pdfDoc);
        loaded.set(doc.id, doc);
      } catch (error) {
        if (!isCurrent()) return { loaded, failed, activeTask, cancelled: true };
        failed.push(entry.name);
        console.warn('PDFの読み込みに失敗しました', error);
        await activeTask?.destroy().catch(() => {});
      } finally {
        activeTask = null;
        if (onTask) onTask(null);
      }
      onProgress(i + 1, entries.length);
    }
    return { loaded, failed, activeTask: null, cancelled: false };
  }

  // バックグラウンドタブで setTimeout(0) がスロットリングされて書き出しが止まるのを避けるため、
  // 非表示時（および待機中に非表示へ切り替わった時）は MessageChannel で譲る。
  const yieldWaiters = [];
  let yieldChannel = null;
  function yieldViaMessageChannel() {
    if (typeof MessageChannel !== 'function') return Promise.resolve();
    if (!yieldChannel) {
      yieldChannel = new MessageChannel();
      yieldChannel.port1.onmessage = () => {
        const next = yieldWaiters.shift();
        if (next) next();
      };
    }
    return new Promise((resolve) => {
      yieldWaiters.push(resolve);
      yieldChannel.port2.postMessage(null);
    });
  }

  function yieldForExport() {
    if (typeof document !== 'undefined' && document.hidden) {
      return yieldViaMessageChannel();
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', onVisibilityChange);
        }
        resolve();
      };
      const onVisibilityChange = () => {
        if (document.hidden) {
          clearTimeout(timer);
          document.removeEventListener('visibilitychange', onVisibilityChange);
          yieldViaMessageChannel().then(finish);
        }
      };
      const timer = setTimeout(finish, 0);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onVisibilityChange);
      }
    });
  }

  function stableJson(value) {
    if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
    if (value && typeof value === 'object') {
      return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
    }
    return JSON.stringify(value);
  }

  function formatRelativeRank(index) {
    if (index === 0) return '直前';
    if (index === 1) return '前々回';
    return `${index + 1}回前`;
  }

  function formatExportTime(timestamp, now = Date.now()) {
    const ts = Number(timestamp);
    if (!Number.isFinite(ts) || ts <= 0) return '';
    if (Math.abs(now - ts) < 60 * 1000) return 'たった今';
    const d = new Date(ts);
    const cur = new Date(now);
    const pad = (n) => String(n).padStart(2, '0');
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const sameDay = d.getFullYear() === cur.getFullYear() &&
      d.getMonth() === cur.getMonth() &&
      d.getDate() === cur.getDate();
    if (sameDay) return hm;
    return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
  }

  function createExportHistoryStore({ storageKey, maxEntries = 6, normalize, serializeSignature } = {}) {
    const norm = typeof normalize === 'function' ? normalize : (raw) => ({ ...(raw || {}) });
    const sigOf = (raw) => {
      const normalized = norm(raw);
      return typeof serializeSignature === 'function' ? serializeSignature(normalized) : stableJson(normalized);
    };

    function sanitizeList(rawList) {
      if (!Array.isArray(rawList)) return [];
      const seen = new Set();
      const out = [];
      for (const item of rawList) {
        if (!item || typeof item !== 'object' || !item.settings) continue;
        const settings = norm(item.settings);
        const signature = typeof serializeSignature === 'function' ? serializeSignature(settings) : stableJson(settings);
        if (seen.has(signature)) continue;
        seen.add(signature);
        const exportedAt = Number(item.exportedAt);
        const useCount = Number(item.useCount);
        out.push({
          id: typeof item.id === 'string' && item.id ? item.id : `eh_${Math.random().toString(36).slice(2, 10)}`,
          signature,
          settings,
          exportedAt: Number.isFinite(exportedAt) && exportedAt > 0 ? exportedAt : 0,
          action: item.action === 'print' ? 'print' : 'export',
          useCount: Number.isFinite(useCount) && useCount >= 1 ? Math.floor(useCount) : 1
        });
        if (out.length >= maxEntries) break;
      }
      return out;
    }

    function read() {
      try {
        const raw = localStorage.getItem(storageKey);
        if (!raw) return [];
        return sanitizeList(JSON.parse(raw));
      } catch (_) {
        return [];
      }
    }

    function write(list) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(sanitizeList(list)));
        return true;
      } catch (_) {
        return false;
      }
    }

    function record(rawSettings, { action = 'export', now = Date.now() } = {}) {
      const settings = norm(rawSettings);
      const signature = typeof serializeSignature === 'function' ? serializeSignature(settings) : stableJson(settings);
      const current = read();
      const existingIdx = current.findIndex((item) => item.signature === signature);
      let entry;
      if (existingIdx >= 0) {
        const prev = current.splice(existingIdx, 1)[0];
        entry = {
          ...prev,
          signature,
          settings,
          exportedAt: now,
          action: action === 'print' ? 'print' : 'export',
          useCount: (prev.useCount || 1) + 1
        };
      } else {
        entry = {
          id: `eh_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          signature,
          settings,
          exportedAt: now,
          action: action === 'print' ? 'print' : 'export',
          useCount: 1
        };
      }
      const next = [entry, ...current].slice(0, maxEntries);
      write(next);
      return { entry, list: next };
    }

    function remove(idOrSignature) {
      const current = read();
      const next = current.filter((item) => item.id !== idOrSignature && item.signature !== idOrSignature);
      if (next.length !== current.length) write(next);
      return next;
    }

    function clear() {
      try { localStorage.removeItem(storageKey); } catch (_) { /* ignore */ }
    }

    function findMatchingPresetName(rawSettings, presetsObj) {
      if (!presetsObj || typeof presetsObj !== 'object') return null;
      const target = sigOf(rawSettings);
      let defaultMatch = null;
      for (const [name, preset] of Object.entries(presetsObj)) {
        if (!preset || typeof preset !== 'object') continue;
        if (sigOf(preset) === target) {
          if (name !== 'デフォルト') return name;
          defaultMatch = name;
        }
      }
      return defaultMatch;
    }

    return {
      read,
      write,
      record,
      remove,
      clear,
      signatureOf: sigOf,
      findMatchingPresetName
    };
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function createExportHistoryUI({
    store,
    getCurrentSettings,
    isDefaultSettings,
    getPresets,
    onApplySettings,
    onSavePreset,
    formatSummary,
    suggestName,
    elements = {}
  }) {
    const {
      quickSection, quickList, jumpBtn,
      historySection, popoverList, clearBtn,
      summarySection, summaryList, banner
    } = elements;

    const dismissedRegisterSigs = new Set();
    let inlineRegTarget = null; // { scope: 'popover' | 'summary' | 'banner', id: string }
    let bannerState = null;     // { mode: 'print-ready' | 'register' | 'restore', ... }
    let bannerTimer = null;
    let bannerRemainingMs = 0;
    let bannerStartedAt = 0;
    let bannerHovered = false;
    let bannerFocused = false;
    let suppressNextRender = false;
    let destroyed = false;

    const isBannerFormOpen = () => inlineRegTarget && inlineRegTarget.scope === 'banner';

    function stopBannerTimer(saveRemaining = true) {
      if (bannerTimer !== null) {
        clearTimeout(bannerTimer);
        bannerTimer = null;
        if (saveRemaining && bannerStartedAt > 0) {
          const elapsed = Date.now() - bannerStartedAt;
          bannerRemainingMs = Math.max(0, bannerRemainingMs - elapsed);
        }
      }
      bannerStartedAt = 0;
    }

    function scheduleBannerTimer(durationMs) {
      stopBannerTimer(false);
      if (!bannerState || bannerState.mode === 'print-ready') return;
      bannerRemainingMs = typeof durationMs === 'number' ? durationMs : bannerRemainingMs;
      if (bannerRemainingMs <= 0) {
        dismissBanner();
        return;
      }
      if (document.hidden || bannerHovered || bannerFocused || isBannerFormOpen()) return;
      bannerStartedAt = Date.now();
      bannerTimer = setTimeout(() => {
        bannerTimer = null;
        bannerStartedAt = 0;
        bannerRemainingMs = 0;
        if (document.hidden || bannerHovered || bannerFocused || isBannerFormOpen()) return;
        dismissBanner();
      }, bannerRemainingMs);
    }

    function updateBannerTimerPause() {
      if (!bannerState || bannerState.mode === 'print-ready') return;
      if (bannerFocused && banner && !banner.contains(document.activeElement)) {
        bannerFocused = false;
      }
      if (document.hidden || bannerHovered || bannerFocused || isBannerFormOpen()) {
        stopBannerTimer(true);
      } else if (bannerTimer === null && bannerRemainingMs > 0) {
        scheduleBannerTimer(bannerRemainingMs);
      }
    }

    function releasePrintReadyUrl(state) {
      if (state && state.url && typeof state.onRelease === 'function') {
        try { state.onRelease(state.url); } catch (_) { /* ignore */ }
      }
    }

    function dismissBanner({ rememberDismiss = false } = {}) {
      stopBannerTimer(false);
      const prev = bannerState;
      if (rememberDismiss && prev?.mode === 'register' && prev.entry?.signature) {
        dismissedRegisterSigs.add(prev.entry.signature);
      }
      if (inlineRegTarget?.scope === 'banner') inlineRegTarget = null;
      bannerState = null;
      bannerRemainingMs = 0;
      bannerHovered = false;
      bannerFocused = false;
      renderBanner();
      if (prev?.mode === 'print-ready' && prev.keepUrlOnDismiss !== true) {
        releasePrintReadyUrl(prev);
      }
    }

    function openInlineForm(scope, id) {
      inlineRegTarget = { scope, id };
      updateBannerTimerPause();
      render();
      const root = scope === 'banner' ? banner : scope === 'summary' ? summaryList : popoverList;
      const input = root?.querySelector('.n1-recent-reg-input');
      if (input) {
        input.focus({ preventScroll: true });
        input.select();
      }
    }

    function closeInlineForm({ restoreFocus = true } = {}) {
      const prev = inlineRegTarget;
      inlineRegTarget = null;
      updateBannerTimerPause();
      render();
      if (restoreFocus && prev) {
        const root = prev.scope === 'banner' ? banner : prev.scope === 'summary' ? summaryList : popoverList;
        const sel = prev.scope === 'banner'
          ? '[data-banner-open-reg]'
          : `[data-recent-pin-id="${CSS.escape(prev.id)}"]`;
        root?.querySelector(sel)?.focus({ preventScroll: true });
      }
    }

    function buildInlineRegForm(entry, scope, presets, { onSaved } = {}) {
      const form = el('form', 'n1-recent-reg-form');
      const input = el('input', 't3-input n1-recent-reg-input');
      input.type = 'text';
      input.value = suggestName(entry.settings, presets);
      input.placeholder = 'プリセット名';
      input.setAttribute('aria-label', '登録するプリセット名');
      input.maxLength = 60;

      const submitBtn = el('button', 't3-btn t3-btn-primary t3-btn-sm', '登録');
      submitBtn.type = 'submit';
      const cancelBtn = el('button', 't3-btn t3-btn-sm', '取消');
      cancelBtn.type = 'button';

      form.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          e.stopPropagation();
          closeInlineForm({ restoreFocus: true });
        }
      });
      cancelBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeInlineForm({ restoreFocus: true });
      });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const name = input.value.trim();
        if (!name) {
          notify('プリセット名を入力してください。', 'warn');
          input.focus();
          return;
        }
        inlineRegTarget = null;
        suppressNextRender = true;
        try {
          onSavePreset(name, entry.settings);
        } finally {
          suppressNextRender = false;
        }
        if (typeof onSaved === 'function') onSaved(name);
        render();
        if (scope !== 'banner') {
          const root = scope === 'summary' ? summaryList : popoverList;
          root?.querySelector(`[data-entry-id="${CSS.escape(entry.id)}"] .n1-recent-apply-btn`)?.focus({ preventScroll: true });
        }
      });

      form.append(input, submitBtn, cancelBtn);
      return form;
    }

    function renderQuickSection(list, curSig) {
      if (!quickSection || !quickList) return;
      if (!list.length) {
        quickSection.hidden = true;
        quickList.replaceChildren();
        return;
      }
      quickSection.hidden = false;
      const frag = document.createDocumentFragment();
      list.slice(0, 2).forEach((entry, idx) => {
        const summary = formatSummary(entry.settings);
        const btn = el('button', 'n1-recent-quick-chip');
        btn.type = 'button';
        const isCurrent = entry.signature === curSig;
        if (isCurrent) btn.classList.add('is-current');
        btn.setAttribute('aria-pressed', String(isCurrent));
        const rank = formatRelativeRank(idx);
        const rankEl = el('span', `n1-recent-quick-rank${idx === 0 ? ' is-latest' : ''}`, rank);
        const textEl = el('span', 'n1-recent-quick-text', summary.compact || summary.primary);
        btn.title = `${rank}: ${summary.primary}${summary.details ? ` · ${summary.details}` : ''}`;
        btn.addEventListener('click', () => {
          onApplySettings(entry.settings, { rank, entry });
        });
        btn.append(rankEl, textEl);
        frag.appendChild(btn);
      });
      quickList.replaceChildren(frag);
    }

    function buildHistoryCard(entry, idx, { scope, curSig, presets, compact }) {
      const summary = formatSummary(entry.settings);
      const rank = formatRelativeRank(idx);
      const isCurrent = entry.signature === curSig;
      const matchedName = store.findMatchingPresetName(entry.settings, presets);
      const isFormOpen = inlineRegTarget && inlineRegTarget.scope === scope && inlineRegTarget.id === entry.id;

      const item = el('div', `n1-recent-item${isCurrent ? ' is-current' : ''}${compact ? ' is-compact' : ''}`);
      item.setAttribute('role', 'listitem');
      item.dataset.entryId = entry.id;

      const head = el('div', 'n1-recent-item-head');
      const leftMeta = el('div', 'n1-recent-meta-group');
      leftMeta.appendChild(el('span', `n1-recent-rank${idx === 0 ? ' is-latest' : ''}`, rank));

      const actionLabel = entry.action === 'print' ? '印刷' : '出力';
      const timeText = formatExportTime(entry.exportedAt);
      const metaText = compact
        ? actionLabel
        : `${actionLabel}${timeText ? ` · ${timeText}` : ''}`;
      leftMeta.appendChild(el('span', 'n1-recent-meta', metaText));
      if (entry.useCount >= 2) {
        const countBadge = el('span', 'n1-recent-count', `×${entry.useCount}`);
        countBadge.title = `この設定で${entry.useCount}回出力`;
        leftMeta.appendChild(countBadge);
      }

      const rightActs = el('div', 'n1-recent-head-actions');
      if (matchedName) {
        const badge = el('span', 'n1-recent-saved-badge', matchedName);
        badge.title = `保存プリセット「${matchedName}」と同じ設定`;
        rightActs.appendChild(badge);
      } else {
        const pinBtn = el('button', 'n1-recent-pin-btn', '登録');
        pinBtn.type = 'button';
        pinBtn.dataset.recentPinId = entry.id;
        pinBtn.setAttribute('aria-label', `${rank}の設定をプリセットに登録`);
        pinBtn.title = 'この設定に名前を付けて保存プリセットへ登録';
        pinBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (isFormOpen) closeInlineForm({ restoreFocus: false });
          else openInlineForm(scope, entry.id);
        });
        rightActs.appendChild(pinBtn);
      }

      if (!compact) {
        const removeBtn = el('button', 'n1-recent-remove-btn', '×');
        removeBtn.type = 'button';
        removeBtn.setAttribute('aria-label', `${rank}の履歴を削除`);
        removeBtn.title = 'この履歴を削除';
        removeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (inlineRegTarget?.id === entry.id) inlineRegTarget = null;
          store.remove(entry.id);
          render();
        });
        rightActs.appendChild(removeBtn);
      }

      head.append(leftMeta, rightActs);

      const applyBtn = el('button', 'n1-recent-apply-btn');
      applyBtn.type = 'button';
      applyBtn.setAttribute('aria-label', `${rank}の設定を復元: ${summary.primary}`);
      const primaryRow = el('div', 'n1-recent-primary-row');
      primaryRow.appendChild(el('span', 'n1-recent-primary', summary.primary));
      if (isCurrent) {
        primaryRow.appendChild(el('span', 'n1-recent-current-badge', '適用中'));
      }
      applyBtn.appendChild(primaryRow);
      if (summary.details) {
        applyBtn.appendChild(el('span', 'n1-recent-details', summary.details));
      }
      applyBtn.addEventListener('click', () => {
        onApplySettings(entry.settings, { rank, entry });
      });

      item.append(head, applyBtn);

      if (!compact && !matchedName && !isDefaultSettings(entry.settings) && entry.useCount >= 2 && !isFormOpen) {
        item.appendChild(el('div', 'n1-recent-tip', 'よく使う設定です（プリセット登録がおすすめ）'));
      }

      if (isFormOpen) {
        item.appendChild(buildInlineRegForm(entry, scope, presets, {
          onSaved: () => {
            if (bannerState?.mode === 'register' && bannerState.entry?.signature === entry.signature) {
              dismissBanner();
            }
          }
        }));
      }

      return item;
    }

    function renderPopoverList(list, curSig, presets) {
      if (!popoverList) return;
      if (clearBtn) clearBtn.classList.toggle('hidden', list.length === 0);
      if (!list.length) {
        popoverList.replaceChildren(
          el('div', 'n1-recent-empty', 'PDFを書き出し・印刷すると、直近の設定が自動で記録されます。')
        );
        return;
      }
      const frag = document.createDocumentFragment();
      list.forEach((entry, idx) => {
        frag.appendChild(buildHistoryCard(entry, idx, { scope: 'popover', curSig, presets, compact: false }));
      });
      popoverList.replaceChildren(frag);
    }

    function renderSummarySection(list, curSig, presets) {
      if (!summarySection || !summaryList) return;
      if (!list.length) {
        summarySection.hidden = true;
        summaryList.replaceChildren();
        return;
      }
      summarySection.hidden = false;
      const frag = document.createDocumentFragment();
      list.slice(0, 3).forEach((entry, idx) => {
        frag.appendChild(buildHistoryCard(entry, idx, { scope: 'summary', curSig, presets, compact: true }));
      });
      summaryList.replaceChildren(frag);
    }

    function renderBanner() {
      if (!banner) return;
      if (!bannerState) {
        banner.hidden = true;
        banner.replaceChildren();
        delete banner.dataset.mode;
        return;
      }
      const presets = getPresets() || {};
      banner.hidden = false;
      banner.dataset.mode = bannerState.mode;

      const head = el('div', 'n1-suggestion-head');
      const titleWrap = el('div', 'n1-suggestion-title-wrap');
      const closeBtn = el('button', 'n1-suggestion-close', '×');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', '閉じる');
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        dismissBanner({ rememberDismiss: bannerState?.mode === 'register' });
      });

      const body = el('div', 'n1-suggestion-body');
      const actions = el('div', 'n1-suggestion-actions');

      if (bannerState.mode === 'print-ready') {
        const currentState = bannerState;
        titleWrap.appendChild(el('span', 'n1-suggestion-title', '印刷用PDFの準備ができました'));
        head.append(titleWrap, closeBtn);
        body.appendChild(el('p', 'n1-suggestion-desc', 'ブラウザが自動表示をブロックしたため、下のボタンから開けます。'));

        const openBtn = el('button', 't3-btn t3-btn-primary t3-btn-sm', '別タブで開く');
        openBtn.type = 'button';
        openBtn.addEventListener('click', () => {
          const win = window.open(currentState.url, '_blank');
          if (win && !win.closed) {
            if (typeof currentState.onOpened === 'function') currentState.onOpened(currentState.url);
            const pending = currentState.pendingRegisterEntry;
            bannerState = { ...currentState, keepUrlOnDismiss: true };
            dismissBanner();
            if (pending) maybeShowRegisterBanner(pending);
          } else {
            notify('新しいタブを開けませんでした。ブラウザのポップアップ許可を確認するか「PDFとして保存」を利用してください。', 'warn', 4500);
          }
        });

        const dlBtn = el('button', 't3-btn t3-btn-sm', 'PDFとして保存');
        dlBtn.type = 'button';
        dlBtn.addEventListener('click', () => {
          const a = document.createElement('a');
          a.href = currentState.url;
          a.download = currentState.filename || 'print.pdf';
          document.body.appendChild(a);
          a.click();
          a.remove();
          notify('印刷用PDFを保存しました', 'success');
          if (typeof currentState.onDownloaded === 'function') currentState.onDownloaded(currentState.url);
          const pending = currentState.pendingRegisterEntry;
          bannerState = { ...currentState, keepUrlOnDismiss: true };
          dismissBanner();
          if (pending) maybeShowRegisterBanner(pending);
        });

        actions.append(openBtn, dlBtn);
        banner.replaceChildren(head, body, actions);
        return;
      }

      if (bannerState.mode === 'register') {
        const entry = bannerState.entry;
        const summary = formatSummary(entry.settings);
        const titleText = entry.useCount >= 2
          ? `この設定で${entry.useCount}回目の出力です`
          : '書き出した設定をプリセットに登録しますか？';
        titleWrap.appendChild(el('span', 'n1-suggestion-title', titleText));
        head.append(titleWrap, closeBtn);
        const desc = el('p', 'n1-suggestion-desc', `${summary.primary}${summary.details ? ` · ${summary.details}` : ''}`);
        body.appendChild(desc);

        if (isBannerFormOpen()) {
          const form = buildInlineRegForm(entry, 'banner', presets, {
            onSaved: () => dismissBanner()
          });
          banner.replaceChildren(head, body, form);
          return;
        }

        const regBtn = el('button', 't3-btn t3-btn-primary t3-btn-sm', 'プリセットに登録');
        regBtn.type = 'button';
        regBtn.dataset.bannerOpenReg = '1';
        regBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          openInlineForm('banner', entry.id);
        });
        const laterBtn = el('button', 't3-btn t3-btn-sm', 'あとで');
        laterBtn.type = 'button';
        laterBtn.addEventListener('click', () => {
          dismissBanner({ rememberDismiss: true });
        });
        actions.append(regBtn, laterBtn);
        banner.replaceChildren(head, body, actions);
        return;
      }

      if (bannerState.mode === 'restore') {
        const list = store.read();
        const curSig = store.signatureOf(getCurrentSettings());
        const latest = list[0];
        if (!latest || latest.signature === curSig) {
          dismissBanner();
          return;
        }
        const latestSummary = formatSummary(latest.settings);
        titleWrap.appendChild(el('span', 'n1-suggestion-title', '直前の出力設定を復元しますか？'));
        head.append(titleWrap, closeBtn);
        body.appendChild(el('p', 'n1-suggestion-desc', `直前: ${latestSummary.primary}${latestSummary.details ? ` · ${latestSummary.details}` : ''}`));

        const applyLatestBtn = el('button', 't3-btn t3-btn-primary t3-btn-sm', '直前を適用');
        applyLatestBtn.type = 'button';
        applyLatestBtn.addEventListener('click', () => {
          onApplySettings(latest.settings, { rank: '直前', entry: latest });
          dismissBanner();
        });
        actions.appendChild(applyLatestBtn);

        const prev = list[1];
        if (prev && prev.signature !== curSig) {
          const prevSummary = formatSummary(prev.settings);
          const applyPrevBtn = el('button', 't3-btn t3-btn-sm', '前々回を適用');
          applyPrevBtn.type = 'button';
          applyPrevBtn.title = `前々回: ${prevSummary.primary}${prevSummary.details ? ` · ${prevSummary.details}` : ''}`;
          applyPrevBtn.addEventListener('click', () => {
            onApplySettings(prev.settings, { rank: '前々回', entry: prev });
            dismissBanner();
          });
          actions.appendChild(applyPrevBtn);
        }

        banner.replaceChildren(head, body, actions);
      }
    }

    function maybeShowRegisterBanner(entry) {
      if (!entry) return;
      if (bannerState?.mode === 'print-ready') return;
      if (isDefaultSettings(entry.settings)) return;
      if (store.findMatchingPresetName(entry.settings, getPresets())) return;
      if (dismissedRegisterSigs.has(entry.signature)) return;
      inlineRegTarget = null;
      bannerState = { mode: 'register', entry };
      renderBanner();
      scheduleBannerTimer(14000);
    }

    function updateCurrentHighlights(root, list, curSig) {
      if (!root) return;
      const byId = new Map(list.map((entry) => [entry.id, entry.signature === curSig]));
      root.querySelectorAll('.n1-recent-item[data-entry-id]').forEach((item) => {
        const isCurrent = Boolean(byId.get(item.dataset.entryId));
        item.classList.toggle('is-current', isCurrent);
        const primaryRow = item.querySelector('.n1-recent-primary-row');
        if (!primaryRow) return;
        const badge = primaryRow.querySelector('.n1-recent-current-badge');
        if (isCurrent && !badge) {
          primaryRow.appendChild(el('span', 'n1-recent-current-badge', '適用中'));
        } else if (!isCurrent && badge) {
          badge.remove();
        }
      });
    }

    function render({ preserveActive = false } = {}) {
      if (destroyed || suppressNextRender) return;
      const list = store.read();
      const curSig = store.signatureOf(getCurrentSettings());
      const presets = getPresets() || {};
      renderQuickSection(list, curSig);
      if (preserveActive && inlineRegTarget?.scope === 'popover') {
        updateCurrentHighlights(popoverList, list, curSig);
      } else {
        renderPopoverList(list, curSig, presets);
      }
      if (preserveActive && inlineRegTarget?.scope === 'summary') {
        updateCurrentHighlights(summaryList, list, curSig);
      } else {
        renderSummarySection(list, curSig, presets);
      }
      if (bannerState?.mode === 'print-ready') {
        if (!preserveActive) renderBanner();
        return;
      }
      if (bannerState?.mode === 'restore') {
        const latest = list[0];
        if (!latest || latest.signature === curSig) {
          dismissBanner();
          return;
        }
      } else if (bannerState?.mode === 'register') {
        if (store.findMatchingPresetName(bannerState.entry.settings, presets)) {
          dismissBanner();
          return;
        }
        if (preserveActive && isBannerFormOpen()) return;
      }
      if (preserveActive && bannerState?.mode === 'register') return;
      renderBanner();
    }

    function syncCurrent() {
      render({ preserveActive: true });
    }

    function recordExport(action, { deferSuggestion = false } = {}) {
      const result = store.record(getCurrentSettings(), { action });
      render();
      if (!deferSuggestion) maybeShowRegisterBanner(result.entry);
      return result;
    }

    function showPrintReady({ url, filename, pendingRegisterEntry = null, onOpened = null, onDownloaded = null, onRelease = null }) {
      stopBannerTimer(false);
      inlineRegTarget = null;
      bannerState = {
        mode: 'print-ready',
        url,
        filename,
        pendingRegisterEntry,
        onOpened,
        onDownloaded,
        onRelease,
        keepUrlOnDismiss: false
      };
      renderBanner();
    }

    function clearPrintReady() {
      if (bannerState?.mode === 'print-ready') dismissBanner();
    }

    function suggestRestoreIfUseful() {
      if (bannerState?.mode === 'print-ready') return;
      const list = store.read();
      if (!list.length) return;
      const curSig = store.signatureOf(getCurrentSettings());
      if (list[0].signature === curSig) return;
      inlineRegTarget = null;
      bannerState = { mode: 'restore' };
      renderBanner();
      scheduleBannerTimer(12000);
    }

    function clearHistory() {
      inlineRegTarget = null;
      store.clear();
      if (bannerState?.mode === 'register' || bannerState?.mode === 'restore') {
        dismissBanner();
      }
      render();
    }

    const onJumpClick = () => {
      if (!historySection) return;
      historySection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    const onClearClick = () => {
      const list = store.read();
      if (!list.length) return;
      if (window.confirm('直近の出力設定の履歴をすべてクリアしますか？（保存プリセットは残ります）')) {
        clearHistory();
        notify('直近の出力設定の履歴をクリアしました', 'info');
      }
    };
    const onBannerEnter = () => { bannerHovered = true; updateBannerTimerPause(); };
    const onBannerLeave = () => { bannerHovered = false; updateBannerTimerPause(); };
    const onBannerFocusIn = () => { bannerFocused = true; updateBannerTimerPause(); };
    const onBannerFocusOut = (e) => {
      if (!banner?.contains(e.relatedTarget)) {
        bannerFocused = false;
        updateBannerTimerPause();
      }
    };
    const onVisibilityChange = () => updateBannerTimerPause();

    if (jumpBtn) jumpBtn.addEventListener('click', onJumpClick);
    if (clearBtn) clearBtn.addEventListener('click', onClearClick);
    if (banner) {
      banner.addEventListener('mouseenter', onBannerEnter);
      banner.addEventListener('mouseleave', onBannerLeave);
      banner.addEventListener('focusin', onBannerFocusIn);
      banner.addEventListener('focusout', onBannerFocusOut);
    }
    document.addEventListener('visibilitychange', onVisibilityChange);

    render();

    return {
      render,
      syncCurrent,
      recordExport,
      showPrintReady,
      clearPrintReady,
      suggestRestoreIfUseful,
      dismissBanner,
      clearHistory,
      destroy() {
        destroyed = true;
        stopBannerTimer(false);
        if (jumpBtn) jumpBtn.removeEventListener('click', onJumpClick);
        if (clearBtn) clearBtn.removeEventListener('click', onClearClick);
        if (banner) {
          banner.removeEventListener('mouseenter', onBannerEnter);
          banner.removeEventListener('mouseleave', onBannerLeave);
          banner.removeEventListener('focusin', onBannerFocusIn);
          banner.removeEventListener('focusout', onBannerFocusOut);
        }
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }

  global.N1PdfShared = {
    notify,
    formatBytes,
    clamp,
    createPresetStore,
    createLoadingController,
    createPageRenderer,
    createLazyQueue,
    readPdfEntries,
    yieldForExport,
    createExportHistoryStore,
    createExportHistoryUI,
    formatRelativeRank,
    formatExportTime
  };
})(window);
