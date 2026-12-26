/**
 * N-in-1 PDF Layout Generator v3.4.2
 * - Multi-PDF loading, merging (including 1-up 1-page PDF merge), and PDF-level reordering
 * - Obsidian-inspired 3-level Explorer Tree (PDF > Sheet > Page) via N1ExplorerModel & N1ExplorerUI
 * - In-place hidden/excluded pages, blank page insertion, page duplication, sheet & page reordering
 * - Strict no-cross-PDF N-in-1 imposition (each PDF generates its own sheets)
 * - Explicit Clear PDF / Clear Cache action + IndexedDB auto-restore (`n1pdf-last-files`, <= 60 MB)
 * - Vector-preserving multi-PDF export & high-quality print via pdf-lib
 */
(function () {
  'use strict';

  const Model = window.N1ExplorerModel;
  const ExplorerUI = window.N1ExplorerUI;
  if (!Model || !ExplorerUI) {
    console.error('N1ExplorerModel or N1ExplorerUI is not loaded.');
    return;
  }

  const PRESET_STORAGE_KEY = 'nIn1Presets';
  const EXPORT_HISTORY_STORAGE_KEY = 'n1pdf-export-history-v1';
  const SETTINGS_STORAGE_KEY = 'n1pdf-settings-v3';
  const LAST_FILES_CACHE_KEY = 'n1pdf-last-files';
  const WORKSPACE_STATE_CACHE_KEY = 'n1pdf-workspace-state';
  const LEGACY_LAST_FILE_CACHE_KEY = 'n1pdf-last-file';
  const MAX_PDF_CACHE_BYTES = 60 * 1024 * 1024; // 保管庫（全体で 80 MB）に収まる大きさ

  const DEFAULT_SETTINGS = Object.freeze({
    paperSize: 'A4',
    orientation: 'Portrait',
    gridCols: 1,
    gridRows: 1,
    layoutDirection: 'row',
    globalScale: 1.0,
    marginMm: 0,
    globalPaddingMm: 0,
    cellGapMm: 0,
    dividerMode: 'none',
    printPageNumbers: false,
    previewCols: 1
  });

  const PDFJS_CDN_BASE = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174';
  const PREVIEW_MAX_WIDTH = 800;
  const PREVIEW_MAX_SCALE = 1.5;
  const PREVIEW_CACHE_TAG = `w${PREVIEW_MAX_WIDTH}_s${PREVIEW_MAX_SCALE}`;
  const DECODE_CONCURRENCY = 3;
  const INITIAL_EAGER_PAGES = 6;

  const PAPER_SIZES = {
    A4: { label: 'A4', wMm: 210, hMm: 297, wPt: 595.28, hPt: 841.89 },
    A3: { label: 'A3', wMm: 297, hMm: 420, wPt: 841.89, hPt: 1190.55 },
    B5: { label: 'B5', wMm: 182, hMm: 257, wPt: 515.91, hPt: 728.50 },
    Letter: { label: 'Letter', wMm: 215.9, hMm: 279.4, wPt: 612, hPt: 792 }
  };

  // State
  let documents = [];
  // Source PDF pool: keeps pdfDoc & buffer alive while any page in any document references it
  const sourcePool = new Map();
  let selectedKey = '';
  let selectedItemUids = new Set();
  let selectionAnchorUid = null;
  let explorerSearchQuery = '';

  let paperSize = DEFAULT_SETTINGS.paperSize;
  let orientation = DEFAULT_SETTINGS.orientation;
  let gridCols = DEFAULT_SETTINGS.gridCols;
  let gridRows = DEFAULT_SETTINGS.gridRows;
  let globalScale = DEFAULT_SETTINGS.globalScale;
  let layoutDirection = DEFAULT_SETTINGS.layoutDirection;
  let marginMm = DEFAULT_SETTINGS.marginMm;
  let globalPaddingMm = DEFAULT_SETTINGS.globalPaddingMm;
  let cellGapMm = DEFAULT_SETTINGS.cellGapMm;
  let dividerMode = DEFAULT_SETTINGS.dividerMode;
  let printPageNumbers = DEFAULT_SETTINGS.printPageNumbers;
  const PAGE_NUMBER_MARGIN_PT = 18;
  const PAGE_NUMBER_SIZE_PT = 9;
  const PAGE_NUMBER_BASELINE_PT = 5;
  let pageRangeStr = '';
  let previewCols = DEFAULT_SETTINGS.previewCols;
  let cacheStatusText = '待機中';
  let filesCacheDirty = false;
  let lastSources = '';
  let savedSourceKey = '';        // 保管済みの元 PDF の組
  const bus = new EventTarget();  // workbench.js への知らせ（render / selection / history）
  const emit = (type) => bus.dispatchEvent(new Event(type));

  // LRU Bitmap Cache & Render Lifecycle
  const pageRenderer = window.N1PdfShared.createPageRenderer({ resolveSource: (id, _doc, pdfSnapshot) => {
      const live = getSourceDoc(id);
      return !!live && live.pdfDoc === pdfSnapshot;
    }, maxWidth: PREVIEW_MAX_WIDTH, maxScale: PREVIEW_MAX_SCALE });
  const activeBlobUrls = pageRenderer.activeBlobUrls;
  const pageBitmapCache = pageRenderer.cache;
  const inFlightRenders = pageRenderer.inFlightRenders;
  const downloadUrls = ExplorerUI.createDownloadUrls();
  const workspaceJournal = ExplorerUI.createWorkspaceJournal(LAST_FILES_CACHE_KEY);
  let cacheSaveTimer = null;
  let cacheRevision = 0;
  let pageLazyObserver = null;
  let loadToken = 0;
  let renderToken = 0;
  let renderDebounceTimer = null;
  let renderRafId = null;
  let isExporting = false;
  let exportCancelled = false;

  // DOM Elements
  const fileInput = document.getElementById('file-upload');
  const btnOpenFile = document.getElementById('btn-open-file');
  const btnOpenFileLabel = document.getElementById('btn-open-file-label');
  const btnClearAll = document.getElementById('btn-clear-all');
  const btnClearDrawer = document.getElementById('btn-clear-drawer');
  const btnExplorerClearAll = document.getElementById('btn-explorer-clear-all');
  const btnExplorerAddPdf = document.getElementById('btn-explorer-add-pdf');
  const btnExplorerToggleAll = document.getElementById('btn-explorer-toggle-all');
  const explorerSearchInput = document.getElementById('explorer-search');
  const btnExplorerSearchClear = document.getElementById('btn-explorer-search-clear');
  const explorerHiddenBanner = document.getElementById('explorer-hidden-banner');
  const explorerHiddenCount = document.getElementById('explorer-hidden-count');
  const explorerSelectionBar = document.getElementById('explorer-selection-bar');
  const explorerSelectionCount = document.getElementById('explorer-selection-count');
  const btnSelHide = document.getElementById('btn-sel-hide');
  const btnSelRestore = document.getElementById('btn-sel-restore');
  const btnSelClear = document.getElementById('btn-sel-clear');
  const explorerTreeEl = document.getElementById('explorer-tree');
  const explorerFooterHint = document.getElementById('explorer-footer-hint');
  const btnRestoreAll = document.getElementById('btn-restore-all');
  const btnResetSettings = document.getElementById('btn-reset-settings');

  const nPresetGroup = document.getElementById('n-preset-group');
  const paperSizeSelect = document.getElementById('paper-size');
  const orientationSeg = document.getElementById('orientation-seg');
  const gridColsInput = document.getElementById('grid-cols-input');
  const gridRowsInput = document.getElementById('grid-rows-input');
  const layoutDirectionSelect = document.getElementById('layout-direction');
  const zoomScaleInput = document.getElementById('zoom-input');

  const globalPaddingInput = document.getElementById('global-margin-input');
  const cellGapInput = document.getElementById('cell-gap-input');
  const marginInput = document.getElementById('margin-input');
  const pageRangeInput = document.getElementById('page-range-input');
  const pageRangeError = document.getElementById('page-range-error');
  const printPageNumbersInput = document.getElementById('print-page-numbers');
  const dividerSelect = document.getElementById('divider-select');

  const presetSelect = document.getElementById('preset-select');
  const presetNameInput = document.getElementById('preset-name');
  const btnSavePreset = document.getElementById('btn-save-preset');
  const btnDeletePreset = document.getElementById('btn-delete-preset');

  const summaryFilename = document.getElementById('summary-filename');
  const summaryPages = document.getElementById('summary-pages');
  const summarySheets = document.getElementById('summary-sheets');
  const summaryLayout = document.getElementById('summary-layout');
  const summaryRange = document.getElementById('summary-range');
  const summaryCache = document.getElementById('summary-cache');

  const btnExportTop = document.getElementById('btn-export-top');
  const btnExport = document.getElementById('btn-export');
  const btnExportDrawer = document.getElementById('btn-export-drawer');
  const btnBackup = document.getElementById('n1-backup');
  const btnBackupOpen = document.getElementById('n1-backup-open');
  const btnPrint = document.getElementById('btn-print');
  const btnPrintDrawer = document.getElementById('btn-print-drawer');
  const sheetSummaryBadge = document.getElementById('sheet-summary-badge');

  const previewScrollArea = document.getElementById('preview-scroll-area');
  const previewContainer = document.getElementById('preview-container');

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
  const DIVIDER_LABELS = {
    none: 'なし',
    inner: '内側罫線',
    all: '全罫線',
    vertical: '縦区切り',
    horizontal: '横区切り'
  };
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
    const nextPaper = Object.hasOwn(PAPER_SIZES, s.paperSize) ? s.paperSize : DEFAULT_SETTINGS.paperSize;
    const nextOri = s.orientation === 'Landscape' ? 'Landscape' : 'Portrait';
    const hasCols = (typeof s.gridCols === 'number' || (typeof s.gridCols === 'string' && s.gridCols.trim() !== '')) && Number.isFinite(Number(s.gridCols));
    const hasRows = (typeof s.gridRows === 'number' || (typeof s.gridRows === 'string' && s.gridRows.trim() !== '')) && Number.isFinite(Number(s.gridRows));
    const hasN = (typeof s.nValue === 'number' || (typeof s.nValue === 'string' && s.nValue.trim() !== '')) && Number.isFinite(Number(s.nValue));
    let cols = DEFAULT_SETTINGS.gridCols;
    let rows = DEFAULT_SETTINGS.gridRows;
    if (hasCols && hasRows) {
      cols = parseFiniteInt(s.gridCols, DEFAULT_SETTINGS.gridCols, 1, 6);
      rows = parseFiniteInt(s.gridRows, DEFAULT_SETTINGS.gridRows, 1, 6);
    } else if (hasN) {
      const g = getPresetGrid(parseInt(s.nValue, 10), nextOri);
      cols = g.cols;
      rows = g.rows;
    }
    const nextDivider = Object.hasOwn(DIVIDER_LABELS, s.dividerMode) ? s.dividerMode : DEFAULT_SETTINGS.dividerMode;
    return {
      paperSize: nextPaper,
      orientation: nextOri,
      gridCols: cols,
      gridRows: rows,
      layoutDirection: s.layoutDirection === 'column' ? 'column' : 'row',
      globalScale: parseFiniteFloat(s.globalScale, DEFAULT_SETTINGS.globalScale, 0.1, 3.0),
      marginMm: parseFiniteInt(s.marginMm, DEFAULT_SETTINGS.marginMm, 0, 50),
      globalPaddingMm: parseFiniteInt(s.globalPaddingMm, DEFAULT_SETTINGS.globalPaddingMm, 0, 50),
      cellGapMm: parseFiniteInt(s.cellGapMm, DEFAULT_SETTINGS.cellGapMm, 0, 30),
      dividerMode: nextDivider,
      printPageNumbers: s.printPageNumbers === true
    };
  }

  function isDefaultLayoutSettings(raw) {
    const s = normalizeLayoutSettings(raw);
    return (
      s.paperSize === DEFAULT_SETTINGS.paperSize &&
      s.orientation === DEFAULT_SETTINGS.orientation &&
      s.gridCols === DEFAULT_SETTINGS.gridCols &&
      s.gridRows === DEFAULT_SETTINGS.gridRows &&
      s.layoutDirection === DEFAULT_SETTINGS.layoutDirection &&
      Math.abs(s.globalScale - DEFAULT_SETTINGS.globalScale) < 1e-6 &&
      s.marginMm === DEFAULT_SETTINGS.marginMm &&
      s.globalPaddingMm === DEFAULT_SETTINGS.globalPaddingMm &&
      s.cellGapMm === DEFAULT_SETTINGS.cellGapMm &&
      s.dividerMode === DEFAULT_SETTINGS.dividerMode &&
      s.printPageNumbers === DEFAULT_SETTINGS.printPageNumbers
    );
  }

  function formatLayoutSummary(raw) {
    const s = normalizeLayoutSettings(raw);
    const oriLabel = s.orientation === 'Landscape' ? '横' : '縦';
    const nUp = s.gridCols * s.gridRows;
    const primary = `${s.paperSize}${oriLabel} · ${s.gridCols}×${s.gridRows} (${nUp}-up)`;
    const compact = `${s.paperSize}${oriLabel} ${s.gridCols}×${s.gridRows}`;
    const details = [];
    if (s.globalPaddingMm > 0) details.push(`余白${s.globalPaddingMm}mm`);
    if (s.cellGapMm > 0) details.push(`間隔${s.cellGapMm}mm`);
    if (s.marginMm > 0) details.push(`とじ代${s.marginMm}mm`);
    if (Math.abs(s.globalScale - 1.0) >= 0.01) details.push(`${s.globalScale.toFixed(2)}×`);
    if (s.layoutDirection === 'column') details.push('N型');
    if (s.dividerMode !== 'none') details.push(DIVIDER_LABELS[s.dividerMode]);
    if (s.printPageNumbers) details.push('頁番号');
    return { primary, compact, details: details.length ? details.join(' · ') : '余白0 · 1.00×' };
  }

  function suggestPresetName(raw, presetsObj) {
    const s = normalizeLayoutSettings(raw);
    const oriLabel = s.orientation === 'Landscape' ? '横' : '縦';
    const nUp = s.gridCols * s.gridRows;
    let base = `${s.paperSize}${oriLabel} ${nUp}-up`;
    if (s.globalPaddingMm > 0) base += ` 余白${s.globalPaddingMm}`;
    else if (s.marginMm > 0) base += ` とじ代${s.marginMm}`;
    if (!presetsObj || !Object.hasOwn(presetsObj, base)) return base;
    let i = 2;
    while (Object.hasOwn(presetsObj, `${base} (${i})`)) i++;
    return `${base} (${i})`;
  }


  function getPresetGrid(n, ori) {
    const count = parseInt(n, 10);
    if (ori === 'Portrait') {
      switch (count) {
        case 1: return { cols: 1, rows: 1 };
        case 2: return { cols: 1, rows: 2 };
        case 4: return { cols: 2, rows: 2 };
        case 6: return { cols: 2, rows: 3 };
        case 8: return { cols: 2, rows: 4 };
        case 9: return { cols: 3, rows: 3 };
        case 16: return { cols: 4, rows: 4 };
        default: return { cols: 2, rows: 2 };
      }
    }
    switch (count) {
      case 1: return { cols: 1, rows: 1 };
      case 2: return { cols: 2, rows: 1 };
      case 4: return { cols: 2, rows: 2 };
      case 6: return { cols: 3, rows: 2 };
      case 8: return { cols: 4, rows: 2 };
      case 9: return { cols: 3, rows: 3 };
      case 16: return { cols: 4, rows: 4 };
      default: return { cols: 2, rows: 2 };
    }
  }

  function isAtDefaultSettings() {
    return (
      paperSize === DEFAULT_SETTINGS.paperSize &&
      orientation === DEFAULT_SETTINGS.orientation &&
      gridCols === DEFAULT_SETTINGS.gridCols &&
      gridRows === DEFAULT_SETTINGS.gridRows &&
      layoutDirection === DEFAULT_SETTINGS.layoutDirection &&
      Math.abs(globalScale - DEFAULT_SETTINGS.globalScale) < 1e-6 &&
      marginMm === DEFAULT_SETTINGS.marginMm &&
      globalPaddingMm === DEFAULT_SETTINGS.globalPaddingMm &&
      cellGapMm === DEFAULT_SETTINGS.cellGapMm &&
      dividerMode === DEFAULT_SETTINGS.dividerMode &&
      printPageNumbers === DEFAULT_SETTINGS.printPageNumbers &&
      previewCols === DEFAULT_SETTINGS.previewCols &&
      pageRangeStr.trim() === '' &&
      (!pageRangeInput || pageRangeInput.value.trim() === '')
    );
  }

  function updateResetButtonState() {
    if (btnResetSettings) {
      btnResetSettings.disabled = isAtDefaultSettings();
    }
  }

  function resetSettingsToDefaults() {
    const hadPageRange = pageRangeStr !== '' || (pageRangeInput && pageRangeInput.value.trim() !== '');
    paperSize = DEFAULT_SETTINGS.paperSize;
    orientation = DEFAULT_SETTINGS.orientation;
    gridCols = DEFAULT_SETTINGS.gridCols;
    gridRows = DEFAULT_SETTINGS.gridRows;
    layoutDirection = DEFAULT_SETTINGS.layoutDirection;
    globalScale = DEFAULT_SETTINGS.globalScale;
    marginMm = DEFAULT_SETTINGS.marginMm;
    globalPaddingMm = DEFAULT_SETTINGS.globalPaddingMm;
    cellGapMm = DEFAULT_SETTINGS.cellGapMm;
    dividerMode = DEFAULT_SETTINGS.dividerMode;
    printPageNumbers = DEFAULT_SETTINGS.printPageNumbers;
    previewCols = DEFAULT_SETTINGS.previewCols;
    pageRangeStr = '';
    if (pageRangeInput) {
      pageRangeInput.value = '';
      pageRangeInput.removeAttribute('aria-invalid');
    }
    if (pageRangeError) pageRangeError.hidden = true;
    if (presetSelect) presetSelect.value = '';
    if (presetNameInput) presetNameInput.value = '';
    if (btnDeletePreset) btnDeletePreset.classList.add('hidden');

    syncAllControlsFromState();
    updatePreviewScale();
    saveSettings();
    if (hadPageRange && documents.length > 0) {
      workspaceChanged(0);
    } else {
      scheduleRender(0);
    }
    notify('レイアウト設定を初期値（1-up・余白0）にリセットしました', 'info');
  }

  // Settings Persistence
  const layoutSettings = () => normalizeLayoutSettings({
    paperSize, orientation, gridCols, gridRows, layoutDirection, globalScale,
    marginMm, globalPaddingMm, cellGapMm, dividerMode, printPageNumbers
  });

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ ...layoutSettings(), previewCols }));
    } catch (_) {
      // ignore storage errors
    }
    updateResetButtonState();
    remember();
    exportHistoryUI?.syncCurrent();
  }

  function restoreSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (raw) applySettings(JSON.parse(raw));
    } catch (_) {
      // ignore parse errors
    }
  }

  function applySettings(s) {
      if (!s || typeof s !== 'object') return;
      const n = normalizeLayoutSettings({ ...layoutSettings(), ...s });
      paperSize = n.paperSize;
      orientation = n.orientation;
      gridCols = n.gridCols;
      gridRows = n.gridRows;
      layoutDirection = n.layoutDirection;
      globalScale = n.globalScale;
      marginMm = n.marginMm;
      globalPaddingMm = n.globalPaddingMm;
      cellGapMm = n.cellGapMm;
      dividerMode = n.dividerMode;
      printPageNumbers = n.printPageNumbers;
      if (s.previewCols === 1 || s.previewCols === 2) previewCols = s.previewCols;
  }

  /* ---------- 元に戻す・やり直す ---------- */
  const HISTORY_MAX = 80;
  const past = [];
  const future = [];
  let present = null;
  let touchedAt = 0;
  let touchedKey = '';

  const takeState = () => ({ items: JSON.stringify(Model.snapshotWorkspace(documents, '')), settings: JSON.stringify({ ...layoutSettings(), pageRange: pageRangeStr }) });
  const sameState = (a, b) => a.items === b.items && a.settings === b.settings;
  /** 並びや設定が変わったら、変わる前を控える。数値を続けて変えている間は 1 つにまとめる */
  function remember() {
    const now = takeState();
    if (!present) { present = now; return; }
    if (sameState(now, present)) return;
    const t = performance.now();
    // どの項目が変わったか。同じ数値を続けて変えている間だけ、1 つにまとめる
    const a = JSON.parse(present.settings), b = JSON.parse(now.settings);
    const key = now.items === present.items ? Object.keys(b).filter((k) => a[k] !== b[k]).join() : '';
    const typing = key && key === touchedKey && past.length && !future.length && t - touchedAt < 700;
    touchedAt = t;
    touchedKey = key;
    if (!typing) past.push(present);
    const dropped = future.length > 0 || past.length > HISTORY_MAX;
    if (past.length > HISTORY_MAX) past.shift();
    future.length = 0;
    if (dropped) setTimeout(pruneUnusedSources);
    present = now;
    emit('history');
  }
  function resetHistory() {
    past.length = 0;
    future.length = 0;
    present = takeState();
    emit('history');
  }
  function travel(from, to) {
    if (!from.length || isExporting || !loadingOverlay.classList.contains('hidden')) return;
    remember();
    if (!from.length) return;      // 直前の変更を控えたことで、やり直しが消えた
    to.push(present);
    present = from.pop();
    touchedKey = '';
    const live = new Map(documents.map((doc) => [doc.id, doc]));
    documents = Model.restoreWorkspace(JSON.parse(present.items), sourcePool).map((doc) => {
      const now = live.get(doc.id);
      return now ? Object.assign(now, { items: doc.items, name: doc.name }) : doc;
    });
    const saved = JSON.parse(present.settings);
    applySettings(saved);
    pageRangeStr = saved.pageRange;
    pageRangeInput.removeAttribute('aria-invalid');
    pageRangeError.hidden = true;
    syncAllControlsFromState();
    updatePreviewScale();
    pruneSelectedUids();
    workspaceChanged();
    emit('selection');
    emit('history');
  }
  const undo = () => travel(past, future);
  const redo = () => travel(future, past);

  function syncAllControlsFromState() {
    paperSizeSelect.value = paperSize;
    orientationSeg.querySelectorAll('[data-orientation]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.orientation === orientation);
    });
    gridColsInput.value = String(gridCols);
    gridRowsInput.value = String(gridRows);
    syncPresetPills();
    layoutDirectionSelect.value = layoutDirection;
    globalPaddingInput.value = String(globalPaddingMm);
    cellGapInput.value = String(cellGapMm);
    marginInput.value = String(marginMm);
    zoomScaleInput.value = globalScale.toFixed(2);
    pageRangeInput.value = pageRangeStr;
    dividerSelect.value = dividerMode;
    printPageNumbersInput.checked = printPageNumbers;
    updateResetButtonState();
  }

  function syncPresetPills() {
    nPresetGroup.querySelectorAll('[data-n-preset]').forEach((btn) => {
      const n = parseInt(btn.dataset.nPreset, 10);
      const expected = getPresetGrid(n, orientation);
      btn.classList.toggle('active', expected.cols === gridCols && expected.rows === gridRows);
    });
  }


  // Bitmap Cache Management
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

  function clearDocPageCache(docId) {
    pageRenderer.clearDocument(docId);
    viewer.forget(docId);
    window.N1App?.onForget?.(docId);
    emit('source');
  }

  const getCacheKey = (docId, pageIndex, scaleKey = PREVIEW_CACHE_TAG) => pageRenderer.key(docId, pageIndex, scaleKey);
  const getCachedPageBitmap = (doc, pageIndex, scaleKey = PREVIEW_CACHE_TAG) => pageRenderer.get(doc, pageIndex, scaleKey);

  function getSourceDoc(sourceDocId) {
    if (!sourceDocId) return null;
    if (sourcePool.has(sourceDocId)) return sourcePool.get(sourceDocId);
    return documents.find((d) => d.id === sourceDocId) || null;
  }

  async function pruneUnusedSources() {
    const referenced = new Set();
    // 元に戻す・やり直すで使う PDF は、一覧から外れていても残す
    for (const state of [...past, ...future, ...(present ? [present] : [])]) {
      for (const [, id] of state.items.matchAll(/"sourceId":"([^"]+)"/g)) referenced.add(id);
    }
    for (const doc of documents) {
      referenced.add(doc.id);
      for (const item of doc.items) {
        if (item.type === 'page' && item.sourceDocId) {
          referenced.add(item.sourceDocId);
        }
      }
    }
    const staleEntries = [];
    for (const [srcId, entry] of sourcePool.entries()) {
      if (!referenced.has(srcId)) {
        sourcePool.delete(srcId);
        clearDocPageCache(srcId);
        staleEntries.push(entry);
      }
    }
    for (const entry of staleEntries) {
      if (entry.pdfDoc && typeof entry.pdfDoc.destroy === 'function') {
        try { await entry.pdfDoc.destroy(); } catch (_) {}
      }
    }
    if (staleEntries.length > 0) {
      filesCacheDirty = true;
    }
  }

  function canRestoreWorkspaceState(workspaceState, sources) {
    const docs = workspaceState?.documents;
    if (!Array.isArray(docs) || docs.length === 0) return false;
    const ids = new Set(sources.map((entry) => entry.id));
    return docs.every((doc) => ids.has(doc.sourceId) &&
      Array.isArray(doc.items) &&
      doc.items.every((item) => item.blank || ids.has(item.sourceId)));
  }

  // IndexedDB Multi-PDF Cache Helpers (files separated from lightweight workspace state)
  let saving = Promise.resolve();
  function persistDocumentsToCache(options = {}) {
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = null;
    const myRevision = ++cacheRevision;
    // 前の書き込みが終わってから次を書く。並びと元 PDF の組が食い違わないようにする
    // 1 回の書き込みが返らなくても、後の保存を止めない
    saving = saving.then(() => (options.clear || options.forceFiles || myRevision === cacheRevision
      ? Promise.race([writeCache(options, myRevision), new Promise((done) => setTimeout(done, 30000))]) : null));
    return saving;
  }
  async function writeCache({ clear = false, restored = false, forceFiles = false }, myRevision) {
    const cache = window.KonLabT3?.Cache;
    let status;
    try {
      if (!cache) {
        status = '利用不可';
      } else if (clear || (cache.isEnabled() && !documents.length)) {
        filesCacheDirty = false;
        savedSourceKey = '';
        const savedAt = workspaceJournal.write(Model.snapshotWorkspace([], ''));
        const deleted = await Promise.all([
          cache.del(LAST_FILES_CACHE_KEY),
          cache.del(WORKSPACE_STATE_CACHE_KEY),
          cache.del(LEGACY_LAST_FILE_CACHE_KEY)
        ]);
        if (deleted.every(Boolean)) workspaceJournal.clear(savedAt);
        status = cache.isEnabled() ? 'クリア済' : 'キャッシュ無効';
      } else if (!cache.isEnabled()) {
        filesCacheDirty = false;
        workspaceJournal.clear();
        status = 'キャッシュ無効';
      } else {
        const workspaceState = Model.snapshotWorkspace(documents, pageRangeStr);
        const sourceIds = new Set();
        for (const doc of workspaceState.documents) {
          sourceIds.add(doc.sourceId);
          for (const item of doc.items) if (!item.blank) sourceIds.add(item.sourceId);
        }
        const sources = Array.from(sourceIds, (id) => getSourceDoc(id)).filter(Boolean);
        const totalBytes = sources.reduce((sum, src) => sum + src.buffer.byteLength, 0);
        if (totalBytes > MAX_PDF_CACHE_BYTES) {
          filesCacheDirty = false;
          savedSourceKey = '';
          await Promise.all([
            cache.del(LAST_FILES_CACHE_KEY),
            cache.del(WORKSPACE_STATE_CACHE_KEY),
            cache.del(LEGACY_LAST_FILE_CACHE_KEY)
          ]);
          status = `60 MB超のため未保存 (${formatBytes(totalBytes)})`;
        } else {
          const savedAt = workspaceJournal.write(workspaceState);
          const sourceKey = sources.map(({ id }) => id).sort().join('|');
          // ほかのツールの保管で押し出されていないかも確かめる
          const shouldWriteFiles = forceFiles || filesCacheDirty || sourceKey !== savedSourceKey || !(await cache.has(LAST_FILES_CACHE_KEY));
          let ok = false;
          if (shouldWriteFiles) {
            savedSourceKey = '';
            const payload = {
              files: sources.map(({ id, name, buffer }) => ({ id, name, buffer, size: buffer.byteLength })),
              workspaceState,
              savedAt
            };
            const [filesOk, stateOk] = await Promise.all([
              cache.set(LAST_FILES_CACHE_KEY, payload, { sizeBytes: totalBytes }),
              cache.set(WORKSPACE_STATE_CACHE_KEY, { workspaceState, savedAt })
            ]);
            ok = Boolean(filesOk);
            if (ok) {
              filesCacheDirty = false;
              savedSourceKey = sourceKey;
              if (stateOk) workspaceJournal.clear(savedAt);
              await cache.del(LEGACY_LAST_FILE_CACHE_KEY);
            }
          } else {
            ok = await cache.set(WORKSPACE_STATE_CACHE_KEY, { workspaceState, savedAt });
            if (ok) workspaceJournal.clear(savedAt);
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
    // 元 PDF の組が変わったときは、待たずに書く
    const sources = [...new Set(documents.flatMap((doc) => [doc.id, ...doc.items.map((it) => it.sourceDocId || doc.id)]))].sort().join('|');
    cacheSaveTimer = setTimeout(persistDocumentsToCache, sources === lastSources ? 250 : 0);
    lastSources = sources;
    updateActionButtonsState(computeAllDocuments());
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
    updateResetButtonState();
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

  // Empty Canvas & Clear Actions
  function renderEmptyCanvas() {
    previewContainer.innerHTML = `
      <div class="t3-empty-canvas">
        <div class="t3-empty-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M8 13h8"/><path d="M8 17h5"/></svg>
        </div>
        <h2 class="t3-empty-title">PDFを開いて割付・結合を開始</h2>
        <p class="t3-empty-desc">複数のPDFをドラッグ＆ドロップで追加・結合できます。<br>右のエクスプローラーでPDF・シート・ページを直感的に並べ替え可能です。</p>
        <div class="n1-empty-actions">
          <button type="button" id="empty-select-btn" class="t3-btn t3-btn-primary">PDFを開く (複数選択可)</button>
        </div>
      </div>
    `;
    const btn = document.getElementById('empty-select-btn');
    if (btn) btn.addEventListener('click', () => fileInput.click());
    viewer.sync();
    emit('render');
  }

  async function clearAllDocuments({ silent = false } = {}) {
    loadToken++;
    renderToken++;
    const oldSources = Array.from(sourcePool.values());
    documents = [];
    sourcePool.clear();
    savedSourceKey = '';
    selectedKey = '';
    selectedItemUids.clear();
    selectionAnchorUid = null;
    ExplorerUI.closeContextMenu();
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
    updateSelectionBarUI();
    updateResetButtonState();

    resetHistory();
    const cleared = persistDocumentsToCache({ clear: true });
    renderEmptyCanvas();
    updateActionButtonsState(new Map());
    refreshExplorer(new Map());
    updateSummaryUI(new Map());
    await Promise.all([...oldSources.map(({ pdfDoc }) => pdfDoc.destroy().catch(() => {})), cleared]);
    if (!silent) notify('読み込んだPDFとキャッシュをクリアしました', 'info');
  }

  function removeDocument(docId) {
    const idx = documents.findIndex((doc) => doc.id === docId);
    if (idx === -1) return;
    const [removed] = documents.splice(idx, 1);
    pruneSelectedUids();
    if (selectedKey.startsWith(`doc:${docId}`) || selectedKey.startsWith(`sheet:${docId}:`)) {
      selectedKey = '';
    }
    updateSelectionBarUI();
    workspaceChanged();
    notify(`${removed.name} を一覧から外しました（Ctrl+Z で戻せます）`, 'info');
    pruneUnusedSources();
  }

  // Loading PDF Buffers (Multi-PDF Append)
  async function loadPdfEntries(entries, { fromCache = false, workspaceState, recovering = false, settings } = {}) {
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
      const restoredDocs = Model.restoreWorkspace(workspaceState, loaded);
      const first = documents.length === 0;
      loaded.forEach((doc, id) => sourcePool.set(id, doc));
      documents.push(...restoredDocs);
      committed = true;
      if (settings) {
        applySettings(settings);
        pageRangeStr = typeof workspaceState?.pageRange === 'string' ? workspaceState.pageRange : '';
        syncAllControlsFromState();
      }
      if (fromCache) {
        savedSourceKey = [...loaded.keys()].sort().join('|');
        pageRangeStr = typeof workspaceState?.pageRange === 'string' ? workspaceState.pageRange : '';
        pageRangeInput.value = pageRangeStr;
        const totalBytes = Array.from(loaded.values()).reduce((sum, doc) => sum + doc.size, 0);
        cacheStatusText = `復元済 (${formatBytes(totalBytes)})`;
        if (recovering) {
          pruneUnusedSources();
          filesCacheDirty = true;
          persistDocumentsToCache({ restored: true, forceFiles: true });
        }
      } else {
        filesCacheDirty = true;
        persistDocumentsToCache({ forceFiles: true });
      }

      if (first && !past.length && !future.length) resetHistory();
      saveSettings();
      updateActionButtonsState(computeAllDocuments());
      await renderLayout();
      if (myLoadToken !== loadToken) return;
      if (fromCache) {
        if (restoredDocs.length) notify(`${restoredDocs.length}件のPDFをキャッシュから復元しました`, 'info');
      } else if (!failed.length) {
        const addedPages = restoredDocs.reduce((sum, doc) => sum + doc.numPages, 0);
        const label = restoredDocs.length === 1 ? restoredDocs[0].name : `${restoredDocs.length}件のPDF`;
        notify(`${label} (${addedPages}ページ) を読み込みました`, 'success');
        if (!settings && first) {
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
    const backup = Array.from(fileList).find((f) => f && /\.json$/i.test(f.name));
    if (backup) {
      const opened = await openBackup(backup);
      if (opened && fileList.length > 1) notify('バックアップだけを読み込みました。PDF は続けて開いてください', 'warn');
      return;
    }
    const validFiles = Array.from(fileList).filter(
      (f) => f && (f.type === 'application/pdf' || /\.pdf$/i.test(f.name))
    );
    if (validFiles.length === 0) {
      notify('PDFファイルを選択してください。', 'warn');
      return;
    }

    await loadPdfEntries(validFiles.map((file) => ({ file, name: file.name })));
  }

  /* ---------- 作業のバックアップ（PDF・並び・設定を 1 つの JSON に） ---------- */
  const BACKUP_KIND = 'web-tools/n-in-1-pdf';
  const toBase64 = (buffer) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([buffer]));
  });
  async function saveBackup() {
    if (!documents.length) return;
    try {
      const workspace = Model.snapshotWorkspace(documents, pageRangeStr);
      const ids = new Set(workspace.documents.flatMap((doc) => [doc.sourceId, ...doc.items.filter((it) => !it.blank).map((it) => it.sourceId)]));
      const parts = [JSON.stringify({ kind: BACKUP_KIND, version: 1, savedAt: new Date().toISOString(), settings: layoutSettings(), workspace }).slice(0, -1), ',"files":['];
      let first = true;
      for (const id of ids) {
        const source = getSourceDoc(id);
        if (!source) continue;
        parts.push(`${first ? '' : ','}${JSON.stringify({ id, name: source.name }).slice(0, -1)},"data":"`, await toBase64(source.buffer), '"}');
        first = false;
      }
      parts.push(']}');
      const a = document.createElement('a');
      a.href = downloadUrls.create(new Blob(parts, { type: 'application/json' }));
      a.download = `${documents[0].name.replace(/\.pdf$/i, '')}${documents.length > 1 ? `_ほか${documents.length - 1}件` : ''}_作業.json`;
      a.click();
      notify('作業をバックアップしました。中に PDF そのものが入っています', 'success');
    } catch (err) {
      console.error(err);
      notify('バックアップを作れませんでした。PDF が大きすぎる可能性があります', 'error');
    }
  }
  async function openBackup(file) {
    let data = null;
    try { data = JSON.parse(await file.text()); } catch (_) { /* 下で知らせる */ }
    if (data?.kind !== BACKUP_KIND || !Array.isArray(data.files) || !data.files.length || !Array.isArray(data.workspace?.documents) || !data.workspace.documents.length) {
      notify('N-in-1 PDF のバックアップではありません', 'error');
      return;
    }
    try {
      // いまの一覧へ足すときに番号がぶつからないよう、すべて付け直す
      const ids = new Map(data.files.map((f) => [f.id, Model.nextUid('doc')]));
      const entries = data.files.map((f) => ({ id: ids.get(f.id), name: String(f.name || 'document.pdf'), buffer: Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)).buffer }));
      const workspace = {
        pageRange: data.workspace.pageRange,
        documents: data.workspace.documents.map((doc) => ({ ...doc, name: String(doc.name || 'document.pdf'), sourceId: ids.get(doc.sourceId), items: (doc.items || []).map((it) => ({ ...it, uid: undefined, sourceId: ids.get(it.sourceId) })) }))
      };
      await loadPdfEntries(entries, { workspaceState: workspace, settings: documents.length ? null : data.settings });
      return true;
    } catch (err) {
      console.error(err);
      notify('バックアップを読み込めませんでした', 'error');
    }
  }

  function computeAllDocuments() {
    const slotsPerSheet = gridCols * gridRows;
    const map = new Map();
    for (const doc of documents) {
      map.set(doc.id, Model.computeDocSheets(doc, slotsPerSheet, pageRangeStr));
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

  function pruneSelectedUids() {
    if (selectedItemUids.size === 0 && !selectionAnchorUid) return;
    const existing = new Set();
    for (const doc of documents) {
      for (const item of doc.items) existing.add(item.uid);
    }
    for (const uid of Array.from(selectedItemUids)) {
      if (!existing.has(uid)) selectedItemUids.delete(uid);
    }
    if (selectionAnchorUid && !existing.has(selectionAnchorUid)) {
      selectionAnchorUid = null;
    }
    if (selectedKey.startsWith('item:') && !existing.has(selectedKey.slice(5))) {
      selectedKey = '';
    }
  }

  function updateSelectionBarUI() {
    if (!explorerSelectionBar) return;
    pruneSelectedUids();
    const count = selectedItemUids.size;
    if (count < 2) {
      explorerSelectionBar.classList.add('hidden');
      return;
    }
    let visibleCount = 0;
    let hiddenCount = 0;
    for (const doc of documents) {
      for (const item of doc.items) {
        if (!selectedItemUids.has(item.uid)) continue;
        if (item.isHidden) hiddenCount++;
        else visibleCount++;
      }
    }
    if (explorerSelectionCount) {
      explorerSelectionCount.textContent = `${count}件選択`;
    }
    if (btnSelHide) {
      btnSelHide.classList.toggle('hidden', visibleCount === 0);
      btnSelHide.textContent = visibleCount > 0 ? `一括除外 (${visibleCount})` : '一括除外';
    }
    if (btnSelRestore) {
      btnSelRestore.classList.toggle('hidden', hiddenCount === 0);
      btnSelRestore.textContent = hiddenCount > 0 ? `一括復元 (${hiddenCount})` : '一括復元';
    }
    explorerSelectionBar.classList.remove('hidden');
  }

  function handleSelectionChange(nextSet, nextAnchor) {
    selectedItemUids = nextSet instanceof Set ? new Set(nextSet) : new Set(nextSet || []);
    selectionAnchorUid = nextAnchor ?? null;
    if (selectedItemUids.size === 1) {
      selectedKey = `item:${Array.from(selectedItemUids)[0]}`;
    } else if (selectedItemUids.size >= 2 || selectedKey.startsWith('item:')) {
      selectedKey = '';
    }
    ExplorerUI.syncSelectionClasses(explorerTreeEl, selectedKey, selectedItemUids, selectionAnchorUid);
    updateSelectionBarUI();
    emit('selection');
  }

  function executeBatchAction(action, uids) {
    const targetUids = uids instanceof Set ? uids : new Set(uids || selectedItemUids);
    if (targetUids.size === 0) return;
    let changed = false;
    switch (action) {
      case 'hide': {
        const count = Model.setItemsHidden(documents, targetUids, true);
        if (count > 0) {
          changed = true;
          notify(`${count}件を除外（非表示）しました`, 'info');
        }
        break;
      }
      case 'restore': {
        const count = Model.setItemsHidden(documents, targetUids, false);
        if (count > 0) {
          changed = true;
          notify(`${count}件を復元（表示）しました`, 'info');
        }
        break;
      }
      case 'rotate': {
        const count = Model.rotateItems(documents, targetUids, 90);
        if (count > 0) {
          changed = true;
          notify(`${count}件を90°回転しました`, 'info');
        }
        break;
      }
      case 'duplicate': {
        const created = Model.duplicateItems(documents, targetUids);
        if (created.length > 0) {
          changed = true;
          notify(`${created.length}件を複製しました`, 'success');
        }
        break;
      }
      case 'remove': {
        const count = Model.removeRemovableItems(documents, targetUids);
        if (count > 0) {
          pruneSelectedUids();
          changed = true;
          notify(`${count}件の空白・複製を削除しました`, 'info');
        }
        break;
      }
      case 'delete': {
        // 空白と複製は取り除き、元のページは戻せるように除外する
        const removed = Model.removeRemovableItems(documents, targetUids);
        const hidden = Model.setItemsHidden(documents, targetUids, true);
        changed = removed + hidden > 0;
        if (hidden) notify(`${hidden}件を除外しました`, 'info');
        else if (removed) notify(`${removed}件の空白・複製を削除しました`, 'info');
        pruneSelectedUids();
        break;
      }
      case 'prev':
      case 'next':
        changed = Model.nudgeItems(documents, targetUids, action === 'prev' ? -1 : 1, new Set([...computeAllDocuments().values()].flatMap((info) => info.sheets.flatMap((sheet) => sheet.visibleItems.map((entry) => entry.item.uid)))));
        break;
      case 'blank': {
        const doc = documents.find((d) => d.items.some((it) => targetUids.has(it.uid)));
        const first = doc && doc.items.find((it) => targetUids.has(it.uid));
        changed = Boolean(first && Model.insertBlankBefore(doc, first.uid));
        break;
      }
      default:
        break;
    }
    if (changed) {
      workspaceChanged();
    }
    updateSelectionBarUI();
  }

  function refreshExplorer(computedByDocId) {
    pruneSelectedUids();
    ExplorerUI.renderExplorerTree({
      Model,
      container: explorerTreeEl,
      documents,
      computedByDocId,
      slotsPerSheet: gridCols * gridRows,
      searchQuery: explorerSearchQuery,
      selectedKey,
      selectedItemUids,
      selectionAnchorUid,
      formatBytes,
      callbacks: {
        onTreeChanged: () => refreshExplorer(computeAllDocuments()),
        onSelectionChange: handleSelectionChange,
        onBatchAction: executeBatchAction,
        onSelect: (key, selector) => {
          selectedKey = key;
          ExplorerUI.syncSelectionClasses(explorerTreeEl, selectedKey, selectedItemUids, selectionAnchorUid);
          if (selector) scrollToPreviewTarget(selector);
        },
        onMoveDoc: (fromIdx, toIdx, pos) => {
          if (Model.reorderDocuments(documents, fromIdx, toIdx, pos)) {
            workspaceChanged();
          }
        },
        onRemoveDoc: (docId) => removeDocument(docId),
        onMoveSheet: (doc, fromS, toS, pos) => {
          if (Model.reorderSheetInDoc(doc, gridCols * gridRows, pageRangeStr, fromS, toS, pos)) {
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
          pruneSelectedUids();
          pruneUnusedSources();
          workspaceChanged();
        }
      }
    });
    updateSelectionBarUI();
  }

  function updateActionButtonsState(computedByDocId) {
    const hasDocs = documents.length > 0;
    const computed = computedByDocId || (hasDocs ? computeAllDocuments() : new Map());
    const hasOutput = hasDocs && Array.from(computed.values())
      .some((info) => info.activeVisibleCount > 0);
    const exportDisabled = isExporting || !hasOutput;
    [btnExportTop, btnExport, btnExportDrawer, btnPrint, btnPrintDrawer].forEach((btn) => {
      if (btn) btn.disabled = exportDisabled;
    });
    if (btnClearAll) btnClearAll.disabled = !hasDocs || isExporting;
    if (btnClearDrawer) btnClearDrawer.disabled = !hasDocs || isExporting;
    btnBackup.disabled = !hasDocs || isExporting;
    btnOpenFileLabel.textContent = hasDocs ? 'PDFを追加' : 'PDFを開く';
    btnOpenFile.setAttribute('aria-label', btnOpenFileLabel.textContent);
  }

  function updateSummaryUI(computedByDocId) {
    const paper = PAPER_SIZES[paperSize] || PAPER_SIZES.A4;
    const oriLabel = orientation === 'Portrait' ? '縦' : '横';
    summaryLayout.textContent = `${paper.label}${oriLabel} · ${gridCols}×${gridRows} (${gridCols * gridRows}-up)`;
    summaryRange.textContent = pageRangeStr.trim() ? pageRangeStr.trim() : '全ページ';
    summaryCache.textContent = cacheStatusText;

    if (documents.length === 0) {
      sheetSummaryBadge.textContent = 'PDF未読込';
      sheetSummaryBadge.classList.remove('t3-badge-accent');
      summaryFilename.textContent = '未読込';
      summaryFilename.title = '';
      summaryPages.textContent = '—';
      summarySheets.textContent = '—';
      explorerHiddenBanner.classList.add('hidden');
      explorerFooterHint.classList.add('hidden');
      return;
    }

    let totalActivePages = 0;
    let totalSourcePages = 0;
    let totalHidden = 0;
    let totalOutputSheets = 0;

    for (const doc of documents) {
      totalSourcePages += doc.numPages;
      const info = computedByDocId.get(doc.id);
      if (info) {
        totalActivePages += info.activePageCount;
        totalHidden += info.hiddenCount;
        totalOutputSheets += info.sheets.filter((s) => s.visibleItems.length > 0).length;
      }
    }

    const filePrefix = documents.length > 1 ? `${documents.length}PDF · ` : '';
    sheetSummaryBadge.textContent = `${filePrefix}${totalActivePages}頁 → ${totalOutputSheets}枚 (${paper.label}${oriLabel})`;
    sheetSummaryBadge.classList.add('t3-badge-accent');

    if (documents.length === 1) {
      summaryFilename.textContent = documents[0].name;
      summaryFilename.title = documents[0].name;
    } else {
      summaryFilename.textContent = `${documents.length} ファイル結合中`;
      summaryFilename.title = documents.map((d) => d.name).join('\n');
    }

    const hiddenSuffix = totalHidden > 0 ? ` (除外 ${totalHidden})` : '';
    summaryPages.textContent = `${totalActivePages} / ${totalSourcePages} 頁${hiddenSuffix}`;
    summarySheets.textContent = `${totalOutputSheets} シート`;

    if (totalHidden > 0) {
      explorerHiddenCount.textContent = `非表示(除外)ページ: ${totalHidden}頁`;
      explorerHiddenBanner.classList.remove('hidden');
    } else {
      explorerHiddenBanner.classList.add('hidden');
    }
    explorerFooterHint.classList.remove('hidden');
  }

  function capturePreviewScrollAnchor() {
    if (!previewScrollArea || !previewContainer) return null;
    const wrappers = previewContainer.querySelectorAll('.sheet-wrapper');
    if (wrappers.length === 0) return null;
    const scrollRect = previewScrollArea.getBoundingClientRect();
    const scrollTop = previewScrollArea.scrollTop;
    const scrollLeft = previewScrollArea.scrollLeft;
    for (const el of wrappers) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom > scrollRect.top + 1) {
        return {
          id: el.id || '',
          globalSheet: parseInt(el.dataset.globalSheet || '0', 10),
          offsetFromTop: rect.top - scrollRect.top,
          scrollTop,
          scrollLeft
        };
      }
    }
    const last = wrappers[wrappers.length - 1];
    return {
      id: last.id || '',
      globalSheet: parseInt(last.dataset.globalSheet || '0', 10),
      offsetFromTop: last.getBoundingClientRect().top - scrollRect.top,
      scrollTop,
      scrollLeft
    };
  }

  function restorePreviewScrollAnchor(anchor) {
    if (!anchor || !previewScrollArea || !previewContainer) return;
    let target = anchor.id ? document.getElementById(anchor.id) : null;
    if (target && !previewContainer.contains(target)) target = null;
    if (!target && anchor.globalSheet > 0) {
      target = previewContainer.querySelector(`.sheet-wrapper[data-global-sheet="${anchor.globalSheet}"]`);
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
      presets['デフォルト'] = {
        ...normalizeLayoutSettings(DEFAULT_SETTINGS),
        nValue: 1
      };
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
    paperSize = n.paperSize;
    orientation = n.orientation;
    gridCols = n.gridCols;
    gridRows = n.gridRows;
    layoutDirection = n.layoutDirection;
    globalScale = n.globalScale;
    marginMm = n.marginMm;
    globalPaddingMm = n.globalPaddingMm;
    cellGapMm = n.cellGapMm;
    dividerMode = n.dividerMode;
    printPageNumbers = n.printPageNumbers;
    syncAllControlsFromState();
    updatePreviewScale();
    scheduleRender(0);
    if (message) notify(message, 'info');
  }

  function applyPreset(name) {
    const preset = readPresets()[name];
    if (!preset) return;
    applyLayoutValues(preset, `プリセット「${name}」を適用しました`);
  }

  function savePreset(name, customSettings = null) {
    const presets = readPresets();
    const target = normalizeLayoutSettings(customSettings || layoutSettings());
    presets[name] = {
      ...target,
      nValue: target.gridCols * target.gridRows
    };
    writePresets(presets);
    loadPresets();
    const curSig = exportHistoryStore.signatureOf(layoutSettings());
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

  // Decode uncached pages across all documents (bounded concurrency for eager & lazy passes)
  async function ensurePagesCached(tasks, myToken, totalActivePages = 0) {
    const uncached = tasks.filter(({ doc, pageIndex }) => !pageBitmapCache.has(getCacheKey(doc.id, pageIndex)));
    if (uncached.length === 0) {
      if (myToken === renderToken) hideLoading();
      return true;
    }

    const totalNote = totalActivePages > uncached.length ? `（全${totalActivePages}頁中の先頭）` : '';
    showLoading(uncached.length, `先頭プレビューを生成中...${totalNote}`, {
      unit: '頁',
      onCancel: () => {
        renderToken++;
        hideLoading();
        notify('プレビュー描画を中止しました', 'info');
      }
    });
    let completed = 0;
    let cursor = 0;

    async function worker() {
      while (cursor < uncached.length) {
        if (myToken !== renderToken) return;
        const { doc, pageIndex } = uncached[cursor++];
        try { await getCachedPageBitmap(doc, pageIndex); }
        catch (err) { console.error(`Doc ${doc.name} page ${pageIndex + 1} render error:`, err); }
        completed++;
        if (myToken === renderToken) updateLoadingProgress(completed, uncached.length, '頁');
      }
    }

    const workers = [];
    for (let w = 0; w < Math.min(DECODE_CONCURRENCY, uncached.length); w++) workers.push(worker());
    await Promise.all(workers);

    if (myToken === renderToken) {
      hideLoading();
      return true;
    }
    return false;
  }

  let runLazyJob;
  const lazyRendererQueue = window.N1PdfShared.createLazyQueue(DECODE_CONCURRENCY, (job) => runLazyJob(job), {
    isValid: (job) => job.myToken === renderToken && job.img.isConnected && job.img.dataset.loaded !== '1'
  });

  runLazyJob = async function ({ img, myToken }) {
    if (myToken !== renderToken || !img.isConnected || img.dataset.loaded === '1') return;
    const docId = img.dataset.docId || '';
    const pageIndex = parseInt(img.dataset.pageIndex || '', 10);
    const doc = getSourceDoc(docId);
    if (!doc || !Number.isFinite(pageIndex)) return;
    img.dataset.loaded = '1';
    try {
      const entry = await getCachedPageBitmap(doc, pageIndex);
      if (myToken !== renderToken || !entry || !entry.url) return;
      ExplorerUI.applyPagePreview(Model, img, entry);
      if (img.parentElement) img.parentElement.classList.remove('is-loading');
    } catch (err) {
      img.dataset.loaded = '0';
      console.error(`Lazy doc ${doc.name} page ${pageIndex + 1} render error:`, err);
    }
  };

  function hydrateLazyImage(img, myToken) {
    if (myToken !== renderToken || !img.isConnected || img.dataset.loaded === '1') return;
    lazyRendererQueue.enqueue({ img, myToken }, { priority: true });
  }

  // Render Preview Layout + Explorer (with sheet-level DOM reuse & scroll anchoring)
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

    const ok = await ensurePagesCached(decodeTasks, myToken, totalActivePages);
    if (!ok || myToken !== renderToken) return;

    const cols = gridCols;
    const rows = gridRows;
    const slotsPerSheet = cols * rows;

    const paper = PAPER_SIZES[paperSize] || PAPER_SIZES.A4;
    const physicalW = orientation === 'Portrait' ? Math.min(paper.wMm, paper.hMm) : Math.max(paper.wMm, paper.hMm);
    const physicalH = orientation === 'Portrait' ? Math.max(paper.wMm, paper.hMm) : Math.min(paper.wMm, paper.hMm);

    const mmToSheetWidth = 100 / physicalW;
    const pointsToMm = physicalW / (orientation === 'Portrait' ? Math.min(paper.wPt, paper.hPt) : Math.max(paper.wPt, paper.hPt));
    const footerMm = printPageNumbers ? PAGE_NUMBER_MARGIN_PT * pointsToMm : 0;
    const cellW = (physicalW - globalPaddingMm * 2 - (orientation === 'Portrait' ? marginMm : 0) - cellGapMm * (cols - 1)) / cols;
    const cellH = (physicalH - globalPaddingMm * 2 - (orientation === 'Landscape' ? marginMm : 0) - footerMm - cellGapMm * (rows - 1)) / rows;

    let totalGlobalSheets = 0;
    for (const doc of documents) {
      const info = computedByDocId.get(doc.id);
      if (info) totalGlobalSheets += info.sheets.filter((s) => s.visibleItems.length > 0).length;
    }

    // Build reusable pool of existing sheet wrappers keyed by content + layout signature
    const reusableSheets = new Map();
    for (const el of previewContainer.children) {
      if (el.classList.contains('sheet-wrapper') && el._sheetKey) {
        const list = reusableSheets.get(el._sheetKey);
        if (list) list.push(el);
        else reusableSheets.set(el._sheetKey, [el]);
      }
    }

    const baseLayoutKey = `${paperSize}|${orientation}|${cols}x${rows}|${layoutDirection}|${marginMm}|${globalPaddingMm}|${cellGapMm}|${dividerMode}|${printPageNumbers ? 1 : 0}`;
    const desiredNodes = [];
    const lazyImages = [];
    let globalSheetCounter = 0;

    for (const doc of documents) {
      const info = computedByDocId.get(doc.id);
      if (!info) continue;
      const activeSheets = info.sheets.filter((s) => s.visibleItems.length > 0);

      if (documents.length > 1) {
        const divider = document.createElement('div');
        divider.className = 'n1-doc-divider';
        divider.dataset.docSection = doc.id;
        divider.innerHTML = `
          <span class="n1-doc-divider-left">
            <span class="n1-exp-icon is-pdf">${ExplorerUI.ICONS.pdf}</span>
            <span class="n1-doc-divider-name"></span>
          </span>
          <span class="n1-doc-divider-meta">${slotsPerSheet === 1 ? `${info.activePageCount}頁` : `${info.activePageCount}頁 · ${activeSheets.length}シート`}</span>
        `;
        divider.querySelector('.n1-doc-divider-name').textContent = doc.name;
        desiredNodes.push(divider);
      }

      if (activeSheets.length === 0) {
        const emptyNotice = document.createElement('div');
        emptyNotice.className = 'n1-empty-sheet n1-drawer-empty';
        emptyNotice.id = `sheet-${doc.id}-0`;
        emptyNotice.textContent = `「${doc.name}」はすべてのページが除外または範囲外です。右のエクスプローラーから復元できます。`;
        desiredNodes.push(emptyNotice);
        continue;
      }

      for (const sheet of activeSheets) {
        const s = globalSheetCounter++;
        const oriLabel = orientation === 'Portrait' ? `${paper.label}縦` : `${paper.label}横`;
        const sideLabel = marginMm > 0
          ? (orientation === 'Portrait'
            ? (s % 2 === 0 ? '表面 · 左とじ代' : '裏面 · 右とじ代')
            : (s % 2 === 0 ? '表面 · 上とじ代' : '裏面 · 下とじ代'))
          : oriLabel;
        const origNo = sheet.originalSheetNo || (sheet.sheetIndexInDoc + 1);
        const reorderedNote = origNo !== sheet.sheetIndexInDoc + 1 ? ` · 元シート ${origNo}` : '';
        const leftText = documents.length > 1
          ? `シート ${s + 1} / ${totalGlobalSheets}（${doc.name} #${sheet.sheetIndexInDoc + 1}${reorderedNote}）`
          : (origNo !== sheet.sheetIndexInDoc + 1
            ? `出力 #${s + 1} / ${totalGlobalSheets}（元シート ${origNo}）`
            : `シート ${s + 1} / ${totalGlobalSheets}`);

        let slotSig = '';
        for (let i = 0; i < slotsPerSheet; i++) {
          const entry = sheet.visibleItems[i] || null;
          const slotItem = entry ? entry.item : null;
          if (!slotItem) {
            slotSig += '|_';
          } else if (slotItem.type === 'blank') {
            slotSig += `|b:${slotItem.uid}`;
          } else {
            const srcId = slotItem.sourceDocId || doc.id;
            slotSig += `|p:${doc.id}:${slotItem.uid}:${srcId}:${slotItem.pageIndex}:${slotItem.rotation || 0}:${entry.copyNumber}:${entry.isForeign ? 1 : 0}`;
          }
        }
        const sheetKey = `${baseLayoutKey}|${marginMm > 0 ? s % 2 : 0}${slotSig}`;
        const poolList = reusableSheets.get(sheetKey);
        const reused = poolList && poolList.length ? poolList.shift() : null;

        if (reused) {
          reused.id = `sheet-${doc.id}-${sheet.sheetIndexInDoc}`;
          reused.dataset.globalSheet = String(s + 1);
          const metaEl = reused.querySelector('.sheet-meta');
          if (metaEl && metaEl.children.length >= 2) {
            if (metaEl.children[0].textContent !== leftText) metaEl.children[0].textContent = leftText;
            if (metaEl.children[1].textContent !== sideLabel) metaEl.children[1].textContent = sideLabel;
          }
          if (printPageNumbers) {
            const footer = reused.querySelector('.n1-print-page-number');
            const footerText = `${s + 1} / ${totalGlobalSheets}`;
            if (footer && footer.textContent !== footerText) footer.textContent = footerText;
          }
          reused.querySelectorAll('.page-preview-img').forEach((img) => {
            if (img.dataset.loaded === '1') return;
            const srcId = img.dataset.docId;
            const pIdx = parseInt(img.dataset.pageIndex || '', 10);
            if (!srcId || !Number.isFinite(pIdx)) return;
            const cached = pageBitmapCache.get(getCacheKey(srcId, pIdx));
            if (cached && cached.url) {
              ExplorerUI.applyPagePreview(Model, img, cached);
              img.dataset.loaded = '1';
              if (img.parentElement) img.parentElement.classList.remove('is-loading');
            } else {
              lazyImages.push(img);
            }
          });
          desiredNodes.push(reused);
          continue;
        }

        const wrapperEl = document.createElement('div');
        wrapperEl.className = 'sheet-wrapper';
        wrapperEl.id = `sheet-${doc.id}-${sheet.sheetIndexInDoc}`;
        wrapperEl.dataset.globalSheet = String(s + 1);
        wrapperEl._sheetKey = sheetKey;

        const metaEl = document.createElement('div');
        metaEl.className = 'sheet-meta';
        const leftSpan = document.createElement('span');
        leftSpan.textContent = leftText;
        const rightSpan = document.createElement('span');
        rightSpan.textContent = sideLabel;
        metaEl.append(leftSpan, rightSpan);
        wrapperEl.appendChild(metaEl);

        const sheetEl = document.createElement('div');
        sheetEl.className = 'sheet';
        sheetEl.style.aspectRatio = `${physicalW} / ${physicalH}`;
        sheetEl.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
        sheetEl.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
        sheetEl.style.gridAutoFlow = layoutDirection;
        sheetEl.style.gap = `${cellGapMm * mmToSheetWidth}cqw`;

        let padLeft = 0; let padRight = 0; let padTop = 0; let padBottom = 0;
        if (marginMm > 0) {
          const marginPx = marginMm * mmToSheetWidth;
          const marginDiv = document.createElement('div');
          marginDiv.className = 'binding-margin';
          if (orientation === 'Portrait') {
            if (s % 2 === 0) { padLeft = marginPx; marginDiv.classList.add('margin-left'); marginDiv.style.width = `${marginPx}cqw`; }
            else { padRight = marginPx; marginDiv.classList.add('margin-right'); marginDiv.style.width = `${marginPx}cqw`; }
          } else if (s % 2 === 0) {
            padTop = marginPx; marginDiv.classList.add('margin-top'); marginDiv.style.height = `${marginPx}cqw`;
          } else {
            padBottom = marginPx; marginDiv.classList.add('margin-bottom'); marginDiv.style.height = `${marginPx}cqw`;
          }
          sheetEl.appendChild(marginDiv);
        }

        if (globalPaddingMm > 0) {
          const gp = globalPaddingMm * mmToSheetWidth;
          padLeft += gp; padRight += gp; padTop += gp; padBottom += gp;
        }
        padBottom += footerMm * mmToSheetWidth;
        sheetEl.style.padding = `${padTop}cqw ${padRight}cqw ${padBottom}cqw ${padLeft}cqw`;
        if (printPageNumbers) {
          const footer = document.createElement('div');
          footer.className = 'n1-print-page-number';
          footer.textContent = `${s + 1} / ${totalGlobalSheets}`;
          footer.style.fontSize = `${PAGE_NUMBER_SIZE_PT * pointsToMm * mmToSheetWidth}cqw`;
          footer.style.bottom = `${PAGE_NUMBER_BASELINE_PT * pointsToMm * mmToSheetWidth}cqw`;
          sheetEl.append(footer);
        }

        for (let i = 0; i < slotsPerSheet; i++) {
          const entry = sheet.visibleItems[i] || null;
          const slotItem = entry ? entry.item : null;

          const slotEl = document.createElement('div');
          slotEl.className = 'slot';
          if (slotItem) {
            slotEl.dataset.itemUid = slotItem.uid;
            slotEl.dataset.docId = doc.id;
          }

          if (dividerMode !== 'none') {
            const col = layoutDirection === 'column' ? Math.floor(i / rows) : (i % cols);
            const row = layoutDirection === 'column' ? (i % rows) : Math.floor(i / cols);
            const drawV = dividerMode === 'all' || dividerMode === 'vertical' || dividerMode === 'inner';
            const drawH = dividerMode === 'all' || dividerMode === 'horizontal' || dividerMode === 'inner';
            if (drawV) {
              if (dividerMode !== 'inner' && col === 0) slotEl.classList.add('divider-left');
              if (!(dividerMode === 'inner' && col === cols - 1)) slotEl.classList.add('divider-right');
            }
            if (drawH) {
              if (dividerMode !== 'inner' && row === 0) slotEl.classList.add('divider-top');
              if (!(dividerMode === 'inner' && row === rows - 1)) slotEl.classList.add('divider-bottom');
            }
          }

          if (slotItem) {
            if (slotItem.type === 'page') {
              const srcId = slotItem.sourceDocId || doc.id;
              const srcName = slotItem.sourceDocName || doc.name;
              const cached = pageBitmapCache.get(getCacheKey(srcId, slotItem.pageIndex));
              const img = document.createElement('img');
              img.className = 'page-preview-img';
              img.decoding = 'async';
              img.alt = `${srcName} ページ ${slotItem.pageIndex + 1}`;
              img.dataset.rotation = String(slotItem.rotation || 0);
              img.dataset.slotW = String(cellW);
              img.dataset.slotH = String(cellH);
              img.dataset.docId = srcId;
              img.dataset.pageIndex = String(slotItem.pageIndex);
              if (cached && cached.url) {
                ExplorerUI.applyPagePreview(Model, img, cached);
                img.dataset.loaded = '1';
              } else {
                slotEl.classList.add('is-loading');
                lazyImages.push(img);
              }
              slotEl.appendChild(img);

              const numOverlay = document.createElement('div');
              numOverlay.className = 'page-number-overlay';
              numOverlay.textContent = String(slotItem.pageIndex + 1);
              slotEl.appendChild(numOverlay);

              if (entry.copyNumber > 1) {
                const badge = document.createElement('div');
                badge.className = 'copy-badge';
                badge.textContent = `複製 [${entry.copyNumber}]`;
                slotEl.appendChild(badge);
                img.classList.add('is-duplicate');
              }

              if (entry.isForeign && srcName) {
                const srcBadge = document.createElement('div');
                srcBadge.className = 'slot-source-badge';
                srcBadge.textContent = typeof ExplorerUI.formatShortSourceName === 'function'
                  ? ExplorerUI.formatShortSourceName(srcName, 14)
                  : srcName;
                srcBadge.title = `元PDF: ${srcName} (P.${slotItem.pageIndex + 1})`;
                slotEl.appendChild(srcBadge);
              }
            } else if (slotItem.type === 'blank') {
              slotEl.classList.add('is-skipped');
            }
          } else {
            slotEl.classList.add('is-skipped');
          }

          sheetEl.appendChild(slotEl);
        }

        wrapperEl.appendChild(sheetEl);
        desiredNodes.push(wrapperEl);
      }
    }

    if (myToken !== renderToken) return;

    // Prefix-preserving DOM diff keeps untouched leading sheets attached
    let cursorNode = previewContainer.firstElementChild;
    for (let i = 0; i < desiredNodes.length; i++) {
      const nextNode = desiredNodes[i];
      if (cursorNode === nextNode) {
        cursorNode = cursorNode.nextElementSibling;
      } else {
        previewContainer.insertBefore(nextNode, cursorNode || null);
      }
    }
    while (cursorNode) {
      const toRemove = cursorNode;
      cursorNode = cursorNode.nextElementSibling;
      toRemove.remove();
    }

    viewer.sync({ w: physicalW, h: physicalH });
    if (scrollAnchor) restorePreviewScrollAnchor(scrollAnchor);

    refreshExplorer(computedByDocId);
    updateSummaryUI(computedByDocId);
    emit('render');

    if (lazyImages.length > 0) {
      if (typeof IntersectionObserver === 'function') {
        const waiting = new Map();
        lazyImages.forEach((img) => {
          const wrapper = img.closest('.sheet-wrapper');
          if (waiting.has(wrapper)) waiting.get(wrapper).push(img);
          else waiting.set(wrapper, [img]);
        });
        pageLazyObserver = new IntersectionObserver((entries) => {
          if (myToken !== renderToken) return;
          for (const entry of entries) {
            const images = waiting.get(entry.target) || [];
            if (entry.isIntersecting) images.forEach((img) => hydrateLazyImage(img, myToken));
            else lazyRendererQueue.remove((job) => images.includes(job.img));
          }
        }, { root: previewScrollArea || null, rootMargin: '800px 0px' });
        waiting.forEach((_, wrapper) => pageLazyObserver.observe(wrapper));
      } else {
        lazyImages.forEach((img) => hydrateLazyImage(img, myToken));
      }
    }
  }

  // Vector-preserving Multi-PDF Export via pdf-lib
  async function createFinalPdfBlob() {
    if (documents.length === 0) return null;
    if (!window.PDFLib) {
      throw new Error('pdf-lib ライブラリの読み込みに失敗しました。再読み込みしてやり直してください。');
    }

    const { PDFDocument, StandardFonts, degrees, rgb } = window.PDFLib;
    const finalDoc = await PDFDocument.create();

    const paper = PAPER_SIZES[paperSize] || PAPER_SIZES.A4;
    const PAGE_WIDTH = orientation === 'Portrait' ? Math.min(paper.wPt, paper.hPt) : Math.max(paper.wPt, paper.hPt);
    const PAGE_HEIGHT = orientation === 'Portrait' ? Math.max(paper.wPt, paper.hPt) : Math.min(paper.wPt, paper.hPt);

    const cols = gridCols;
    const rows = gridRows;
    const computedByDocId = computeAllDocuments();

    const marginPt = marginMm * 2.83465;
    const globalPadPt = globalPaddingMm * 2.83465;
    const gapPt = cellGapMm * 2.83465;

    let printableW = PAGE_WIDTH - globalPadPt * 2;
    const footerPt = printPageNumbers ? PAGE_NUMBER_MARGIN_PT : 0;
    let printableH = PAGE_HEIGHT - globalPadPt * 2 - footerPt;
    if (marginMm > 0) {
      if (orientation === 'Portrait') printableW -= marginPt;
      else printableH -= marginPt;
    }

    const cellW = (printableW - gapPt * Math.max(0, cols - 1)) / cols;
    const cellH = (printableH - gapPt * Math.max(0, rows - 1)) / rows;
    if (cellW <= 10 || cellH <= 10) {
      throw new Error('余白またはセル間隔が大きすぎるため出力領域を確保できません。値を減らしてください。');
    }

    const checkExportCancelled = () => {
      if (exportCancelled) {
        const err = new Error('CANCELLED');
        err.isCancel = true;
        throw err;
      }
    };

    const activeDocEntries = [];
    let totalOutputSheets = 0;
    let totalVisibleSlots = 0;
    for (const doc of documents) {
      const info = computedByDocId.get(doc.id);
      if (!info) continue;
      const activeSheets = info.sheets.filter((s) => s.visibleItems.length > 0);
      if (activeSheets.length === 0) continue;
      activeDocEntries.push({ doc, activeSheets });
      totalOutputSheets += activeSheets.length;
      for (const sheet of activeSheets) totalVisibleSlots += sheet.visibleItems.length;
    }
    if (totalOutputSheets === 0) return null;
    const footerFont = printPageNumbers ? await finalDoc.embedFont(StandardFonts.Helvetica) : null;

    // Pre-collect needed page indices grouped by sourceDocId across all active sheets
    // so each unique source PDF is loaded and batch-embedded ONCE (preserving shared resource dedup)
    const variationsBySourceId = new Map();
    for (const { doc, activeSheets } of activeDocEntries) {
      for (const sheet of activeSheets) {
        for (const { item } of sheet.visibleItems) {
          if (item.type !== 'page') continue;
          const srcId = item.sourceDocId || doc.id;
          if (!variationsBySourceId.has(srcId)) variationsBySourceId.set(srcId, new Set());
          variationsBySourceId.get(srcId).add(`${item.pageIndex}:${item.rotation || 0}`);
        }
      }
    }

    const sourceIds = Array.from(variationsBySourceId.keys());
    const embeddedBySource = new Map();

    for (let sIdx = 0; sIdx < sourceIds.length; sIdx++) {
      checkExportCancelled();
      const srcId = sourceIds[sIdx];
      const srcEntry = getSourceDoc(srcId);
      if (!srcEntry || !srcEntry.buffer) {
        throw new Error('参照元のPDFデータが見つかりませんでした。再度PDFを読み込んでください。');
      }
      const variations = Array.from(variationsBySourceId.get(srcId));

      setLoadingStage(
        `ソースPDFを解析・埋め込み中 (${sIdx + 1} / ${sourceIds.length} ファイル)`,
        `${srcEntry.name} · 対象 ${variations.length} ページ → 出力 ${totalOutputSheets} シート`,
        Math.round((sIdx / Math.max(1, sourceIds.length)) * 35)
      );
      await yieldForExport();
      checkExportCancelled();

      const srcDoc = await PDFDocument.load(new Uint8Array(srcEntry.buffer));
      checkExportCancelled();

      // Reuse cached page view boxes where available; fetch uncached ones in batches of 8
      const viewByPageIndex = new Map();
      const missingIndices = new Set();
      for (const variation of variations) {
        const idx = Number(variation.split(':')[0]);
        if (viewByPageIndex.has(idx) || missingIndices.has(idx)) continue;
        const cached = pageBitmapCache.get(getCacheKey(srcId, idx));
        if (cached && Array.isArray(cached.view) && cached.view.length === 4) {
          viewByPageIndex.set(idx, cached.view);
        } else {
          missingIndices.add(idx);
        }
      }
      const missingList = Array.from(missingIndices);
      for (let i = 0; i < missingList.length; i += 8) {
        const batch = missingList.slice(i, i + 8);
        const pages = await Promise.all(batch.map((idx) => srcEntry.pdfDoc.getPage(idx + 1)));
        pages.forEach((page, j) => viewByPageIndex.set(batch[j], page.view));
      }
      checkExportCancelled();

      const srcPages = [];
      const placements = [];
      for (const variation of variations) {
        const [idx, rotation] = variation.split(':').map(Number);
        const srcPage = srcDoc.getPage(idx);
        // A valid blank page can omit Contents. pdf-lib needs a stream to embed it.
        if (!srcPage.node.Contents()) srcPage.pushOperators();
        srcPages.push(srcPage);
        placements.push(Model.getPdfPagePlacement(
          viewByPageIndex.get(idx), srcPage.getRotation().angle, rotation, cellW, cellH, globalScale, false
        ));
      }

      const embeddedPages = await finalDoc.embedPages(srcPages, placements.map(({ bounds }) => bounds));
      checkExportCancelled();

      const indexMap = Object.fromEntries(variations.map((variation, idx) => [
        variation, { page: embeddedPages[idx], placement: placements[idx] }
      ]));
      embeddedBySource.set(srcId, indexMap);
    }

    let completedSheets = 0;
    let globalSheetIdx = 0;

    for (let docIdx = 0; docIdx < activeDocEntries.length; docIdx++) {
      const { doc, activeSheets } = activeDocEntries[docIdx];
      for (const sheet of activeSheets) {
        checkExportCancelled();
        const currentSheet = finalDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
        const sheetIdx = globalSheetIdx++;
        let gridOriginX = globalPadPt;
        let gridOriginY = globalPadPt + footerPt;
        if (orientation === 'Portrait') {
          if (sheetIdx % 2 === 0) gridOriginX += marginPt;
        } else if (sheetIdx % 2 !== 0) {
          gridOriginY += marginPt;
        }

        for (let i = 0; i < sheet.visibleItems.length; i++) {
          const item = sheet.visibleItems[i].item;
          if (item.type === 'page') {
            const srcId = item.sourceDocId || doc.id;
            const indexMap = embeddedBySource.get(srcId);
            const info = indexMap?.[`${item.pageIndex}:${item.rotation || 0}`];
            if (!info) continue;
            const { page, placement } = info;
            const col = layoutDirection === 'column' ? Math.floor(i / rows) : (i % cols);
            const row = layoutDirection === 'column' ? (i % rows) : Math.floor(i / cols);
            const x = gridOriginX + col * (cellW + gapPt);
            const y = gridOriginY + printableH - (row + 1) * cellH - row * gapPt;
            currentSheet.drawPage(page, {
              x: x + placement.x,
              y: y + placement.y,
              width: placement.width,
              height: placement.height,
              rotate: degrees(placement.angle)
            });
          }
        }
        if (footerFont) {
          const label = `${sheetIdx + 1} / ${totalOutputSheets}`;
          currentSheet.drawText(label, {
            x: (PAGE_WIDTH - footerFont.widthOfTextAtSize(label, PAGE_NUMBER_SIZE_PT)) / 2,
            y: PAGE_NUMBER_BASELINE_PT,
            size: PAGE_NUMBER_SIZE_PT,
            font: footerFont
          });
        }
        completedSheets++;
        const pct = 35 + Math.round((completedSheets / totalOutputSheets) * 50);
        setLoadingStage(
          `シートを構成中 (${completedSheets} / ${totalOutputSheets} シート)`,
          `配置済み ${totalVisibleSlots} ページ枠 · ${pct}%`,
          pct
        );
        if (completedSheets % 3 === 0) await yieldForExport();
      }
    }

    checkExportCancelled();
    if (dividerMode !== 'none') {
      setLoadingStage('分割線を描画中...', `${totalOutputSheets} シート`, 88);
      await yieldForExport();
      const pages = finalDoc.getPages();
      const color = rgb(0.5, 0.5, 0.5);
      const thickness = 0.5;
      const drawV = dividerMode === 'all' || dividerMode === 'vertical' || dividerMode === 'inner';
      const drawH = dividerMode === 'all' || dividerMode === 'horizontal' || dividerMode === 'inner';

      pages.forEach((page, sheetIdx) => {
        let gridOriginX = globalPadPt;
        let gridOriginY = globalPadPt + footerPt;
        if (orientation === 'Portrait') {
          if (sheetIdx % 2 === 0) gridOriginX += marginPt;
        } else if (sheetIdx % 2 !== 0) {
          gridOriginY += marginPt;
        }
        if (drawV) {
          for (let c = 0; c <= cols; c++) {
            if (dividerMode === 'inner' && (c === 0 || c === cols)) continue;
            const lx = c === 0 ? gridOriginX : c === cols ? gridOriginX + printableW : gridOriginX + c * cellW + (c - 0.5) * gapPt;
            page.drawLine({ start: { x: lx, y: gridOriginY }, end: { x: lx, y: gridOriginY + printableH }, thickness, color });
          }
        }
        if (drawH) {
          for (let r = 0; r <= rows; r++) {
            if (dividerMode === 'inner' && (r === 0 || r === rows)) continue;
            const ly = r === 0 ? gridOriginY : r === rows ? gridOriginY + printableH : gridOriginY + r * cellH + (r - 0.5) * gapPt;
            page.drawLine({ start: { x: gridOriginX, y: ly }, end: { x: gridOriginX + printableW, y: ly }, thickness, color });
          }
        }
      });
    }

    checkExportCancelled();
    setLoadingStage(
      'PDFファイルを書き出し中...',
      `${totalOutputSheets} シートを圧縮・保存しています（重いPDFは数秒かかります）`,
      92
    );
    await yieldForExport();
    checkExportCancelled();

    const pdfBytes = await finalDoc.save({ useObjectStreams: true });
    checkExportCancelled();
    try {
      return new Blob([pdfBytes], { type: 'application/pdf' });
    } catch (blobErr) {
      throw new Error('出力PDFサイズがブラウザの上限を超えました。ページ範囲を分割して書き出してください。');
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
    const now = new Date();
    const yymmdd = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const nUp = gridCols * gridRows;
    const baseName = documents.length === 1
      ? documents[0].name.replace(/\.pdf$/i, '')
      : `merged_${documents.length}files`;
    const prefix = nUp === 1 && documents.length > 1 ? '[結合]' : `[${nUp}-in-1]`;
    return `${prefix}${baseName}_${yymmdd}.pdf`;
  }

  async function generateNIn1Pdf() {
    if (documents.length === 0 || isExporting) return;
    setExportBusy(true);
    startExportLoading('PDFを書き出し中...');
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
      notify('PDFを書き出しました', 'success');
      exportHistoryUI?.recordExport('export');
    } catch (err) {
      if (err && err.isCancel) {
        notify('PDFの書き出しを中止しました', 'info');
      } else {
        console.error(err);
        notify(err.message || 'PDF生成中にエラーが発生しました。', 'error');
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
    startExportLoading('印刷用PDFを生成中...');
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
        notify('印刷用PDFの生成を中止しました', 'info');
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

  async function tryRestoreCachedPdfs() {
    const cacheApi = window.KonLabT3 && window.KonLabT3.Cache;
    if (!cacheApi || !cacheApi.isEnabled()) {
      cacheStatusText = cacheApi ? 'キャッシュ無効' : '利用不可';
      updateSummaryUI(new Map());
      return;
    }
    try {
      const requestedAt = loadToken;
      const [cached, savedState] = await Promise.all([
        cacheApi.get(LAST_FILES_CACHE_KEY),
        cacheApi.get(WORKSPACE_STATE_CACHE_KEY)
      ]);
      if (requestedAt !== loadToken) return;
      const restoreEntries = async (record, entries) => {
        const sources = entries.map((entry, index) => ({ ...entry, id: entry.id || `legacy_${index}` }));
        let chosenState = record.workspaceState;
        let chosenAt = record.savedAt || 0;
        if (savedState?.workspaceState && (savedState.savedAt || 0) > chosenAt && canRestoreWorkspaceState(savedState.workspaceState, sources)) {
          chosenState = savedState.workspaceState;
          chosenAt = savedState.savedAt || 0;
        }
        const pending = workspaceJournal.newerThan(chosenAt, sources);
        await loadPdfEntries(sources, {
          fromCache: true,
          workspaceState: pending || chosenState,
          recovering: Boolean(pending)
        });
      };
      const entries = cached?.files?.filter((entry) => entry?.buffer && entry.name);
      if (entries?.length) {
        await restoreEntries(cached, entries);
        return;
      }
      const legacy = await cacheApi.get(LEGACY_LAST_FILE_CACHE_KEY);
      if (requestedAt === loadToken && legacy?.buffer && legacy.name) {
        await restoreEntries(legacy, [legacy]);
      }
    } catch (_) {
      // ignore restore errors
    }
  }

  const viewer = window.N1Viewer.create({
    view: previewScrollArea,
    container: previewContainer,
    active: () => documents.length > 0 && previewContainer.querySelector('.sheet-wrapper, .n1-doc-divider, .n1-empty-sheet') !== null,
    cols: () => previewCols,
    setCols: (n) => { previewCols = n; saveSettings(); },
    sourceOf: getSourceDoc,
    baseOf: (doc, index) => getCachedPageBitmap(doc, index),
    keepDock: () => past.length > 0 || future.length > 0,
    menu: (x, y, target) => window.N1App.onMenu?.(x, y, target),
    onScroll: () => emit('scroll')
  });

  window.N1App = {
    bus, viewer, undo, redo, handleFiles, saveBackup, getSourceDoc,
    get documents() { return documents; },
    get selected() { return selectedItemUids; },
    get anchor() { return selectionAnchorUid; },
    get grid() { return { cols: gridCols, rows: gridRows, flow: layoutDirection, previewCols }; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    select: handleSelectionChange,
    act: executeBatchAction,
    move(uids, docId, uid, position) { if (Model.moveItems(documents, uids, docId, uid, position)) workspaceChanged(); },
    openFiles: () => fileInput.click()
  };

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
    const initialEmptyBtn = document.getElementById('empty-select-btn');
    if (initialEmptyBtn) initialEmptyBtn.addEventListener('click', () => fileInput.click());

    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length > 0) {
        handleFiles(e.target.files);
        fileInput.value = '';
      }
    });

    [btnClearAll, btnClearDrawer, btnExplorerClearAll].forEach((btn) => {
      if (btn) btn.addEventListener('click', () => { if (documents.length > 0) clearAllDocuments(); });
    });

    if (explorerSearchInput) {
      let searchDebounce = null;
      explorerSearchInput.addEventListener('input', () => {
        explorerSearchQuery = explorerSearchInput.value;
        if (btnExplorerSearchClear) btnExplorerSearchClear.classList.toggle('hidden', !explorerSearchQuery);
        if (searchDebounce) clearTimeout(searchDebounce);
        searchDebounce = setTimeout(() => {
          searchDebounce = null;
          refreshExplorer(computeAllDocuments());
        }, 140);
      });
    }
    if (btnExplorerSearchClear) {
      btnExplorerSearchClear.addEventListener('click', () => {
        explorerSearchQuery = '';
        explorerSearchInput.value = '';
        btnExplorerSearchClear.classList.add('hidden');
        refreshExplorer(computeAllDocuments());
        explorerSearchInput.focus();
      });
    }

    if (btnExplorerToggleAll) {
      btnExplorerToggleAll.addEventListener('click', () => {
        if (documents.length === 0) return;
        const nextOpen = !documents.some((d) => d.expanded);
        const computed = computeAllDocuments();
        documents.forEach((d) => {
          d.expanded = nextOpen;
          const info = computed.get(d.id);
          if (info) info.sheets.forEach((s) => { d.sheetExpanded[s.sheetIndexInDoc] = nextOpen; });
        });
        refreshExplorer(computed);
      });
    }

    nPresetGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-n-preset]');
      if (!btn) return;
      const g = getPresetGrid(btn.dataset.nPreset, orientation);
      gridCols = g.cols;
      gridRows = g.rows;
      gridColsInput.value = String(gridCols);
      gridRowsInput.value = String(gridRows);
      syncPresetPills();
      scheduleRender(0);
    });

    paperSizeSelect.addEventListener('change', (e) => {
      if (PAPER_SIZES[e.target.value]) { paperSize = e.target.value; scheduleRender(0); }
    });

    orientationSeg.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-orientation]');
      if (!btn) return;
      const nextOri = btn.dataset.orientation === 'Landscape' ? 'Landscape' : 'Portrait';
      if (nextOri !== orientation) {
        if (gridCols !== gridRows) {
          const prevCols = gridCols;
          gridCols = gridRows;
          gridRows = prevCols;
          gridColsInput.value = String(gridCols);
          gridRowsInput.value = String(gridRows);
        }
        orientation = nextOri;
        orientationSeg.querySelectorAll('[data-orientation]').forEach((b) => {
          b.classList.toggle('active', b.dataset.orientation === orientation);
        });
        syncPresetPills();
        scheduleRender(0);
      }
    });

    gridColsInput.addEventListener('change', () => {
      const parsed = parseInt(gridColsInput.value, 10);
      gridCols = Number.isFinite(parsed) ? clamp(parsed, 1, 6) : 1;
      gridColsInput.value = String(gridCols);
      syncPresetPills();
      scheduleRender(0);
    });
    gridRowsInput.addEventListener('change', () => {
      const parsed = parseInt(gridRowsInput.value, 10);
      gridRows = Number.isFinite(parsed) ? clamp(parsed, 1, 6) : 1;
      gridRowsInput.value = String(gridRows);
      syncPresetPills();
      scheduleRender(0);
    });
    layoutDirectionSelect.addEventListener('change', (e) => {
      layoutDirection = e.target.value === 'column' ? 'column' : 'row';
      scheduleRender(0);
    });
    dividerSelect.addEventListener('change', (e) => { dividerMode = e.target.value; scheduleRender(0); });
    printPageNumbersInput.addEventListener('change', () => {
      printPageNumbers = printPageNumbersInput.checked;
      scheduleRender(0);
    });

    pageRangeInput.addEventListener('input', () => updatePageRange(180));
    pageRangeInput.addEventListener('change', () => updatePageRange(0));

    globalPaddingInput.addEventListener('input', () => { globalPaddingMm = clamp(parseInt(globalPaddingInput.value, 10) || 0, 0, 50); scheduleRender(40); });
    globalPaddingInput.addEventListener('change', () => { globalPaddingMm = clamp(parseInt(globalPaddingInput.value, 10) || 0, 0, 50); globalPaddingInput.value = String(globalPaddingMm); scheduleRender(0); });
    cellGapInput.addEventListener('input', () => { cellGapMm = clamp(parseInt(cellGapInput.value, 10) || 0, 0, 30); scheduleRender(40); });
    cellGapInput.addEventListener('change', () => { cellGapMm = clamp(parseInt(cellGapInput.value, 10) || 0, 0, 30); cellGapInput.value = String(cellGapMm); scheduleRender(0); });
    marginInput.addEventListener('input', () => { marginMm = clamp(parseInt(marginInput.value, 10) || 0, 0, 50); scheduleRender(40); });
    marginInput.addEventListener('change', () => { marginMm = clamp(parseInt(marginInput.value, 10) || 0, 0, 50); marginInput.value = String(marginMm); scheduleRender(0); });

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

    loadPresets();
    exportHistoryUI = window.N1PdfShared.createExportHistoryUI({
      store: exportHistoryStore,
      getCurrentSettings: layoutSettings,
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
      if (val) { applyPreset(val); presetNameInput.value = val; btnDeletePreset.classList.remove('hidden'); }
      else { presetNameInput.value = ''; btnDeletePreset.classList.add('hidden'); }
    });
    btnSavePreset.addEventListener('click', () => {
      const name = presetNameInput.value.trim();
      if (!name) { notify('プリセット名を入力してください。', 'warn'); presetNameInput.focus(); return; }
      savePreset(name);
    });
    btnDeletePreset.addEventListener('click', () => {
      const name = presetNameInput.value.trim();
      if (name && window.confirm(`プリセット「${name}」を削除しますか？`)) deletePreset(name);
    });

    if (btnResetSettings) {
      btnResetSettings.addEventListener('click', resetSettingsToDefaults);
    }

    if (btnSelHide) {
      btnSelHide.addEventListener('click', () => executeBatchAction('hide'));
    }
    if (btnSelRestore) {
      btnSelRestore.addEventListener('click', () => executeBatchAction('restore'));
    }
    if (btnSelClear) {
      btnSelClear.addEventListener('click', () => handleSelectionChange(new Set(), null));
    }

    btnRestoreAll.addEventListener('click', () => {
      const restored = Model.restoreAllHidden(documents);
      if (restored > 0) {
        workspaceChanged();
        notify(`除外されたページ (${restored}頁) をすべて復元しました`, 'info');
      }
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

    [btnExportTop, btnExport, btnExportDrawer].forEach((btn) => { if (btn) btn.addEventListener('click', generateNIn1Pdf); });
    [btnPrint, btnPrintDrawer].forEach((btn) => { if (btn) btn.addEventListener('click', generatePrintPdf); });
    btnBackup.addEventListener('click', saveBackup);
    btnBackupOpen.addEventListener('click', () => fileInput.click());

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
      savedSourceKey = '';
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

    window.__N1_DEBUG__ = {
      getState: () => ({
        docCount: documents.length,
        sourcePoolSize: sourcePool.size,
        documents: documents.map((d) => ({
          id: d.id,
          name: d.name,
          numPages: d.numPages,
          items: d.items.map((it) => ({ ...it }))
        })),
        gridCols,
        gridRows,
        paperSize,
        orientation,
        marginMm,
        globalPaddingMm,
        cellGapMm,
        globalScale,
        dividerMode,
        printPageNumbers,
        pageRangeStr,
        sheetWidth: viewer.width,
        history: [past.length, future.length],
        selectedItemUids: Array.from(selectedItemUids),
        cacheStatusText
      }),
      getExportHistory: () => exportHistoryStore.read(),
      createFinalPdfBlob
    };

    tryRestoreCachedPdfs();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
