/* N-in-1 PDF shared runtime v3.4.1 */
(function (global) {
  'use strict';

  function notify(message, type = 'info') {
    if (global.KonLabT3 && typeof global.KonLabT3.showToast === 'function') {
      global.KonLabT3.showToast(message, type);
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

  global.N1PdfShared = { notify, formatBytes, clamp, createPresetStore, createLoadingController, createPageRenderer, createLazyQueue, readPdfEntries };
})(window);
