/**
 * TIFF Annotator v3.4.2 — Web Tools
 * - 60fps HiDPI Canvas renderer with KonLabT3.createLRUMap(12) bitmap cache & rAF dirty-flag scheduler
 * - Multi-image workflow with per-image markers, view transform, and Undo/Redo history
 * - Fully editable color classes (native color picker + preset swatches, inline label, visibility toggle, add/delete)
 * - Debounced (800ms) session persistence to KonLabT3.Cache (IndexedDB, up to 40 MB blobs) & localStorage prefs
 * - Synchronous lightweight annotation snapshot in localStorage (quick-state) so an immediate reload/leave never loses the last point
 * - High-quality JPEG (single & batch with configurable quality) and UTF-8 BOM CSV export
 */
(function () {
  'use strict';

  // =========================================================================
  // Constants & Storage Keys
  // =========================================================================
  const PREFS_KEY = 'tiff-annotator-prefs-v2';
  const SESSION_CACHE_KEY = 'tiff-annotator-session-v2';
  const QUICK_STATE_KEY = 'tiff-annotator-quick-state-v1';
  const APP_VERSION = '3.4.2';
  const TIFF_DECODE_ERROR = 'TIFF画像のデコードに失敗しました（破損または未対応の形式です）。';
  const MAX_SESSION_BLOB_BYTES = 40 * 1024 * 1024; // 40 MB total blob budget
  const SESSION_SAVE_DEBOUNCE_MS = 800;
  const MAX_CLASSES = 15;
  const MAX_HISTORY = 100;
  const MIN_ZOOM = 0.08;
  const MAX_ZOOM = 24;
  const RIGHT_DRAG_THRESHOLD = 4;

  const DEFAULT_CLASSES = [
    { id: 'cls_1', color: '#ff00ff', name: 'Magenta', visible: true },
    { id: 'cls_2', color: '#00ffff', name: 'Cyan', visible: true },
    { id: 'cls_3', color: '#00ff00', name: 'Lime', visible: true },
    { id: 'cls_4', color: '#ccff00', name: 'Neon Yellow', visible: true },
    { id: 'cls_5', color: '#ff6600', name: 'Orange', visible: true }
  ];

  const PRESET_SWATCHES = [
    '#ff00ff', '#00ffff', '#00ff00', '#ccff00', '#ff6600',
    '#ef4444', '#3b82f6', '#a855f7', '#ec4899', '#facc15',
    '#14b8a6', '#ffffff'
  ];

  const EYE_ON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/></svg>';
  const PALETTE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>';
  const TRASH_X_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

  // =========================================================================
  // DOM References
  // =========================================================================
  const dom = {
    fileInput: document.getElementById('file-input'),
    mainView: document.getElementById('main-view'),
    canvas: document.getElementById('main-canvas'),
    emptyState: document.getElementById('empty-state'),
    emptyUploadBtn: document.getElementById('empty-upload-btn'),

    activeFileBadge: document.getElementById('active-file-badge'),
    activeFileName: document.getElementById('active-file-name'),
    activeFileDim: document.getElementById('active-file-dim'),

    addFilesBtn: document.getElementById('add-files-btn'),
    undoBtn: document.getElementById('undo-btn'),
    redoBtn: document.getElementById('redo-btn'),

    quickClassDock: document.getElementById('quick-class-dock'),
    quickClassPills: document.getElementById('quick-class-pills'),
    statusPointCount: document.getElementById('status-point-count'),
    statusCoords: document.getElementById('status-coords'),

    zoomOutBtn: document.getElementById('zoom-out-btn'),
    zoomInBtn: document.getElementById('zoom-in-btn'),
    zoomFitBtn: document.getElementById('zoom-fit-btn'),
    zoomVal: document.getElementById('zoom-val'),

    // Drawer reopen edge handle
    drawerEdgeHandle: document.getElementById('drawer-edge-handle'),

    // Docked Right Drawer
    rightDrawer: document.getElementById('tiffRightDrawer'),
    tabImageCount: document.getElementById('tab-image-count'),
    imageCount: document.getElementById('image-count'),
    drawerAddFilesBtn: document.getElementById('drawer-add-files-btn'),
    clearAllFilesBtn: document.getElementById('clear-all-files-btn'),
    fileListEmpty: document.getElementById('file-list-empty'),
    fileListContainer: document.getElementById('file-list-container'),

    // Tab 2: Stats
    statsCurrentTotal: document.getElementById('stats-current-total'),
    statsCurrentContainer: document.getElementById('stats-current-container'),
    statsAllTotal: document.getElementById('stats-all-total'),
    statsAllContainer: document.getElementById('stats-all-container'),
    multiStatsTableContainer: document.getElementById('multi-stats-table-container'),
    statsTable: document.getElementById('stats-table'),

    // Tab 3: Class Manager
    classCountBadge: document.getElementById('class-count-badge'),
    resetClassesBtn: document.getElementById('reset-classes-btn'),
    classListContainer: document.getElementById('class-list-container'),
    newColorPicker: document.getElementById('new-color-picker'),
    newClassName: document.getElementById('new-class-name'),
    confirmAddColorBtn: document.getElementById('confirm-add-color-btn'),
    newClassPresets: document.getElementById('new-class-presets'),

    // Tab 4: Settings & Actions
    radiusInput: document.getElementById('radius-input'),
    thicknessInput: document.getElementById('thickness-input'),
    opacityInput: document.getElementById('opacity-input'),
    optShowLabels: document.getElementById('opt-show-labels'),
    optShowHelp: document.getElementById('opt-show-help'),
    jpegQualityInput: document.getElementById('jpeg-quality-input'),
    optSummary: document.getElementById('opt-summary'),
    actionFitBtn: document.getElementById('action-fit-btn'),
    actionClearMarkersBtn: document.getElementById('action-clear-markers-btn'),

    // Drawer Export Footer
    exportCsvBtn: document.getElementById('export-csv-btn'),
    exportJpgBtn: document.getElementById('export-jpg-btn'),
    exportAllJpgBtn: document.getElementById('export-all-jpg-btn'),
    exportAllJpgLabel: document.getElementById('export-all-jpg-label')
  };

  const ctx = dom.canvas.getContext('2d', { alpha: true });

  // =========================================================================
  // LRU Decoded Bitmap Cache (12 entries, memory-safe eviction)
  // =========================================================================
  const bitmapCache = (window.KonLabT3 && typeof window.KonLabT3.createLRUMap === 'function')
    ? window.KonLabT3.createLRUMap(12, (_key, bmp) => {
        if (bmp && typeof bmp.close === 'function') {
          try { bmp.close(); } catch (_) {}
        } else if (bmp && bmp instanceof HTMLCanvasElement) {
          bmp.width = 0;
          bmp.height = 0;
        }
      })
    : new Map();

  const decodingInFlight = new Map();

  // =========================================================================
  // Application State
  // =========================================================================
  const state = {
    files: [],
    activeFileId: null,
    nextFileSeq: 1,
    nextAnnSeq: 1,
    nextClassSeq: 6,

    classes: DEFAULT_CLASSES.map((c) => ({ ...c })),
    activeClassId: DEFAULT_CLASSES[0].id,
    expandedPresetClassId: null,
    // Definitions of classes removed in this session (id -> { ...class, index }), used to re-register them on Undo.
    deletedClasses: new Map(),

    radius: 10,
    thickness: 2,
    opacity: 100,
    textSize: 16,
    showLabels: true,
    showHelp: true,
    jpegQuality: 95,
    exportWithSummary: false
  };

  // Viewport & rAF Render Scheduler State
  const viewport = {
    width: 0,
    height: 0,
    dpr: window.devicePixelRatio || 1,
    dirty: false,
    rafId: null
  };

  // Pointer & Keyboard Interaction State
  const interaction = {
    spacePressed: false,
    shiftPressed: false,
    isPanning: false,
    panPointerId: null,
    panStartClientX: 0,
    panStartClientY: 0,
    panOriginX: 0,
    panOriginY: 0,

    // Right-button hybrid: click to delete, drag to pan
    rightDown: false,
    rightMoved: false,
    rightStartX: 0,
    rightStartY: 0,

    // Marker dragging
    isDraggingMarker: false,
    dragPointerId: null,
    draggedMarker: null,
    dragSnapshot: null,
    dragDirty: false,
    dragStartImgX: 0,
    dragStartImgY: 0,

    // Hover feedback
    hoveredMarkerId: null,
    cursorImagePos: null
  };

  let sessionSaveTimer = null;
  let quickSaveQueued = false;
  let sessionCleared = false;
  let skippedLargeNotified = false;
  let isExportingBatch = false;
  const bitmapErrorNotified = new Set();

  // =========================================================================
  // Helpers
  // =========================================================================
  function notify(msg, type = 'info', duration = 2600) {
    if (window.KonLabT3 && typeof window.KonLabT3.showToast === 'function') {
      window.KonLabT3.showToast(msg, type, duration);
    }
  }

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function dist(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function escapeCsvCell(val) {
    const str = String(val == null ? '' : val);
    const safe = /^[=+\-@\t\r]/.test(str) ? "'" + str : str;
    return `"${safe.replace(/"/g, '""')}"`;
  }

  function getActiveFile() {
    if (!state.activeFileId) return null;
    return state.files.find((f) => f.id === state.activeFileId) || null;
  }

  function getClassById(classId) {
    return state.classes.find((c) => c.id === classId) || null;
  }

  function getActiveClass() {
    return getClassById(state.activeClassId) || state.classes[0] || null;
  }

  function resolveMarkerColor(ann) {
    const cls = getClassById(ann.classId);
    return cls ? cls.color : (ann.color || '#ff00ff');
  }

  function isMarkerVisible(ann) {
    const cls = getClassById(ann.classId);
    return cls ? cls.visible !== false : true;
  }

  function cloneAnnotations(list) {
    return list.map((a) => ({
      id: a.id,
      x: a.x,
      y: a.y,
      classId: a.classId,
      color: resolveMarkerColor(a)
    }));
  }

  // =========================================================================
  // Preferences Persistence (localStorage: tiff-annotator-prefs-v2)
  // =========================================================================
  function applyHelpVisibility() {
    document.body.classList.toggle('ta-hide-help', !state.showHelp);
    if (!state.showHelp && window.KonLabT3 && typeof window.KonLabT3.hideHelpTooltip === 'function') {
      window.KonLabT3.hideHelpTooltip();
    }
  }

  function syncSettingsControls() {
    dom.radiusInput.value = String(state.radius);
    dom.thicknessInput.value = String(state.thickness);
    dom.opacityInput.value = String(state.opacity);
    dom.optShowLabels.checked = state.showLabels;
    if (dom.optShowHelp) dom.optShowHelp.checked = state.showHelp;
    dom.jpegQualityInput.value = String(state.jpegQuality);
    dom.optSummary.checked = state.exportWithSummary;
    applyHelpVisibility();
  }

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const prefs = JSON.parse(raw);
        if (Array.isArray(prefs.classes) && prefs.classes.length > 0) {
          state.classes = prefs.classes.slice(0, MAX_CLASSES).map((c, i) => ({
            id: String(c.id || `cls_${i + 1}`),
            color: /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color.toLowerCase() : '#ff00ff',
            name: String(c.name || `クラス ${i + 1}`),
            visible: c.visible !== false
          }));
          const maxNum = state.classes.reduce((m, c) => {
            const match = /^cls_(\d+)$/.exec(c.id);
            return match ? Math.max(m, parseInt(match[1], 10)) : m;
          }, 5);
          state.nextClassSeq = maxNum + 1;
        }
        if (prefs.activeClassId && getClassById(prefs.activeClassId)) {
          state.activeClassId = prefs.activeClassId;
        } else {
          state.activeClassId = state.classes[0].id;
        }
        if (Number.isFinite(prefs.radius)) state.radius = clamp(Math.round(prefs.radius), 2, 100);
        if (Number.isFinite(prefs.thickness)) state.thickness = clamp(Math.round(prefs.thickness), 1, 20);
        if (Number.isFinite(prefs.opacity)) state.opacity = clamp(Math.round(prefs.opacity), 10, 100);
        if (Number.isFinite(prefs.textSize)) state.textSize = clamp(Math.round(prefs.textSize), 10, 60);
        if (typeof prefs.showLabels === 'boolean') state.showLabels = prefs.showLabels;
        if (typeof prefs.showHelp === 'boolean') state.showHelp = prefs.showHelp;
        if (Number.isFinite(prefs.jpegQuality)) state.jpegQuality = clamp(Math.round(prefs.jpegQuality), 50, 100);
        if (typeof prefs.exportWithSummary === 'boolean') state.exportWithSummary = prefs.exportWithSummary;
      }
    } catch (_) {
      // ignore corrupted storage
    }
    syncSettingsControls();
  }

  function savePrefs() {
    try {
      localStorage.setItem(
        PREFS_KEY,
        JSON.stringify({
          classes: state.classes,
          activeClassId: state.activeClassId,
          radius: state.radius,
          thickness: state.thickness,
          opacity: state.opacity,
          textSize: state.textSize,
          showLabels: state.showLabels,
          showHelp: state.showHelp,
          jpegQuality: state.jpegQuality,
          exportWithSummary: state.exportWithSummary
        })
      );
    } catch (_) {
      // ignore storage quota errors
    }
  }

  // =========================================================================
  // Session Cache Persistence (KonLabT3.Cache — IndexedDB, 800ms debounce)
  // =========================================================================
  function isSessionCacheEnabled() {
    return !!(window.KonLabT3 && window.KonLabT3.Cache && window.KonLabT3.Cache.isEnabled());
  }

  // ---- Quick state (localStorage, synchronous) -----------------------------
  // Lightweight annotations + class definitions only; blobs stay in IndexedDB.
  function removeQuickState() {
    try { localStorage.removeItem(QUICK_STATE_KEY); } catch (_) {}
  }

  function saveQuickStateNow() {
    quickSaveQueued = false;
    if (sessionCleared || !isSessionCacheEnabled()) {
      removeQuickState();
      return;
    }
    if (state.files.length === 0) {
      removeQuickState();
      return;
    }
    try {
      const active = getActiveFile();
      localStorage.setItem(
        QUICK_STATE_KEY,
        JSON.stringify({
          version: APP_VERSION,
          savedAt: Date.now(),
          activeFileName: active ? active.originalName : null,
          activeClassId: state.activeClassId,
          classes: state.classes.map((c) => ({ id: c.id, color: c.color, name: c.name, visible: c.visible !== false })),
          files: state.files.map((f) => ({
            name: f.originalName,
            size: f.blob ? f.blob.size : 0,
            annotations: f.annotations.map((a) => ({ id: a.id, x: a.x, y: a.y, classId: a.classId, color: resolveMarkerColor(a) }))
          }))
        })
      );
    } catch (_) {
      // quota / privacy mode: IndexedDB path still works
    }
  }

  // Coalesce multiple state changes in one event handler into a single sync write that runs
  // right after the handler finishes (so it always captures the post-mutation state).
  function queueQuickStateSave() {
    if (quickSaveQueued) return;
    quickSaveQueued = true;
    Promise.resolve().then(() => {
      if (quickSaveQueued) saveQuickStateNow();
    });
  }

  function readQuickState() {
    if (!isSessionCacheEnabled()) return null;
    try {
      const raw = localStorage.getItem(QUICK_STATE_KEY);
      if (!raw) return null;
      const q = JSON.parse(raw);
      if (!q || !Array.isArray(q.files) || !Number.isFinite(q.savedAt)) return null;
      return q;
    } catch (_) {
      return null;
    }
  }

  function scheduleSessionSave() {
    sessionCleared = false;
    queueQuickStateSave();
    if (!isSessionCacheEnabled()) return;
    if (sessionSaveTimer !== null) clearTimeout(sessionSaveTimer);
    sessionSaveTimer = setTimeout(() => {
      sessionSaveTimer = null;
      saveSessionToCache();
    }, SESSION_SAVE_DEBOUNCE_MS);
  }

  // Image add / remove / clear: persist blobs to IndexedDB right away (no debounce).
  function saveSessionImmediately() {
    sessionCleared = false;
    saveQuickStateNow();
    if (sessionSaveTimer !== null) {
      clearTimeout(sessionSaveTimer);
      sessionSaveTimer = null;
    }
    if (!isSessionCacheEnabled()) return;
    saveSessionToCache().catch((err) => console.warn('Session save skipped:', err && err.message));
  }

  async function saveSessionToCache() {
    if (!window.KonLabT3 || !window.KonLabT3.Cache || !window.KonLabT3.Cache.isEnabled()) return;

    if (state.files.length === 0) {
      await window.KonLabT3.Cache.del(SESSION_CACHE_KEY);
      return;
    }

    let blobBytesUsed = 0;
    let skippedCount = 0;
    const serializedFiles = [];

    for (const f of state.files) {
      const blobSize = f.blob ? f.blob.size : 0;
      if (!f.blob || blobBytesUsed + blobSize > MAX_SESSION_BLOB_BYTES) {
        skippedCount++;
        continue;
      }
      blobBytesUsed += blobSize;
      serializedFiles.push({
        id: f.id,
        name: f.name,
        originalName: f.originalName,
        width: f.width,
        height: f.height,
        thumbUrl: f.thumbUrl,
        annotations: cloneAnnotations(f.annotations),
        blob: f.blob
      });
    }

    if (skippedCount > 0 && !skippedLargeNotified) {
      skippedLargeNotified = true;
      notify(
        `キャッシュ容量（${Math.round(MAX_SESSION_BLOB_BYTES / 1024 / 1024)} MB）を超える画像 ${skippedCount} 件は、次回起動時の自動復元の対象外です（打点は画面上で保持されます）`,
        'warn',
        5200
      );
    }

    if (serializedFiles.length === 0) return;

    const payload = {
      version: APP_VERSION,
      savedAt: Date.now(),
      activeFileId: serializedFiles.some((f) => f.id === state.activeFileId)
        ? state.activeFileId
        : serializedFiles[0].id,
      classes: state.classes.map((c) => ({ ...c })),
      activeClassId: state.activeClassId,
      settings: {
        radius: state.radius,
        thickness: state.thickness,
        opacity: state.opacity,
        textSize: state.textSize,
        showLabels: state.showLabels,
        jpegQuality: state.jpegQuality,
        exportWithSummary: state.exportWithSummary
      },
      files: serializedFiles
    };

    const metaEstimate = 16 * 1024;
    await window.KonLabT3.Cache.set(SESSION_CACHE_KEY, payload, {
      sizeBytes: blobBytesUsed + metaEstimate
    });
  }

  async function restoreSessionFromCache() {
    if (!window.KonLabT3 || !window.KonLabT3.Cache || !window.KonLabT3.Cache.isEnabled()) return false;
    try {
      const cached = await window.KonLabT3.Cache.get(SESSION_CACHE_KEY);
      if (!cached || !Array.isArray(cached.files) || cached.files.length === 0) return false;

      if (Array.isArray(cached.classes) && cached.classes.length > 0) {
        state.classes = cached.classes.slice(0, MAX_CLASSES).map((c, i) => ({
          id: String(c.id || `cls_${i + 1}`),
          color: /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color.toLowerCase() : '#ff00ff',
          name: String(c.name || `クラス ${i + 1}`),
          visible: c.visible !== false
        }));
        const maxCls = state.classes.reduce((m, c) => {
          const match = /^cls_(\d+)$/.exec(c.id);
          return match ? Math.max(m, parseInt(match[1], 10)) : m;
        }, 5);
        state.nextClassSeq = maxCls + 1;
      }

      if (cached.activeClassId && getClassById(cached.activeClassId)) {
        state.activeClassId = cached.activeClassId;
      } else {
        state.activeClassId = state.classes[0].id;
      }

      if (cached.settings) {
        const s = cached.settings;
        if (Number.isFinite(s.radius)) state.radius = clamp(Math.round(s.radius), 2, 100);
        if (Number.isFinite(s.thickness)) state.thickness = clamp(Math.round(s.thickness), 1, 20);
        if (Number.isFinite(s.opacity)) state.opacity = clamp(Math.round(s.opacity), 10, 100);
        if (Number.isFinite(s.textSize)) state.textSize = clamp(Math.round(s.textSize), 10, 60);
        if (typeof s.showLabels === 'boolean') state.showLabels = s.showLabels;
        if (Number.isFinite(s.jpegQuality)) state.jpegQuality = clamp(Math.round(s.jpegQuality), 50, 100);
        if (typeof s.exportWithSummary === 'boolean') state.exportWithSummary = s.exportWithSummary;
        syncSettingsControls();
      }

      let maxFileSeq = 0;
      let maxAnnSeq = 0;
      const restoredFiles = [];

      for (const item of cached.files) {
        if (!item || !item.blob) continue;
        const fMatch = /^file_(\d+)$/.exec(item.id || '');
        if (fMatch) maxFileSeq = Math.max(maxFileSeq, parseInt(fMatch[1], 10));

        const anns = Array.isArray(item.annotations)
          ? item.annotations.map((a) => {
              const idNum = Number(a.id) || ++maxAnnSeq;
              if (idNum > maxAnnSeq) maxAnnSeq = idNum;
              const classId = (a.classId && getClassById(a.classId))
                ? a.classId
                : state.classes[0].id;
              return {
                id: idNum,
                x: Number(a.x) || 0,
                y: Number(a.y) || 0,
                classId,
                color: getClassById(classId)?.color || a.color || '#ff00ff'
              };
            })
          : [];

        restoredFiles.push({
          id: item.id || `file_${++maxFileSeq}`,
          name: item.name || 'image',
          originalName: item.originalName || 'image.png',
          width: Number(item.width) || 1,
          height: Number(item.height) || 1,
          blob: item.blob,
          thumbUrl: item.thumbUrl || '',
          annotations: anns,
          view: { scale: 1, panX: 0, panY: 0, initialized: false },
          history: { undo: [], redo: [] },
          selectedId: null
        });
      }

      if (restoredFiles.length === 0) return false;

      state.nextFileSeq = maxFileSeq + 1;
      state.nextAnnSeq = maxAnnSeq + 1;
      state.files = restoredFiles;
      state.activeFileId = restoredFiles.some((f) => f.id === cached.activeFileId)
        ? cached.activeFileId
        : restoredFiles[0].id;

      // A newer localStorage quick-state (e.g. reload within the 800ms debounce) wins for annotations/classes.
      mergeQuickStateIntoSession(Number(cached.savedAt) || 0);

      const active = getActiveFile();
      if (active) {
        await ensureFileBitmap(active);
        fitView(active);
      }

      updateAllUI();
      scheduleRender();
      notify('前回の作業セッションをキャッシュから復元しました', 'info', 3000);
      return true;
    } catch (err) {
      console.warn('Session restore skipped:', err);
      return false;
    }
  }

  function mergeQuickStateIntoSession(idbSavedAt) {
    const quick = readQuickState();
    if (!quick || quick.savedAt <= idbSavedAt) return false;

    const takenQuick = new Set();
    const matched = new Map();
    state.files.forEach((f) => {
      const size = f.blob ? f.blob.size : 0;
      const idx = quick.files.findIndex((q, i) =>
        !takenQuick.has(i) && q && q.name === f.originalName && (Number(q.size) || 0) === size);
      if (idx !== -1) {
        takenQuick.add(idx);
        matched.set(f.id, quick.files[idx]);
      }
    });
    if (matched.size === 0) return false;

    if (Array.isArray(quick.classes) && quick.classes.length > 0) {
      state.classes = quick.classes.slice(0, MAX_CLASSES).map((c, i) => ({
        id: String((c && c.id) || `cls_${i + 1}`),
        color: /^#[0-9a-f]{6}$/i.test((c && c.color) || '') ? c.color.toLowerCase() : '#ff00ff',
        name: String((c && c.name) || `クラス ${i + 1}`),
        visible: !c || c.visible !== false
      }));
      const maxCls = state.classes.reduce((m, c) => {
        const match = /^cls_(\d+)$/.exec(c.id);
        return match ? Math.max(m, parseInt(match[1], 10)) : m;
      }, 5);
      state.nextClassSeq = Math.max(state.nextClassSeq, maxCls + 1);
    }
    state.activeClassId = (quick.activeClassId && getClassById(quick.activeClassId))
      ? quick.activeClassId
      : state.classes[0].id;

    let maxAnnSeq = state.nextAnnSeq - 1;
    state.files = state.files.filter((f) => matched.has(f.id));
    state.files.forEach((f) => {
      const q = matched.get(f.id);
      const list = Array.isArray(q.annotations) ? q.annotations : [];
      f.annotations = list.map((a) => {
        const idNum = Number(a.id) || ++maxAnnSeq;
        if (idNum > maxAnnSeq) maxAnnSeq = idNum;
        const classId = (a.classId && getClassById(a.classId)) ? a.classId : state.classes[0].id;
        return {
          id: idNum,
          x: Number(a.x) || 0,
          y: Number(a.y) || 0,
          classId,
          color: getClassById(classId)?.color || a.color || '#ff00ff'
        };
      });
      f.selectedId = null;
    });
    state.nextAnnSeq = maxAnnSeq + 1;

    const activeByName = state.files.find((f) => f.originalName === quick.activeFileName);
    if (activeByName) state.activeFileId = activeByName.id;
    else if (!state.files.some((f) => f.id === state.activeFileId)) state.activeFileId = state.files[0].id;

    savePrefs();
    return true;
  }

  // =========================================================================
  // Undo / Redo Stack (Per Image)
  // =========================================================================
  function pushHistory(file, snapshotBefore) {
    if (!file) return;
    const snap = snapshotBefore ? cloneAnnotations(snapshotBefore) : cloneAnnotations(file.annotations);
    file.history.undo.push(snap);
    if (file.history.undo.length > MAX_HISTORY) {
      file.history.undo.shift();
    }
    file.history.redo.length = 0;
    updateHistoryButtons();
    scheduleSessionSave();
  }

  function rememberDeletedClass(cls, index) {
    if (!cls) return;
    state.deletedClasses.set(cls.id, {
      id: cls.id,
      color: cls.color,
      name: cls.name,
      visible: cls.visible !== false,
      index: Math.max(0, index | 0)
    });
  }

  // After Undo/Redo, markers may reference a class that was deleted/reset meanwhile.
  // Re-register the original class definition so counts, stats, CSV and JPEG stay consistent.
  // Returns true when the class list changed (or markers had to be re-assigned).
  function reconcileMissingClasses(file) {
    if (!file) return false;
    const missing = new Map();
    file.annotations.forEach((a) => {
      if (!getClassById(a.classId) && !missing.has(a.classId)) missing.set(a.classId, a.color);
    });
    if (missing.size === 0) return false;

    let changed = false;
    let remapped = 0;
    missing.forEach((fallbackColor, classId) => {
      if (state.classes.length < MAX_CLASSES) {
        const def = state.deletedClasses.get(classId) || {
          id: classId,
          color: /^#[0-9a-f]{6}$/i.test(fallbackColor || '') ? fallbackColor.toLowerCase() : '#ff00ff',
          name: `復元クラス ${state.classes.length + 1}`,
          visible: true,
          index: state.classes.length
        };
        const at = Math.min(def.index, state.classes.length);
        state.classes.splice(at, 0, { id: def.id, color: def.color, name: def.name, visible: def.visible !== false });
        const m = /^cls_(\d+)$/.exec(def.id);
        if (m) state.nextClassSeq = Math.max(state.nextClassSeq, parseInt(m[1], 10) + 1);
        changed = true;
      } else {
        // Class list is full: fold orphan markers into the first class instead of dropping them.
        const fb = state.classes[0];
        file.annotations.forEach((a) => {
          if (a.classId === classId) {
            a.classId = fb.id;
            a.color = fb.color;
          }
        });
        remapped++;
        changed = true;
      }
    });
    if (changed) savePrefs();
    if (remapped > 0) {
      notify('クラス数が上限のため、復元したマーカーの一部を先頭クラスに割り当てました', 'warn', 3600);
    } else {
      notify('削除されていたクラスを復元しました', 'info', 2200);
    }
    return changed;
  }

  function afterHistoryApply(file) {
    if (file.selectedId != null && !file.annotations.some((a) => a.id === file.selectedId)) {
      file.selectedId = null;
    }
    const classesChanged = reconcileMissingClasses(file);
    updateHistoryButtons();
    if (classesChanged) updateAllUI();
    else updateDynamicCountsUI();
    scheduleRender();
    scheduleSessionSave();
  }

  function undo() {
    const file = getActiveFile();
    if (!file || file.history.undo.length === 0) return;
    file.history.redo.push(cloneAnnotations(file.annotations));
    file.annotations = file.history.undo.pop();
    afterHistoryApply(file);
  }

  function redo() {
    const file = getActiveFile();
    if (!file || file.history.redo.length === 0) return;
    file.history.undo.push(cloneAnnotations(file.annotations));
    file.annotations = file.history.redo.pop();
    afterHistoryApply(file);
  }

  function updateHistoryButtons() {
    const file = getActiveFile();
    dom.undoBtn.disabled = !file || file.history.undo.length === 0;
    dom.redoBtn.disabled = !file || file.history.redo.length === 0;
  }

  // =========================================================================
  // Image Decoding & LRU Bitmap Cache
  // =========================================================================
  function createThumbnailDataUrl(source, srcW, srcH) {
    const maxDim = 72;
    const ratio = Math.min(maxDim / srcW, maxDim / srcH, 1);
    const w = Math.max(1, Math.round(srcW * ratio));
    const h = Math.max(1, Math.round(srcH * ratio));
    const tCanvas = document.createElement('canvas');
    tCanvas.width = w;
    tCanvas.height = h;
    const tCtx = tCanvas.getContext('2d');
    tCtx.drawImage(source, 0, 0, w, h);
    const dataUrl = tCanvas.toDataURL('image/jpeg', 0.72);
    tCanvas.width = 0;
    tCanvas.height = 0;
    return dataUrl;
  }

  function selectPrimaryTiffIfd(ifds) {
    if (!ifds || ifds.length === 0) return null;
    if (ifds.length === 1) return ifds[0];
    let best = null;
    let bestArea = -1;
    let bestAny = null;
    let bestAnyArea = -1;
    for (const ifd of ifds) {
      const subfileType = ifd.t254 ? ifd.t254[0] : 0;
      const isReduced = (subfileType & 1) !== 0;
      const w = ifd.t256 ? ifd.t256[0] : 0;
      const h = ifd.t257 ? ifd.t257[0] : 0;
      const area = (Number(w) || 0) * (Number(h) || 0);
      if (area > bestAnyArea) {
        bestAny = ifd;
        bestAnyArea = area;
      }
      if (!isReduced && area > bestArea) {
        best = ifd;
        bestArea = area;
      }
    }
    // Prefer full-resolution frames; if every IFD is flagged "reduced", still take the largest one.
    return best || bestAny || ifds[0];
  }

  function decodeHighBitDepthGrayscaleToRGBA8(tiff) {
    const bpsArr = tiff.t258;
    const bps = Array.isArray(bpsArr) ? bpsArr[0] : (bpsArr || 8);
    const spp = tiff.t277 ? tiff.t277[0] : 1;
    const photometric = tiff.t262 ? tiff.t262[0] : 1;
    const sampleFormat = tiff.t339 ? tiff.t339[0] : 1; // 1=uint, 2=int, 3=float

    // Handle single-channel grayscale (WhiteIsZero=0, BlackIsZero=1) with 16-bit or 32-bit samples
    if (spp !== 1 || (photometric !== 0 && photometric !== 1)) return null;
    if (bps !== 16 && bps !== 32) return null;

    const width = tiff.width;
    const height = tiff.height;
    const pixelCount = width * height;
    const bytesPerSample = bps / 8;
    const data = tiff.data;
    if (!data || data.byteLength < pixelCount * bytesPerSample) return null;

    const isLE = tiff.isLE !== false;
    const invert = photometric === 0;
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const rgba = new Uint8ClampedArray(pixelCount * 4);

    if (bps === 16 && (sampleFormat === 1 || sampleFormat === 2)) {
      const isSigned = sampleFormat === 2;
      const hist = new Uint32Array(65536);

      if (isSigned) {
        for (let i = 0; i < pixelCount; i++) {
          hist[(dv.getInt16(i * 2, isLE) + 32768) & 0xffff]++;
        }
      } else {
        for (let i = 0; i < pixelCount; i++) {
          hist[dv.getUint16(i * 2, isLE)]++;
        }
      }

      // Robust 0.5% - 99.5% percentile auto-contrast (fallback to min/max)
      const lowTarget = Math.floor(pixelCount * 0.005);
      const highTarget = Math.ceil(pixelCount * 0.995);
      let acc = 0;
      let low = 0;
      let high = 65535;
      let minIdx = -1;
      let maxIdx = 0;
      let foundLow = false;
      let foundHigh = false;

      for (let v = 0; v < 65536; v++) {
        const c = hist[v];
        if (c === 0) continue;
        if (minIdx === -1) minIdx = v;
        maxIdx = v;
        acc += c;
        if (!foundLow && acc > lowTarget) {
          low = v;
          foundLow = true;
        }
        if (!foundHigh && acc >= highTarget) {
          high = v;
          foundHigh = true;
        }
      }

      if (high <= low) {
        low = minIdx >= 0 ? minIdx : 0;
        high = maxIdx;
      }

      const lut = new Uint8Array(65536);
      const range = high - low;
      if (range <= 0) {
        lut.fill(invert ? 255 : 0);
      } else {
        const scale = 255 / range;
        for (let v = 0; v < 65536; v++) {
          let mapped;
          if (v <= low) mapped = 0;
          else if (v >= high) mapped = 255;
          else mapped = Math.round((v - low) * scale);
          lut[v] = invert ? (255 - mapped) : mapped;
        }
      }

      if (isSigned) {
        for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
          const g = lut[(dv.getInt16(i * 2, isLE) + 32768) & 0xffff];
          rgba[p] = g;
          rgba[p + 1] = g;
          rgba[p + 2] = g;
          rgba[p + 3] = 255;
        }
      } else {
        for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
          const g = lut[dv.getUint16(i * 2, isLE)];
          rgba[p] = g;
          rgba[p + 1] = g;
          rgba[p + 2] = g;
          rgba[p + 3] = 255;
        }
      }

      return rgba;
    }

    if (bps === 32 && (sampleFormat === 1 || sampleFormat === 2 || sampleFormat === 3)) {
      const readSample = sampleFormat === 3
        ? (byteOffset) => dv.getFloat32(byteOffset, isLE)
        : sampleFormat === 2
          ? (byteOffset) => dv.getInt32(byteOffset, isLE)
          : (byteOffset) => dv.getUint32(byteOffset, isLE);

      const fillFlat = () => {
        const flat = invert ? 255 : 0;
        for (let p = 0; p < rgba.length; p += 4) {
          rgba[p] = flat;
          rgba[p + 1] = flat;
          rgba[p + 2] = flat;
          rgba[p + 3] = 255;
        }
        return rgba;
      };

      // Pass 1: strided sample of FINITE values only (NaN / ±Infinity ignored) -> exact quantiles by sorting.
      // Quantile clipping keeps a few extreme outliers (e.g. 1e20) from crushing the whole image to black.
      const MAX_SAMPLES = 262144;
      const stride = Math.max(1, Math.floor(pixelCount / MAX_SAMPLES));
      const sampleBuf = new Float64Array(Math.ceil(pixelCount / stride));
      let n = 0;
      for (let i = 0; i < pixelCount; i += stride) {
        const v = readSample(i * 4);
        if (Number.isFinite(v)) sampleBuf[n++] = v;
      }
      if (n === 0) return fillFlat();

      const sorted = sampleBuf.subarray(0, n).sort();
      const quantile = (pr) => sorted[Math.min(n - 1, Math.max(0, Math.floor(pr * (n - 1))))];
      let low = 0;
      let high = 0;
      const ranges = [[0.005, 0.995], [0.0005, 0.9995], [0, 0.9999], [0, 1]];
      for (const [pl, ph] of ranges) {
        low = quantile(pl);
        high = quantile(ph);
        if (high > low) break;
      }
      if (!(high > low)) return fillFlat();

      // Pass 2: map every pixel with the robust range (non-finite -> black).
      const scale = 255 / (high - low);
      for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
        const v = readSample(i * 4);
        let mapped = Number.isFinite(v) ? Math.round(clamp((v - low) * scale, 0, 255)) : 0;
        if (invert) mapped = 255 - mapped;
        rgba[p] = mapped;
        rgba[p + 1] = mapped;
        rgba[p + 2] = mapped;
        rgba[p + 3] = 255;
      }

      return rgba;
    }

    return null;
  }

  // 16-bit interleaved RGB (spp 3): one shared 0.5%-99.5% percentile stretch over all channels
  // (keeps colour balance, and keeps low-dynamic-range data from rendering almost black).
  function decodeHighBitDepthRgbToRGBA8(tiff) {
    const bpsArr = tiff.t258;
    const bps = Array.isArray(bpsArr) ? bpsArr[0] : (bpsArr || 8);
    const spp = tiff.t277 ? tiff.t277[0] : 1;
    const photometric = tiff.t262 ? tiff.t262[0] : 1;
    const sampleFormat = tiff.t339 ? tiff.t339[0] : 1;
    const planar = tiff.t284 ? tiff.t284[0] : 1;
    if (spp !== 3 || bps !== 16 || photometric !== 2 || planar !== 1) return null;
    if (sampleFormat !== 1) return null;

    const pixelCount = tiff.width * tiff.height;
    const data = tiff.data;
    if (!data || data.byteLength < pixelCount * 6) return null;

    const isLE = tiff.isLE !== false;
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const sampleCount = pixelCount * 3;
    const hist = new Uint32Array(65536);
    for (let i = 0; i < sampleCount; i++) hist[dv.getUint16(i * 2, isLE)]++;

    const lowTarget = Math.floor(sampleCount * 0.005);
    const highTarget = Math.ceil(sampleCount * 0.995);
    let acc = 0;
    let low = 0;
    let high = 65535;
    let minIdx = -1;
    let maxIdx = 0;
    let foundLow = false;
    let foundHigh = false;
    for (let v = 0; v < 65536; v++) {
      const c = hist[v];
      if (c === 0) continue;
      if (minIdx === -1) minIdx = v;
      maxIdx = v;
      acc += c;
      if (!foundLow && acc > lowTarget) { low = v; foundLow = true; }
      if (!foundHigh && acc >= highTarget) { high = v; foundHigh = true; }
    }
    if (high <= low) {
      low = minIdx >= 0 ? minIdx : 0;
      high = maxIdx;
    }

    const lut = new Uint8Array(65536);
    const range = high - low;
    if (range <= 0) {
      lut.fill(0);
    } else {
      const scale = 255 / range;
      for (let v = 0; v < 65536; v++) {
        lut[v] = v <= low ? 0 : (v >= high ? 255 : Math.round((v - low) * scale));
      }
    }

    const rgba = new Uint8ClampedArray(pixelCount * 4);
    for (let i = 0, p = 0, o = 0; i < pixelCount; i++, p += 4, o += 6) {
      rgba[p] = lut[dv.getUint16(o, isLE)];
      rgba[p + 1] = lut[dv.getUint16(o + 2, isLE)];
      rgba[p + 2] = lut[dv.getUint16(o + 4, isLE)];
      rgba[p + 3] = 255;
    }
    return rgba;
  }

  function isPositiveInt(n) {
    return typeof n === 'number' && Number.isFinite(n) && Number.isInteger(n) && n > 0;
  }

  function decodeTiffToCanvas(buffer) {
    if (typeof UTIF === 'undefined') {
      throw new Error('UTIF ライブラリが読み込まれていません。');
    }

    let tiff = null;
    let rgba = null;
    try {
      const ifds = UTIF.decode(buffer);
      if (!ifds || ifds.length === 0) throw new Error(TIFF_DECODE_ERROR);
      tiff = selectPrimaryTiffIfd(ifds);
      if (!tiff) throw new Error(TIFF_DECODE_ERROR);
      UTIF.decodeImage(buffer, tiff);
      if (!isPositiveInt(tiff.width) || !isPositiveInt(tiff.height) || tiff.width > 32767 || tiff.height > 32767) {
        throw new Error(TIFF_DECODE_ERROR);
      }
      rgba = decodeHighBitDepthGrayscaleToRGBA8(tiff)
        || decodeHighBitDepthRgbToRGBA8(tiff)
        || UTIF.toRGBA8(tiff);
    } catch (_) {
      // Raw decoder TypeErrors etc. are mapped to one readable message (no noisy stack in the console).
      throw new Error(TIFF_DECODE_ERROR);
    }

    const width = tiff.width;
    const height = tiff.height;
    if (!rgba || typeof rgba.length !== 'number' || rgba.length < width * height * 4) {
      throw new Error(TIFF_DECODE_ERROR);
    }

    try {
      const offscreen = document.createElement('canvas');
      offscreen.width = width;
      offscreen.height = height;
      const offCtx = offscreen.getContext('2d');
      const imgData = offCtx.createImageData(width, height);
      imgData.data.set(rgba.length === width * height * 4 ? rgba : rgba.subarray(0, width * height * 4));
      offCtx.putImageData(imgData, 0, 0);
      return { bitmap: offscreen, width, height };
    } catch (_) {
      throw new Error(TIFF_DECODE_ERROR);
    }
  }

  async function decodeStandardImage(blob, fileName = '') {
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(blob);
        return { bitmap, width: bitmap.width, height: bitmap.height };
      } catch (_) {
        // fallback below
      }
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const offscreen = document.createElement('canvas');
        offscreen.width = img.naturalWidth || img.width;
        offscreen.height = img.naturalHeight || img.height;
        offscreen.getContext('2d').drawImage(img, 0, 0);
        URL.revokeObjectURL(url);
        resolve({ bitmap: offscreen, width: offscreen.width, height: offscreen.height });
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error(`画像を読み込めませんでした: ${fileName}`));
      };
      img.src = url;
    });
  }

  async function decodeBlob(blob, fileName = '') {
    const isTiff = /\.tiff?$/i.test(fileName) || blob.type === 'image/tiff';
    if (isTiff) {
      const buffer = await blob.arrayBuffer();
      return decodeTiffToCanvas(buffer);
    }
    return decodeStandardImage(blob, fileName);
  }

  function reportBitmapError(file, err) {
    if (!file || bitmapErrorNotified.has(file.id)) return;
    bitmapErrorNotified.add(file.id);
    console.warn('[TIFF Annotator] 画像のデコードに失敗しました:', file.originalName, err && err.message);
    notify(`「${file.originalName}」を表示できません: ${(err && err.message) || '画像のデコードに失敗しました'}`, 'error', 4200);
  }

  async function ensureFileBitmap(file) {
    if (!file) return null;
    const cached = bitmapCache.get(file.id);
    if (cached) return cached;

    if (decodingInFlight.has(file.id)) {
      return decodingInFlight.get(file.id);
    }

    const promise = (async () => {
      try {
        const decoded = await decodeBlob(file.blob, file.originalName);
        file.width = decoded.width;
        file.height = decoded.height;
        if (!file.thumbUrl || /\.tiff?$/i.test(file.originalName || '')) {
          file.thumbUrl = createThumbnailDataUrl(decoded.bitmap, decoded.width, decoded.height);
        }
        bitmapCache.set(file.id, decoded.bitmap);
        return decoded.bitmap;
      } finally {
        decodingInFlight.delete(file.id);
      }
    })();

    decodingInFlight.set(file.id, promise);
    return promise;
  }

  async function loadSingleFile(file) {
    const isTiff = /\.tiff?$/i.test(file.name) || file.type === 'image/tiff';
    const isSupported = isTiff || /^image\/(jpeg|png|webp|bmp|gif)$/i.test(file.type) || /\.(jpe?g|png|webp|bmp)$/i.test(file.name);
    if (!isSupported) {
      throw new Error(`未対応のファイル形式です: ${file.name}`);
    }

    const decoded = await decodeBlob(file, file.name);
    const id = `file_${state.nextFileSeq++}`;
    const baseName = file.name.replace(/\.[^/.]+$/, '');
    const thumbUrl = createThumbnailDataUrl(decoded.bitmap, decoded.width, decoded.height);

    bitmapCache.set(id, decoded.bitmap);

    return {
      id,
      name: baseName,
      originalName: file.name,
      width: decoded.width,
      height: decoded.height,
      blob: file,
      thumbUrl,
      annotations: [],
      view: { scale: 1, panX: 0, panY: 0, initialized: false },
      history: { undo: [], redo: [] },
      selectedId: null
    };
  }

  async function handleFiles(fileList) {
    const filesArr = Array.from(fileList || []);
    if (filesArr.length === 0) return;

    let addedCount = 0;
    let skippedDup = 0;
    let firstAddedId = null;

    for (const file of filesArr) {
      if (state.files.some((f) => f.originalName === file.name)) {
        skippedDup++;
        continue;
      }
      try {
        const record = await loadSingleFile(file);
        state.files.push(record);
        if (!firstAddedId) firstAddedId = record.id;
        addedCount++;
      } catch (err) {
        console.warn('[TIFF Annotator] 読み込み失敗:', file.name, err && err.message);
        notify(err.message || `読み込み失敗: ${file.name}`, 'error');
      }
    }

    if (addedCount > 0) {
      if (!state.activeFileId || filesArr.length === 1) {
        await switchActiveFile(firstAddedId);
      } else {
        updateAllUI();
      }
      saveSessionImmediately();
      notify(
        addedCount === 1
          ? `「${state.files.find((f) => f.id === firstAddedId).originalName}」を読み込みました`
          : `${addedCount} 件の画像を読み込みました`,
        'success'
      );
    }
    if (skippedDup > 0) {
      notify(`同名の画像 ${skippedDup} 件はすでに読み込み済みのためスキップしました`, 'warn');
    }

    dom.fileInput.value = '';
  }

  async function switchActiveFile(fileId) {
    const target = state.files.find((f) => f.id === fileId);
    if (!target) return;
    state.activeFileId = target.id;
    interaction.hoveredMarkerId = null;
    interaction.cursorImagePos = null;

    try {
      await ensureFileBitmap(target);
      if (!target.view.initialized) {
        fitView(target);
      }
    } catch (err) {
      reportBitmapError(target, err);
    }

    updateAllUI();
    scheduleRender();
    scheduleSessionSave();
  }

  function removeFile(fileId) {
    const idx = state.files.findIndex((f) => f.id === fileId);
    if (idx === -1) return;
    const [removed] = state.files.splice(idx, 1);
    bitmapCache.delete(removed.id);

    if (state.files.length === 0) {
      state.activeFileId = null;
    } else if (state.activeFileId === fileId) {
      const nextIdx = Math.min(idx, state.files.length - 1);
      const nextFile = state.files[nextIdx];
      state.activeFileId = nextFile.id;
      ensureFileBitmap(nextFile).then(() => {
        if (!nextFile.view.initialized) fitView(nextFile);
        scheduleRender();
      }).catch((err) => reportBitmapError(nextFile, err));
    }

    interaction.hoveredMarkerId = null;
    updateAllUI();
    scheduleRender();
    saveSessionImmediately();
  }

  function clearAllFiles() {
    if (state.files.length === 0) return;
    bitmapCache.clear();
    state.files = [];
    state.activeFileId = null;
    interaction.hoveredMarkerId = null;
    interaction.cursorImagePos = null;
    updateAllUI();
    scheduleRender();
    removeQuickState();
    saveSessionImmediately();
    notify('すべての画像をクリアしました');
  }

  function clearActiveFileMarkers() {
    const file = getActiveFile();
    if (!file || file.annotations.length === 0) {
      notify('消去するマーカーがありません', 'info');
      return;
    }
    pushHistory(file);
    file.annotations = [];
    file.selectedId = null;
    interaction.hoveredMarkerId = null;
    updateDynamicCountsUI();
    scheduleRender();
    notify('現在の画像のマーカーを全消去しました（Ctrl+Zで復元可能）', 'info');
  }

  // =========================================================================
  // Viewport Transform & Coordinate Conversion
  // =========================================================================
  function fitView(file = getActiveFile()) {
    if (!file || viewport.width === 0 || viewport.height === 0) return;
    const pad = 44;
    const availW = Math.max(40, viewport.width - pad * 2);
    const availH = Math.max(40, viewport.height - pad * 2);
    const fitScale = clamp(Math.min(availW / file.width, availH / file.height), MIN_ZOOM, 1);
    file.view.scale = fitScale;
    file.view.panX = (viewport.width - file.width * fitScale) / 2;
    file.view.panY = (viewport.height - file.height * fitScale) / 2;
    file.view.initialized = true;
    updateZoomUI();
    scheduleRender();
  }

  function zoomAroundPoint(factor, screenX, screenY) {
    const file = getActiveFile();
    if (!file) return;
    const oldScale = file.view.scale;
    const newScale = clamp(oldScale * factor, MIN_ZOOM, MAX_ZOOM);
    if (newScale === oldScale) return;

    const ratio = newScale / oldScale;
    file.view.panX = screenX - (screenX - file.view.panX) * ratio;
    file.view.panY = screenY - (screenY - file.view.panY) * ratio;
    file.view.scale = newScale;
    updateZoomUI();
    scheduleRender();
  }

  function screenToImage(clientX, clientY) {
    const file = getActiveFile();
    if (!file) return null;
    const rect = dom.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - file.view.panX) / file.view.scale,
      y: (sy - file.view.panY) / file.view.scale,
      sx,
      sy
    };
  }

  function findHitMarker(file, imgPos) {
    if (!file || !imgPos || file.annotations.length === 0) return null;
    const hitDist = Math.max(state.radius + Math.max(5, state.thickness), 10 / file.view.scale);
    let nearest = null;
    let best = Infinity;
    for (let i = file.annotations.length - 1; i >= 0; i--) {
      const a = file.annotations[i];
      if (!isMarkerVisible(a)) continue;
      const d = dist(imgPos, a);
      if (d < hitDist && d < best) {
        best = d;
        nearest = a;
      }
    }
    return nearest;
  }

  // =========================================================================
  // 60fps HiDPI Canvas Renderer
  // =========================================================================
  function resizeCanvas() {
    const rect = dom.mainView.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));

    if (w !== viewport.width || h !== viewport.height || dpr !== viewport.dpr) {
      viewport.width = w;
      viewport.height = h;
      viewport.dpr = dpr;
      dom.canvas.width = Math.round(w * dpr);
      dom.canvas.height = Math.round(h * dpr);

      const file = getActiveFile();
      if (file && !file.view.initialized) {
        fitView(file);
      }
      scheduleRender();
    }
  }

  function scheduleRender() {
    viewport.dirty = true;
    if (viewport.rafId === null) {
      viewport.rafId = requestAnimationFrame(renderFrame);
    }
  }

  function renderFrame() {
    viewport.rafId = null;
    if (!viewport.dirty) return;
    viewport.dirty = false;

    const dpr = viewport.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, dom.canvas.width, dom.canvas.height);

    const file = getActiveFile();
    if (!file) return;

    const bitmap = bitmapCache.get(file.id);
    if (!bitmap) {
      ensureFileBitmap(file).then(() => scheduleRender()).catch((err) => reportBitmapError(file, err));
      return;
    }

    const { scale, panX, panY } = file.view;
    const drawW = file.width * scale;
    const drawH = file.height * scale;
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Subtle elevation frame behind image
    ctx.save();
    ctx.shadowColor = isDark ? 'rgba(0, 0, 0, 0.55)' : 'rgba(15, 23, 42, 0.14)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = isDark ? '#18181c' : '#ffffff';
    ctx.fillRect(panX, panY, drawW, drawH);
    ctx.restore();

    // Cached bitmap draw
    ctx.imageSmoothingEnabled = scale < 4;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, panX, panY, drawW, drawH);

    // Crisp hairline border around image
    ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(24, 24, 27, 0.14)';
    ctx.lineWidth = 1;
    ctx.strokeRect(panX + 0.5, panY + 0.5, drawW - 1, drawH - 1);

    // Draw annotations in image coordinate space
    ctx.save();
    ctx.translate(panX, panY);
    ctx.scale(scale, scale);
    drawAnnotations(ctx, file.annotations, {
      selectedId: file.selectedId,
      hoveredId: interaction.hoveredMarkerId,
      deleteHighlight: interaction.shiftPressed,
      invScale: 1 / scale,
      view: {
        left: -panX / scale,
        top: -panY / scale,
        right: (viewport.width - panX) / scale,
        bottom: (viewport.height - panY) / scale
      }
    });
    ctx.restore();

    ctx.restore();
  }

  function drawAnnotations(targetCtx, list, opts = {}) {
    if (!list || list.length === 0) return;

    // Resolve class lookups once per draw (O(1) per marker even with 500+ markers)
    const classMap = new Map();
    state.classes.forEach((c) => classMap.set(c.id, c));
    const isVisible = (ann) => {
      const c = classMap.get(ann.classId);
      return c ? c.visible !== false : true;
    };
    const colorOf = (ann) => {
      const c = classMap.get(ann.classId);
      return c ? c.color : (ann.color || '#ff00ff');
    };

    // The label (total count) is drawn next to the LAST visible marker of each class.
    const counters = Object.create(null);
    const lastIndices = Object.create(null);
    for (let i = 0; i < list.length; i++) {
      const ann = list[i];
      if (!isVisible(ann)) continue;
      counters[ann.classId] = (counters[ann.classId] || 0) + 1;
      lastIndices[ann.classId] = i;
    }

    const r = state.radius;
    const lw = state.thickness;
    const ts = state.textSize;
    const alpha = clamp(state.opacity / 100, 0.1, 1);
    const invScale = opts.invScale || 1;

    // Viewport culling (image coordinates): skip markers that cannot touch the visible area.
    const view = opts.view || null;
    const cullMargin = r + lw + ts * 5 + 12 * invScale;
    const minX = view ? view.left - cullMargin : -Infinity;
    const maxX = view ? view.right + cullMargin : Infinity;
    const minY = view ? view.top - cullMargin : -Infinity;
    const maxY = view ? view.bottom + cullMargin : Infinity;

    targetCtx.save();
    targetCtx.globalAlpha = alpha;
    targetCtx.lineWidth = lw;

    for (let i = 0; i < list.length; i++) {
      const ann = list[i];
      if (ann.x < minX || ann.x > maxX || ann.y < minY || ann.y > maxY) continue;
      if (!isVisible(ann)) continue;
      const color = colorOf(ann);
      const isSelected = opts.selectedId != null && ann.id === opts.selectedId;
      const isHovered = opts.hoveredId != null && ann.id === opts.hoveredId;

      if (isHovered || isSelected) {
        targetCtx.save();
        targetCtx.beginPath();
        targetCtx.arc(ann.x, ann.y, r + lw * 0.5 + 3 * invScale, 0, Math.PI * 2);
        targetCtx.lineWidth = Math.max(1.6 * invScale, lw * 0.55);
        targetCtx.globalAlpha = 0.95;
        targetCtx.strokeStyle = isHovered && opts.deleteHighlight
          ? 'rgba(239, 68, 68, 0.95)'
          : isSelected
            ? 'rgba(59, 130, 246, 0.95)'
            : 'rgba(255, 255, 255, 0.9)';
        targetCtx.stroke();
        targetCtx.restore();
      }

      targetCtx.beginPath();
      targetCtx.arc(ann.x, ann.y, r, 0, Math.PI * 2);
      targetCtx.strokeStyle = color;
      targetCtx.stroke();

      if (state.showLabels && i === lastIndices[ann.classId]) {
        const num = String(counters[ann.classId]);
        targetCtx.save();
        targetCtx.font = `700 ${ts}px Inter, Arial, sans-serif`;
        targetCtx.textAlign = 'left';
        targetCtx.textBaseline = 'middle';
        targetCtx.globalAlpha = Math.min(1, alpha * 0.94);
        targetCtx.lineWidth = Math.max(2, ts * 0.16);
        targetCtx.strokeStyle = 'rgba(0, 0, 0, 0.62)';
        targetCtx.strokeText(num, ann.x + r + 5, ann.y);
        targetCtx.fillStyle = color;
        targetCtx.fillText(num, ann.x + r + 5, ann.y);
        targetCtx.restore();
      }
    }

    targetCtx.restore();
  }

  // =========================================================================
  // UI Rendering (Quick Pill Bar, File List, Stats, Class Manager)
  // =========================================================================
  function updateAllUI() {
    updateWorkspaceVisibility();
    updateFileListUI();
    updateQuickClassBar();
    updateStatsUI();
    renderClassManagerUI();
    updateHistoryButtons();
    updateZoomUI();
    updateCoordsPill();
    updateCursor();
  }

  function syncActionButtons() {
    const file = getActiveFile();
    const hasFiles = state.files.length > 0;
    const isMulti = state.files.length > 1;

    dom.actionFitBtn.disabled = !file;
    dom.actionClearMarkersBtn.disabled = !file || file.annotations.length === 0;
    dom.exportCsvBtn.disabled = !hasFiles;
    dom.exportJpgBtn.disabled = !file;
    dom.exportAllJpgBtn.classList.toggle('hidden', !isMulti);
    dom.exportAllJpgBtn.disabled = !isMulti || isExportingBatch;
    dom.exportAllJpgLabel.textContent = isMulti
      ? `JPEG一括出力 (${state.files.length}枚)`
      : 'JPEG一括出力';
  }

  function updateDynamicCountsUI() {
    updateFileListUI();
    updateQuickClassBar();
    updateStatsUI();
    syncClassManagerCounts();
    updateCoordsPill();
    syncActionButtons();
  }

  function updateWorkspaceVisibility() {
    const file = getActiveFile();
    const hasFiles = state.files.length > 0;
    const isMulti = state.files.length > 1;

    dom.emptyState.classList.toggle('hidden', hasFiles);
    dom.quickClassDock.classList.toggle('hidden', !file);
    dom.activeFileBadge.classList.toggle('hidden', !file);
    dom.clearAllFilesBtn.classList.toggle('hidden', !hasFiles);
    dom.fileListEmpty.classList.toggle('hidden', hasFiles);

    syncActionButtons();

    if (file) {
      dom.activeFileName.textContent = file.originalName;
      dom.activeFileDim.textContent = `${file.width}×${file.height}`;
    }

    if (isMulti) {
      dom.multiStatsTableContainer.classList.remove('hidden');
    } else {
      dom.multiStatsTableContainer.classList.add('hidden');
    }
  }

  function updateZoomUI() {
    const file = getActiveFile();
    const pct = file ? Math.round(file.view.scale * 100) : 100;
    dom.zoomVal.textContent = `${pct}%`;
  }

  function updateCoordsPill() {
    const file = getActiveFile();
    if (!file) return;
    dom.statusPointCount.textContent = `${file.annotations.length} 点`;
    if (interaction.cursorImagePos) {
      const ix = Math.round(interaction.cursorImagePos.x);
      const iy = Math.round(interaction.cursorImagePos.y);
      dom.statusCoords.textContent = `x: ${ix}, y: ${iy}`;
    } else {
      dom.statusCoords.textContent = 'x: —, y: —';
    }
  }

  function updateCursor() {
    const cls = dom.canvas.classList;
    cls.remove('cursor-grab', 'cursor-grabbing', 'cursor-move', 'cursor-delete');

    if (interaction.isPanning) {
      cls.add('cursor-grabbing');
    } else if (interaction.spacePressed) {
      cls.add('cursor-grab');
    } else if (interaction.isDraggingMarker) {
      cls.add('cursor-move');
    } else if (interaction.hoveredMarkerId != null) {
      cls.add(interaction.shiftPressed ? 'cursor-delete' : 'cursor-move');
    }
  }

  function updateQuickClassBar() {
    const file = getActiveFile();
    const counts = Object.create(null);
    if (file) {
      file.annotations.forEach((a) => {
        counts[a.classId] = (counts[a.classId] || 0) + 1;
      });
    }

    const frag = document.createDocumentFragment();
    state.classes.forEach((cls, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ta-quick-pill${cls.id === state.activeClassId ? ' active' : ''}${cls.visible === false ? ' is-hidden' : ''}`;
      btn.title = `${cls.name}${idx < 9 ? ` (キー ${idx + 1})` : ''}${cls.visible === false ? ' [非表示]' : ''}`;

      if (idx < 9) {
        const keySpan = document.createElement('span');
        keySpan.className = 'ta-quick-pill-key';
        keySpan.textContent = String(idx + 1);
        btn.appendChild(keySpan);
      }

      const dot = document.createElement('span');
      dot.className = 'ta-quick-pill-dot';
      dot.style.backgroundColor = cls.color;
      btn.appendChild(dot);

      const label = document.createElement('span');
      label.textContent = cls.name;
      btn.appendChild(label);

      const countSpan = document.createElement('span');
      countSpan.className = 'ta-quick-pill-count';
      countSpan.textContent = String(counts[cls.id] || 0);
      btn.appendChild(countSpan);

      btn.addEventListener('click', () => selectClass(cls.id));
      frag.appendChild(btn);
    });

    dom.quickClassPills.innerHTML = '';
    dom.quickClassPills.appendChild(frag);
  }

  function updateFileListUI() {
    const countStr = String(state.files.length);
    dom.imageCount.textContent = countStr;
    dom.tabImageCount.textContent = countStr;

    const frag = document.createDocumentFragment();
    state.files.forEach((f) => {
      const item = document.createElement('div');
      item.className = `ta-file-item${f.id === state.activeFileId ? ' active' : ''}`;
      item.dataset.fileId = f.id;

      const img = document.createElement('img');
      img.className = 'ta-file-thumb';
      img.src = f.thumbUrl;
      img.alt = '';

      const meta = document.createElement('div');
      meta.className = 'ta-file-meta';

      const nameEl = document.createElement('span');
      nameEl.className = 'ta-file-name';
      nameEl.textContent = f.originalName;
      nameEl.title = f.originalName;

      const subEl = document.createElement('span');
      subEl.className = 'ta-file-sub';
      subEl.textContent = `${f.width}×${f.height}`;

      meta.appendChild(nameEl);
      meta.appendChild(subEl);

      const countBadge = document.createElement('span');
      countBadge.className = 'ta-file-count';
      countBadge.textContent = String(f.annotations.length);
      countBadge.title = `マーカー数: ${f.annotations.length}`;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'ta-file-remove';
      removeBtn.title = 'リストから削除';
      removeBtn.setAttribute('aria-label', `${f.originalName} を削除`);
      removeBtn.innerHTML = TRASH_X_SVG;
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        removeFile(f.id);
      });

      item.appendChild(img);
      item.appendChild(meta);
      item.appendChild(countBadge);
      item.appendChild(removeBtn);

      item.addEventListener('click', () => {
        if (f.id !== state.activeFileId) {
          switchActiveFile(f.id);
        }
      });

      frag.appendChild(item);
    });

    dom.fileListContainer.innerHTML = '';
    dom.fileListContainer.appendChild(frag);
  }

  function renderStatBars(container, counts, total) {
    const frag = document.createDocumentFragment();
    state.classes.forEach((cls) => {
      const c = counts[cls.id] || 0;
      const pct = total > 0 ? Math.round((c / total) * 100) : 0;

      const item = document.createElement('div');
      item.className = 'ta-stat-bar-item';

      const top = document.createElement('div');
      top.className = 'ta-stat-bar-top';

      const label = document.createElement('span');
      label.className = 'ta-stat-bar-label';
      const dot = document.createElement('span');
      dot.className = 'ta-quick-pill-dot';
      dot.style.backgroundColor = cls.color;
      const nameSpan = document.createElement('span');
      nameSpan.textContent = cls.name;
      label.appendChild(dot);
      label.appendChild(nameSpan);

      const nums = document.createElement('span');
      nums.className = 'ta-stat-bar-nums';
      nums.innerHTML = `<strong>${c}</strong> (${pct}%)`;

      top.appendChild(label);
      top.appendChild(nums);

      const track = document.createElement('div');
      track.className = 'ta-stat-bar-track';
      const fill = document.createElement('div');
      fill.className = 'ta-stat-bar-fill';
      fill.style.width = `${pct}%`;
      fill.style.backgroundColor = cls.color;
      track.appendChild(fill);

      item.appendChild(top);
      item.appendChild(track);
      frag.appendChild(item);
    });

    container.innerHTML = '';
    container.appendChild(frag);
  }

  function updateStatsUI() {
    const activeFile = getActiveFile();
    const curCounts = Object.create(null);
    let curTotal = 0;

    if (activeFile) {
      curTotal = activeFile.annotations.length;
      activeFile.annotations.forEach((a) => {
        curCounts[a.classId] = (curCounts[a.classId] || 0) + 1;
      });
    }

    const allCounts = Object.create(null);
    let allTotal = 0;
    state.files.forEach((f) => {
      allTotal += f.annotations.length;
      f.annotations.forEach((a) => {
        allCounts[a.classId] = (allCounts[a.classId] || 0) + 1;
      });
    });

    dom.statsCurrentTotal.textContent = `合計 ${curTotal}`;
    dom.statsAllTotal.textContent = `合計 ${allTotal}`;

    renderStatBars(dom.statsCurrentContainer, curCounts, curTotal);
    renderStatBars(dom.statsAllContainer, allCounts, allTotal);

    if (state.files.length > 1) {
      dom.multiStatsTableContainer.classList.remove('hidden');
      renderStatsBreakdownTable();
    } else {
      dom.multiStatsTableContainer.classList.add('hidden');
    }
  }

  function renderStatsBreakdownTable() {
    const thead = dom.statsTable.querySelector('thead');
    const tbody = dom.statsTable.querySelector('tbody');
    thead.innerHTML = '';
    tbody.innerHTML = '';

    const headTr = document.createElement('tr');
    const thFile = document.createElement('th');
    thFile.textContent = 'ファイル';
    thFile.style.textAlign = 'left';
    headTr.appendChild(thFile);

    state.classes.forEach((cls) => {
      const th = document.createElement('th');
      th.style.textAlign = 'right';
      th.title = cls.name;
      const dot = document.createElement('span');
      dot.className = 'ta-table-dot';
      dot.style.backgroundColor = cls.color;
      th.appendChild(dot);
      th.appendChild(document.createTextNode(cls.name.length > 6 ? cls.name.slice(0, 6) : cls.name));
      headTr.appendChild(th);
    });

    const thTotal = document.createElement('th');
    thTotal.textContent = '合計';
    thTotal.style.textAlign = 'right';
    headTr.appendChild(thTotal);
    thead.appendChild(headTr);

    const overallCounts = Object.create(null);
    let totalAll = 0;

    state.files.forEach((f) => {
      const counts = Object.create(null);
      f.annotations.forEach((a) => {
        counts[a.classId] = (counts[a.classId] || 0) + 1;
        overallCounts[a.classId] = (overallCounts[a.classId] || 0) + 1;
      });
      totalAll += f.annotations.length;

      const tr = document.createElement('tr');
      const tdName = document.createElement('td');
      tdName.textContent = f.name;
      tdName.title = f.originalName;
      tdName.style.maxWidth = '104px';
      tdName.style.overflow = 'hidden';
      tdName.style.textOverflow = 'ellipsis';
      tr.appendChild(tdName);

      state.classes.forEach((cls) => {
        const td = document.createElement('td');
        const c = counts[cls.id] || 0;
        td.textContent = String(c);
        td.style.textAlign = 'right';
        if (c === 0) td.style.color = 'var(--t3-text-muted)';
        tr.appendChild(td);
      });

      const tdTot = document.createElement('td');
      tdTot.textContent = String(f.annotations.length);
      tdTot.style.textAlign = 'right';
      tdTot.style.fontWeight = '700';
      tr.appendChild(tdTot);
      tbody.appendChild(tr);
    });

    const sumTr = document.createElement('tr');
    sumTr.className = 'ta-total-row';
    const tdSumLabel = document.createElement('td');
    tdSumLabel.textContent = '合計';
    sumTr.appendChild(tdSumLabel);

    state.classes.forEach((cls) => {
      const td = document.createElement('td');
      td.textContent = String(overallCounts[cls.id] || 0);
      td.style.textAlign = 'right';
      sumTr.appendChild(td);
    });

    const tdGrand = document.createElement('td');
    tdGrand.textContent = String(totalAll);
    tdGrand.style.textAlign = 'right';
    sumTr.appendChild(tdGrand);
    tbody.appendChild(sumTr);
  }

  // =========================================================================
  // Color Class Manager (Tab 3 — Live Color, Label, Visibility, Add/Delete)
  // =========================================================================
  function getPerClassCountsForActiveFile() {
    const counts = Object.create(null);
    const active = getActiveFile();
    if (active) {
      active.annotations.forEach((a) => {
        counts[a.classId] = (counts[a.classId] || 0) + 1;
      });
    }
    return counts;
  }

  function syncClassManagerCounts() {
    const counts = getPerClassCountsForActiveFile();
    dom.classListContainer.querySelectorAll('.ta-class-item').forEach((row) => {
      const cid = row.dataset.classId;
      const countEl = row.querySelector('.ta-class-count');
      if (countEl) countEl.textContent = String(counts[cid] || 0);
    });
  }

  function updateClassColor(classId, newHex, rerenderManager = false) {
    const cls = getClassById(classId);
    if (!cls || !/^#[0-9a-f]{6}$/i.test(newHex)) return;
    const normalized = newHex.toLowerCase();
    cls.color = normalized;

    // Immediately recolor all existing markers of this class across all images
    state.files.forEach((f) => {
      f.annotations.forEach((a) => {
        if (a.classId === classId) a.color = normalized;
      });
    });

    // Update swatch background in-place if not doing full re-render
    if (!rerenderManager) {
      const row = dom.classListContainer.querySelector(`.ta-class-item[data-class-id="${classId}"]`);
      if (row) {
        const swatch = row.querySelector('.ta-swatch-btn');
        if (swatch) swatch.style.backgroundColor = normalized;
        const colorInput = row.querySelector('input[type="color"]');
        if (colorInput && colorInput.value.toLowerCase() !== normalized) {
          colorInput.value = normalized;
        }
        row.querySelectorAll('.ta-preset-dot').forEach((dot) => {
          dot.classList.toggle('selected', dot.dataset.color === normalized);
        });
      }
    } else {
      renderClassManagerUI();
    }

    savePrefs();
    updateQuickClassBar();
    updateStatsUI();
    scheduleRender();
    scheduleSessionSave();
  }

  function selectClass(classId) {
    if (!getClassById(classId)) return;
    state.activeClassId = classId;
    savePrefs();
    updateQuickClassBar();
    dom.classListContainer.querySelectorAll('.ta-class-item').forEach((row) => {
      row.classList.toggle('active', row.dataset.classId === classId);
    });
  }

  function toggleClassVisibility(classId) {
    const cls = getClassById(classId);
    if (!cls) return;
    cls.visible = cls.visible === false;
    savePrefs();
    renderClassManagerUI();
    updateQuickClassBar();
    scheduleRender();
    scheduleSessionSave();
  }

  function deleteClass(classId) {
    if (state.classes.length <= 1) {
      notify('最低1つのクラスが必要です', 'warn');
      return;
    }
    const cls = getClassById(classId);
    if (!cls) return;

    let markerCount = 0;
    state.files.forEach((f) => {
      f.annotations.forEach((a) => {
        if (a.classId === classId) markerCount++;
      });
    });

    if (markerCount > 0) {
      const ok = window.confirm(
        `クラス「${cls.name}」には全画像で ${markerCount} 件のマーカーがあります。クラスと該当マーカーを削除しますか？（各画像は Ctrl+Z で元に戻せます）`
      );
      if (!ok) return;
    }

    rememberDeletedClass(cls, state.classes.findIndex((c) => c.id === classId));
    state.classes = state.classes.filter((c) => c.id !== classId);
    if (state.expandedPresetClassId === classId) {
      state.expandedPresetClassId = null;
    }

    state.files.forEach((f) => {
      if (f.annotations.some((a) => a.classId === classId)) {
        pushHistory(f);
        f.annotations = f.annotations.filter((a) => a.classId !== classId);
        if (f.selectedId != null && !f.annotations.some((a) => a.id === f.selectedId)) {
          f.selectedId = null;
        }
      }
    });

    if (state.activeClassId === classId) {
      state.activeClassId = state.classes[0].id;
    }

    savePrefs();
    updateAllUI();
    scheduleRender();
    scheduleSessionSave();
    notify(`クラス「${cls.name}」を削除しました`, 'info');
  }

  function resetDefaultClasses() {
    const defaultIds = new Set(DEFAULT_CLASSES.map((c) => c.id));
    let customMarkers = 0;
    state.files.forEach((f) => {
      f.annotations.forEach((a) => {
        if (!defaultIds.has(a.classId)) customMarkers++;
      });
    });

    if (customMarkers > 0) {
      const ok = window.confirm(
        `カスタムクラスのマーカーが ${customMarkers} 件あります。既定の5クラスに戻すとカスタムクラスのマーカーは削除されます。続行しますか？`
      );
      if (!ok) return;
      state.files.forEach((f) => {
        if (f.annotations.some((a) => !defaultIds.has(a.classId))) {
          pushHistory(f);
          f.annotations = f.annotations.filter((a) => defaultIds.has(a.classId));
        }
      });
    }

    // Keep removed custom class definitions so Undo can bring their markers (and the class) back.
    state.classes.forEach((c, idx) => {
      if (!defaultIds.has(c.id)) rememberDeletedClass(c, idx);
    });

    state.classes = DEFAULT_CLASSES.map((c) => ({ ...c }));
    state.activeClassId = state.classes[0].id;
    state.expandedPresetClassId = null;
    // Never reuse class ids within a session (a reused id would collide with restored markers on Undo).
    state.nextClassSeq = Math.max(state.nextClassSeq, 6);

    // Sync marker fallback colors with reset defaults
    state.files.forEach((f) => {
      f.annotations.forEach((a) => {
        const cls = getClassById(a.classId);
        if (cls) a.color = cls.color;
      });
    });

    savePrefs();
    updateAllUI();
    scheduleRender();
    scheduleSessionSave();
    notify('カラークラスを既定色に戻しました', 'success');
  }

  function renderClassManagerUI() {
    dom.classCountBadge.textContent = `${state.classes.length} / ${MAX_CLASSES}`;
    dom.confirmAddColorBtn.disabled = state.classes.length >= MAX_CLASSES;

    const counts = getPerClassCountsForActiveFile();
    const frag = document.createDocumentFragment();

    state.classes.forEach((cls, idx) => {
      const item = document.createElement('div');
      item.className = `ta-class-item${cls.id === state.activeClassId ? ' active' : ''}${cls.visible === false ? ' is-hidden' : ''}`;
      item.dataset.classId = cls.id;

      const row = document.createElement('div');
      row.className = 'ta-class-row-main';

      if (idx < 9) {
        const kbd = document.createElement('kbd');
        kbd.className = 't3-kbd';
        kbd.textContent = String(idx + 1);
        kbd.title = `キー ${idx + 1} で選択`;
        row.appendChild(kbd);
      }

      // Live native color picker swatch
      const swatchLabel = document.createElement('label');
      swatchLabel.className = 'ta-swatch-btn';
      swatchLabel.style.backgroundColor = cls.color;
      swatchLabel.title = 'クリックして色を変更';
      swatchLabel.addEventListener('click', (e) => e.stopPropagation());

      const colorInput = document.createElement('input');
      colorInput.type = 'color';
      colorInput.value = cls.color;
      colorInput.setAttribute('aria-label', `${cls.name} の色を変更`);
      colorInput.addEventListener('input', (e) => {
        updateClassColor(cls.id, e.target.value, false);
      });
      swatchLabel.appendChild(colorInput);
      row.appendChild(swatchLabel);

      // Inline editable label
      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'ta-tag-input';
      nameInput.value = cls.name;
      nameInput.maxLength = 32;
      nameInput.placeholder = 'クラス名';
      nameInput.setAttribute('aria-label', 'クラス名');
      nameInput.addEventListener('click', (e) => e.stopPropagation());
      nameInput.addEventListener('input', (e) => {
        cls.name = e.target.value || `クラス ${idx + 1}`;
        savePrefs();
        updateQuickClassBar();
        updateStatsUI();
        scheduleSessionSave();
      });
      row.appendChild(nameInput);

      // Current image count
      const countSpan = document.createElement('span');
      countSpan.className = 'ta-class-count';
      countSpan.textContent = String(counts[cls.id] || 0);
      row.appendChild(countSpan);

      // Quick preset palette toggle
      const presetBtn = document.createElement('button');
      presetBtn.type = 'button';
      presetBtn.className = `ta-mini-icon-btn${state.expandedPresetClassId === cls.id ? ' active' : ''}`;
      presetBtn.title = 'プリセット色から選択';
      presetBtn.setAttribute('aria-label', 'プリセット色から選択');
      presetBtn.innerHTML = PALETTE_SVG;
      presetBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        state.expandedPresetClassId = state.expandedPresetClassId === cls.id ? null : cls.id;
        renderClassManagerUI();
      });
      row.appendChild(presetBtn);

      // Visibility toggle (eye icon)
      const visBtn = document.createElement('button');
      visBtn.type = 'button';
      visBtn.className = 'ta-mini-icon-btn';
      visBtn.title = cls.visible === false ? 'マーカーを表示' : 'マーカーを非表示';
      visBtn.setAttribute('aria-label', cls.visible === false ? 'マーカーを表示' : 'マーカーを非表示');
      visBtn.innerHTML = cls.visible === false ? EYE_OFF_SVG : EYE_ON_SVG;
      visBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleClassVisibility(cls.id);
      });
      row.appendChild(visBtn);

      // Delete class button (enabled whenever > 1 class exists)
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'ta-mini-icon-btn danger';
      delBtn.title = 'クラスを削除';
      delBtn.setAttribute('aria-label', `${cls.name} を削除`);
      delBtn.disabled = state.classes.length <= 1;
      delBtn.innerHTML = TRASH_X_SVG;
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteClass(cls.id);
      });
      row.appendChild(delBtn);

      item.appendChild(row);

      // Expandable quick preset swatches strip
      if (state.expandedPresetClassId === cls.id) {
        const swatchBar = document.createElement('div');
        swatchBar.className = 'ta-preset-swatches';
        swatchBar.addEventListener('click', (e) => e.stopPropagation());
        PRESET_SWATCHES.forEach((hex) => {
          const dot = document.createElement('button');
          dot.type = 'button';
          dot.className = `ta-preset-dot${cls.color.toLowerCase() === hex ? ' selected' : ''}`;
          dot.dataset.color = hex;
          dot.style.backgroundColor = hex;
          dot.title = hex.toUpperCase();
          dot.setAttribute('aria-label', `色を ${hex} に設定`);
          dot.addEventListener('click', () => {
            updateClassColor(cls.id, hex, false);
          });
          swatchBar.appendChild(dot);
        });
        item.appendChild(swatchBar);
      }

      item.addEventListener('click', () => selectClass(cls.id));
      frag.appendChild(item);
    });

    dom.classListContainer.innerHTML = '';
    dom.classListContainer.appendChild(frag);
  }

  function initNewClassPresetSwatches() {
    const frag = document.createDocumentFragment();
    PRESET_SWATCHES.forEach((hex) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = `ta-preset-dot${dom.newColorPicker.value.toLowerCase() === hex ? ' selected' : ''}`;
      dot.dataset.color = hex;
      dot.style.backgroundColor = hex;
      dot.title = hex.toUpperCase();
      dot.setAttribute('aria-label', `新規クラス色を ${hex} に設定`);
      dot.addEventListener('click', () => {
        dom.newColorPicker.value = hex;
        dom.newClassPresets.querySelectorAll('.ta-preset-dot').forEach((d) => {
          d.classList.toggle('selected', d.dataset.color === hex);
        });
      });
      frag.appendChild(dot);
    });
    dom.newClassPresets.innerHTML = '';
    dom.newClassPresets.appendChild(frag);
  }

  // =========================================================================
  // Export (Configurable Quality JPEG, Batch JPEG, UTF-8 BOM CSV)
  // =========================================================================
  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function layoutSummaryFooter(items, maxWidth, baseFontSize) {
    const measureCanvas = document.createElement('canvas');
    const mctx = measureCanvas.getContext('2d');
    let fontSize = baseFontSize;
    const applyFont = () => { mctx.font = `700 ${fontSize}px Inter, Arial, sans-serif`; };
    const widest = () => items.reduce((m, it) => Math.max(m, mctx.measureText(it.text).width), 0);
    applyFont();
    while (widest() > maxWidth && fontSize > 9) {
      fontSize -= 1;
      applyFont();
    }

    const gap = mctx.measureText('   ').width;
    const lines = [[]];
    let x = 0;
    items.forEach((it) => {
      const w = mctx.measureText(it.text).width;
      if (x > 0 && x + w > maxWidth) {
        lines.push([]);
        x = 0;
      }
      lines[lines.length - 1].push({ text: it.text, color: it.color, x });
      x += w + gap;
    });

    measureCanvas.width = 0;
    measureCanvas.height = 0;
    const lineHeight = Math.round(fontSize * 1.6);
    const padTop = Math.round(fontSize * 0.45);
    // One line at the default 16px font gives 40px (= textSize * 2.5), identical to the previous layout.
    const height = lines.length * lineHeight + Math.round(fontSize * 0.9);
    return { fontSize, lines, lineHeight, padTop, height };
  }

  async function exportSingleFileJpeg(file) {
    const bitmap = await ensureFileBitmap(file);
    if (!bitmap) return;

    const visibleAnns = file.annotations.filter((a) => isMarkerVisible(a));
    const total = visibleAnns.length;
    const counts = Object.create(null);
    visibleAnns.forEach((a) => {
      counts[a.classId] = (counts[a.classId] || 0) + 1;
    });
    const activeClasses = state.classes.filter((c) => c.visible !== false && (counts[c.id] || 0) > 0);

    const expCanvas = document.createElement('canvas');
    expCanvas.width = file.width;
    const includeFooter = state.exportWithSummary && activeClasses.length > 0;

    // Summary bar layout: wrap onto several lines (and shrink the font if one entry is too wide)
    // so nothing is clipped at the right edge, even for 512px-wide images.
    let footer = null;
    if (includeFooter) {
      const items = activeClasses.map((cls) => {
        const count = counts[cls.id];
        const percent = Math.round((count / total) * 100);
        return { color: cls.color, text: `${cls.name}: ${count} (${percent}%)` };
      });
      footer = layoutSummaryFooter(items, Math.max(40, expCanvas.width - 40), state.textSize);
    }
    const footerHeight = footer ? footer.height : 0;
    expCanvas.height = file.height + footerHeight;

    const expCtx = expCanvas.getContext('2d');
    expCtx.fillStyle = '#ffffff';
    expCtx.fillRect(0, 0, expCanvas.width, expCanvas.height);
    expCtx.drawImage(bitmap, 0, 0);

    drawAnnotations(expCtx, visibleAnns, { invScale: 1 });

    if (footer) {
      expCtx.fillStyle = '#111114';
      expCtx.fillRect(0, file.height, expCanvas.width, footerHeight);
      expCtx.textAlign = 'left';
      expCtx.textBaseline = 'middle';
      expCtx.font = `700 ${footer.fontSize}px Inter, Arial, sans-serif`;
      footer.lines.forEach((line, li) => {
        const y = file.height + footer.padTop + li * footer.lineHeight + footer.lineHeight / 2;
        line.forEach((entry) => {
          expCtx.fillStyle = entry.color;
          expCtx.fillText(entry.text, 20 + entry.x, y);
        });
      });
    }

    const quality = clamp(state.jpegQuality / 100, 0.5, 1.0);
    await new Promise((resolve) => {
      expCanvas.toBlob(
        (blob) => {
          if (blob) {
            triggerBlobDownload(blob, `${file.name}_annotated.jpg`);
          } else {
            notify('画像の書き出しに失敗しました（解像度がブラウザ上限を超えている可能性があります）', 'error');
          }
          expCanvas.width = 0;
          expCanvas.height = 0;
          resolve();
        },
        'image/jpeg',
        quality
      );
    });
  }

  async function handleExportSingle() {
    const file = getActiveFile();
    if (!file) {
      notify('先に画像を読み込んでください', 'warn');
      return;
    }
    await exportSingleFileJpeg(file);
    notify(`「${file.name}_annotated.jpg」を書き出しました`, 'success');
  }

  async function handleExportAll() {
    if (isExportingBatch) return;
    if (state.files.length === 0) {
      notify('画像が読み込まれていません', 'warn');
      return;
    }
    isExportingBatch = true;
    dom.exportAllJpgBtn.disabled = true;
    notify(`${state.files.length} 件のJPEGを一括書き出し中...`, 'info');
    try {
      for (let i = 0; i < state.files.length; i++) {
        await exportSingleFileJpeg(state.files[i]);
        if (i < state.files.length - 1) {
          await new Promise((r) => setTimeout(r, 320));
        }
      }
      notify(`${state.files.length} 件のJPEGを書き出しました`, 'success');
    } finally {
      isExportingBatch = false;
      dom.exportAllJpgBtn.disabled = state.files.length <= 1;
    }
  }

  function handleExportCsv() {
    if (state.files.length === 0) {
      notify('画像が読み込まれていません', 'warn');
      return;
    }

    const headers = ['ファイル名'];
    state.classes.forEach((cls) => {
      headers.push(`${cls.name} (件数)`);
      headers.push(`${cls.name} (%)`);
    });
    headers.push('合計');

    const lines = [headers.map(escapeCsvCell).join(',')];

    const overallCounts = Object.create(null);
    let totalAll = 0;

    state.files.forEach((f) => {
      const counts = Object.create(null);
      f.annotations.forEach((a) => {
        counts[a.classId] = (counts[a.classId] || 0) + 1;
        overallCounts[a.classId] = (overallCounts[a.classId] || 0) + 1;
      });
      const fileTotal = f.annotations.length;
      totalAll += fileTotal;

      const row = [escapeCsvCell(f.originalName)];
      state.classes.forEach((cls) => {
        const c = counts[cls.id] || 0;
        const pct = fileTotal > 0 ? Math.round((c / fileTotal) * 100) : 0;
        row.push(String(c));
        row.push(`${pct}%`);
      });
      row.push(String(fileTotal));
      lines.push(row.join(','));
    });

    if (state.files.length > 1) {
      const sumRow = [escapeCsvCell('合計')];
      state.classes.forEach((cls) => {
        const c = overallCounts[cls.id] || 0;
        const pct = totalAll > 0 ? Math.round((c / totalAll) * 100) : 0;
        sumRow.push(String(c));
        sumRow.push(`${pct}%`);
      });
      sumRow.push(String(totalAll));
      lines.push(sumRow.join(','));
    }

    const bom = new Uint8Array([0xef, 0xbb, 0xbf]);
    const blob = new Blob([bom, lines.join('\r\n') + '\r\n'], {
      type: 'text/csv;charset=utf-8;'
    });

    const filename = state.files.length === 1
      ? `${state.files[0].name}_counts.csv`
      : 'tiff_annotator_counts_summary.csv';

    triggerBlobDownload(blob, filename);
    notify(`CSV集計「${filename}」を書き出しました`, 'success');
  }

  // =========================================================================
  // Canvas Pointer Events (Place, Smooth Drag, Right/Shift-Click Delete, Pan)
  // =========================================================================
  function deleteSpecificMarker(file, marker) {
    if (!file || !marker) return;
    pushHistory(file);
    file.annotations = file.annotations.filter((a) => a.id !== marker.id);
    if (file.selectedId === marker.id) file.selectedId = null;
    if (interaction.hoveredMarkerId === marker.id) interaction.hoveredMarkerId = null;
    updateDynamicCountsUI();
    updateCursor();
    scheduleRender();
  }

  dom.canvas.addEventListener('pointerdown', (e) => {
    const file = getActiveFile();
    if (!file) return;

    // Another gesture (left marker drag / right pan / space pan) is already in progress:
    // ignore the extra press so the two states can never conflict.
    if (interaction.isDraggingMarker || interaction.rightDown || interaction.isPanning) {
      e.preventDefault();
      return;
    }

    // Middle-click OR Space+Left => Pan
    if (e.button === 1 || (e.button === 0 && interaction.spacePressed)) {
      e.preventDefault();
      interaction.isPanning = true;
      interaction.panPointerId = e.pointerId;
      interaction.panStartClientX = e.clientX;
      interaction.panStartClientY = e.clientY;
      interaction.panOriginX = file.view.panX;
      interaction.panOriginY = file.view.panY;
      try { dom.canvas.setPointerCapture(e.pointerId); } catch (_) {}
      updateCursor();
      return;
    }

    // Right-button: click to delete marker, drag to pan
    if (e.button === 2) {
      e.preventDefault();
      interaction.rightDown = true;
      interaction.rightMoved = false;
      interaction.rightStartX = e.clientX;
      interaction.rightStartY = e.clientY;
      interaction.panOriginX = file.view.panX;
      interaction.panOriginY = file.view.panY;
      try { dom.canvas.setPointerCapture(e.pointerId); } catch (_) {}
      return;
    }

    // Left-button: Shift+click deletes marker, drag existing marker, or place new marker
    if (e.button === 0) {
      const pos = screenToImage(e.clientX, e.clientY);
      if (!pos) return;
      const hit = findHitMarker(file, pos);

      if (e.shiftKey) {
        if (hit) {
          e.preventDefault();
          deleteSpecificMarker(file, hit);
        }
        return;
      }

      if (hit) {
        const snapshot = cloneAnnotations(file.annotations);
        file.selectedId = hit.id;
        interaction.isDraggingMarker = true;
        interaction.dragPointerId = e.pointerId;
        interaction.draggedMarker = hit;
        interaction.dragSnapshot = snapshot;
        interaction.dragDirty = false;
        interaction.dragStartImgX = hit.x;
        interaction.dragStartImgY = hit.y;
        try { dom.canvas.setPointerCapture(e.pointerId); } catch (_) {}
        updateCursor();
        scheduleRender();
      } else {
        const activeCls = getActiveClass();
        if (!activeCls) return;
        if (activeCls.visible === false) {
          activeCls.visible = true;
          savePrefs();
          renderClassManagerUI();
          notify(`非表示だった「${activeCls.name}」を表示に戻しました`, 'info', 1800);
        }

        const snapshot = cloneAnnotations(file.annotations);
        const newMarker = {
          id: state.nextAnnSeq++,
          x: pos.x,
          y: pos.y,
          classId: activeCls.id,
          color: activeCls.color
        };
        file.annotations.push(newMarker);
        queueQuickStateSave();
        file.selectedId = newMarker.id;
        interaction.isDraggingMarker = true;
        interaction.dragPointerId = e.pointerId;
        interaction.draggedMarker = newMarker;
        interaction.dragSnapshot = snapshot;
        interaction.dragDirty = true;
        interaction.dragStartImgX = pos.x;
        interaction.dragStartImgY = pos.y;
        try { dom.canvas.setPointerCapture(e.pointerId); } catch (_) {}
        updateDynamicCountsUI();
        updateCursor();
        scheduleRender();
      }
    }
  });

  dom.canvas.addEventListener('pointermove', (e) => {
    const file = getActiveFile();
    if (!file) return;

    if (interaction.isPanning) {
      file.view.panX = interaction.panOriginX + (e.clientX - interaction.panStartClientX);
      file.view.panY = interaction.panOriginY + (e.clientY - interaction.panStartClientY);
      scheduleRender();
      return;
    }

    if (interaction.rightDown) {
      const dx = e.clientX - interaction.rightStartX;
      const dy = e.clientY - interaction.rightStartY;
      if (!interaction.rightMoved && Math.hypot(dx, dy) > RIGHT_DRAG_THRESHOLD) {
        interaction.rightMoved = true;
        interaction.isPanning = true;
        interaction.panStartClientX = interaction.rightStartX;
        interaction.panStartClientY = interaction.rightStartY;
        updateCursor();
      }
      if (interaction.rightMoved) {
        file.view.panX = interaction.panOriginX + dx;
        file.view.panY = interaction.panOriginY + dy;
        scheduleRender();
      }
      return;
    }

    const pos = screenToImage(e.clientX, e.clientY);
    if (!pos) return;

    if (interaction.isDraggingMarker && interaction.draggedMarker) {
      interaction.draggedMarker.x = pos.x;
      interaction.draggedMarker.y = pos.y;
      if (Math.hypot(pos.x - interaction.dragStartImgX, pos.y - interaction.dragStartImgY) > 0.25) {
        interaction.dragDirty = true;
      }
      interaction.cursorImagePos = pos;
      updateCoordsPill();
      scheduleRender();
      return;
    }

    interaction.cursorImagePos = pos;
    const hit = findHitMarker(file, pos);
    const nextHoverId = hit ? hit.id : null;
    if (nextHoverId !== interaction.hoveredMarkerId) {
      interaction.hoveredMarkerId = nextHoverId;
      updateCursor();
      scheduleRender();
    }
    updateCoordsPill();
  });

  function handlePointerEnd(e) {
    const file = getActiveFile();

    // A stray button release while another button remains held must not end the active gesture,
    // but once all buttons are released (e.buttons === 0), always settle the active state.
    if (e.type === 'pointerup' && e.buttons !== 0) {
      if (interaction.rightDown && e.button !== 2) return;
      if (interaction.isDraggingMarker && e.button !== 0) return;
    }

    if (interaction.rightDown) {
      const wasClick = !interaction.rightMoved;
      interaction.rightDown = false;
      interaction.rightMoved = false;
      interaction.isPanning = false;
      try { dom.canvas.releasePointerCapture(e.pointerId); } catch (_) {}
      updateCursor();

      if (wasClick && file && e.button === 2) {
        const pos = screenToImage(e.clientX, e.clientY);
        const hit = findHitMarker(file, pos);
        if (hit) deleteSpecificMarker(file, hit);
      }
      return;
    }

    if (interaction.isPanning) {
      interaction.isPanning = false;
      interaction.panPointerId = null;
      try { dom.canvas.releasePointerCapture(e.pointerId); } catch (_) {}
      updateCursor();
    }

    if (interaction.isDraggingMarker) {
      if (file && interaction.dragDirty && interaction.dragSnapshot) {
        pushHistory(file, interaction.dragSnapshot);
      }
      interaction.isDraggingMarker = false;
      interaction.dragPointerId = null;
      interaction.draggedMarker = null;
      interaction.dragSnapshot = null;
      interaction.dragDirty = false;
      try { dom.canvas.releasePointerCapture(e.pointerId); } catch (_) {}
      updateCursor();
    }
  }

  dom.canvas.addEventListener('pointerup', handlePointerEnd);
  dom.canvas.addEventListener('pointercancel', handlePointerEnd);

  dom.canvas.addEventListener('pointerleave', () => {
    if (!interaction.isDraggingMarker && !interaction.isPanning) {
      interaction.cursorImagePos = null;
      if (interaction.hoveredMarkerId !== null) {
        interaction.hoveredMarkerId = null;
        scheduleRender();
      }
      updateCoordsPill();
    }
  });

  dom.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  dom.mainView.addEventListener(
    'wheel',
    (e) => {
      const file = getActiveFile();
      if (!file) return;
      e.preventDefault();
      const rect = dom.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const rawDelta = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * 120 : e.deltaY;
      const delta = Math.max(-120, Math.min(120, rawDelta));
      const factor = Math.pow(1.0018, -delta);
      zoomAroundPoint(factor, sx, sy);
    },
    { passive: false }
  );

  // =========================================================================
  // Keyboard Shortcuts
  // =========================================================================
  function isEditableTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Shift') {
      interaction.shiftPressed = true;
      if (interaction.hoveredMarkerId != null) {
        updateCursor();
        scheduleRender();
      }
    }

    if (isEditableTarget(e.target)) return;

    const mod = e.ctrlKey || e.metaKey;

    // Undo / Redo
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
      return;
    }

    // Space for pan (do not hijack native button/link/summary/tab activation)
    if (e.code === 'Space' && !e.repeat) {
      if (e.target && typeof e.target.closest === 'function' && e.target.closest('button, a, summary, [role="tab"], [role="button"]')) {
        return;
      }
      e.preventDefault();
      interaction.spacePressed = true;
      updateCursor();
      return;
    }

    // Number keys 1-9: switch active class
    if (!mod && !e.altKey && /^[1-9]$/.test(e.key)) {
      const idx = parseInt(e.key, 10) - 1;
      if (idx < state.classes.length) {
        e.preventDefault();
        selectClass(state.classes[idx].id);
      }
      return;
    }

    // 0: fit view
    if (!mod && !e.altKey && e.key === '0') {
      e.preventDefault();
      fitView();
      return;
    }

    // + / - zoom
    if (!mod && (e.key === '+' || e.key === '=')) {
      e.preventDefault();
      zoomAroundPoint(1.2, viewport.width / 2, viewport.height / 2);
      return;
    }
    if (!mod && (e.key === '-' || e.key === '_')) {
      e.preventDefault();
      zoomAroundPoint(1 / 1.2, viewport.width / 2, viewport.height / 2);
      return;
    }

    // Delete / Backspace: remove selected marker or last placed marker
    if (e.key === 'Delete' || e.key === 'Backspace') {
      const file = getActiveFile();
      if (!file || file.annotations.length === 0) return;
      e.preventDefault();
      pushHistory(file);
      if (file.selectedId != null && file.annotations.some((a) => a.id === file.selectedId)) {
        file.annotations = file.annotations.filter((a) => a.id !== file.selectedId);
        file.selectedId = null;
      } else {
        file.annotations.pop();
      }
      updateDynamicCountsUI();
      scheduleRender();
      return;
    }

    // Escape: deselect marker
    if (e.key === 'Escape') {
      const file = getActiveFile();
      if (file && file.selectedId != null) {
        file.selectedId = null;
        scheduleRender();
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      interaction.spacePressed = false;
      updateCursor();
    }
    if (e.key === 'Shift') {
      interaction.shiftPressed = false;
      if (interaction.hoveredMarkerId != null) {
        updateCursor();
        scheduleRender();
      }
    }
  });

  window.addEventListener('blur', () => {
    interaction.spacePressed = false;
    interaction.shiftPressed = false;
    interaction.isPanning = false;
    interaction.rightDown = false;
    interaction.rightMoved = false;
    if (interaction.isDraggingMarker) {
      // Commit a drag that lost its pointerup so history/persistence stay consistent
      const f = getActiveFile();
      if (f && interaction.dragDirty && interaction.dragSnapshot) pushHistory(f, interaction.dragSnapshot);
      interaction.draggedMarker = null;
      interaction.dragSnapshot = null;
      interaction.dragDirty = false;
    }
    interaction.isDraggingMarker = false;
    updateCursor();
  });

  // =========================================================================
  // UI Control Event Bindings
  // =========================================================================
  dom.fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFiles(e.target.files);
    }
  });

  dom.addFilesBtn.addEventListener('click', () => dom.fileInput.click());
  dom.drawerAddFilesBtn.addEventListener('click', () => dom.fileInput.click());
  dom.emptyUploadBtn.addEventListener('click', () => dom.fileInput.click());
  dom.clearAllFilesBtn.addEventListener('click', clearAllFiles);

  dom.undoBtn.addEventListener('click', undo);
  dom.redoBtn.addEventListener('click', redo);

  // Right drawer settings steppers & toggles
  dom.radiusInput.addEventListener('input', () => {
    const v = parseInt(dom.radiusInput.value, 10);
    if (!Number.isFinite(v)) return;
    state.radius = clamp(v, 2, 100);
    savePrefs();
    scheduleRender();
  });

  dom.thicknessInput.addEventListener('input', () => {
    const v = parseInt(dom.thicknessInput.value, 10);
    if (!Number.isFinite(v)) return;
    state.thickness = clamp(v, 1, 20);
    savePrefs();
    scheduleRender();
  });

  dom.opacityInput.addEventListener('input', () => {
    const v = parseInt(dom.opacityInput.value, 10);
    if (!Number.isFinite(v)) return;
    state.opacity = clamp(v, 10, 100);
    savePrefs();
    scheduleRender();
  });

  dom.optShowLabels.addEventListener('change', () => {
    state.showLabels = dom.optShowLabels.checked;
    savePrefs();
    scheduleRender();
  });

  if (dom.optShowHelp) {
    dom.optShowHelp.addEventListener('change', () => {
      state.showHelp = dom.optShowHelp.checked;
      applyHelpVisibility();
      savePrefs();
    });
  }

  if (dom.rightDrawer) {
    dom.rightDrawer.addEventListener('t3:tabchange', () => {
      if (window.KonLabT3 && typeof window.KonLabT3.hideHelpTooltip === 'function') {
        window.KonLabT3.hideHelpTooltip();
      }
    });
  }

  dom.jpegQualityInput.addEventListener('input', () => {
    const v = parseInt(dom.jpegQualityInput.value, 10);
    if (!Number.isFinite(v)) return;
    state.jpegQuality = clamp(v, 50, 100);
    savePrefs();
  });

  dom.optSummary.addEventListener('change', () => {
    state.exportWithSummary = dom.optSummary.checked;
    savePrefs();
  });

  // Show the clamped value in the field after an out-of-range / empty entry.
  [
    [dom.radiusInput, () => state.radius],
    [dom.thicknessInput, () => state.thickness],
    [dom.opacityInput, () => state.opacity],
    [dom.jpegQualityInput, () => state.jpegQuality]
  ].forEach(([input, getValue]) => {
    const sync = () => { input.value = String(getValue()); };
    input.addEventListener('change', sync);
    input.addEventListener('blur', sync);
  });

  // Right drawer settings actions & persistent export footer
  dom.actionFitBtn.addEventListener('click', () => fitView());
  dom.actionClearMarkersBtn.addEventListener('click', clearActiveFileMarkers);
  dom.exportCsvBtn.addEventListener('click', handleExportCsv);
  dom.exportJpgBtn.addEventListener('click', handleExportSingle);
  dom.exportAllJpgBtn.addEventListener('click', handleExportAll);

  // Class Manager add & reset
  dom.resetClassesBtn.addEventListener('click', resetDefaultClasses);

  dom.newColorPicker.addEventListener('input', () => {
    const hex = dom.newColorPicker.value.toLowerCase();
    dom.newClassPresets.querySelectorAll('.ta-preset-dot').forEach((d) => {
      d.classList.toggle('selected', d.dataset.color === hex);
    });
  });

  function addNewClass() {
    if (state.classes.length >= MAX_CLASSES) {
      notify(`クラスは最大 ${MAX_CLASSES} 件まで登録できます`, 'warn');
      return;
    }
    const color = dom.newColorPicker.value.toLowerCase();
    const rawName = (dom.newClassName.value || '').trim();
    const id = `cls_${state.nextClassSeq++}`;
    const name = rawName || `Class ${state.classes.length + 1}`;
    state.classes.push({ id, color, name, visible: true });
    state.activeClassId = id;
    dom.newClassName.value = '';
    savePrefs();
    updateAllUI();
    scheduleSessionSave();
    notify(`クラス「${name}」を追加しました`, 'success');
  }

  dom.confirmAddColorBtn.addEventListener('click', addNewClass);
  dom.newClassName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addNewClass();
    }
  });

  // Zoom bar controls
  dom.zoomOutBtn.addEventListener('click', () => {
    zoomAroundPoint(1 / 1.2, viewport.width / 2, viewport.height / 2);
  });
  dom.zoomInBtn.addEventListener('click', () => {
    zoomAroundPoint(1.2, viewport.width / 2, viewport.height / 2);
  });
  dom.zoomFitBtn.addEventListener('click', () => fitView());

  // Theme change re-render (updates canvas frame shadow/border)
  document.addEventListener('konlab:themechange', () => scheduleRender());

  // =========================================================================
  // Boot Initialization
  // =========================================================================
  const DRAWER_COLLAPSE_BELOW = parseInt(document.documentElement.dataset.t3DrawerCollapseBelow || '720', 10) || 720;
  let userClosedRightDrawer = false;

  function syncDrawerEdgeHandle() {
    if (!dom.rightDrawer || !dom.drawerEdgeHandle) return;
    dom.drawerEdgeHandle.classList.toggle('hidden', !dom.rightDrawer.classList.contains('collapsed'));
  }

  function collapseRightDrawer() {
    if (!dom.rightDrawer) return;
    const btn = document.querySelector('[data-t3-drawer-toggle="tiffRightDrawer"]');
    if (dom.rightDrawer.contains(document.activeElement) && btn && typeof btn.focus === 'function') {
      btn.focus({ preventScroll: true });
    }
    dom.rightDrawer.classList.add('collapsed');
    dom.rightDrawer.setAttribute('inert', '');
    dom.rightDrawer.inert = true;
    if (btn) {
      btn.classList.remove('active');
      btn.setAttribute('aria-expanded', 'false');
    }
    syncDrawerEdgeHandle();
  }

  function openRightDrawer() {
    if (!dom.rightDrawer) return;
    dom.rightDrawer.classList.remove('collapsed');
    dom.rightDrawer.removeAttribute('inert');
    dom.rightDrawer.inert = false;
    const btn = document.querySelector('[data-t3-drawer-toggle="tiffRightDrawer"]');
    if (btn) {
      btn.classList.add('active');
      btn.setAttribute('aria-expanded', 'true');
    }
    syncDrawerEdgeHandle();
    window.dispatchEvent(new Event('resize'));
  }

  function initRightDrawerDefaultState() {
    if (!dom.rightDrawer) return;
    if (window.innerWidth <= DRAWER_COLLAPSE_BELOW) collapseRightDrawer();
    else syncDrawerEdgeHandle();

    // Keep the right-edge reopen tab synchronized with drawer collapsed state.
    if (typeof MutationObserver === 'function') {
      new MutationObserver(syncDrawerEdgeHandle).observe(dom.rightDrawer, {
        attributes: true,
        attributeFilter: ['class']
      });
    }

    if (dom.drawerEdgeHandle) {
      dom.drawerEdgeHandle.addEventListener('click', () => {
        userClosedRightDrawer = false;
        const toggleBtn = document.querySelector('[data-t3-drawer-toggle="tiffRightDrawer"]');
        if (toggleBtn) toggleBtn.click();
        else openRightDrawer();
      });
    }

    // Track explicit user close/open so widening auto-reopens unless the user closed the docked drawer.
    document.addEventListener('click', (e) => {
      const toggle = e.target.closest('[data-t3-drawer-toggle="tiffRightDrawer"]');
      const closeBtn = e.target.closest('#tiffRightDrawer [data-t3-drawer-close]');
      if (!toggle && !closeBtn) return;
      queueMicrotask(() => {
        const isCollapsed = dom.rightDrawer.classList.contains('collapsed');
        if (!isCollapsed) {
          userClosedRightDrawer = false;
        } else if (window.innerWidth > DRAWER_COLLAPSE_BELOW) {
          userClosedRightDrawer = true;
        }
      });
    });

    // Fold on narrow viewports; auto-reopen when widening unless explicitly closed by the user.
    if (typeof window.matchMedia === 'function') {
      const mq = window.matchMedia(`(max-width: ${DRAWER_COLLAPSE_BELOW}px)`);
      const onChange = (ev) => {
        if (ev.matches) {
          collapseRightDrawer();
        } else if (!userClosedRightDrawer) {
          openRightDrawer();
        }
      };
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
      else if (typeof mq.addListener === 'function') mq.addListener(onChange);
    }
  }

  async function init() {
    initRightDrawerDefaultState();
    loadPrefs();
    initNewClassPresetSwatches();

    if (window.KonLabT3 && typeof window.KonLabT3.initWindowDropOverlay === 'function') {
      window.KonLabT3.initWindowDropOverlay((files) => handleFiles(files));
    }

    let resizeRaf = 0;
    const scheduleCanvasResize = () => {
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        resizeCanvas();
      });
    };
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(scheduleCanvasResize);
      ro.observe(dom.mainView);
    }
    window.addEventListener('resize', scheduleCanvasResize);
    window.addEventListener('pagehide', () => {
      // Synchronous localStorage snapshot first: an async IndexedDB write may not finish during unload.
      if (!sessionCleared) {
        saveQuickStateNow();
        if (sessionSaveTimer !== null) {
          clearTimeout(sessionSaveTimer);
          sessionSaveTimer = null;
          saveSessionToCache().catch(() => {});
        }
      }
      if (bitmapCache && typeof bitmapCache.clear === 'function') {
        bitmapCache.clear();
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && !sessionCleared) saveQuickStateNow();
    });
    document.addEventListener('konlab:cachetoggle', (ev) => {
      if (ev && ev.detail && ev.detail.enabled) {
        saveSessionImmediately();
      } else {
        if (sessionSaveTimer !== null) {
          clearTimeout(sessionSaveTimer);
          sessionSaveTimer = null;
        }
        removeQuickState();
      }
    });
    document.addEventListener('konlab:cacheclear', () => {
      sessionCleared = true;
      quickSaveQueued = false;
      if (sessionSaveTimer !== null) {
        clearTimeout(sessionSaveTimer);
        sessionSaveTimer = null;
      }
      removeQuickState();
    });

    resizeCanvas();
    updateAllUI();

    if (!isSessionCacheEnabled()) removeQuickState();
    await restoreSessionFromCache();
  }

  init();
})();
