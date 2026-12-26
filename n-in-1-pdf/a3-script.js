/**
 * A3 Mix & Auto-Rotate Layout Generator v3.4.2
 * - Obsidian-inspired 3-level Explorer Tree (PDF > Sheet > Page) via N1ExplorerModel & N1ExplorerUI (a3Mode: true)
 * - Per-page A3 full-sheet toggle (`isA3Full`) with automatic ghost-blank padding & auto-90° rotation
 * - Fixed originalSheetNo tracking, drag auto-collapse, cross-PDF page movement, and 1-col / 2-col preview
 * - LRU page bitmap cache (max 256 entries) + bounded lazy hydration queue
 * - Settings persistence in localStorage (`a3pdf-settings-v2`, excluding transient pageRangeStr)
 * - Vector-preserving A3 PDF export & popup-safe high-quality print via pdf-lib
 */
(function () {
  'use strict';

  const Model = window.N1ExplorerModel;
  const ExplorerUI = window.N1ExplorerUI;
  if (!Model || !ExplorerUI) {
    console.error('N1ExplorerModel or N1ExplorerUI is not loaded.');
    return;
  }

  const PRESET_STORAGE_KEY = 'a3PrintPresets';
  const EXPORT_HISTORY_STORAGE_KEY = 'a3pdf-export-history-v1';
  const SETTINGS_STORAGE_KEY = 'a3pdf-settings-v2';
  const LAST_DOCS_CACHE_KEY = 'a3pdf-last-docs';
  const LEGACY_FILE_CACHE_KEY = 'a3pdf-last-file';
  const MAX_PDF_CACHE_BYTES = 25 * 1024 * 1024; // 25 MB

  const PDFJS_CDN_BASE = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174';
  const PREVIEW_MAX_WIDTH = 800;
  const PREVIEW_MAX_SCALE = 1.5;
  const PREVIEW_CACHE_TAG = `w${PREVIEW_MAX_WIDTH}_s${PREVIEW_MAX_SCALE}`;
  const DECODE_CONCURRENCY = 3;
  const MAX_LAZY_CONCURRENCY = 2;
  const INITIAL_EAGER_PAGES = 6;

  // State
  let documents = [];
  const sourceDocsById = new Map();
  let a3Orientation = 'Landscape';
  let globalScale = 1.0;
  let globalPaddingMm = 0;
  let cellGapMm = 0;
  let dividerEnabled = false;
  let pageRangeStr = '';
  let previewCols = 1;
  let cacheStatusText = '待機中';
  let explorerSearchQuery = '';
  let selectedKey = '';

  // LRU Bitmap Cache & Render Lifecycle
  const pageRenderer = window.N1PdfShared.createPageRenderer({ resolveSource: (id) => sourceDocsById.has(id), maxWidth: PREVIEW_MAX_WIDTH, maxScale: PREVIEW_MAX_SCALE });
  const activeBlobUrls = pageRenderer.activeBlobUrls;
  const pageBitmapCache = pageRenderer.cache;
  const inFlightRenders = pageRenderer.inFlightRenders;
  const downloadUrls = ExplorerUI.createDownloadUrls();
  const workspaceJournal = ExplorerUI.createWorkspaceJournal(LAST_DOCS_CACHE_KEY);
  let cacheSaveTimer = null;
  let cacheRevision = 0;
  let pageLazyObserver = null;
  let loadToken = 0;
  let renderToken = 0;
  let renderDebounceTimer = null;
  let renderRafId = null;
  let searchDebounceTimer = null;
  let isExporting = false;
  let exportCancelled = false;

  // DOM Elements
  const fileInput = document.getElementById('file-upload');
  const btnOpenFile = document.getElementById('btn-open-file');
  const btnOpenFileLabel = document.getElementById('btn-open-file-label');
  const emptySelectBtn = document.getElementById('empty-select-btn');

  const a3OrientationSeg = document.getElementById('a3-orientation-seg');
  const globalPaddingInput = document.getElementById('global-margin-input');
  const cellGapInput = document.getElementById('cell-gap-input');
  const zoomScaleInput = document.getElementById('zoom-input');
  const pageRangeInput = document.getElementById('page-range-input');
  const pageRangeError = document.getElementById('page-range-error');
  const dividerToggle = document.getElementById('divider-toggle');

  const presetSelect = document.getElementById('preset-select');
  const presetNameInput = document.getElementById('preset-name');
  const btnSavePreset = document.getElementById('btn-save-preset');
  const btnDeletePreset = document.getElementById('btn-delete-preset');

  const explorerSearchInput = document.getElementById('explorer-search');
  const btnExplorerSearchClear = document.getElementById('btn-explorer-search-clear');
  const btnExplorerAddPdf = document.getElementById('btn-explorer-add-pdf');
  const btnExplorerToggleAll = document.getElementById('btn-explorer-toggle-all');
  const explorerHiddenBanner = document.getElementById('explorer-hidden-banner');
  const explorerHiddenCount = document.getElementById('explorer-hidden-count');
  const btnRestoreAll = document.getElementById('btn-restore-all');
  const explorerTreeEl = document.getElementById('explorer-tree');
  const explorerFooterHint = document.getElementById('explorer-footer-hint');
  const btnExplorerClearAll = document.getElementById('btn-explorer-clear-all');

  const summaryFilename = document.getElementById('summary-filename');
  const summaryPages = document.getElementById('summary-pages');
  const summarySheets = document.getElementById('summary-sheets');
  const summaryLayout = document.getElementById('summary-layout');
  const summaryRange = document.getElementById('summary-range');
  const summaryCache = document.getElementById('summary-cache');

  const btnExportTop = document.getElementById('btn-export-top');
  const btnExport = document.getElementById('btn-export');
  const btnExportDrawer = document.getElementById('btn-export-drawer');
  const btnPrint = document.getElementById('btn-print');
  const btnPrintDrawer = document.getElementById('btn-print-drawer');
  const btnClearAll = document.getElementById('btn-clear-all');
  const btnClearDrawer = document.getElementById('btn-clear-drawer');
  const sheetSummaryBadge = document.getElementById('sheet-summary-badge');

  const previewScrollArea = document.getElementById('preview-scroll-area');
  const previewContainer = document.getElementById('preview-container');

  const slotToolbarTemplate = document.getElementById('slot-toolbar-template');
  const emptySlotToolbarTemplate = document.getElementById('empty-slot-toolbar-template');

  const loadingOverlay = document.getElementById('loading-overlay');
  const loadingTextEl = document.getElementById('loading-text');
  const loadingSubtextEl = document.getElementById('loading-subtext');
  const loadingBarEl = document.getElementById('loading-progress-bar');
  const btnCancelLoading = document.getElementById('btn-cancel-loading');
  const loadingController = window.N1PdfShared.createLoadingController({
    overlay: loadingOverlay, text: loadingTextEl, subtext: loadingSubtextEl,
    bar: loadingBarEl, cancelButton: btnCancelLoading
  });
  const showLoading = (...args) => loadingController.show(...args);
  const setLoadingStage = (...args) => loadingController.setStage(...args);
  const updateLoadingProgress = (...args) => loadingController.update(...args);
  const hideLoading = () => loadingController.hide();

  const { notify, formatBytes, clamp, yieldForExport } = window.N1PdfShared;
  const DEFAULT_A3_SETTINGS = Object.freeze({
    a3Orientation: 'Landscape',
    globalScale: 1.0,
    globalPaddingMm: 0,
    cellGapMm: 0,
    dividerEnabled: false
  });
  const printBlobTimers = new Map();
  let exportHistoryUI = null;

  function releasePrintBlobUrl(url) {
    if (!url || !printBlobTimers.has(url)) return;
    clearTimeout(printBlobTimers.get(url));
    printBlobTimers.delete(url);
    try { URL.revokeObjectURL(url); } catch (_) { /* ignore */ }
  }

  function trackPrintBlobUrl(url, ttlMs = 300000) {
    if (!url) return;
    if (printBlobTimers.has(url)) clearTimeout(printBlobTimers.get(url));
    printBlobTimers.set(url, setTimeout(() => releasePrintBlobUrl(url), ttlMs));
  }

  function clearPrintBlobUrls() {
    for (const url of Array.from(printBlobTimers.keys())) {
      releasePrintBlobUrl(url);
    }
  }

  function parseFiniteInt(value, fallback, min, max) {
    if (typeof value !== 'number' && !(typeof value === 'string' && value.trim() !== '')) return fallback;
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return clamp(Math.trunc(num), min, max);
  }

  function parseFiniteFloat(value, fallback, min, max) {
    if (typeof value !== 'number' && !(typeof value === 'string' && value.trim() !== '')) return fallback;
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Number(clamp(num, min, max).toFixed(2));
  }

  function normalizeLayoutSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    return {
      a3Orientation: s.a3Orientation === 'Portrait' ? 'Portrait' : 'Landscape',
      globalScale: parseFiniteFloat(s.globalScale, DEFAULT_A3_SETTINGS.globalScale, 0.1, 3.0),
      globalPaddingMm: parseFiniteInt(s.globalPaddingMm, DEFAULT_A3_SETTINGS.globalPaddingMm, 0, 40),
      cellGapMm: parseFiniteInt(s.cellGapMm, DEFAULT_A3_SETTINGS.cellGapMm, 0, 30),
      dividerEnabled: Boolean(s.dividerEnabled)
    };
  }

  function currentLayoutSettings() {
    return normalizeLayoutSettings({ a3Orientation, globalScale, globalPaddingMm, cellGapMm, dividerEnabled });
  }

  function isDefaultLayoutSettings(raw) {
    const s = normalizeLayoutSettings(raw);
    return (
      s.a3Orientation === DEFAULT_A3_SETTINGS.a3Orientation &&
      Math.abs(s.globalScale - DEFAULT_A3_SETTINGS.globalScale) < 1e-6 &&
      s.globalPaddingMm === DEFAULT_A3_SETTINGS.globalPaddingMm &&
      s.cellGapMm === DEFAULT_A3_SETTINGS.cellGapMm &&
      s.dividerEnabled === DEFAULT_A3_SETTINGS.dividerEnabled
    );
  }

  function formatLayoutSummary(raw) {
    const s = normalizeLayoutSettings(raw);
    const isPortrait = s.a3Orientation === 'Portrait';
    const primary = isPortrait ? 'A3縦 (上下2面)' : 'A3横 (左右2面)';
    const compact = isPortrait ? 'A3縦 2面' : 'A3横 2面';
    const details = [];
    if (s.globalPaddingMm > 0) details.push(`余白${s.globalPaddingMm}mm`);
    if (s.cellGapMm > 0) details.push(`間隔${s.cellGapMm}mm`);
    if (Math.abs(s.globalScale - 1.0) >= 0.01) details.push(`${s.globalScale.toFixed(2)}×`);
    if (s.dividerEnabled) details.push('中央線');
    return { primary, compact, details: details.length ? details.join(' · ') : '余白0 · 1.00×' };
  }

  function suggestPresetName(raw, presetsObj) {
    const s = normalizeLayoutSettings(raw);
    let base = s.a3Orientation === 'Portrait' ? 'A3縦' : 'A3横';
    if (s.globalPaddingMm > 0) base += ` 余白${s.globalPaddingMm}`;
    if (s.dividerEnabled) base += ' 中央線';
    if (!presetsObj || !Object.hasOwn(presetsObj, base)) return base;
    let i = 2;
    while (Object.hasOwn(presetsObj, `${base} (${i})`)) i++;
    return `${base} (${i})`;
  }


  function getSourceDoc(docId) {
    return sourceDocsById.get(docId) || documents.find((d) => d.id === docId) || null;
  }

  function pruneUnusedSources() {
    const activeIds = new Set(documents.map((d) => d.id));
    for (const doc of documents) {
      for (const item of doc.items) {
        if (item.type === 'page' && item.sourceDocId) {
          activeIds.add(item.sourceDocId);
        }
      }
    }
    for (const [id, srcDoc] of sourceDocsById.entries()) {
      if (!activeIds.has(id)) {
        for (const key of Array.from(pageBitmapCache.keys())) {
          if (key.startsWith(`${id}:`)) {
            const { url } = pageBitmapCache.get(key);
            URL.revokeObjectURL(url);
            activeBlobUrls.delete(url);
            pageBitmapCache.delete(key);
          }
        }
        if (srcDoc.pdfDoc && typeof srcDoc.pdfDoc.destroy === 'function') {
          srcDoc.pdfDoc.destroy().catch(() => {});
        }
        sourceDocsById.delete(id);
      }
    }
  }

  // Settings Persistence (excluding transient pageRangeStr)
  function saveSettings() {
    try {
      const data = {
        ...currentLayoutSettings(),
        previewCols
      };
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(data));
    } catch (_) {
      // ignore
    }
    exportHistoryUI?.syncCurrent();
  }

  function restoreSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return;
      const s = JSON.parse(raw);
      if (!s || typeof s !== 'object') return;
      if (s.a3Orientation === 'Portrait' || s.a3Orientation === 'Landscape') a3Orientation = s.a3Orientation;
      if (Number.isFinite(s.globalScale)) globalScale = clamp(parseFloat(s.globalScale), 0.1, 3.0);
      if (Number.isFinite(s.globalPaddingMm)) globalPaddingMm = clamp(parseInt(s.globalPaddingMm, 10), 0, 40);
      if (Number.isFinite(s.cellGapMm)) cellGapMm = clamp(parseInt(s.cellGapMm, 10), 0, 30);
      if (typeof s.dividerEnabled === 'boolean') dividerEnabled = s.dividerEnabled;
      if (s.previewCols === 1 || s.previewCols === 2) previewCols = s.previewCols;
    } catch (_) {
      // ignore
    }
  }

  function syncAllControlsFromState() {
    a3OrientationSeg.querySelectorAll('[data-a3-orientation]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.a3Orientation === a3Orientation);
    });
    globalPaddingInput.value = String(globalPaddingMm);
    cellGapInput.value = String(cellGapMm);
    zoomScaleInput.value = globalScale.toFixed(2);
    pageRangeInput.value = pageRangeStr;
    dividerToggle.checked = dividerEnabled;
  }


  // Cache Management
  function disconnectLazyObserver() {
    if (pageLazyObserver) {
      pageLazyObserver.disconnect();
      pageLazyObserver = null;
    }
    lazyRendererQueue.clear();
  }

  function clearPageCache() {
    disconnectLazyObserver();
    pageRenderer.clear();
    viewer.clear();
  }

  const getCacheKey = (docId, pageIndex, scaleKey = PREVIEW_CACHE_TAG) => pageRenderer.key(docId, pageIndex, scaleKey);
  const getCachedPageBitmap = (doc, pageIndex, scaleKey = PREVIEW_CACHE_TAG) => pageRenderer.get(doc, pageIndex, scaleKey);

  // Presets
  const presetStore = window.N1PdfShared.createPresetStore(PRESET_STORAGE_KEY, () => notify('プリセットの保存に失敗しました。', 'error'));
  const readPresets = () => presetStore.read();
  const writePresets = (presets) => presetStore.write(presets);
  const exportHistoryStore = window.N1PdfShared.createExportHistoryStore({
    storageKey: EXPORT_HISTORY_STORAGE_KEY,
    maxEntries: 6,
    normalize: normalizeLayoutSettings
  });

  function loadPresets() {
    const presets = readPresets();
    if (Object.keys(presets).length === 0) {
      presets['デフォルト'] = normalizeLayoutSettings(DEFAULT_A3_SETTINGS);
      writePresets(presets);
    }

    presetSelect.innerHTML = '<option value="">-- 保存済みの設定 --</option>';
    Object.keys(presets).forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      presetSelect.appendChild(opt);
    });
  }

  function applyLayoutValues(rawSettings, message) {
    const n = normalizeLayoutSettings(rawSettings);
    a3Orientation = n.a3Orientation;
    globalScale = n.globalScale;
    globalPaddingMm = n.globalPaddingMm;
    cellGapMm = n.cellGapMm;
    dividerEnabled = n.dividerEnabled;

    syncAllControlsFromState();
    updatePreviewScale();
    scheduleRender(0);
    if (message) notify(message, 'info');
  }

  function applyPreset(name) {
    const presets = readPresets();
    const preset = presets[name];
    if (!preset) return;
    applyLayoutValues(preset, `プリセット「${name}」を適用しました`);
  }

  function savePreset(name, customSettings = null) {
    const presets = readPresets();
    const target = normalizeLayoutSettings(customSettings || currentLayoutSettings());
    presets[name] = target;
    writePresets(presets);
    loadPresets();
    const curSig = exportHistoryStore.signatureOf(currentLayoutSettings());
    if (exportHistoryStore.signatureOf(target) === curSig) {
      presetSelect.value = name;
      presetNameInput.value = name;
      btnDeletePreset.classList.remove('hidden');
    } else if (presetSelect.value === name || presetNameInput.value.trim() === name) {
      presetSelect.value = '';
      presetNameInput.value = '';
      btnDeletePreset.classList.add('hidden');
    }
    exportHistoryUI?.render();
    notify(`プリセット「${name}」を保存しました`, 'success');
  }

  function deletePreset(name) {
    const presets = readPresets();
    delete presets[name];
    writePresets(presets);
    loadPresets();
    presetNameInput.value = '';
    btnDeletePreset.classList.add('hidden');
    exportHistoryUI?.render();
    notify(`プリセット「${name}」を削除しました`, 'info');
  }

  // IndexedDB Cache Helper (multi-PDF)
  async function persistDocumentsToCache({ clear = false, restored = false } = {}) {
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = null;
    const myRevision = ++cacheRevision;
    const cache = window.KonLabT3?.Cache;
    let status;
    try {
      if (!cache) {
        status = '利用不可';
      } else if (clear || (cache.isEnabled() && !documents.length)) {
        const savedAt = workspaceJournal.write(Model.snapshotWorkspace([], ''));
        const deleted = await Promise.all([cache.del(LAST_DOCS_CACHE_KEY), cache.del(LEGACY_FILE_CACHE_KEY)]);
        if (deleted.every(Boolean)) workspaceJournal.clear(savedAt);
        status = cache.isEnabled() ? 'クリア済' : 'キャッシュ無効';
      } else if (!cache.isEnabled()) {
        workspaceJournal.clear();
        status = 'キャッシュ無効';
      } else {
        const workspaceState = Model.snapshotWorkspace(documents, pageRangeStr);
        const sourceIds = new Set();
        for (const doc of workspaceState.documents) {
          sourceIds.add(doc.sourceId);
          for (const item of doc.items) if (!item.blank) sourceIds.add(item.sourceId);
        }
        const sources = Array.from(sourceIds, (id) => getSourceDoc(id));
        const totalBytes = sources.reduce((sum, src) => sum + src.buffer.byteLength, 0);
        if (totalBytes > MAX_PDF_CACHE_BYTES) {
          await Promise.all([cache.del(LAST_DOCS_CACHE_KEY), cache.del(LEGACY_FILE_CACHE_KEY)]);
          status = `25 MB超のため未保存 (${formatBytes(totalBytes)})`;
        } else {
          const savedAt = workspaceJournal.write(workspaceState);
          const payload = {
            entries: sources.map(({ id, name, buffer }) => ({ id, name, buffer, size: buffer.byteLength })),
            workspaceState,
            savedAt
          };
          const ok = await cache.set(LAST_DOCS_CACHE_KEY, payload, { sizeBytes: totalBytes });
          if (ok) {
            workspaceJournal.clear(savedAt);
            await cache.del(LEGACY_FILE_CACHE_KEY);
          }
          status = ok ? `${restored ? '復元済' : '保存済'} (${formatBytes(totalBytes)})` : '保存スキップ';
        }
      }
    } catch (err) {
      console.error(err);
      status = '保存できませんでした';
    }
    if (myRevision === cacheRevision) {
      cacheStatusText = status;
      summaryCache.textContent = status;
    }
  }

  function workspaceChanged(debounceMs = 0) {
    if (window.KonLabT3?.Cache?.isEnabled()) {
      workspaceJournal.write(Model.snapshotWorkspace(documents, pageRangeStr));
    }
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = setTimeout(persistDocumentsToCache, 60);
    updateActionButtonsState();
    scheduleRender(debounceMs);
  }

  function updatePageRange(debounceMs) {
    const value = pageRangeInput.value.trim();
    const totalPages = documents.reduce((max, doc) => Math.max(max, doc.numPages), 0);
    const { error } = Model.parsePageRange(value, totalPages, { collect: false });
    if (error) pageRangeInput.setAttribute('aria-invalid', 'true');
    else pageRangeInput.removeAttribute('aria-invalid');
    pageRangeError.textContent = error;
    pageRangeError.hidden = !error;
    if (error) return;
    if (!debounceMs) pageRangeInput.value = value;
    if (value !== pageRangeStr) {
      pageRangeStr = value;
      workspaceChanged(debounceMs);
    } else if (!debounceMs && cacheSaveTimer !== null) {
      persistDocumentsToCache();
      scheduleRender(0);
    }
  }

  async function clearLoadedPdfs() {
    loadToken++;
    renderToken++;
    const oldSources = Array.from(sourceDocsById.values());
    documents = [];
    sourceDocsById.clear();
    selectedKey = '';
    explorerSearchQuery = '';
    explorerSearchInput.value = '';
    btnExplorerSearchClear.classList.add('hidden');
    pageRangeStr = '';
    pageRangeInput.value = '';
    pageRangeInput.removeAttribute('aria-invalid');
    pageRangeError.hidden = true;
    clearPageCache();
    downloadUrls.clear();
    exportHistoryUI?.clearPrintReady();

    const cleared = persistDocumentsToCache({ clear: true });
    renderEmptyCanvas();
    updateActionButtonsState();
    refreshExplorer(new Map());
    updateSummaryUI(new Map());
    await Promise.all([...oldSources.map(({ pdfDoc }) => pdfDoc.destroy().catch(() => {})), cleared]);
    notify('PDFとキャッシュをクリアしました', 'info');
  }

  function removeDocument(docId) {
    const idx = documents.findIndex((doc) => doc.id === docId);
    if (idx === -1) return;
    const [removed] = documents.splice(idx, 1);
    pruneUnusedSources();
    if (selectedKey.startsWith(`doc:${docId}`) || selectedKey.startsWith(`sheet:${docId}:`)) {
      selectedKey = '';
    }
    workspaceChanged();
    notify(`${removed.name} を削除しました`, 'info');
  }

  // Core Multi-PDF Loader
  async function loadPdfEntries(entries, { fromCache = false, workspaceState, recovering = false } = {}) {
    if (!entries.length) return;
    if (!window.pdfjsLib) {
      notify('PDF.js ライブラリの読み込みに失敗しました。再読み込みしてください。', 'error');
      return;
    }
    const myLoadToken = ++loadToken;
    const title = fromCache ? 'キャッシュからPDFを復元中...' : 'PDFを読み込み中...';
    let activeTask = null;
    let loaded = new Map();
    let failed = [];
    let committed = false;
    showLoading(entries.length, title, {
      unit: 'ファイル',
      onCancel: () => {
        loadToken++;
        activeTask?.destroy().catch(() => {});
        hideLoading();
        notify('PDFの読み込みを中止しました', 'info');
      }
    });

    try {
      const result = await window.N1PdfShared.readPdfEntries(entries, {
        pdfjsLib: window.pdfjsLib,
        isCurrent: () => myLoadToken === loadToken,
        onTask: (task) => { activeTask = task; },
        onStage: (entry, index, total) => setLoadingStage(title, `${entry.name} (${index + 1} / ${total} ファイル)`),
        onProgress: (current, total) => updateLoadingProgress(current, total, 'ファイル'),
        createDocument: (entry, buffer, pdfDoc) => Model.createDocument({
          id: entry.id, name: entry.name, size: buffer.byteLength,
          numPages: pdfDoc.numPages, pdfDoc, buffer
        })
      });
      loaded = result.loaded;
      failed = result.failed;
      if (result.cancelled) return;

      if (!loaded.size) return;
      const first = documents.length === 0;
      const restoredDocs = Model.restoreWorkspace(workspaceState, loaded);
      loaded.forEach((doc, id) => sourceDocsById.set(id, doc));
      documents.push(...restoredDocs);
      committed = true;
      if (fromCache) {
        pageRangeStr = typeof workspaceState?.pageRange === 'string' ? workspaceState.pageRange : '';
        pageRangeInput.value = pageRangeStr;
        const totalBytes = Array.from(loaded.values()).reduce((sum, doc) => sum + doc.size, 0);
        cacheStatusText = `復元済 (${formatBytes(totalBytes)})`;
        if (recovering) {
          pruneUnusedSources();
          persistDocumentsToCache({ restored: true });
        }
      } else {
        persistDocumentsToCache();
      }

      updateActionButtonsState();
      await renderLayout();
      if (myLoadToken !== loadToken) return;
      if (fromCache) {
        if (restoredDocs.length) notify(`${restoredDocs.length}件のPDFをキャッシュから復元しました`, 'info');
      } else if (!failed.length) {
        const addedPages = restoredDocs.reduce((sum, doc) => sum + doc.numPages, 0);
        const label = restoredDocs.length === 1 ? restoredDocs[0].name : `${restoredDocs.length}件のPDF`;
        notify(`${label} (${addedPages}ページ) を読み込みました`, 'success');
        if (first) {
          exportHistoryUI?.suggestRestoreIfUseful();
        }
      }
    } finally {
      if (!committed) {
        for (const { pdfDoc } of loaded.values()) pdfDoc.destroy().catch(() => {});
      }
      if (myLoadToken === loadToken) {
        hideLoading();
        if (failed.length) notify(`PDFの読み込みに失敗しました（${failed.join('、')}）`, 'error');
      }
    }
  }

  async function handleFiles(fileList) {
    if (!fileList || fileList.length === 0) return;
    const validFiles = Array.from(fileList).filter(
      (f) => f && (f.type === 'application/pdf' || /\.pdf$/i.test(f.name))
    );
    if (validFiles.length === 0) {
      notify('PDFファイルを選択してください。', 'warn');
      return;
    }

    await loadPdfEntries(validFiles.map((file) => ({ file, name: file.name })));
  }

  function computeAllDocuments() {
    const map = new Map();
    for (const doc of documents) {
      map.set(doc.id, Model.computeDocSheets(doc, 2, pageRangeStr, { a3Mode: true }));
    }
    return map;
  }

  function scrollToPreviewTarget(selector) {
    const el = previewContainer.querySelector(selector);
    if (!el) return;
    viewer.reveal(el);
    const flashClass = el.classList.contains('slot') ? 'slot-flash' : 'sheet-flash';
    el.classList.add(flashClass);
    setTimeout(() => el.classList.remove(flashClass), 900);
  }

  function refreshExplorer(computedByDocId) {
    ExplorerUI.renderExplorerTree({
      Model,
      container: explorerTreeEl,
      documents,
      computedByDocId,
      slotsPerSheet: 2,
      a3Mode: true,
      searchQuery: explorerSearchQuery,
      selectedKey,
      formatBytes,
      callbacks: {
        onTreeChanged: () => refreshExplorer(computeAllDocuments()),
        onSelect: (key, selector) => {
          selectedKey = key;
          if (explorerTreeEl) {
            explorerTreeEl.querySelectorAll('.n1-exp-row.is-selected').forEach((el) => el.classList.remove('is-selected'));
            let targetRow = null;
            if (key.startsWith('doc:')) {
              targetRow = explorerTreeEl.querySelector(`.n1-exp-row.is-doc[data-doc-id="${key.slice(4)}"]`);
            } else if (key.startsWith('sheet:')) {
              const parts = key.split(':');
              targetRow = explorerTreeEl.querySelector(`.n1-exp-row.is-sheet[data-doc-id="${parts[1]}"][data-sheet-idx="${parts[2]}"]`);
            } else if (key.startsWith('item:')) {
              targetRow = explorerTreeEl.querySelector(`.n1-exp-row.is-item[data-item-uid="${key.slice(5)}"]`);
            }
            if (targetRow) targetRow.classList.add('is-selected');
          }
          if (selector) scrollToPreviewTarget(selector);
        },
        onMoveDoc: (fromIdx, toIdx, pos) => {
          if (Model.reorderDocuments(documents, fromIdx, toIdx, pos)) {
            workspaceChanged();
          }
        },
        onRemoveDoc: (docId) => removeDocument(docId),
        onMoveSheet: (doc, fromS, toS, pos) => {
          if (Model.reorderSheetInDoc(doc, 2, pageRangeStr, fromS, toS, pos, { a3Mode: true })) {
            workspaceChanged();
          }
        },
        onMoveItem: (doc, fromUid, toUid, pos) => {
          if (Model.moveItemInDoc(doc, fromUid, toUid, pos)) workspaceChanged();
        },
        onMoveItemAcrossDocs: (fromDocId, fromUid, toDocId, toUid, pos) => {
          if (Model.moveItemAcrossDocs(documents, fromDocId, fromUid, toDocId, toUid, pos)) {
            pruneUnusedSources();
            workspaceChanged();
          }
        },
        onAppendItemToDoc: (fromDocId, fromUid, toDocId) => {
          if (Model.appendItemToDoc(documents, fromDocId, fromUid, toDocId)) {
            pruneUnusedSources();
            workspaceChanged();
          }
        },
        onMoveItemOffset: (doc, uid, delta) => {
          if (Model.moveItemByOffset(doc, uid, delta)) workspaceChanged();
        },
        onToggleA3Full: (doc, uid) => {
          if (Model.toggleA3FullItem(doc, uid)) workspaceChanged();
        },
        onRotateItem: (doc, uid) => {
          if (Model.rotateItem(doc, uid, 90)) workspaceChanged();
        },
        onDuplicateItem: (doc, uid) => {
          Model.duplicateItem(doc, uid);
          workspaceChanged();
        },
        onInsertBlank: (doc, uid) => {
          Model.insertBlankBefore(doc, uid);
          workspaceChanged();
        },
        onToggleHideItem: (doc, uid) => {
          Model.toggleHideItem(doc, uid);
          workspaceChanged();
        },
        onRemoveItem: (doc, uid) => {
          Model.removeItem(doc, uid);
          pruneUnusedSources();
          workspaceChanged();
        }
      }
    });
  }

  function updateActionButtonsState() {
    const hasDocs = documents.length > 0;
    const hasOutput = hasDocs && Array.from(computeAllDocuments().values())
      .some((info) => info.activeVisibleCount > 0);
    const exportDisabled = isExporting || !hasOutput;
    [btnExportTop, btnExport, btnExportDrawer, btnPrint, btnPrintDrawer].forEach((btn) => {
      if (btn) btn.disabled = exportDisabled;
    });
    if (btnClearAll) btnClearAll.disabled = !hasDocs || isExporting;
    if (btnClearDrawer) btnClearDrawer.disabled = !hasDocs || isExporting;
    btnOpenFileLabel.textContent = hasDocs ? 'PDFを追加' : 'PDFを開く';
    btnOpenFile.setAttribute('aria-label', btnOpenFileLabel.textContent);
  }

  function updateSummaryUI(computedByDocId) {
    const oriLabel = a3Orientation === 'Portrait' ? 'A3縦 (上下2面)' : 'A3横 (左右2面)';
    const shortOri = a3Orientation === 'Portrait' ? 'A3縦' : 'A3横';
    summaryRange.textContent = pageRangeStr.trim() ? pageRangeStr.trim() : '全ページ';
    summaryCache.textContent = cacheStatusText;

    if (documents.length === 0) {
      sheetSummaryBadge.textContent = 'PDF未読込';
      sheetSummaryBadge.classList.remove('t3-badge-accent');
      summaryFilename.textContent = '未読込';
      summaryFilename.title = '';
      summaryPages.textContent = '—';
      summarySheets.textContent = '—';
      summaryLayout.textContent = oriLabel;
      if (explorerHiddenBanner) explorerHiddenBanner.classList.add('hidden');
      if (explorerFooterHint) explorerFooterHint.classList.add('hidden');
      return;
    }

    let totalSourcePages = 0;
    let activePages = 0;
    let totalSheets = 0;
    let totalHidden = 0;
    let totalA3Full = 0;

    for (const doc of documents) {
      totalSourcePages += doc.numPages;
      const info = computedByDocId.get(doc.id);
      if (info) {
        activePages += info.activePageCount;
        totalHidden += info.hiddenCount;
        totalA3Full += info.a3FullCount || 0;
        totalSheets += info.sheets.filter((s) => s.visibleItems.length > 0).length;
      }
    }

    const extra = totalA3Full > 0 ? ` · 全画面${totalA3Full}` : '';
    sheetSummaryBadge.textContent = documents.length > 1
      ? `${documents.length}ファイル · ${activePages}頁 → ${totalSheets}枚 (${shortOri}${extra})`
      : `${activePages}頁 → ${totalSheets}枚 (${shortOri}${extra})`;
    sheetSummaryBadge.classList.add('t3-badge-accent');

    if (documents.length === 1) {
      summaryFilename.textContent = documents[0].name;
      summaryFilename.title = documents[0].name;
    } else {
      summaryFilename.textContent = `${documents.length}ファイル (${documents.map((d) => d.name).join(', ')})`;
      summaryFilename.title = documents.map((d) => d.name).join('\n');
    }
    summaryPages.textContent = `${activePages} / ${totalSourcePages} ページ`;
    summarySheets.textContent = `${totalSheets} シート`;
    summaryLayout.textContent = totalA3Full > 0 ? `${shortOri} · 全画面${totalA3Full}頁` : oriLabel;

    if (explorerHiddenBanner && explorerHiddenCount) {
      if (totalHidden > 0) {
        explorerHiddenCount.textContent = `除外中: ${totalHidden}頁`;
        explorerHiddenBanner.classList.remove('hidden');
      } else {
        explorerHiddenBanner.classList.add('hidden');
      }
    }
    if (explorerFooterHint) {
      explorerFooterHint.classList.remove('hidden');
    }
  }

  function renderEmptyCanvas() {
    previewContainer.innerHTML = `
      <div class="t3-empty-canvas">
        <div class="t3-empty-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="14" x="3" y="5" rx="2"/><path d="M12 5v14"/></svg>
        </div>
        <h2 class="t3-empty-title">A3拡大・見開きPDFを開始</h2>
        <p class="t3-empty-desc">PDFをドロップするとA3用紙に最適な向きで自動割付します。<br>ページ単位で「A3全画面」や「複製」、複数PDFのページ移動も可能です。</p>
        <div class="n1-empty-actions">
          <button type="button" id="empty-select-btn" class="t3-btn t3-btn-primary">PDFを開く (複数選択可)</button>
        </div>
      </div>
    `;
    const btn = document.getElementById('empty-select-btn');
    if (btn) btn.addEventListener('click', () => fileInput.click());
    viewer.sync();
  }

  function capturePreviewScrollAnchor() {
    if (!previewScrollArea || !previewContainer) return null;
    const wrappers = previewContainer.querySelectorAll('.sheet-wrapper');
    if (wrappers.length === 0) return null;
    const scrollRect = previewScrollArea.getBoundingClientRect();
    const scrollTop = previewScrollArea.scrollTop;
    const scrollLeft = previewScrollArea.scrollLeft;
    for (let i = 0; i < wrappers.length; i++) {
      const el = wrappers[i];
      const rect = el.getBoundingClientRect();
      if (rect.bottom > scrollRect.top + 1) {
        return {
          id: el.id || '',
          index: i,
          offsetFromTop: rect.top - scrollRect.top,
          scrollTop,
          scrollLeft
        };
      }
    }
    const last = wrappers[wrappers.length - 1];
    return {
      id: last.id || '',
      index: wrappers.length - 1,
      offsetFromTop: last.getBoundingClientRect().top - scrollRect.top,
      scrollTop,
      scrollLeft
    };
  }

  function restorePreviewScrollAnchor(anchor) {
    if (!anchor || !previewScrollArea || !previewContainer) return;
    let target = anchor.id ? document.getElementById(anchor.id) : null;
    if (target && !previewContainer.contains(target)) target = null;
    if (!target) {
      const wrappers = previewContainer.querySelectorAll('.sheet-wrapper');
      target = wrappers[anchor.index] || wrappers[wrappers.length - 1] || null;
    }
    if (target) {
      const scrollRect = previewScrollArea.getBoundingClientRect();
      const currentOffset = target.getBoundingClientRect().top - scrollRect.top;
      const delta = currentOffset - anchor.offsetFromTop;
      if (Math.abs(delta) > 0.5) {
        previewScrollArea.scrollTop += delta;
      }
    } else {
      previewScrollArea.scrollTop = anchor.scrollTop;
    }
    previewScrollArea.scrollLeft = anchor.scrollLeft;
  }

  function updatePreviewScale() {
    previewContainer.style.setProperty('--page-scale', String(globalScale));
  }

  function scheduleRender(debounceMs = 0) {
    saveSettings();
    if (documents.length === 0) {
      renderToken++;
      clearPageCache();
      renderEmptyCanvas();
      refreshExplorer(new Map());
      updateSummaryUI(new Map());
      return;
    }
    if (renderDebounceTimer !== null) {
      clearTimeout(renderDebounceTimer);
      renderDebounceTimer = null;
    }
    if (renderRafId !== null) {
      cancelAnimationFrame(renderRafId);
      renderRafId = null;
    }

    const trigger = () => {
      renderRafId = requestAnimationFrame(() => {
        renderRafId = null;
        renderLayout();
      });
    };

    if (debounceMs > 0) {
      renderDebounceTimer = setTimeout(() => {
        renderDebounceTimer = null;
        trigger();
      }, debounceMs);
    } else {
      trigger();
    }
  }

  // Decode uncached pages with bounded concurrency
  async function ensurePagesCached(tasks, totalActivePages, myToken) {
    const uncached = tasks.filter((t) => !pageBitmapCache.has(getCacheKey(t.doc.id, t.pageIndex)));
    if (uncached.length === 0) {
      if (myToken === renderToken) hideLoading();
      return true;
    }

    const title = totalActivePages > tasks.length
      ? `先頭プレビューを生成中...（全${totalActivePages}頁中の先頭）`
      : 'ページプレビューを生成中...';
    showLoading(uncached.length, title, { unit: '頁' });
    let completed = 0;
    let cursor = 0;

    async function worker() {
      while (cursor < uncached.length) {
        if (myToken !== renderToken) return;
        const task = uncached[cursor++];
        try {
          await getCachedPageBitmap(task.doc, task.pageIndex);
        } catch (err) {
          console.error(`Doc ${task.doc.name} page ${task.pageIndex + 1} render error:`, err);
        }
        completed++;
        if (myToken === renderToken) {
          updateLoadingProgress(completed, uncached.length, '頁');
        }
      }
    }

    const workers = [];
    const workerCount = Math.min(DECODE_CONCURRENCY, uncached.length);
    for (let w = 0; w < workerCount; w++) {
      workers.push(worker());
    }
    await Promise.all(workers);

    if (myToken === renderToken) {
      hideLoading();
      return true;
    }
    return false;
  }

  let runLazyJob;
  const lazyRendererQueue = window.N1PdfShared.createLazyQueue(MAX_LAZY_CONCURRENCY, (job) => runLazyJob(job));

  runLazyJob = async function ({ img, myToken }) {
    if (myToken !== renderToken || img.dataset.loaded === '1') return;
    const docId = img.dataset.docId || '';
    const pageIndex = parseInt(img.dataset.pageIndex || '', 10);
    const doc = getSourceDoc(docId);
    if (!doc || !Number.isFinite(pageIndex)) return;
    img.dataset.loaded = '1';
    try {
      const entry = await getCachedPageBitmap(doc, pageIndex);
      if (myToken !== renderToken || !entry || !entry.url) return;
      ExplorerUI.applyPagePreview(Model, img, entry, true);
      if (img.parentElement) img.parentElement.classList.remove('is-loading');
    } catch (err) {
      img.dataset.loaded = '0';
      console.error(`Lazy A3 doc ${doc.name} page ${pageIndex + 1} render error:`, err);
    }
  };

  function hydrateLazyImage(img, myToken) {
    if (myToken !== renderToken || img.dataset.loaded === '1') return;
    lazyRendererQueue.enqueue({ img, myToken });
  }

  // Render Layout + Explorer
  async function renderLayout() {
    if (documents.length === 0) {
      disconnectLazyObserver();
      renderEmptyCanvas();
      refreshExplorer(new Map());
      updateSummaryUI(new Map());
      return;
    }

    const myToken = ++renderToken;
    const scrollAnchor = capturePreviewScrollAnchor();
    updatePreviewScale();
    disconnectLazyObserver();
    const computedByDocId = computeAllDocuments();

    const decodeTasks = [];
    const seen = new Set();
    const totalActivePages = Array.from(computedByDocId.values()).reduce((sum, info) => sum + info.activePageCount, 0);
    collectEagerPages:
    for (const doc of documents) {
      const info = computedByDocId.get(doc.id);
      if (!info) continue;
      for (const sheet of info.sheets) {
        for (const entry of sheet.visibleItems) {
          if (entry.item.type === 'page') {
            const srcId = entry.item.sourceDocId || doc.id;
            const srcDoc = getSourceDoc(srcId);
            if (!srcDoc) continue;
            const k = `${srcId}:${entry.item.pageIndex}`;
            if (!seen.has(k)) {
              seen.add(k);
              decodeTasks.push({ doc: srcDoc, pageIndex: entry.item.pageIndex });
              if (decodeTasks.length >= INITIAL_EAGER_PAGES) break collectEagerPages;
            }
          }
        }
      }
    }

    const ok = await ensurePagesCached(decodeTasks, totalActivePages, myToken);
    if (!ok || myToken !== renderToken) return;

    const physicalW = a3Orientation === 'Portrait' ? 297 : 420;
    const physicalH = a3Orientation === 'Portrait' ? 420 : 297;
    const mmToSheetWidth = 100 / physicalW;

    const frag = document.createDocumentFragment();
    const lazyImages = [];
    const showDocBanners = documents.length > 1;

    for (const doc of documents) {
      const info = computedByDocId.get(doc.id);
      if (!info) continue;
      const visibleSheets = info.sheets.filter((s) => s.visibleItems.length > 0);

      if (showDocBanners) {
        const banner = document.createElement('div');
        banner.className = 'n1-doc-divider';
        banner.dataset.docSection = doc.id;

        const left = document.createElement('span');
        left.className = 'n1-doc-divider-left';
        left.innerHTML = ExplorerUI.ICONS.pdf;
        const svg = left.querySelector('svg');
        if (svg) {
          svg.style.width = '14px';
          svg.style.height = '14px';
          svg.style.color = 'var(--t3-danger)';
        }
        const nameEl = document.createElement('span');
        nameEl.className = 'n1-doc-divider-name';
        nameEl.textContent = doc.name;
        left.appendChild(nameEl);

        const metaEl = document.createElement('span');
        metaEl.className = 'n1-doc-divider-meta';
        metaEl.textContent = `${info.activePageCount}頁 → ${visibleSheets.length}シート`;

        banner.append(left, metaEl);
        frag.appendChild(banner);
      }

      if (visibleSheets.length === 0) {
        const emptyNotice = document.createElement('div');
        emptyNotice.className = 'n1-doc-divider';
        emptyNotice.id = `sheet-${doc.id}-0`;
        emptyNotice.textContent = `${doc.name}: 表示可能なページがありません（すべて除外または範囲外）`;
        frag.appendChild(emptyNotice);
        continue;
      }

      for (let s = 0; s < info.sheets.length; s++) {
        const sheet = info.sheets[s];
        if (sheet.visibleItems.length === 0) continue;

        const isA3Sheet = Boolean(sheet.isA3FullSheet);
        const cols = isA3Sheet ? 1 : (a3Orientation === 'Portrait' ? 1 : 2);
        const rows = isA3Sheet ? 1 : (a3Orientation === 'Portrait' ? 2 : 1);

        const wrapperEl = document.createElement('div');
        wrapperEl.className = 'sheet-wrapper';
        wrapperEl.id = `sheet-${doc.id}-${sheet.sheetIndexInDoc}`;

        const metaEl = document.createElement('div');
        metaEl.className = 'sheet-meta';
        const origNo = sheet.originalSheetNo || (sheet.sheetIndexInDoc + 1);
        const orderSuffix = origNo !== sheet.sheetIndexInDoc + 1 ? ` (出力順 #${sheet.sheetIndexInDoc + 1})` : '';
        const leftLabel = showDocBanners
          ? `${doc.name} · シート ${origNo}${orderSuffix}`
          : `シート ${origNo} / ${info.sheets.length}${orderSuffix}`;
        const modeTag = isA3Sheet
          ? 'A3 全画面 (1面)'
          : (a3Orientation === 'Portrait' ? 'A3縦 · 上下2面' : 'A3横 · 左右2面');
        const leftSpan = document.createElement('span');
        leftSpan.textContent = leftLabel;
        const rightSpan = document.createElement('span');
        rightSpan.textContent = modeTag;
        metaEl.append(leftSpan, rightSpan);
        wrapperEl.appendChild(metaEl);

        const sheetEl = document.createElement('div');
        sheetEl.className = 'sheet';
        sheetEl.style.aspectRatio = `${physicalW} / ${physicalH}`;
        sheetEl.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
        sheetEl.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
        sheetEl.style.gridAutoFlow = 'row';
        sheetEl.style.padding = `${globalPaddingMm * mmToSheetWidth}cqw`;
        sheetEl.style.gap = `${isA3Sheet ? 0 : cellGapMm * mmToSheetWidth}cqw`;

        const totalSlots = isA3Sheet ? 1 : 2;
        const slotW = (physicalW - globalPaddingMm * 2 - (cols > 1 ? cellGapMm : 0)) / cols;
        const slotH = (physicalH - globalPaddingMm * 2 - (rows > 1 ? cellGapMm : 0)) / rows;

        for (let i = 0; i < totalSlots; i++) {
          const entry = sheet.visibleItems[i] || null;
          const slotEl = document.createElement('div');
          slotEl.className = 'slot';

          if (dividerEnabled && !isA3Sheet && i === 0) {
            if (a3Orientation === 'Landscape') slotEl.classList.add('divider-right');
            else slotEl.classList.add('divider-bottom');
          }

          const overlayEl = document.createElement('div');
          overlayEl.className = 'slot-overlay';

          if (entry && entry.item) {
            const item = entry.item;
            slotEl.dataset.itemUid = item.uid;
            if (item.type === 'page') {
              const srcId = item.sourceDocId || doc.id;
              const srcDoc = getSourceDoc(srcId);
              const cached = srcDoc ? pageBitmapCache.get(getCacheKey(srcId, item.pageIndex)) : null;

              const img = document.createElement('img');
              img.className = 'page-preview-img';
              img.alt = `ページ ${item.pageIndex + 1}`;
              img.dataset.rotation = String(item.rotation || 0);
              img.dataset.slotW = String(slotW);
              img.dataset.slotH = String(slotH);

              img.dataset.docId = srcId;
              img.dataset.pageIndex = String(item.pageIndex);
              if (cached && cached.url) {
                ExplorerUI.applyPagePreview(Model, img, cached, true);
                img.dataset.loaded = '1';
              } else {
                slotEl.classList.add('is-loading');
                lazyImages.push(img);
              }
              slotEl.appendChild(img);

              const numOverlay = document.createElement('div');
              numOverlay.className = 'page-number-overlay';
              numOverlay.textContent = String(item.pageIndex + 1);
              slotEl.appendChild(numOverlay);

              if (entry.isForeign && item.sourceDocName) {
                const srcBadge = document.createElement('div');
                srcBadge.className = 'slot-source-badge';
                srcBadge.textContent = ExplorerUI.formatShortSourceName(item.sourceDocName, 14);
                srcBadge.title = `元PDF: ${item.sourceDocName}`;
                slotEl.appendChild(srcBadge);
              }

              if (entry.copyNumber > 1) {
                const badge = document.createElement('div');
                badge.className = 'copy-badge';
                badge.textContent = `複製 [${entry.copyNumber}]`;
                slotEl.appendChild(badge);
                img.classList.add('is-duplicate');
              }

              const tbContent = slotToolbarTemplate.content.cloneNode(true);
              const btnA3Toggle = tbContent.querySelector('.btn-a3-toggle');
              if (item.isA3Full) {
                btnA3Toggle.textContent = 'A4に戻す';
                btnA3Toggle.classList.add('is-active');
              } else {
                btnA3Toggle.textContent = 'A3表示';
              }
              btnA3Toggle.addEventListener('click', () => {
                Model.toggleA3FullItem(doc, item.uid);
                workspaceChanged();
              });
              tbContent.querySelector('.btn-duplicate').addEventListener('click', () => {
                Model.duplicateItem(doc, item.uid);
                workspaceChanged();
              });
              tbContent.querySelector('.btn-skip').addEventListener('click', () => {
                Model.toggleHideItem(doc, item.uid);
                workspaceChanged();
              });
              tbContent.querySelector('.btn-blank').addEventListener('click', () => {
                Model.insertBlankBefore(doc, item.uid);
                workspaceChanged();
              });
              overlayEl.appendChild(tbContent);
            } else if (item.type === 'blank') {
              slotEl.classList.add('is-skipped');
              const tbContent = emptySlotToolbarTemplate.content.cloneNode(true);
              tbContent.querySelector('.btn-remove-blank').addEventListener('click', () => {
                Model.removeItem(doc, item.uid);
                workspaceChanged();
              });
              overlayEl.appendChild(tbContent);
            }
          } else {
            slotEl.classList.add('is-ghost');
          }

          slotEl.appendChild(overlayEl);
          sheetEl.appendChild(slotEl);
        }

        wrapperEl.appendChild(sheetEl);
        frag.appendChild(wrapperEl);
      }
    }

    if (myToken !== renderToken) return;
    previewContainer.replaceChildren(frag);
    viewer.sync({ w: physicalW, h: physicalH });
    if (scrollAnchor) restorePreviewScrollAnchor(scrollAnchor);
    refreshExplorer(computedByDocId);
    updateSummaryUI(computedByDocId);

    if (lazyImages.length > 0) {
      if (typeof IntersectionObserver === 'function') {
        // 画面の外のシートは組まれないので、シート単位で見張る
        pageLazyObserver = new IntersectionObserver((entries) => {
          if (myToken !== renderToken) return;
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            pageLazyObserver.unobserve(entry.target);
            entry.target.querySelectorAll('.page-preview-img').forEach((img) => hydrateLazyImage(img, myToken));
          }
        }, { root: previewScrollArea || null, rootMargin: '800px 0px' });
        new Set(lazyImages.map((img) => img.closest('.sheet-wrapper'))).forEach((wrapper) => pageLazyObserver.observe(wrapper));
      } else {
        lazyImages.forEach((img) => hydrateLazyImage(img, myToken));
      }
    }
  }

  // Vector-preserving A3 PDF Export via pdf-lib (supports multi-PDF & cross-PDF moves)
  async function createFinalPdfBlob() {
    if (documents.length === 0) return null;

    const { PDFDocument, degrees, rgb } = window.PDFLib;
    const finalDoc = await PDFDocument.create();
    const computedByDocId = computeAllDocuments();

    const A3_W = 841.89;
    const A3_H = 1190.55;
    const PAGE_WIDTH = a3Orientation === 'Portrait' ? Math.min(A3_W, A3_H) : Math.max(A3_W, A3_H);
    const PAGE_HEIGHT = a3Orientation === 'Portrait' ? Math.max(A3_W, A3_H) : Math.min(A3_W, A3_H);

    const padPt = globalPaddingMm * 2.83465;
    const gapPt = cellGapMm * 2.83465;
    const printableW = PAGE_WIDTH - padPt * 2;
    const printableH = PAGE_HEIGHT - padPt * 2;

    if (printableW <= 20 || printableH <= 20) {
      throw new Error('余白が大きすぎるため出力領域を確保できません。余白を減らしてください。');
    }

    const allSheets = [];
    const variationsBySrcId = new Map();

    for (const doc of documents) {
      const info = computedByDocId.get(doc.id);
      if (!info) continue;
      for (const sheet of info.sheets) {
        if (sheet.visibleItems.length === 0) continue;
        const isA3Sheet = Boolean(sheet.isA3FullSheet);
        allSheets.push({ doc, sheet, isA3Sheet });
        for (const entry of sheet.visibleItems) {
          if (entry.item.type === 'page') {
            const srcId = entry.item.sourceDocId || doc.id;
            if (!variationsBySrcId.has(srcId)) variationsBySrcId.set(srcId, new Set());
            variationsBySrcId.get(srcId).add(`${entry.item.pageIndex}_${isA3Sheet}_${entry.item.rotation || 0}`);
          }
        }
      }
    }

    if (allSheets.length === 0) return null;

    const checkExportCancelled = () => {
      if (exportCancelled) {
        const err = new Error('CANCELLED');
        err.isCancel = true;
        throw err;
      }
    };

    const totalVariations = Array.from(variationsBySrcId.values()).reduce((sum, s) => sum + s.size, 0);
    setLoadingStage(
      'ソースPDFを解析・埋め込み中...',
      `対象 ${totalVariations} ページ → 出力 ${allSheets.length} シート`,
      10
    );
    await yieldForExport();
    checkExportCancelled();

    const embeddedCache = new Map();
    const srcEntries = Array.from(variationsBySrcId.entries());
    for (let dIdx = 0; dIdx < srcEntries.length; dIdx++) {
      checkExportCancelled();
      const [srcId, varSet] = srcEntries[dIdx];
      const doc = getSourceDoc(srcId);
      if (!doc || !doc.buffer) continue;
      const srcDoc = await PDFDocument.load(doc.buffer.slice(0));
      const variations = Array.from(varSet);
      const srcPages = [];
      const boundingBoxes = [];
      const metaList = [];

      for (const variation of variations) {
        const [pageIndex, fullSheet, manualRotation] = variation.split('_');
        const idx = Number(pageIndex);
        const isA3Full = fullSheet === 'true';
        const srcPage = srcDoc.getPage(idx);
        // A valid blank page can omit Contents. pdf-lib needs a stream to embed it.
        if (!srcPage.node.Contents()) srcPage.pushOperators();
        const previewPage = await doc.pdfDoc.getPage(idx + 1);
        const cols = isA3Full ? 1 : (a3Orientation === 'Portrait' ? 1 : 2);
        const rows = isA3Full ? 1 : (a3Orientation === 'Portrait' ? 2 : 1);
        const cellW = (printableW - (cols > 1 ? gapPt : 0)) / cols;
        const cellH = (printableH - (rows > 1 ? gapPt : 0)) / rows;
        const placement = Model.getPdfPagePlacement(
          previewPage.view, srcPage.getRotation().angle, Number(manualRotation), cellW, cellH, globalScale, true
        );
        srcPages.push(srcPage);
        boundingBoxes.push(placement.bounds);
        metaList.push({ variation, placement, cellW, cellH });
      }

      const embeddedPages = await finalDoc.embedPages(srcPages, boundingBoxes);
      checkExportCancelled();

      const indexMap = {};
      for (let k = 0; k < metaList.length; k++) {
        const m = metaList[k];
        indexMap[m.variation] = { ...m, page: embeddedPages[k] };
      }
      embeddedCache.set(srcId, indexMap);
    }

    for (let s = 0; s < allSheets.length; s++) {
      checkExportCancelled();
      const { doc, sheet, isA3Sheet } = allSheets[s];
      const currentSheetPage = finalDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      const cols = isA3Sheet ? 1 : (a3Orientation === 'Portrait' ? 1 : 2);

      for (let i = 0; i < sheet.visibleItems.length; i++) {
        const item = sheet.visibleItems[i].item;
        if (item.type === 'page') {
          const srcId = item.sourceDocId || doc.id;
          const indexMap = embeddedCache.get(srcId);
          const variation = `${item.pageIndex}_${isA3Sheet}_${item.rotation || 0}`;
          const info = indexMap ? indexMap[variation] : null;
          if (!info) continue;

          const { page: embeddedPage, placement, cellW, cellH } = info;
          const col = i % cols;
          const row = Math.floor(i / cols);
          const x = padPt + col * (cellW + (cols > 1 ? gapPt : 0));
          const y = padPt + printableH - (row + 1) * cellH - row * (cols === 1 && !isA3Sheet ? gapPt : 0);

          currentSheetPage.drawPage(embeddedPage, {
            x: x + placement.x,
            y: y + placement.y,
            width: placement.width,
            height: placement.height,
            rotate: degrees(placement.angle)
          });
        }
      }

      if (dividerEnabled && !isA3Sheet) {
        const color = rgb(0.5, 0.5, 0.5);
        if (a3Orientation === 'Landscape') {
          const midX = PAGE_WIDTH / 2;
          currentSheetPage.drawLine({
            start: { x: midX, y: padPt },
            end: { x: midX, y: PAGE_HEIGHT - padPt },
            thickness: 0.5,
            color
          });
        } else {
          const midY = PAGE_HEIGHT / 2;
          currentSheetPage.drawLine({
            start: { x: padPt, y: midY },
            end: { x: PAGE_WIDTH - padPt, y: midY },
            thickness: 0.5,
            color
          });
        }
      }

      const pct = Math.round(15 + ((s + 1) / allSheets.length) * 73);
      setLoadingStage(`A3シートを構成中 (${s + 1} / ${allSheets.length} シート)`, `${pct}%`, pct);
      if (s % 3 === 0) {
        await yieldForExport();
      }
    }

    checkExportCancelled();
    setLoadingStage(
      'PDFファイルを書き出し中...',
      `${allSheets.length} シートを圧縮・保存しています`,
      92
    );
    await yieldForExport();
    checkExportCancelled();

    const pdfBytes = await finalDoc.save({ useObjectStreams: true });
    checkExportCancelled();
    try {
      return new Blob([pdfBytes], { type: 'application/pdf' });
    } catch (_) {
      throw new Error('出力PDFサイズがブラウザの上限を超えました。ページ数を分けて書き出してください。');
    }
  }

  function setExportBusy(busy) {
    isExporting = busy;
    updateActionButtonsState();
  }

  function startExportLoading(initialTitle) {
    exportCancelled = false;
    showLoading(0, initialTitle, {
      subtext: '準備中...',
      onCancel: () => {
        exportCancelled = true;
        if (btnCancelLoading) btnCancelLoading.disabled = true;
        setLoadingStage('書き出しを中止しています...', '現在の処理が区切れ次第停止します');
      }
    });
  }

  function buildOutputFilename() {
    const baseName = documents.length === 1
      ? documents[0].name.replace(/\.pdf$/i, '')
      : `${documents[0].name.replace(/\.pdf$/i, '')}_ほか${documents.length - 1}件`;
    return `${baseName}_A3_${a3Orientation}.pdf`;
  }

  async function generateA3Pdf() {
    if (documents.length === 0 || isExporting) return;
    setExportBusy(true);
    startExportLoading('A3 PDFを書き出し中...');

    try {
      const blob = await createFinalPdfBlob();
      if (!blob) throw new Error('出力するページがありません。');

      const url = downloadUrls.create(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = buildOutputFilename();
      document.body.appendChild(a);
      a.click();
      a.remove();
      notify('A3 PDFを書き出しました', 'success');
      exportHistoryUI?.recordExport('export');
    } catch (err) {
      if (err && err.isCancel) {
        notify('A3 PDFの書き出しを中止しました', 'info');
      } else {
        console.error(err);
        notify(err.message || 'PDFの生成中にエラーが発生しました。', 'error');
      }
    } finally {
      exportCancelled = false;
      hideLoading();
      setExportBusy(false);
    }
  }

  async function generatePrintPdf() {
    if (documents.length === 0 || isExporting) return;
    setExportBusy(true);
    startExportLoading('印刷用A3 PDFを生成中...');

    try {
      const blob = await createFinalPdfBlob();
      if (!blob) throw new Error('出力するページがありません。');

      const filename = buildOutputFilename();
      const url = URL.createObjectURL(blob);
      exportHistoryUI?.clearPrintReady();
      // 生成完了後に開くことで、元の画面で進捗を保ったまま処理し、バックグラウンド停止を避ける
      const printWin = window.open(url, '_blank');
      if (printWin && !printWin.closed) {
        trackPrintBlobUrl(url);
        notify('印刷用PDFを別タブで開きました', 'success');
        exportHistoryUI?.recordExport('print');
      } else {
        const recorded = exportHistoryUI?.recordExport('print', { deferSuggestion: true });
        if (exportHistoryUI) {
          exportHistoryUI.showPrintReady({
            url,
            filename,
            pendingRegisterEntry: recorded?.entry || null,
            onOpened: (openedUrl) => trackPrintBlobUrl(openedUrl),
            onDownloaded: (dlUrl) => trackPrintBlobUrl(dlUrl, 60000),
            onRelease: (relUrl) => {
              if (printBlobTimers.has(relUrl)) releasePrintBlobUrl(relUrl);
              else {
                try { URL.revokeObjectURL(relUrl); } catch (_) { /* ignore */ }
              }
            }
          });
        } else {
          trackPrintBlobUrl(url);
        }
        notify('印刷用PDFの準備ができました。「別タブで開く」から表示できます', 'info', 4500);
      }
    } catch (err) {
      if (err && err.isCancel) {
        notify('印刷用A3 PDFの生成を中止しました', 'info');
      } else {
        console.error(err);
        notify(err.message || '印刷用データの生成中にエラーが発生しました。', 'error');
      }
    } finally {
      exportCancelled = false;
      hideLoading();
      setExportBusy(false);
    }
  }

  // Auto-restore cached PDFs on startup
  async function tryRestoreCachedDocs() {
    const cacheApi = window.KonLabT3 && window.KonLabT3.Cache;
    if (!cacheApi || !cacheApi.isEnabled()) {
      cacheStatusText = cacheApi ? 'キャッシュ無効' : '利用不可';
      updateSummaryUI(new Map());
      return;
    }
    try {
      const requestedAt = loadToken;
      const cached = await cacheApi.get(LAST_DOCS_CACHE_KEY);
      if (requestedAt !== loadToken) return;
      const restoreEntries = async (record, entries) => {
        const sources = entries.map((entry, index) => ({ ...entry, id: entry.id || `legacy_${index}` }));
        const pending = workspaceJournal.newerThan(record.savedAt, sources);
        await loadPdfEntries(sources, {
          fromCache: true,
          workspaceState: pending || record.workspaceState,
          recovering: Boolean(pending)
        });
      };
      const entries = cached?.entries?.filter((entry) => entry?.buffer && entry.name);
      if (entries?.length) {
        await restoreEntries(cached, entries);
        return;
      }
      const legacy = await cacheApi.get(LEGACY_FILE_CACHE_KEY);
      if (requestedAt === loadToken && legacy?.buffer && legacy.name) {
        await restoreEntries(legacy, [legacy]);
      }
    } catch (_) {
      // ignore
    }
  }

  const viewer = window.N1Viewer.create({
    view: previewScrollArea,
    container: previewContainer,
    active: () => documents.length > 0 && previewContainer.querySelector('.sheet-wrapper, .n1-doc-divider') !== null,
    cols: () => previewCols,
    setCols: (n) => { previewCols = n; saveSettings(); },
    sourceOf: getSourceDoc,
    baseOf: (doc, index) => getCachedPageBitmap(doc, index),
    menu: null
  });

  function init() {
    if (typeof window.pdfjsLib !== 'undefined') {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = `${PDFJS_CDN_BASE}/pdf.worker.min.js`;
    }
    restoreSettings();
    syncAllControlsFromState();
    updateActionButtonsState();
    updateSummaryUI(new Map());

    if (window.KonLabT3 && typeof window.KonLabT3.initWindowDropOverlay === 'function') {
      window.KonLabT3.initWindowDropOverlay((files) => {
        if (files && files.length > 0) handleFiles(files);
      });
    }

    if (btnOpenFile) btnOpenFile.addEventListener('click', () => fileInput.click());
    if (btnExplorerAddPdf) btnExplorerAddPdf.addEventListener('click', () => fileInput.click());
    if (emptySelectBtn) emptySelectBtn.addEventListener('click', () => fileInput.click());

    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length > 0) {
        handleFiles(e.target.files);
        fileInput.value = '';
      }
    });

    a3OrientationSeg.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-a3-orientation]');
      if (!btn) return;
      a3Orientation = btn.dataset.a3Orientation === 'Portrait' ? 'Portrait' : 'Landscape';
      a3OrientationSeg.querySelectorAll('[data-a3-orientation]').forEach((b) => {
        b.classList.toggle('active', b.dataset.a3Orientation === a3Orientation);
      });
      scheduleRender(0);
    });

    globalPaddingInput.addEventListener('input', () => {
      const parsed = parseInt(globalPaddingInput.value, 10);
      globalPaddingMm = Number.isFinite(parsed) ? clamp(parsed, 0, 40) : 0;
      scheduleRender(40);
    });
    globalPaddingInput.addEventListener('change', () => {
      const parsed = parseInt(globalPaddingInput.value, 10);
      globalPaddingMm = Number.isFinite(parsed) ? clamp(parsed, 0, 40) : 0;
      globalPaddingInput.value = String(globalPaddingMm);
      scheduleRender(0);
    });

    cellGapInput.addEventListener('input', () => {
      const parsed = parseInt(cellGapInput.value, 10);
      cellGapMm = Number.isFinite(parsed) ? clamp(parsed, 0, 30) : 0;
      scheduleRender(40);
    });
    cellGapInput.addEventListener('change', () => {
      const parsed = parseInt(cellGapInput.value, 10);
      cellGapMm = Number.isFinite(parsed) ? clamp(parsed, 0, 30) : 0;
      cellGapInput.value = String(cellGapMm);
      scheduleRender(0);
    });

    pageRangeInput.addEventListener('input', () => updatePageRange(180));
    pageRangeInput.addEventListener('change', () => updatePageRange(0));

    dividerToggle.addEventListener('change', () => {
      dividerEnabled = dividerToggle.checked;
      scheduleRender(0);
    });

    zoomScaleInput.addEventListener('input', () => {
      const parsed = parseFloat(zoomScaleInput.value);
      if (!Number.isFinite(parsed)) return;
      globalScale = clamp(parsed, 0.1, 3.0);
      saveSettings();
      updatePreviewScale();
    });
    zoomScaleInput.addEventListener('change', () => {
      const parsed = parseFloat(zoomScaleInput.value);
      globalScale = Number.isFinite(parsed) ? clamp(parsed, 0.1, 3.0) : 1.0;
      zoomScaleInput.value = globalScale.toFixed(2);
      saveSettings();
      updatePreviewScale();
    });

    if (explorerSearchInput) {
      explorerSearchInput.addEventListener('input', () => {
        explorerSearchQuery = explorerSearchInput.value;
        if (btnExplorerSearchClear) {
          btnExplorerSearchClear.classList.toggle('hidden', !explorerSearchQuery);
        }
        if (searchDebounceTimer !== null) clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => {
          searchDebounceTimer = null;
          refreshExplorer(computeAllDocuments());
        }, 90);
      });
    }
    if (btnExplorerSearchClear) {
      btnExplorerSearchClear.addEventListener('click', () => {
        explorerSearchQuery = '';
        if (explorerSearchInput) explorerSearchInput.value = '';
        btnExplorerSearchClear.classList.add('hidden');
        refreshExplorer(computeAllDocuments());
      });
    }
    if (btnExplorerToggleAll) {
      btnExplorerToggleAll.addEventListener('click', () => {
        if (documents.length === 0) return;
        const anyCollapsed = documents.some((d) => !d.expanded);
        documents.forEach((d) => {
          d.expanded = anyCollapsed;
          Object.keys(d.sheetExpanded).forEach((k) => {
            d.sheetExpanded[k] = anyCollapsed;
          });
        });
        refreshExplorer(computeAllDocuments());
      });
    }
    if (btnRestoreAll) {
      btnRestoreAll.addEventListener('click', () => {
        const restored = Model.restoreAllHidden(documents);
        if (restored > 0) {
          workspaceChanged();
          notify(`除外された ${restored} ページをすべて復元しました`, 'info');
        }
      });
    }

    loadPresets();
    exportHistoryUI = window.N1PdfShared.createExportHistoryUI({
      store: exportHistoryStore,
      getCurrentSettings: currentLayoutSettings,
      isDefaultSettings: isDefaultLayoutSettings,
      getPresets: readPresets,
      onApplySettings: (settings, { rank }) => {
        applyLayoutValues(settings, `${rank}の出力設定を復元しました`);
      },
      onSavePreset: (name, settings) => {
        savePreset(name, settings);
      },
      formatSummary: formatLayoutSummary,
      suggestName: suggestPresetName,
      elements: {
        quickSection: document.getElementById('recent-quick-section'),
        quickList: document.getElementById('recent-quick-list'),
        jumpBtn: document.getElementById('btn-jump-recent'),
        historySection: document.getElementById('recent-history-section'),
        popoverList: document.getElementById('recent-export-list'),
        clearBtn: document.getElementById('btn-clear-recent'),
        summarySection: document.getElementById('summary-recent-section'),
        summaryList: document.getElementById('summary-recent-list'),
        banner: document.getElementById('n1-suggestion-banner')
      }
    });
    presetSelect.addEventListener('change', (e) => {
      const val = e.target.value;
      if (val) {
        applyPreset(val);
        presetNameInput.value = val;
        btnDeletePreset.classList.remove('hidden');
      } else {
        presetNameInput.value = '';
        btnDeletePreset.classList.add('hidden');
      }
    });

    btnSavePreset.addEventListener('click', () => {
      const name = presetNameInput.value.trim();
      if (!name) {
        notify('プリセット名を入力してください。', 'warn');
        presetNameInput.focus();
        return;
      }
      savePreset(name);
    });

    btnDeletePreset.addEventListener('click', () => {
      const name = presetNameInput.value.trim();
      if (name && window.confirm(`プリセット「${name}」を削除しますか？`)) {
        deletePreset(name);
      }
    });

    [btnExportTop, btnExport, btnExportDrawer].forEach((btn) => {
      if (btn) btn.addEventListener('click', generateA3Pdf);
    });

    if (btnCancelLoading) {
      btnCancelLoading.addEventListener('click', () => {
        if (typeof loadingController.getCancelHandler() === 'function') loadingController.getCancelHandler()();
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !loadingOverlay.classList.contains('hidden') && typeof loadingController.getCancelHandler() === 'function') {
        loadingController.getCancelHandler()();
      }
    });
    [btnPrint, btnPrintDrawer].forEach((btn) => {
      if (btn) btn.addEventListener('click', generatePrintPdf);
    });
    [btnClearAll, btnClearDrawer, btnExplorerClearAll].forEach((btn) => {
      if (btn) btn.addEventListener('click', clearLoadedPdfs);
    });

    document.addEventListener('konlab:cachetoggle', (e) => {
      const enabled = e && e.detail ? e.detail.enabled : true;
      if (!enabled) {
        clearTimeout(cacheSaveTimer);
        cacheSaveTimer = null;
        cacheRevision++;
        workspaceJournal.clear();
      }
      cacheStatusText = enabled ? '有効' : 'キャッシュ無効';
      updateSummaryUI(computeAllDocuments());
    });

    document.addEventListener('konlab:cacheclear', () => {
      clearTimeout(cacheSaveTimer);
      cacheSaveTimer = null;
      cacheRevision++;
      workspaceJournal.clear();
      exportHistoryUI?.clearHistory();
      cacheStatusText = 'クリア済';
      if (summaryCache) summaryCache.textContent = 'クリア済';
    });

    window.addEventListener('pagehide', (event) => {
      if (cacheSaveTimer !== null) persistDocumentsToCache();
      downloadUrls.clear();
      if (!event.persisted) {
        exportHistoryUI?.clearPrintReady();
        clearPrintBlobUrls();
        clearPageCache();
      }
    });

    window.__A3_DEBUG__ = {
      getState: () => ({
        docCount: documents.length,
        documents,
        a3Orientation,
        globalScale,
        globalPaddingMm,
        cellGapMm,
        dividerEnabled,
        previewCols,
        pageRangeStr,
        hasActiveCancel: typeof loadingController.getCancelHandler() === 'function'
      }),
      getExportHistory: () => exportHistoryStore.read()
    };

    tryRestoreCachedDocs();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
