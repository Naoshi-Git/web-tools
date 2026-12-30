// CANONICAL T3 DESIGN SYSTEM (SSOT: Naoshi-Git/web-tools) — one-way sync source for web-tools-private.
/**
 * Web Tools Unified T3 UI Runtime v3.5.1
 * - Theme management (Light / Dark / System) persisted under `konlab-theme`
 * - Resizable left sidebar (`t3-sidebar-width`) & docked right drawer (`t3-right-drawer-width`)
 * - Compact floating tool settings popover (`data-t3-popover-toggle`) with dynamic right-drawer inset
 * - Docked right side tab drawer (`data-t3-drawer-toggle` + `data-t3-tabs`)
 * - Unified `?` beginner help tooltip system (`[data-t3-help]`)
 * - Built-in T3 Settings Modal (theme, IndexedDB cache management, sidebar reset, version & copyright)
 * - IndexedDB + LRU memory cache (`KonLabT3.Cache`, `KonLabT3.createLRUMap`)
 * - Toast notifications, number steppers, full-window drag & drop overlay
 */
(function (global) {
  'use strict';

  const SUITE_VERSION = '3.5.1';
  const COPYRIGHT = '© 2026 Naoshi';
  const THEME_KEY = 'konlab-theme';
  const SIDEBAR_W_KEY = 't3-sidebar-width';
  const RIGHT_DRAWER_W_KEY = 't3-right-drawer-width';
  const CACHE_ENABLED_KEY = 't3-cache-enabled';

  const SUN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>';
  const MOON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';
  const MONITOR_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></svg>';

  /* ========================================================================
     Theme Management
     ======================================================================== */
  function resolveTheme(mode) {
    if (mode === 'light' || mode === 'dark') return mode;
    return global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }

  function getSavedThemeMode() {
    try {
      return localStorage.getItem(THEME_KEY) || 'system';
    } catch (_) {
      return 'system';
    }
  }

  let themeTransitionRaf = 0;
  function applyTheme(mode) {
    const root = document.documentElement;
    const prevTheme = root.getAttribute('data-theme');
    const resolved = resolveTheme(mode);
    if (prevTheme && prevTheme !== resolved) {
      root.classList.add('t3-no-transitions');
      if (themeTransitionRaf) cancelAnimationFrame(themeTransitionRaf);
      themeTransitionRaf = requestAnimationFrame(() => {
        themeTransitionRaf = requestAnimationFrame(() => {
          root.classList.remove('t3-no-transitions');
          themeTransitionRaf = 0;
        });
      });
    }
    root.setAttribute('data-theme', resolved);
    root.setAttribute('data-theme-mode', mode);
    updateThemeButtons(resolved, mode);
    document.dispatchEvent(new CustomEvent('konlab:themechange', { detail: { theme: resolved, mode } }));
    return resolved;
  }

  function setTheme(mode) {
    try {
      localStorage.setItem(THEME_KEY, mode);
    } catch (_) {
      // ignore storage errors
    }
    return applyTheme(mode);
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || resolveTheme(getSavedThemeMode());
    return setTheme(current === 'dark' ? 'light' : 'dark');
  }

  function cycleTheme() {
    const mode = getSavedThemeMode();
    const next = mode === 'light' ? 'dark' : mode === 'dark' ? 'system' : 'light';
    setTheme(next);
    const labels = { light: 'ライト', dark: 'ダーク', system: 'システム連動' };
    showToast(`テーマ: ${labels[next]}`, 'info', 1600);
    return next;
  }

  function updateThemeButtons(resolved, mode) {
    document.querySelectorAll('[data-t3-theme-toggle]').forEach((btn) => {
      btn.setAttribute('aria-label', resolved === 'dark' ? 'ライトモードに切替' : 'ダークモードに切替');
      btn.setAttribute('title', resolved === 'dark' ? 'ライトモードに切替' : 'ダークモードに切替');
      const iconHost = btn.querySelector('[data-theme-icon]') || btn;
      iconHost.innerHTML = resolved === 'dark' ? SUN_SVG : MOON_SVG;
    });
    document.querySelectorAll('[data-t3-theme-cycle]').forEach((btn) => {
      const tip = mode === 'light' ? 'テーマ: ライト（クリックでダーク）'
        : mode === 'dark' ? 'テーマ: ダーク（クリックで自動）'
        : 'テーマ: 自動（クリックでライト）';
      btn.setAttribute('aria-label', tip);
      btn.setAttribute('title', tip);
      const iconHost = btn.querySelector('[data-theme-icon]') || btn;
      iconHost.innerHTML = mode === 'light' ? SUN_SVG : mode === 'dark' ? MOON_SVG : MONITOR_SVG;
    });
    document.querySelectorAll('[data-t3-theme-seg]').forEach((seg) => {
      seg.querySelectorAll('[data-theme-val]').forEach((el) => {
        const isOn = el.getAttribute('data-theme-val') === mode;
        el.classList.toggle('active', isOn);
        if (el.getAttribute('role') === 'radio') {
          el.setAttribute('aria-checked', String(isOn));
          el.setAttribute('tabindex', isOn ? '0' : '-1');
        } else {
          el.setAttribute('aria-pressed', String(isOn));
        }
      });
    });
  }

  function initTheme() {
    applyTheme(getSavedThemeMode());
    if (global.matchMedia) {
      const mq = global.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => {
        if (getSavedThemeMode() === 'system') applyTheme('system');
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
    }
    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-t3-theme-toggle]')) {
        toggleTheme();
        return;
      }
      if (e.target.closest('[data-t3-theme-cycle]')) {
        cycleTheme();
        return;
      }
      const segBtn = e.target.closest('[data-t3-theme-seg] [data-theme-val]');
      if (segBtn) {
        setTheme(segBtn.getAttribute('data-theme-val'));
      }
    });
  }

  /* ========================================================================
     IndexedDB + LRU Memory Cache
     ======================================================================== */
  const IDB_NAME = 'webtools-cache-v1';
  const IDB_STORE = 'entries';
  const MAX_CACHE_BYTES = 80 * 1024 * 1024; // 80 MB soft cap

  function isCacheEnabled() {
    try {
      const v = localStorage.getItem(CACHE_ENABLED_KEY);
      return v === null ? true : v === '1';
    } catch (_) {
      return true;
    }
  }

  function setCacheEnabled(enabled) {
    try {
      localStorage.setItem(CACHE_ENABLED_KEY, enabled ? '1' : '0');
    } catch (_) {
      // ignore
    }
    document.dispatchEvent(new CustomEvent('konlab:cachetoggle', { detail: { enabled: !!enabled } }));
  }

  let dbPromise = null;
  function openDB() {
    if (dbPromise) return dbPromise;
    if (!global.indexedDB) return Promise.resolve(null);
    dbPromise = new Promise((resolve) => {
      try {
        const req = global.indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => { dbPromise = null; resolve(null); };
        req.onblocked = () => { dbPromise = null; resolve(null); };
      } catch (_) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  function estimateSize(value) {
    if (value == null) return 0;
    if (value instanceof Blob) return value.size;
    if (value instanceof ArrayBuffer) return value.byteLength;
    if (ArrayBuffer.isView(value)) return value.byteLength;
    try {
      return new Blob([JSON.stringify(value)]).size;
    } catch (_) {
      return 1024;
    }
  }

  const Cache = {
    isEnabled: isCacheEnabled,
    setEnabled: setCacheEnabled,

    async get(key) {
      if (!isCacheEnabled()) return null;
      const db = await openDB();
      if (!db) return null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const req = tx.objectStore(IDB_STORE).get(key);
          req.onsuccess = () => resolve(req.result ? req.result.value : null);
          req.onerror = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
    },

    /** 値を読み出さずに、残っているかだけを確かめる */
    async has(key) {
      const db = isCacheEnabled() ? await openDB() : null;
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).count(key);
          req.onsuccess = () => resolve(req.result > 0);
          req.onerror = () => resolve(false);
        } catch (_) {
          resolve(false);
        }
      });
    },

    async set(key, value, opts = {}) {
      if (!isCacheEnabled()) return false;
      const db = await openDB();
      if (!db) return false;
      const size = typeof opts.sizeBytes === 'number' ? opts.sizeBytes : estimateSize(value);
      if (size > MAX_CACHE_BYTES) return false;
      const record = { key, value, size, updatedAt: Date.now() };
      const ok = await new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(record);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);   // 容量不足など、確定の段階での失敗
        } catch (_) {
          resolve(false);
        }
      });
      if (ok) await Cache._evictIfNeeded();
      return ok;
    },

    async del(key) {
      const db = await openDB();
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).delete(key);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);   // 容量不足など、確定の段階での失敗
        } catch (_) {
          resolve(false);
        }
      });
    },

    async clear() {
      const db = await openDB();
      let ok = false;
      if (db) {
        ok = await new Promise((resolve) => {
          try {
            const tx = db.transaction(IDB_STORE, 'readwrite');
            tx.objectStore(IDB_STORE).clear();
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);   // 容量不足など、確定の段階での失敗
          } catch (_) {
            resolve(false);
          }
        });
      }
      try {
        localStorage.removeItem('tiff-annotator-quick-state-v1');
      } catch (_) {}
      try {
        for (let i = sessionStorage.length - 1; i >= 0; i--) {
          const k = sessionStorage.key(i);
          if (k && k.endsWith(':pending-workspace')) sessionStorage.removeItem(k);
        }
      } catch (_) {}
      try {
        document.dispatchEvent(new CustomEvent('konlab:cacheclear'));
      } catch (_) {}
      return ok;
    },

    async getStats() {
      const db = await openDB();
      if (!db) return { count: 0, totalBytes: 0 };
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const req = tx.objectStore(IDB_STORE).openCursor();
          let count = 0;
          let totalBytes = 0;
          req.onsuccess = (e) => {
            const cursor = e.target.result;
            if (cursor) {
              count += 1;
              totalBytes += (cursor.value && cursor.value.size) || 0;
              cursor.continue();
            } else {
              resolve({ count, totalBytes });
            }
          };
          req.onerror = () => resolve({ count: 0, totalBytes: 0 });
        } catch (_) {
          resolve({ count: 0, totalBytes: 0 });
        }
      });
    },

    async _evictIfNeeded() {
      const db = await openDB();
      if (!db) return;
      const rows = await new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const req = tx.objectStore(IDB_STORE).openCursor();
          const metas = [];
          req.onsuccess = (e) => {
            const cursor = e.target.result;
            if (cursor) {
              const v = cursor.value || {};
              metas.push({ key: v.key, size: v.size || 0, updatedAt: v.updatedAt || 0 });
              cursor.continue();
            } else {
              resolve(metas);
            }
          };
          req.onerror = () => resolve([]);
        } catch (_) {
          resolve([]);
        }
      });
      let total = rows.reduce((s, r) => s + r.size, 0);
      if (total <= MAX_CACHE_BYTES) return;
      rows.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
      const toDelete = [];
      for (const r of rows) {
        if (total <= MAX_CACHE_BYTES * 0.8) break;
        toDelete.push(r.key);
        total -= r.size || 0;
      }
      if (!toDelete.length) return;
      await new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          const store = tx.objectStore(IDB_STORE);
          toDelete.forEach((k) => store.delete(k));
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch (_) {
          resolve();
        }
      });
    }
  };

  function createLRUMap(maxEntries = 32, onEvict = null) {
    const map = new Map();
    return {
      get(key) {
        if (!map.has(key)) return undefined;
        const val = map.get(key);
        map.delete(key);
        map.set(key, val);
        return val;
      },
      set(key, val) {
        if (map.has(key)) {
          map.delete(key);
        } else if (map.size >= maxEntries) {
          const oldestKey = map.keys().next().value;
          const oldestVal = map.get(oldestKey);
          map.delete(oldestKey);
          if (typeof onEvict === 'function') onEvict(oldestKey, oldestVal);
        }
        map.set(key, val);
      },
      has(key) {
        return map.has(key);
      },
      keys() {
        return map.keys();
      },
      [Symbol.iterator]() {
        return map[Symbol.iterator]();
      },
      delete(key) {
        if (!map.has(key)) return false;
        const val = map.get(key);
        const ok = map.delete(key);
        if (ok && typeof onEvict === 'function') onEvict(key, val);
        return ok;
      },
      clear() {
        if (typeof onEvict === 'function') {
          map.forEach((v, k) => onEvict(k, v));
        }
        map.clear();
      },
      get size() {
        return map.size;
      }
    };
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  /* ========================================================================
     Toasts & Steppers
     ======================================================================== */
  function showToast(message, type = 'info', duration = 2600) {
    let container = document.querySelector('.t3-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.className = 't3-toast-container';
      container.setAttribute('role', 'status');
      container.setAttribute('aria-live', 'polite');
      container.setAttribute('aria-relevant', 'additions');
      document.body.appendChild(container);
    }
    // Cap visible stack at 4 toasts so rapid actions never flood mobile viewports.
    while (container.children.length >= 4) {
      container.firstElementChild.remove();
    }
    const toast = document.createElement('div');
    toast.className = 't3-toast';
    toast.dataset.type = type;
    toast.title = 'クリックで閉じる';
    const dot = document.createElement('span');
    dot.className = 't3-toast-dot';
    const text = document.createElement('span');
    text.textContent = message;
    toast.appendChild(dot);
    toast.appendChild(text);
    container.appendChild(toast);
    let dismissed = false;
    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(6px)';
      toast.style.transition = 'opacity 0.16s ease, transform 0.16s ease';
      setTimeout(() => toast.remove(), 180);
    };
    const timer = setTimeout(dismiss, duration);
    toast.addEventListener('click', () => {
      clearTimeout(timer);
      dismiss();
    });
  }

  function initSteppers(root = document) {
    root.querySelectorAll('.t3-stepper').forEach((stepper) => {
      if (stepper.dataset.bound) return;
      stepper.dataset.bound = '1';
      const input = stepper.querySelector('input[type="number"]');
      const decBtn = stepper.querySelector('[data-step="-1"]');
      const incBtn = stepper.querySelector('[data-step="1"]');
      if (!input) return;

      const stepVal = (dir) => {
        const step = parseFloat(input.step) || 1;
        const min = input.min !== '' ? parseFloat(input.min) : -Infinity;
        const max = input.max !== '' ? parseFloat(input.max) : Infinity;
        const cur = parseFloat(input.value);
        const base = Number.isFinite(cur) ? cur : 0;
        const decimals = (String(step).split('.')[1] || '').length;
        const next = Math.min(max, Math.max(min, Number((base + dir * step).toFixed(decimals))));
        if (String(next) !== String(input.value)) {
          input.value = String(next);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
      };

      if (decBtn) decBtn.addEventListener('click', () => stepVal(-1));
      if (incBtn) incBtn.addEventListener('click', () => stepVal(1));
    });
  }

  /* ========================================================================
     Sidebar Toggle + Drag Resize
     ======================================================================== */
  const MOBILE_SIDEBAR_MAX = 860;
  const MOBILE_DRAWER_MAX = 960;

  function getDrawerCollapseBreakpoint() {
    const raw = parseInt(document.documentElement.dataset.t3DrawerCollapseBelow || '', 10);
    return Number.isFinite(raw) && raw > 0 ? raw : MOBILE_DRAWER_MAX;
  }

  function isMobileDrawer() {
    return global.innerWidth <= getDrawerCollapseBreakpoint();
  }

  // Restore the persisted sidebar width as early as possible (before the registry
  // render) so the layout does not jump. The inline <head> script does the same.
  function restoreSavedSidebarWidth() {
    try {
      const saved = parseInt(localStorage.getItem(SIDEBAR_W_KEY) || '', 10);
      if (Number.isFinite(saved) && saved >= 192 && saved <= 400) {
        document.documentElement.style.setProperty('--t3-sidebar-w', `${saved}px`);
      }
    } catch (_) {
      // ignore
    }
  }

  function setSidebarWidth(px) {
    const clamped = Math.min(400, Math.max(192, Math.round(px)));
    document.documentElement.style.setProperty('--t3-sidebar-w', `${clamped}px`);
    try {
      localStorage.setItem(SIDEBAR_W_KEY, String(clamped));
    } catch (_) {
      // ignore
    }
    global.dispatchEvent(new Event('resize'));
  }

  // The default width (272px) lives only in tokens.css (--t3-sidebar-w);
  // resetting simply drops the inline override.
  function resetSidebarWidth() {
    document.documentElement.style.removeProperty('--t3-sidebar-w');
    try {
      localStorage.removeItem(SIDEBAR_W_KEY);
    } catch (_) {
      // ignore
    }
    const sidebar = document.querySelector('.t3-sidebar');
    if (sidebar) sidebar.classList.remove('collapsed');
    global.dispatchEvent(new Event('resize'));
  }

  function setInert(el, on) {
    if (!el) return;
    if (on) {
      el.setAttribute('inert', '');
      el.inert = true;
    } else {
      el.removeAttribute('inert');
      el.inert = false;
    }
  }

  const sidebarCtl = { bound: false, sidebar: null, backdrop: null };

  function isMobileSidebar() {
    return global.innerWidth <= MOBILE_SIDEBAR_MAX;
  }

  function isSidebarOpen(sidebar) {
    return isMobileSidebar()
      ? sidebar.classList.contains('mobile-open')
      : !sidebar.classList.contains('collapsed');
  }

  // Keep inert / aria-expanded / backdrop consistent with the current state & breakpoint.
  function syncSidebarState() {
    const sidebar = document.querySelector('.t3-sidebar');
    if (!sidebar) return;
    if (!sidebar.id) sidebar.id = 't3-sidebar';
    if (!isMobileSidebar() && sidebar.classList.contains('mobile-open')) {
      sidebar.classList.remove('mobile-open');
    }
    const open = isSidebarOpen(sidebar);
    const isResizing = sidebar.classList.contains('resizing');
    if (!open && !isResizing && sidebar.contains(document.activeElement)) {
      const outsideToggle =
        document.querySelector('.t3-topbar [data-t3-sidebar-toggle]') ||
        Array.from(document.querySelectorAll('[data-t3-sidebar-toggle]')).find((b) => !sidebar.contains(b));
      if (outsideToggle) outsideToggle.focus({ preventScroll: true });
    }
    if (!isResizing) {
      setInert(sidebar, !open);
    }
    if (sidebarCtl.backdrop) {
      sidebarCtl.backdrop.classList.toggle('visible', isMobileSidebar() && sidebar.classList.contains('mobile-open'));
    }
    document.querySelectorAll('[data-t3-sidebar-toggle]').forEach((btn) => {
      btn.setAttribute('aria-expanded', String(open));
      btn.setAttribute('aria-controls', sidebar.id);
    });
  }

  function closeMobileSidebar() {
    const sidebar = document.querySelector('.t3-sidebar');
    if (!sidebar) return false;
    const wasOpen = sidebar.classList.contains('mobile-open');
    sidebar.classList.remove('mobile-open');
    syncSidebarState();
    return wasOpen;
  }

  function toggleSidebar() {
    const sidebar = document.querySelector('.t3-sidebar');
    if (!sidebar) return;
    if (isMobileSidebar()) {
      const willOpen = !sidebar.classList.contains('mobile-open');
      if (willOpen) {
        // Mutual exclusion on narrow screens: only one overlay surface open at a time.
        closeAllPopovers(false);
        if (isMobileDrawer()) collapseAllDrawers(true);
      }
      sidebar.classList.toggle('mobile-open', willOpen);
    } else {
      sidebar.classList.toggle('collapsed');
    }
    syncSidebarState();
    global.dispatchEvent(new Event('resize'));
  }

  function ensureSidebarResizer(sidebar) {
    let resizer = sidebar.querySelector('.t3-sidebar-resizer');
    if (resizer) return resizer;
    resizer = document.createElement('div');
    resizer.className = 't3-sidebar-resizer';
    resizer.setAttribute('role', 'separator');
    resizer.setAttribute('aria-orientation', 'vertical');
    resizer.setAttribute('title', 'ドラッグで幅を変更（ダブルクリックでリセット）');
    sidebar.appendChild(resizer);

    let dragging = false;
    let startX = 0;
    let startW = 272;

    resizer.addEventListener('pointerdown', (e) => {
      if (isMobileSidebar()) return;
      dragging = true;
      startX = e.clientX;
      startW = sidebar.getBoundingClientRect().width;
      sidebar.classList.add('resizing');
      document.body.style.cursor = 'col-resize';
      resizer.setPointerCapture(e.pointerId);
      e.preventDefault();
    });

    resizer.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const nextW = startW + (e.clientX - startX);
      if (nextW < 130) {
        sidebar.classList.add('collapsed');
        syncSidebarState();
        return;
      }
      sidebar.classList.remove('collapsed');
      syncSidebarState();
      const clamped = Math.min(400, Math.max(192, Math.round(nextW)));
      document.documentElement.style.setProperty('--t3-sidebar-w', `${clamped}px`);
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      sidebar.classList.remove('resizing');
      document.body.style.cursor = '';
      syncSidebarState();
      if (!sidebar.classList.contains('collapsed')) {
        const w = Math.round(sidebar.getBoundingClientRect().width);
        if (w >= 192 && w <= 400) setSidebarWidth(w);
      } else {
        global.dispatchEvent(new Event('resize'));
      }
    };

    resizer.addEventListener('pointerup', endDrag);
    resizer.addEventListener('pointercancel', endDrag);
    resizer.addEventListener('dblclick', () => {
      resetSidebarWidth();
      syncSidebarState();
      showToast('サイドバー幅をリセットしました', 'info', 1600);
    });
    return resizer;
  }

  // Idempotent: safe to call again after the sidebar markup is re-rendered.
  function initSidebarToggleAndResize() {
    const sidebar = document.querySelector('.t3-sidebar');
    if (!sidebar) return;
    restoreSavedSidebarWidth();
    if (!sidebar.id) sidebar.id = 't3-sidebar';
    ensureSidebarResizer(sidebar);

    if (!sidebarCtl.bound) {
      sidebarCtl.bound = true;
      const sbCollapseBelow = parseInt(document.documentElement.dataset.t3SidebarCollapseBelow || '', 10);
      if (Number.isFinite(sbCollapseBelow) && global.innerWidth <= sbCollapseBelow) {
        sidebar.classList.add('collapsed');
      }
      global.requestAnimationFrame(() => global.requestAnimationFrame(() => {
        document.documentElement.classList.remove('t3-init-sidebar-collapsed');
      }));
      let backdrop = document.querySelector('.t3-sidebar-backdrop');
      if (!backdrop) {
        backdrop = document.createElement('div');
        backdrop.className = 't3-sidebar-backdrop';
        document.body.appendChild(backdrop);
      }
      sidebarCtl.backdrop = backdrop;
      backdrop.addEventListener('click', closeMobileSidebar);

      // Delegated so toggles that are re-rendered (or added later) keep working.
      document.addEventListener('click', (e) => {
        if (e.target.closest('[data-t3-sidebar-toggle]')) toggleSidebar();
      });

      let wasMobile = isMobileSidebar();
      let sidebarResizeRaf = 0;
      global.addEventListener('resize', () => {
        if (sidebarResizeRaf) return;
        sidebarResizeRaf = global.requestAnimationFrame(() => {
          sidebarResizeRaf = 0;
          const nowMobile = isMobileSidebar();
          if (nowMobile !== wasMobile) {
            wasMobile = nowMobile;
            const sb = document.querySelector('.t3-sidebar');
            if (sb && sb.classList.contains('mobile-open')) sb.classList.remove('mobile-open');
          }
          syncSidebarState();
        });
      });

      // Other scripts may flip the sidebar classes directly; keep inert/aria in step.
      if (typeof MutationObserver === 'function') {
        new MutationObserver(syncSidebarState).observe(sidebar, { attributes: true, attributeFilter: ['class'] });
      }
    }
    syncSidebarState();
  }

  /* ========================================================================
     Floating Settings Popover & Docked Right Side Tab Drawer
     ======================================================================== */
  // `data-t3-drawer-max="70vw"` lets one page widen its drawer; without it the shared 440px limit applies.
  // A widened drawer keeps its own saved width so other pages are unaffected.
  function drawerMaxWidth(drawer) {
    const m = /^(\d+)vw$/.exec((drawer && drawer.dataset.t3DrawerMax) || '');
    return m ? Math.max(440, Math.round(global.innerWidth * Number(m[1]) / 100)) : 440;
  }
  function drawerWidthKey(drawer) {
    return drawer.dataset.t3DrawerMax ? `${RIGHT_DRAWER_W_KEY}:wide` : RIGHT_DRAWER_W_KEY;
  }

  function getDrawerTargetWidth(drawer) {
    if (!drawer) return 304;
    const maxW = drawerMaxWidth(drawer);
    const cs = getComputedStyle(drawer);
    const rawVar = cs.getPropertyValue('--t3-right-drawer-w').trim();
    const parsedVar = parseInt(rawVar, 10);
    if (Number.isFinite(parsedVar) && parsedVar >= 240 && parsedVar <= maxW) {
      return parsedVar;
    }
    const rectW = Math.round(drawer.getBoundingClientRect().width);
    if (rectW >= 240 && rectW <= maxW) return rectW;
    return 304;
  }

  function syncPopoverRightOffset(opts) {
    const drawer = document.querySelector('.t3-right-drawer');
    if (!drawer || drawer.classList.contains('collapsed') || isMobileDrawer()) {
      document.documentElement.style.setProperty('--t3-popover-right', '14px');
      return;
    }
    const preferRect = opts && opts.preferRect;
    let drawerW = getDrawerTargetWidth(drawer);
    if (preferRect) {
      const rectW = Math.round(drawer.getBoundingClientRect().width);
      if (rectW >= 240) drawerW = rectW;
    }
    const maxOffset = Math.max(14, global.innerWidth - 260);
    const rightPx = Math.min(drawerW + 14, maxOffset);
    document.documentElement.style.setProperty('--t3-popover-right', `${rightPx}px`);
  }

  // Dim backdrop for the right drawer when it overlays the stage (<= collapse breakpoint).
  let drawerBackdrop = null;
  function syncDrawerBackdrop() {
    const anyOpen = isMobileDrawer() &&
      !!document.querySelector('.t3-right-drawer:not(.collapsed)');
    if (!drawerBackdrop) {
      if (!anyOpen) return;
      drawerBackdrop = document.createElement('div');
      drawerBackdrop.className = 't3-right-drawer-backdrop';
      document.body.appendChild(drawerBackdrop);
      drawerBackdrop.addEventListener('click', () => {
        document.querySelectorAll('.t3-right-drawer:not(.collapsed)').forEach((d) => d.classList.add('collapsed'));
        global.dispatchEvent(new Event('resize'));
      });
    }
    drawerBackdrop.classList.toggle('visible', anyOpen);
  }

  function closeMobileRightDrawers() {
    if (!isMobileDrawer()) return false;
    const open = document.querySelectorAll('.t3-right-drawer:not(.collapsed)');
    if (!open.length) return false;
    open.forEach((d) => d.classList.add('collapsed'));
    global.dispatchEvent(new Event('resize'));
    return true;
  }

  let suppressDrawerFocusRestore = false;

  function closeAllPopovers(restoreFocus) {
    let focusTarget = null;
    document.querySelectorAll('.t3-floating-popover.open').forEach((p) => {
      const hadFocus = p.contains(document.activeElement);
      p.classList.remove('open');
      setInert(p, true);
      const toggleBtn = document.querySelector(`[data-t3-popover-toggle="${p.id}"]`);
      if (toggleBtn) {
        toggleBtn.classList.remove('active');
        toggleBtn.setAttribute('aria-expanded', 'false');
        if (restoreFocus && hadFocus) focusTarget = toggleBtn;
      }
    });
    if (focusTarget && typeof focusTarget.focus === 'function') {
      focusTarget.focus({ preventScroll: true });
    }
  }

  function collapseAllDrawers(skipFocusRestore) {
    const drawers = document.querySelectorAll('.t3-right-drawer:not(.collapsed)');
    if (!drawers.length) return;
    if (skipFocusRestore) suppressDrawerFocusRestore = true;
    drawers.forEach((d) => {
      d.classList.add('collapsed');
      setInert(d, true);
      const toggleBtn = document.querySelector(`[data-t3-drawer-toggle="${d.id}"]`);
      if (toggleBtn) {
        toggleBtn.classList.remove('active');
        toggleBtn.setAttribute('aria-expanded', 'false');
      }
    });
    syncDrawerBackdrop();
    syncPopoverRightOffset();
    if (skipFocusRestore) {
      Promise.resolve().then(() => { suppressDrawerFocusRestore = false; });
    }
  }

  function initPopoversAndDrawers() {

    try {
      document.querySelectorAll('.t3-right-drawer').forEach((d) => {
        if (d.dataset.t3DrawerMax) d.style.setProperty('--t3-right-drawer-max', `max(440px, ${d.dataset.t3DrawerMax})`);
        const saved = parseInt(localStorage.getItem(drawerWidthKey(d)) || '', 10);
        if (!Number.isFinite(saved) || saved < 240 || saved > drawerMaxWidth(d)) return;
        document.documentElement.style.setProperty('--t3-right-drawer-w', `${saved}px`);
        d.style.setProperty('--t3-right-drawer-w', `${saved}px`);
      });
    } catch (_) {
      // ignore
    }

    const collapseBelow = parseInt(document.documentElement.dataset.t3DrawerCollapseBelow || '', 10);
    if (Number.isFinite(collapseBelow) && global.innerWidth <= collapseBelow) {
      document.querySelectorAll('.t3-right-drawer').forEach((drawer) => drawer.classList.add('collapsed'));
    }
    global.requestAnimationFrame(() => global.requestAnimationFrame(() => {
      document.documentElement.classList.remove('t3-init-drawer-collapsed');
    }));

    // Popover toggles (exclusive across popovers, inert when closed, focus restore on close)
    document.querySelectorAll('[data-t3-popover-toggle]').forEach((btn) => {
      const targetId = btn.getAttribute('data-t3-popover-toggle');
      const pop = document.getElementById(targetId);
      if (!pop) return;
      if (!btn.hasAttribute('aria-controls') && pop.id) btn.setAttribute('aria-controls', pop.id);
      const syncBtn = () => {
        const isOpen = pop.classList.contains('open');
        btn.classList.toggle('active', isOpen);
        btn.setAttribute('aria-expanded', String(isOpen));
        setInert(pop, !isOpen);
      };
      syncBtn();
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = !pop.classList.contains('open');
        closeAllPopovers(false);
        if (willOpen && isMobileDrawer()) {
          collapseAllDrawers(true);
          closeMobileSidebar();
        }
        syncPopoverRightOffset();
        pop.classList.toggle('open', willOpen);
        syncBtn();
      });
      pop.querySelectorAll('[data-t3-popover-close]').forEach((closeBtn) => {
        closeBtn.addEventListener('click', () => {
          const hadFocus = pop.contains(document.activeElement);
          pop.classList.remove('open');
          syncBtn();
          if (hadFocus && typeof btn.focus === 'function') btn.focus({ preventScroll: true });
        });
      });
    });

    // Right drawer toggles & resizers
    document.querySelectorAll('[data-t3-drawer-toggle]').forEach((btn) => {
      const targetId = btn.getAttribute('data-t3-drawer-toggle');
      const drawer = document.getElementById(targetId);
      if (!drawer) return;
      const syncBtn = () => {
        const isOpen = !drawer.classList.contains('collapsed');
        if (!isOpen && !suppressDrawerFocusRestore && drawer.contains(document.activeElement)) {
          btn.focus({ preventScroll: true });
        }
        btn.classList.toggle('active', isOpen);
        btn.setAttribute('aria-expanded', String(isOpen));
        if (!btn.hasAttribute('aria-controls') && drawer.id) btn.setAttribute('aria-controls', drawer.id);
        setInert(drawer, !isOpen);
        syncDrawerBackdrop();
        syncPopoverRightOffset();
      };
      syncBtn();
      // Other scripts may toggle `.collapsed` directly (e.g. initial state); mirror it.
      if (typeof MutationObserver === 'function') {
        let lastCollapsed = drawer.classList.contains('collapsed');
        new MutationObserver(() => {
          const nowCollapsed = drawer.classList.contains('collapsed');
          if (nowCollapsed !== lastCollapsed) {
            lastCollapsed = nowCollapsed;
            syncBtn();
          }
        }).observe(drawer, { attributes: true, attributeFilter: ['class'] });
      }
      btn.addEventListener('click', () => {
        const willOpen = drawer.classList.contains('collapsed');
        if (willOpen && isMobileDrawer()) {
          closeAllPopovers(false);
          closeMobileSidebar();
        }
        drawer.classList.toggle('collapsed', !willOpen);
        syncBtn();
        global.dispatchEvent(new Event('resize'));
      });
      drawer.querySelectorAll('[data-t3-drawer-close]').forEach((closeBtn) => {
        closeBtn.addEventListener('click', () => {
          drawer.classList.add('collapsed');
          syncBtn();
          global.dispatchEvent(new Event('resize'));
        });
      });

      drawer.addEventListener('transitionend', (e) => {
        if (e.target === drawer && e.propertyName === 'width') {
          syncPopoverRightOffset({ preferRect: true });
        }
      });

      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(() => {
          if (!drawer.classList.contains('collapsed') && !drawer.classList.contains('resizing')) {
            const w = Math.round(drawer.getBoundingClientRect().width);
            const target = getDrawerTargetWidth(drawer);
            if (Math.abs(w - target) <= 2) {
              syncPopoverRightOffset({ preferRect: true });
            }
          }
        });
        ro.observe(drawer);
      }

      let resizer = drawer.querySelector('.t3-right-drawer-resizer');
      if (!resizer) {
        resizer = document.createElement('div');
        resizer.className = 't3-right-drawer-resizer';
        drawer.appendChild(resizer);
      }
      resizer.setAttribute('role', 'separator');
      resizer.setAttribute('aria-orientation', 'vertical');
      resizer.setAttribute('title', 'ドラッグでパネル幅を変更（ダブルクリックでリセット）');
      let dragging = false;
      let startX = 0;
      let startW = 304;
      resizer.addEventListener('pointerdown', (e) => {
        if (isMobileDrawer()) return;
        dragging = true;
        startX = e.clientX;
        startW = drawer.getBoundingClientRect().width;
        drawer.classList.add('resizing');
        document.body.classList.add('t3-drawer-resizing');
        document.body.style.cursor = 'col-resize';
        resizer.setPointerCapture(e.pointerId);
        e.preventDefault();
      });
      resizer.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const nextW = Math.min(drawerMaxWidth(drawer), Math.max(240, Math.round(startW + (startX - e.clientX))));
        document.documentElement.style.setProperty('--t3-right-drawer-w', `${nextW}px`);
        drawer.style.setProperty('--t3-right-drawer-w', `${nextW}px`);
        syncPopoverRightOffset();
      });
      const stopDrag = () => {
        if (!dragging) return;
        dragging = false;
        drawer.classList.remove('resizing');
        document.body.classList.remove('t3-drawer-resizing');
        document.body.style.cursor = '';
        const w = Math.round(drawer.getBoundingClientRect().width);
        try {
          localStorage.setItem(drawerWidthKey(drawer), String(w));
        } catch (_) {
          // ignore
        }
        syncPopoverRightOffset({ preferRect: true });
        global.dispatchEvent(new Event('resize'));
      };
      resizer.addEventListener('pointerup', stopDrag);
      resizer.addEventListener('pointercancel', stopDrag);
      resizer.addEventListener('dblclick', () => {
        document.documentElement.style.removeProperty('--t3-right-drawer-w');
        drawer.style.removeProperty('--t3-right-drawer-w');
        try {
          localStorage.removeItem(drawerWidthKey(drawer));
        } catch (_) {
          // ignore
        }
        syncPopoverRightOffset();
        global.dispatchEvent(new Event('resize'));
        showToast('右パネル幅をリセットしました', 'info', 1600);
      });
    });

    // Panel & segmented tab switching inside drawers or scoped panels (.t3-panel-tab / .t3-seg-btn)
    document.querySelectorAll('[data-t3-tabs]').forEach((tabBar) => {
      const container = tabBar.closest('.t3-right-drawer, [data-t3-tab-scope]') || document;
      const tabSelector = '.t3-panel-tab[data-tab-target], .t3-seg-btn[data-tab-target], [data-tab-target]';
      tabBar.querySelectorAll(tabSelector).forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetId = btn.getAttribute('data-tab-target');
          tabBar.querySelectorAll(tabSelector).forEach((b) => {
            const isActive = b === btn;
            b.classList.toggle('active', isActive);
            if (b.getAttribute('role') === 'tab' || b.hasAttribute('aria-selected')) {
              b.setAttribute('aria-selected', String(isActive));
            }
          });
          container.querySelectorAll('.t3-tab-pane').forEach((pane) => {
            pane.classList.toggle('active', pane.id === targetId);
          });
          tabBar.dispatchEvent(new CustomEvent('t3:tabchange', { bubbles: true, detail: { targetId, tab: btn } }));
        });
      });
    });

    let drawerResizeRaf = 0;
    global.addEventListener('resize', () => {
      if (drawerResizeRaf) return;
      drawerResizeRaf = global.requestAnimationFrame(() => {
        drawerResizeRaf = 0;
        syncPopoverRightOffset();
        syncDrawerBackdrop();
      });
    });
    syncPopoverRightOffset();
    document.querySelectorAll('.t3-right-drawer').forEach((d) => setInert(d, d.classList.contains('collapsed')));
    syncDrawerBackdrop();

    // Close open popovers when pressing outside of them (toggle buttons / modal excluded)
    document.addEventListener('pointerdown', (e) => {
      const open = document.querySelectorAll('.t3-floating-popover.open');
      if (!open.length) return;
      if (e.target.closest('.t3-floating-popover, [data-t3-popover-toggle], .t3-modal-backdrop, .t3-help-tooltip, [data-t3-help]')) return;
      closeAllPopovers();
    });

    // Close pinned help tooltip first (capture phase so dialog/editor Esc handlers don't also fire)
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
      if (activeHelpAnchor && helpPinned) {
        hideHelpTooltip();
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);

    // Close modal / help tooltip / popovers / overlay drawers on Esc (one layer at a time)
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
      if (document.querySelector('dialog[open]')) return;
      const modal = document.getElementById('t3GlobalSettingsModal');
      if (modal && modal.classList.contains('open')) {
        e.preventDefault();
        closeSettingsModal();
        return;
      }
      if (activeHelpAnchor) {
        hideHelpTooltip();
        e.preventDefault();
        return;
      }
      if (document.querySelector('.t3-floating-popover.open')) {
        closeAllPopovers(true);
        e.preventDefault();
        return;
      }
      if (closeMobileRightDrawers()) {
        e.preventDefault();
        return;
      }
      if (closeMobileSidebar()) {
        e.preventDefault();
      }
    });
  }

  /* ========================================================================
     Unified `?` Beginner Help Tooltip System (`[data-t3-help]`)
     ======================================================================== */
  let helpTooltipEl = null;
  let activeHelpAnchor = null;
  let helpPinned = false;

  function ensureHelpTooltip() {
    if (helpTooltipEl) return helpTooltipEl;
    helpTooltipEl = document.createElement('div');
    helpTooltipEl.className = 't3-help-tooltip';
    helpTooltipEl.id = 't3HelpTooltip';
    helpTooltipEl.setAttribute('role', 'tooltip');
    helpTooltipEl.innerHTML =
      '<div class="t3-help-tooltip-title"></div>' +
      '<div class="t3-help-tooltip-body"></div>';
    document.body.appendChild(helpTooltipEl);
    return helpTooltipEl;
  }

  function positionHelpTooltip(anchor) {
    const tip = ensureHelpTooltip();
    const rect = anchor.getBoundingClientRect();
    const pad = 10;
    const vw = global.innerWidth;
    const vh = global.innerHeight;

    tip.style.left = '-9999px';
    tip.style.top = '-9999px';
    tip.classList.add('open');

    const tipRect = tip.getBoundingClientRect();
    let left = rect.left + rect.width / 2 - tipRect.width / 2;
    left = Math.max(pad, Math.min(vw - tipRect.width - pad, left));

    let top = rect.bottom + 8;
    if (top + tipRect.height + pad > vh) {
      top = rect.top - tipRect.height - 8;
    }
    if (top < pad) {
      top = pad;
    }

    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  }

  function showHelpTooltip(anchor, pinned = false) {
    if (!anchor) return;
    const text = anchor.getAttribute('data-t3-help');
    if (!text) return;
    const title = anchor.getAttribute('data-t3-help-title') || '';
    const tip = ensureHelpTooltip();
    const dlg = anchor.closest('dialog[open]');
    const host = dlg && dlg.matches(':modal') ? dlg : document.body;
    if (tip.parentNode !== host) host.appendChild(tip);
    const titleEl = tip.querySelector('.t3-help-tooltip-title');
    const bodyEl = tip.querySelector('.t3-help-tooltip-body');

    if (activeHelpAnchor && activeHelpAnchor !== anchor) {
      activeHelpAnchor.setAttribute('aria-expanded', 'false');
      activeHelpAnchor.removeAttribute('aria-describedby');
    }
    activeHelpAnchor = anchor;
    helpPinned = pinned;
    anchor.setAttribute('aria-expanded', 'true');
    anchor.setAttribute('aria-describedby', tip.id);

    if (title) {
      titleEl.textContent = title;
      titleEl.style.display = 'block';
    } else {
      titleEl.textContent = '';
      titleEl.style.display = 'none';
    }
    bodyEl.textContent = text;
    positionHelpTooltip(anchor);
  }

  function hideHelpTooltip() {
    if (activeHelpAnchor) {
      activeHelpAnchor.setAttribute('aria-expanded', 'false');
      activeHelpAnchor.removeAttribute('aria-describedby');
    }
    activeHelpAnchor = null;
    helpPinned = false;
    if (helpTooltipEl) {
      helpTooltipEl.classList.remove('open');
      if (helpTooltipEl.parentNode !== document.body) document.body.appendChild(helpTooltipEl);
    }
  }

  function initHelpTooltips() {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-t3-help]');
      if (btn) {
        e.preventDefault();
        e.stopPropagation();
        if (activeHelpAnchor === btn && helpPinned) {
          hideHelpTooltip();
        } else {
          showHelpTooltip(btn, true);
        }
        return;
      }
      if (activeHelpAnchor) {
        hideHelpTooltip();
      }
    });

    document.addEventListener('mouseover', (e) => {
      const btn = e.target.closest('[data-t3-help]');
      if (!btn || helpPinned) return;
      showHelpTooltip(btn, false);
    });

    document.addEventListener('mouseout', (e) => {
      const btn = e.target.closest('[data-t3-help]');
      if (!btn || helpPinned) return;
      if (!btn.contains(e.relatedTarget)) {
        hideHelpTooltip();
      }
    });

    document.addEventListener('focusin', (e) => {
      const btn = e.target.closest('[data-t3-help]');
      if (!btn || helpPinned) return;
      showHelpTooltip(btn, false);
    });

    document.addEventListener('focusout', (e) => {
      const btn = e.target.closest('[data-t3-help]');
      if (!btn || helpPinned) return;
      hideHelpTooltip();
    });

    document.addEventListener('close', () => {
      if (activeHelpAnchor) hideHelpTooltip();
    }, true);

    document.addEventListener('scroll', () => {
      if (activeHelpAnchor) positionHelpTooltip(activeHelpAnchor);
    }, true);

    global.addEventListener('resize', () => {
      if (activeHelpAnchor) positionHelpTooltip(activeHelpAnchor);
    });
  }

  /* ========================================================================
     Built-in Global T3 Settings Modal
     ======================================================================== */
  function ensureSettingsModal() {
    let backdrop = document.getElementById('t3GlobalSettingsModal');
    if (backdrop) return backdrop;

    const appName = document.body.dataset.appName || 'Web Tools';
    const appVer = document.body.dataset.appVersion || SUITE_VERSION;

    backdrop = document.createElement('div');
    backdrop.id = 't3GlobalSettingsModal';
    backdrop.className = 't3-modal-backdrop';
    backdrop.innerHTML = `
      <div class="t3-modal" role="dialog" aria-modal="true" aria-labelledby="t3SettingsModalTitle">
        <div class="t3-modal-head">
          <h2 class="t3-modal-title" id="t3SettingsModalTitle">設定</h2>
          <button type="button" class="t3-icon-btn" data-t3-close-settings aria-label="閉じる">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
          </button>
        </div>
        <div class="t3-modal-body">
          <div class="t3-card">
            <div class="t3-setting-row-inline">
              <div class="t3-setting-info">
                <div class="t3-setting-label" id="t3ThemeLabel">外観テーマ</div>
                <div class="t3-setting-desc">ライト・ダーク・システム連動を切り替えます</div>
              </div>
              <div class="t3-setting-ctrl">
                <div class="t3-segmented" data-t3-theme-seg role="radiogroup" aria-labelledby="t3ThemeLabel">
                  <button type="button" class="t3-seg-btn" data-theme-val="light" role="radio" aria-checked="false">ライト</button>
                  <button type="button" class="t3-seg-btn" data-theme-val="dark" role="radio" aria-checked="false">ダーク</button>
                  <button type="button" class="t3-seg-btn" data-theme-val="system" role="radio" aria-checked="false">自動</button>
                </div>
              </div>
            </div>
            <div class="t3-setting-row-inline">
              <div class="t3-setting-info">
                <div class="t3-setting-label">サイドバー幅</div>
                <div class="t3-setting-desc">ドラッグで変更した幅を既定値（272px）に戻します</div>
              </div>
              <div class="t3-setting-ctrl">
                <button type="button" class="t3-btn t3-btn-sm" id="t3ResetSidebarBtn">リセット</button>
              </div>
            </div>
          </div>

          <div class="t3-card">
            <div class="t3-setting-row-inline">
              <div class="t3-setting-info">
                <div class="t3-setting-label">ローカルキャッシュ保管</div>
                <div class="t3-setting-desc">作業中の設定・セッションを IndexedDB に自動保存して高速復元します。OFF にすると新規保存と自動復元を停止します（保存済みデータは下のクリアボタンで消去）。</div>
              </div>
              <div class="t3-setting-ctrl">
                <label class="t3-switch">
                  <input type="checkbox" id="t3CacheEnabledToggle" aria-label="ローカルキャッシュ保管">
                  <span class="t3-switch-track"></span>
                </label>
              </div>
            </div>
            <div class="t3-setting-row-inline" data-confirm="two-step">
              <div class="t3-setting-info">
                <div class="t3-setting-label">キャッシュ使用量</div>
                <div class="t3-setting-desc" id="t3CacheStatsText">計測中...</div>
              </div>
              <div class="t3-setting-ctrl">
                <button type="button" class="t3-btn t3-btn-sm t3-btn-danger" id="t3ClearCacheBtn">クリア</button>
              </div>
            </div>
          </div>

          <div class="t3-card">
            <div class="t3-setting-row-inline">
              <div class="t3-setting-info">
                <div class="t3-setting-label">バージョン</div>
                <div class="t3-setting-desc">${escapeHtml(appName)}</div>
              </div>
              <div class="t3-setting-ctrl">
                <span class="t3-badge">v${escapeHtml(appVer)}</span>
                <span class="t3-badge t3-badge-accent">Suite v${SUITE_VERSION}</span>
              </div>
            </div>
          </div>
        </div>
        <div class="t3-modal-foot">
          <span class="t3-copyright">${COPYRIGHT}</span>
          <button type="button" class="t3-btn t3-btn-sm" data-t3-close-settings>閉じる</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop || e.target.closest('[data-t3-close-settings]')) {
        closeSettingsModal();
      }
    });

    // Theme radiogroup: arrow keys move + select (roving tabindex)
    const themeSeg = backdrop.querySelector('[data-t3-theme-seg]');
    if (themeSeg) {
      themeSeg.addEventListener('keydown', (e) => {
        const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
        if (!keys.includes(e.key)) return;
        const radios = Array.from(themeSeg.querySelectorAll('[role="radio"]'));
        const cur = radios.indexOf(document.activeElement);
        let next = cur < 0 ? 0 : cur;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (cur + 1) % radios.length;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (cur - 1 + radios.length) % radios.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = radios.length - 1;
        e.preventDefault();
        setTheme(radios[next].getAttribute('data-theme-val'));
        radios[next].focus();
      });
    }

    const resetBtn = backdrop.querySelector('#t3ResetSidebarBtn');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        resetSidebarWidth();
        showToast('サイドバー幅をリセットしました', 'info', 1800);
      });
    }

    const cacheToggle = backdrop.querySelector('#t3CacheEnabledToggle');
    if (cacheToggle) {
      cacheToggle.checked = isCacheEnabled();
      cacheToggle.addEventListener('change', () => {
        setCacheEnabled(cacheToggle.checked);
        showToast(cacheToggle.checked ? 'キャッシュ保管を有効化しました' : 'キャッシュ保管を無効化しました', 'info');
      });
    }

    // Two-step confirmation: first press arms the button, second press clears.
    const clearBtn = backdrop.querySelector('#t3ClearCacheBtn');
    if (clearBtn) {
      let armTimer = null;
      const disarm = () => {
        clearTimeout(armTimer);
        armTimer = null;
        clearBtn.classList.remove('is-confirming');
        clearBtn.textContent = 'クリア';
        clearBtn.removeAttribute('aria-describedby');
      };
      clearBtn.addEventListener('blur', disarm);
      clearBtn.addEventListener('click', async () => {
        if (!clearBtn.classList.contains('is-confirming')) {
          clearBtn.classList.add('is-confirming');
          clearBtn.textContent = '本当に消去';
          showToast('保存済みキャッシュをすべて消去します。もう一度押すと実行します', 'warn', 3200);
          armTimer = setTimeout(disarm, 4000);
          return;
        }
        disarm();
        await Cache.clear();
        await refreshCacheStats();
        showToast('ローカルキャッシュをクリアしました', 'success');
      });
    }

    updateThemeButtons(
      document.documentElement.getAttribute('data-theme') || resolveTheme(getSavedThemeMode()),
      getSavedThemeMode()
    );
    return backdrop;
  }

  async function refreshCacheStats() {
    const el = document.getElementById('t3CacheStatsText');
    if (!el) return;
    const stats = await Cache.getStats();
    el.textContent = `${stats.count} 件 · ${formatBytes(stats.totalBytes)} / 80 MB`;
  }

  /* Focus management for the settings modal: remember the trigger, move focus in,
     trap Tab / Shift+Tab inside, make the background inert, restore focus on close. */
  let settingsTrigger = null;

  const FOCUSABLE_SEL = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function getFocusable(root) {
    return Array.from(root.querySelectorAll(FOCUSABLE_SEL)).filter((el) => {
      if (el.hasAttribute('inert') || el.closest('[inert]')) return false;
      return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    });
  }

  function isModalOpen() {
    if (document.querySelector('.t3-modal-backdrop.open')) return true;
    return Array.from(document.querySelectorAll('[aria-modal="true"]')).some((el) => el.getClientRects().length > 0);
  }

  function openSettingsModal(trigger) {
    const backdrop = ensureSettingsModal();
    const toggle = backdrop.querySelector('#t3CacheEnabledToggle');
    if (toggle) toggle.checked = isCacheEnabled();
    if (!backdrop.classList.contains('open')) {
      settingsTrigger = (trigger && trigger.nodeType === 1 ? trigger : null) ||
        (document.activeElement && document.activeElement !== document.body ? document.activeElement : null);
    }
    // Close transient overlays outside .t3-shell so nothing remains interactive behind the modal.
    if (isMobileSidebar()) closeMobileSidebar();
    closeAllPopovers(false);
    hideHelpTooltip();
    backdrop.classList.add('open');
    document.querySelectorAll('.t3-shell').forEach((el) => setInert(el, true));
    const first = getFocusable(backdrop)[0];
    if (first) first.focus();
    return refreshCacheStats();
  }

  function closeSettingsModal() {
    const backdrop = document.getElementById('t3GlobalSettingsModal');
    if (!backdrop || !backdrop.classList.contains('open')) return;
    backdrop.classList.remove('open');
    document.querySelectorAll('.t3-shell').forEach((el) => setInert(el, false));
    syncSidebarState();
    const trigger = settingsTrigger;
    settingsTrigger = null;
    if (trigger && document.contains(trigger) && typeof trigger.focus === 'function' && trigger.getClientRects().length > 0) {
      trigger.focus();
    } else {
      const fallback = document.querySelector('[data-t3-open-settings]');
      if (fallback && fallback.getClientRects().length > 0) fallback.focus();
    }
  }

  function initSettingsTriggers() {
    document.addEventListener('click', (e) => {
      const trigger = e.target.closest('[data-t3-open-settings]');
      if (trigger) openSettingsModal(trigger);
    });
    // Tab trap
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const backdrop = document.getElementById('t3GlobalSettingsModal');
      if (!backdrop || !backdrop.classList.contains('open')) return;
      const items = getFocusable(backdrop);
      if (!items.length) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!backdrop.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    });
    // Keep focus inside if something steals it while the modal is open
    document.addEventListener('focusin', (e) => {
      const backdrop = document.getElementById('t3GlobalSettingsModal');
      if (!backdrop || !backdrop.classList.contains('open') || backdrop.contains(e.target)) return;
      if (e.target.closest && e.target.closest('.t3-toast-container')) return;
      const first = getFocusable(backdrop)[0];
      if (first) first.focus();
    });
  }

  /* ========================================================================
     Full-Window Drag & Drop Overlay
     ======================================================================== */
  function initWindowDropOverlay(onDropFiles) {
    let overlay = document.querySelector('.t3-drop-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.className = 't3-drop-overlay';
      overlay.innerHTML =
        '<div class="t3-drop-pill">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>' +
        '<span>ファイルをドロップして読み込む</span>' +
        '</div>';
      document.body.appendChild(overlay);
    }

    let dragCounter = 0;
    window.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
      e.preventDefault();
      dragCounter++;
      overlay.classList.add('visible');
    });
    window.addEventListener('dragover', (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
      e.preventDefault();
    });
    window.addEventListener('dragleave', (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) overlay.classList.remove('visible');
    });
    window.addEventListener('drop', (e) => {
      dragCounter = 0;
      overlay.classList.remove('visible');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        e.preventDefault();
        if (typeof onDropFiles === 'function') onDropFiles(e.dataTransfer.files);
      }
    });
  }


  /* ========================================================================
     Apps Registry & Auto-Rendered Sidebar / Portal Shell (shared/apps.json)
     ======================================================================== */
  const BRAND_ICON_SVG =
    '<svg class="t3-brand-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="22" height="22" aria-hidden="true">' +
      '<rect x="1" y="1" width="30" height="30" rx="7" fill="#18181B"/>' +
      '<rect x="7" y="7" width="7.5" height="7.5" rx="1.8" fill="#FFFFFF"/>' +
      '<rect x="17.5" y="7" width="7.5" height="7.5" rx="1.8" fill="#FFFFFF"/>' +
      '<rect x="7" y="17.5" width="7.5" height="7.5" rx="1.8" fill="#FFFFFF"/>' +
      '<rect x="17.5" y="17.5" width="7.5" height="7.5" rx="1.8" fill="#A1A1AA"/>' +
    '</svg>';

  const APP_ICON_SVGS = {
    'n-in-1-pdf':
      '<svg class="t3-app-icon-img" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="34" height="34" aria-hidden="true">' +
        '<rect x="1" y="1" width="30" height="30" rx="7" fill="#18181B"/>' +
        '<path d="M8.5 6.5h10.2l4.8 4.8v14.2a1.5 1.5 0 0 1-1.5 1.5H8.5A1.5 1.5 0 0 1 7 25.5V8a1.5 1.5 0 0 1 1.5-1.5Z" fill="#FFFFFF"/>' +
        '<path d="M18.5 6.5v4.5a1 1 0 0 0 1 1h4" fill="#D4D4D8"/>' +
        '<rect x="10" y="13.5" width="5" height="4.5" rx="0.9" fill="#18181B"/>' +
        '<rect x="16.5" y="13.5" width="4.5" height="4.5" rx="0.9" fill="#18181B"/>' +
        '<rect x="10" y="19.5" width="5" height="4.5" rx="0.9" fill="#18181B"/>' +
        '<rect x="16.5" y="19.5" width="4.5" height="4.5" rx="0.9" fill="#18181B"/>' +
      '</svg>',
    'a3-pdf':
      '<svg class="t3-app-icon-img" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="34" height="34" aria-hidden="true">' +
        '<rect x="1" y="1" width="30" height="30" rx="7" fill="#18181B"/>' +
        '<rect x="6" y="8.5" width="9" height="15" rx="1.6" fill="#FFFFFF"/>' +
        '<rect x="17" y="8.5" width="9" height="15" rx="1.6" fill="#FFFFFF"/>' +
        '<rect x="8.2" y="11.5" width="4.6" height="2" rx="0.8" fill="#18181B"/>' +
        '<rect x="8.2" y="15" width="4.6" height="1.8" rx="0.8" fill="#18181B"/>' +
        '<rect x="8.2" y="18.3" width="3.2" height="1.8" rx="0.8" fill="#18181B"/>' +
        '<rect x="19.2" y="11.5" width="4.6" height="2" rx="0.8" fill="#18181B"/>' +
        '<rect x="19.2" y="15" width="4.6" height="1.8" rx="0.8" fill="#18181B"/>' +
        '<rect x="19.2" y="18.3" width="3.2" height="1.8" rx="0.8" fill="#18181B"/>' +
      '</svg>',
    'pdf-editor':
      '<svg class="t3-app-icon-img" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="34" height="34" aria-hidden="true">' +
        '<rect x="1" y="1" width="30" height="30" rx="7" fill="#18181B"/>' +
        '<path d="M8.5 6.5h10.2l4.8 4.8v14.2a1.5 1.5 0 0 1-1.5 1.5H8.5A1.5 1.5 0 0 1 7 25.5V8a1.5 1.5 0 0 1 1.5-1.5Z" fill="#FFFFFF"/>' +
        '<path d="M10 12.5h6M10 22.5h4" stroke="#A1A1AA" stroke-width="1.6" stroke-linecap="round"/>' +
        '<circle cx="16.5" cy="17.5" r="4.6" fill="none" stroke="#EF4444" stroke-width="2"/>' +
      '</svg>',
    'tiff-annotator':
      '<svg class="t3-app-icon-img" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="34" height="34" aria-hidden="true">' +
        '<rect x="1" y="1" width="30" height="30" rx="7" fill="#18181B"/>' +
        '<path d="M7.5 12V8.8A1.3 1.3 0 0 1 8.8 7.5H12v2.3H9.8V12H7.5Zm17 0h-2.3V9.8H20V7.5h3.2a1.3 1.3 0 0 1 1.3 1.3V12Zm-17 8h2.3v2.2H12v2.3H8.8a1.3 1.3 0 0 1-1.3-1.3V20Zm14.7 0h2.3v3.2a1.3 1.3 0 0 1-1.3 1.3H20v-2.3h2.2V20Z" fill="#FFFFFF"/>' +
        '<circle cx="16" cy="16" r="4.2" fill="#FFFFFF"/>' +
        '<circle cx="16" cy="16" r="1.6" fill="#18181B"/>' +
      '</svg>'
  };

  function detectBasePathFromScript() {
    const scripts = document.querySelectorAll('script[src*="shared/t3-ui.js"]');
    for (let i = 0; i < scripts.length; i++) {
      const src = scripts[i].getAttribute('src') || '';
      const idx = src.indexOf('shared/t3-ui.js');
      if (idx >= 0) {
        const prefix = src.slice(0, idx);
        return prefix || './';
      }
    }
    return './';
  }

  function resolveBasePath(el) {
    if (el) {
      const explicit = el.getAttribute('data-base-path') || el.getAttribute('data-t3-root');
      if (explicit) return explicit;
    }
    return detectBasePathFromScript();
  }

  const NAV_ICON_SVGS = {
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg>',
    'file-text': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M8 13h8"/><path d="M8 17h5"/></svg>',
    columns: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="14" x="3" y="5" rx="2"/><path d="M12 5v14"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>',
    pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/></svg>'
  };

  const FALLBACK_REGISTRY = {
    suite: {
      name: 'Web Tools',
      version: SUITE_VERSION,
      copyright: COPYRIGHT,
      tagline: 'ユーティリティと研究・解析ツールをまとめて管理',
      portalIcon: 'shared/icons/favicon-portal.svg'
    },
    categories: [
      { id: 'utility', label: 'ユーティリティ' },
      { id: 'research', label: '研究・解析' }
    ],
    apps: [
      {
        id: 'n-in-1-pdf',
        name: 'N-in-1 PDF',
        shortName: 'N-in-1 PDF',
        category: 'utility',
        href: 'n-in-1-pdf/index.html',
        icon: 'shared/icons/favicon-pdf.svg',
        navIcon: 'file-text',
        shortcut: '1',
        version: SUITE_VERSION,
        description: '複数ページの PDF を 2-up / 4-up / 6-up / 8-up などの任意の格子に割付・集約し、区切り線や余白を調整して出力します。',
        tags: ['PDF', '割付印刷'],
        keywords: 'pdf n-in-1 割付 集約 印刷 2up 4up 6up 8up ユーティリティ',
        badgeVariant: 'neutral'
      },
      {
        id: 'a3-pdf',
        name: 'A3拡大・見開きPDF',
        shortName: 'A3拡大・見開きPDF',
        category: 'utility',
        href: 'n-in-1-pdf/a3-index.html',
        icon: 'shared/icons/favicon-a3.svg',
        navIcon: 'columns',
        shortcut: '2',
        version: SUITE_VERSION,
        description: 'A3 横向きシートへの拡大・見開き配置に特化した割付ツール。ページ単位の回転や余白調整をリアルタイムプレビューで完結できます。',
        tags: ['PDF', 'A3拡大'],
        keywords: 'pdf a3 拡大 見開き 印刷 割付 ポスター ユーティリティ',
        badgeVariant: 'neutral'
      },
      {
        id: 'pdf-editor',
        name: 'PDF 注釈エディター',
        shortName: 'PDF 注釈エディター',
        category: 'utility',
        href: 'pdf-editor/index.html',
        icon: 'shared/icons/favicon-pdf-editor.svg',
        navIcon: 'pen',
        shortcut: '4',
        version: SUITE_VERSION,
        description: '赤入れ済みの PDF や、スマホ・Acrobat で付けた注釈を部品として動かし、線を伸ばし、文字を打ち直して保存します。ファイルは端末の外に送られません。',
        tags: ['PDF', '注釈編集'],
        keywords: 'pdf 注釈 編集 添削 赤ペン 赤入れ マークアップ 下線 書き込み ユーティリティ',
        badgeVariant: 'neutral'
      },
      {
        id: 'tiff-annotator',
        name: 'TIFF / 画像アノテーター',
        shortName: 'TIFF アノテーター',
        category: 'research',
        href: 'tiff-annotator/index.html',
        icon: 'shared/icons/favicon-tiff.svg',
        navIcon: 'image',
        shortcut: '3',
        version: SUITE_VERSION,
        description: '顕微鏡画像（TIFF / PNG / JPEG）上の粒子・特徴点を色分けマーキング。クラス色の変更、Undo/Redo、統計集計、CSV・JPEG 出力に対応。',
        tags: ['TIFF', 'CSV集計', '画像解析'],
        keywords: 'tiff png jpeg 画像 アノテーション 粒子 カウント マーキング csv 研究 解析',
        badgeVariant: 'accent'
      }
    ],
    miniApps: {
      label: 'Mini Apps',
      href: 'miniapps/index.html',
      items: [
        {
          id: 'make10',
          name: 'Make 10',
          shortName: 'Make 10',
          href: 'miniapps/make10/index.html',
          icon: 'shared/icons/favicon-make10.svg',
          description: '2〜4桁の数字から四則演算などで10を作る数式パズル'
        }
      ]
    }
  };

  // Pages that are not registry apps but belong to one (sidebar highlights the related app).
  const ACTIVE_APP_ALIASES = { guide: 'n-in-1-pdf' };

  let _registryCache = null;
  let _registryPromise = null;

  function normalizeSearchText(str) {
    return String(str == null ? '' : str).normalize('NFKC').toLowerCase();
  }

  function searchTokens(query) {
    return normalizeSearchText(query).split(/\s+/).filter(Boolean);
  }

  function appSearchText(app) {
    return normalizeSearchText([
      app.name,
      app.shortName,
      app.description,
      (app.tags || []).join(' '),
      app.keywords
    ].filter(Boolean).join(' '));
  }

  function stableStringify(value) {
    if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
    if (value && typeof value === 'object') {
      return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
    }
    return JSON.stringify(value);
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function joinBase(basePath, relPath) {
    const cleanBase = (basePath || './').replace(/\/+$/, '') + '/';
    const cleanRel = String(relPath || '').replace(/^\/+/, '');
    return cleanBase + cleanRel;
  }

  async function loadAppsRegistry(basePath) {
    if (_registryCache) return _registryCache;
    if (!_registryPromise) {
      const url = joinBase(basePath || './', 'shared/apps.json') + '?v=' + encodeURIComponent(SUITE_VERSION);
      _registryPromise = fetch(url, { cache: 'default' })
        .then((res) => (res.ok ? res.json() : (global.KONLAB_T3_FALLBACK_REGISTRY || FALLBACK_REGISTRY)))
        .catch(() => global.KONLAB_T3_FALLBACK_REGISTRY || FALLBACK_REGISTRY)
        .then((data) => {
          _registryCache = (data && Array.isArray(data.apps)) ? data : (global.KONLAB_T3_FALLBACK_REGISTRY || FALLBACK_REGISTRY);
          return _registryCache;
        });
    }
    return _registryPromise;
  }

  function renderSidebarMarkup(sidebarEl, registry, initial) {
    const basePath = resolveBasePath(sidebarEl);
    const activeApp = sidebarEl.getAttribute('data-active-app') || sidebarEl.getAttribute('data-t3-active') || '';
    const showSearch = sidebarEl.getAttribute('data-show-search') === 'true';
    const suite = registry.suite || FALLBACK_REGISTRY.suite;
    const categories = registry.categories || [];
    const apps = registry.apps || [];
    const portalHref = joinBase(basePath, 'index.html');
    const portalIcon = joinBase(basePath, suite.portalIcon || 'shared/icons/favicon-portal.svg');
    const isPortal = activeApp === 'portal';
    const effectiveActive = ACTIVE_APP_ALIASES[activeApp] || activeApp;
    const guideHref = sidebarEl.getAttribute('data-t3-guide-href');
    const guideHrefTarget = guideHref && guideHref.startsWith('./') ? guideHref : (guideHref ? joinBase(basePath, guideHref) : '');
    const isRelated = activeApp !== 'guide' && effectiveActive !== activeApp;

    const searchHtml = showSearch
      ? '<div class="t3-search-wrap">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>' +
          '<input type="text" id="portalSearch" class="t3-search-input" placeholder="ツールを検索..." aria-label="ツールを検索" autocomplete="off">' +
          '<span class="t3-kbd">/</span>' +
        '</div>'
      : '';

    const homeGroupHtml =
      (isPortal ? '' : '<div class="t3-nav-group-label">ポータル</div>') +
      '<nav class="t3-nav-list" aria-label="ホーム">' +
        '<a href="' + escapeHtml(portalHref) + '" class="t3-nav-item' + (isPortal ? ' active' : '') + '"' + (isPortal ? ' aria-current="page"' : '') + '>' +
          NAV_ICON_SVGS.grid +
          '<span class="t3-nav-label">すべてのツール</span>' +
        '</a>' +
      '</nav>';

    const groupsHtml = categories.map((cat) => {
      const catApps = apps.filter((a) => a.category === cat.id);
      if (!catApps.length) return '';
      const itemsHtml = catApps.map((app) => {
        const isActive = activeApp !== 'guide' && app.id === effectiveActive;
        const href = joinBase(basePath, app.href);
        const iconSvg = NAV_ICON_SVGS[app.navIcon] || NAV_ICON_SVGS.box;
        const kbdHtml = (showSearch && app.shortcut) ? '<span class="t3-kbd">' + escapeHtml(app.shortcut) + '</span>' : '';
        return (
          '<a href="' + escapeHtml(href) + '" data-search="' + escapeHtml(appSearchText(app)) + '" class="t3-nav-item' + (isActive ? ' active' : '') + '"' + (isActive ? (isRelated ? ' aria-current="true"' : ' aria-current="page"') : '') + '>' +
            iconSvg +
            '<span class="t3-nav-label">' + escapeHtml(app.shortName || app.name) + '</span>' +
            kbdHtml +
          '</a>'
        );
      }).join('');
      return (
        '<div class="t3-nav-group-label">' + escapeHtml(cat.label) + '</div>' +
        '<nav class="t3-nav-list" data-nav-cat="' + escapeHtml(cat.id) + '" aria-label="' + escapeHtml(cat.label) + '">' + itemsHtml + '</nav>'
      );
    }).join('');

    const miniApps = (registry.miniApps && registry.miniApps.href) ? registry.miniApps : null;
    const isMiniAppsLanding = activeApp === 'miniapps';
    const isMiniAppsChild = !!(miniApps && Array.isArray(miniApps.items) && miniApps.items.some((it) => it.id === activeApp));
    const miniAppsHtml = miniApps
      ? '<div class="t3-nav-miniapps-wrap">' +
          '<nav class="t3-nav-list" aria-label="' + escapeHtml(miniApps.label || 'Mini Apps') + '">' +
            '<a href="' + escapeHtml(joinBase(basePath, miniApps.href)) + '" class="t3-nav-item t3-nav-miniapps-link' + ((isMiniAppsLanding || isMiniAppsChild) ? ' active' : '') + '"' + (isMiniAppsLanding ? ' aria-current="page"' : (isMiniAppsChild ? ' aria-current="true"' : '')) + '>' +
              NAV_ICON_SVGS.box +
              '<span class="t3-nav-label">' + escapeHtml(miniApps.label || 'Mini Apps') + '</span>' +
            '</a>' +
          '</nav>' +
        '</div>'
      : '';

    sidebarEl.innerHTML =
      '<div class="t3-sidebar-header">' +
        '<a href="' + escapeHtml(portalHref) + '" class="t3-brand" title="Web Tools ポータル">' +
          BRAND_ICON_SVG +
          '<span>' + escapeHtml(suite.name || 'Web Tools') + '</span>' +
        '</a>' +
        '<button type="button" class="t3-icon-btn" data-t3-sidebar-toggle aria-label="サイドバーを閉じる" title="サイドバーを閉じる">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/></svg>' +
        '</button>' +
      '</div>' +
      '<div class="t3-sidebar-body">' +
        searchHtml +
        homeGroupHtml +
        groupsHtml +
      (activeApp === 'guide' && guideHrefTarget ? '<a class="t3-nav-item t3-guide-nav-link active" data-t3-generated-guide-nav href="' + escapeHtml(guideHrefTarget) + '" aria-current="page"><span class="t3-nav-label">PDF 使い方ガイド</span></a>' : '') +
        miniAppsHtml +
      '</div>' +
      '<div class="t3-sidebar-icon-footer">' +
        '<div class="t3-sidebar-icon-group">' +
          '<button type="button" class="t3-icon-btn" data-t3-open-settings aria-label="設定" title="設定">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>' +
          '</button>' +
          '<button type="button" class="t3-icon-btn" data-t3-theme-cycle aria-label="テーマ切替" title="テーマ切替"></button>' +
        '</div>' +
        '<button type="button" class="t3-version-pill" data-t3-open-settings title="バージョン・設定">v' + escapeHtml(suite.version || SUITE_VERSION) + '</button>' +
      '</div>';
  }

  const portalCtl = { applyFilter: null, shortcutMap: {}, shortcutsBound: false };

  function renderPortalFromRegistry(portalEl, registry, initial) {
    const basePath = resolveBasePath(portalEl);
    const suite = registry.suite || FALLBACK_REGISTRY.suite;
    const categories = registry.categories || [];
    const apps = registry.apps || [];

    const tabsMeta = [{ id: 'all', label: 'すべて', total: apps.length }].concat(
      categories.map((cat) => ({
        id: cat.id,
        label: cat.label,
        total: apps.filter((a) => a.category === cat.id).length
      }))
    );

    const filterBtnsHtml = tabsMeta.map((t, i) => (
      '<button type="button" class="t3-seg-btn' + (i === 0 ? ' active' : '') + '" id="portalTab-' + escapeHtml(t.id) + '"' +
        ' data-cat="' + escapeHtml(t.id) + '" data-label="' + escapeHtml(t.label) + '"' +
        ' role="tab" aria-selected="' + (i === 0 ? 'true' : 'false') + '" aria-controls="portalList"' +
        ' tabindex="' + (i === 0 ? '0' : '-1') + '">' +
        escapeHtml(t.label) + ' (' + t.total + ')' +
      '</button>'
    )).join('');

    const sectionsHtml = categories.map((cat) => {
      const catApps = apps.filter((a) => a.category === cat.id);
      if (!catApps.length) return '';
      const cardsHtml = catApps.map((app) => {
        const badgeCls = app.badgeVariant === 'accent' ? 't3-badge t3-badge-accent' : 't3-badge';
        const tagsHtml = (app.tags || []).map((t) => '<span class="tool-tag">' + escapeHtml(t) + '</span>').join('');
        const kbdHtml = app.shortcut ? '<span class="t3-kbd">' + escapeHtml(app.shortcut) + '</span>' : '';
        return (
          '<a href="' + escapeHtml(joinBase(basePath, app.href)) + '" class="tool-card" data-category="' + escapeHtml(app.category) + '" data-keywords="' + escapeHtml(app.keywords || '') + '" data-search="' + escapeHtml(appSearchText(app)) + '">' +
            '<div class="tool-card-top">' +
              (APP_ICON_SVGS[app.id] || ('<img src="' + escapeHtml(joinBase(basePath, app.icon)) + '" alt="" class="t3-app-icon-img">')) +
              '<div class="tool-card-meta">' +
                '<span class="' + badgeCls + '">v' + escapeHtml(app.version || suite.version || SUITE_VERSION) + '</span>' +
                kbdHtml +
              '</div>' +
            '</div>' +
            '<h2 class="tool-card-title">' + escapeHtml(app.name) + '</h2>' +
            '<p class="tool-card-desc">' + escapeHtml(app.description || '') + '</p>' +
            '<div class="tool-card-foot">' +
              '<div class="tool-card-tags">' + tagsHtml + '</div>' +
              '<span class="tool-card-cta">開く →</span>' +
            '</div>' +
          '</a>'
        );
      }).join('');
      return (
        '<section class="portal-section" data-section-cat="' + escapeHtml(cat.id) + '">' +
          '<div class="portal-section-head">' +
            '<div class="portal-section-title">' + escapeHtml(cat.label) + '</div>' +
          '</div>' +
          '<div class="tool-grid">' + cardsHtml + '</div>' +
        '</section>'
      );
    }).join('');

    const miniApps = (registry.miniApps && registry.miniApps.href) ? registry.miniApps : null;
    const footerMiniAppsHtml = miniApps
      ? '<a class="portal-miniapps-link" href="' + escapeHtml(joinBase(basePath, miniApps.href)) + '">' + escapeHtml(miniApps.label || 'Mini Apps') + '</a>'
      : '';

    portalEl.innerHTML =
      '<div class="portal-hero">' +
        '<div>' +
          '<h1>' + escapeHtml(suite.name || 'Web Tools') + '</h1>' +
          '<p>' + escapeHtml(suite.tagline || '') + '</p>' +
        '</div>' +
        '<div class="t3-segmented" id="categoryFilter" role="tablist" aria-label="カテゴリフィルタ">' +
          filterBtnsHtml +
        '</div>' +
      '</div>' +
      '<div id="portalList" class="portal-list" role="tabpanel" aria-labelledby="portalTab-all">' +
        sectionsHtml +
        '<div id="portalEmpty" class="portal-empty hidden" role="status" aria-live="polite">条件に一致するツールが見つかりませんでした。</div>' +
      '</div>' +
      '<footer class="portal-footer">' +
        '<span class="t3-copyright">' + escapeHtml(suite.copyright || COPYRIGHT) + '</span>' +
        '<div class="portal-footer-right">' +
          footerMiniAppsHtml +
          '<span class="t3-copyright">Suite v' + escapeHtml(suite.version || SUITE_VERSION) + '</span>' +
        '</div>' +
      '</footer>';

    // Wire portal search, category tabs & keyboard shortcuts
    const searchInput = document.getElementById('portalSearch');
    const filterBar = document.getElementById('categoryFilter');
    const panel = document.getElementById('portalList');
    const tabs = Array.from(filterBar.querySelectorAll('[role="tab"]'));
    const cards = Array.from(portalEl.querySelectorAll('.tool-card'));
    const sections = Array.from(portalEl.querySelectorAll('.portal-section'));
    const emptyEl = document.getElementById('portalEmpty');
    let activeCat = 'all';

    function applyFilter() {
      const input = document.getElementById('portalSearch');
      const tokens = searchTokens(input ? input.value : '');
      const textMatch = (card) => {
        const hay = card.dataset.search || '';
        return tokens.every((t) => hay.includes(t));
      };
      const perCat = {};
      let matchedTotal = 0;
      let visibleTotal = 0;
      cards.forEach((card) => {
        const m = textMatch(card);
        if (m) {
          matchedTotal++;
          perCat[card.dataset.category] = (perCat[card.dataset.category] || 0) + 1;
        }
        const show = m && (activeCat === 'all' || card.dataset.category === activeCat);
        card.classList.toggle('hidden', !show);
        if (show) visibleTotal++;
      });
      sections.forEach((sec) => {
        const anyVisible = sec.querySelectorAll('.tool-card:not(.hidden)').length > 0;
        sec.classList.toggle('hidden', !anyVisible);
      });
      tabs.forEach((tab) => {
        const id = tab.dataset.cat;
        const n = id === 'all' ? matchedTotal : (perCat[id] || 0);
        tab.textContent = tab.dataset.label + ' (' + n + ')';
      });
      if (emptyEl) emptyEl.classList.toggle('hidden', visibleTotal > 0);

      // The sidebar search also narrows the sidebar's own tool list.
      document.querySelectorAll('.t3-sidebar .t3-nav-item[data-search]').forEach((item) => {
        item.classList.toggle('hidden', !tokens.every((t) => item.dataset.search.includes(t)));
      });
      document.querySelectorAll('.t3-sidebar nav[data-nav-cat]').forEach((nav) => {
        const any = nav.querySelector('.t3-nav-item:not(.hidden)');
        nav.classList.toggle('hidden', !any);
        const label = nav.previousElementSibling;
        if (label && label.classList.contains('t3-nav-group-label')) label.classList.toggle('hidden', !any);
      });
    }

    function selectTab(btn, focus) {
      activeCat = btn.dataset.cat;
      tabs.forEach((b) => {
        const isAct = b === btn;
        b.classList.toggle('active', isAct);
        b.setAttribute('aria-selected', String(isAct));
        b.setAttribute('tabindex', isAct ? '0' : '-1');
      });
      panel.setAttribute('aria-labelledby', btn.id);
      if (focus) btn.focus();
      applyFilter();
    }

    if (searchInput) searchInput.addEventListener('input', applyFilter);
    filterBar.addEventListener('click', (e) => {
      const btn = e.target.closest('[role="tab"]');
      if (btn) selectTab(btn, false);
    });
    filterBar.addEventListener('keydown', (e) => {
      const cur = tabs.indexOf(document.activeElement);
      if (cur < 0) return;
      let next = -1;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (cur + 1) % tabs.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (cur - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tabs.length - 1;
      if (next < 0) return;
      e.preventDefault();
      selectTab(tabs[next], true);
    });

    portalCtl.applyFilter = applyFilter;
    portalCtl.shortcutMap = {};
    apps.forEach((a) => {
      if (a.shortcut) portalCtl.shortcutMap[String(a.shortcut)] = joinBase(basePath, a.href);
    });

    if (!portalCtl.shortcutsBound) {
      portalCtl.shortcutsBound = true;
      document.addEventListener('keydown', (e) => {
        if (e.isComposing || e.keyCode === 229) return; // IME composition
        if (isModalOpen()) return;                      // no page shortcuts behind a dialog
        const input = document.getElementById('portalSearch');
        const tag = (e.target.tagName || '').toLowerCase();
        const editing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
        const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
        if (e.key === '/' && !editing && plain && input) {
          e.preventDefault();
          input.focus();
          input.select();
        } else if (e.key === 'Escape') {
          if (e.defaultPrevented) return;
          const inSearch = input && document.activeElement === input;
          if (input && (inSearch || (!editing && input.value))) {
            input.value = '';
            if (inSearch) input.blur();
            if (portalCtl.applyFilter) portalCtl.applyFilter();
          }
        } else if (!editing && plain) {
          if (portalCtl.shortcutMap[e.key]) {
            location.href = portalCtl.shortcutMap[e.key];
          } else if (e.key === 't' || e.key === 'T') {
            cycleTheme();
          }
        }
      });
    }
  }

  let _renderedRegistryKey = null;

  function renderShell(registry, initial) {
    const sidebarEl = document.querySelector('[data-t3-sidebar]');
    const portalEl = document.querySelector('[data-t3-portal]');
    const prevInput = document.getElementById('portalSearch');
    const prevSearch = prevInput ? prevInput.value : '';
    if (sidebarEl) renderSidebarMarkup(sidebarEl, registry, initial);
    if (portalEl) renderPortalFromRegistry(portalEl, registry, initial);
    _renderedRegistryKey = stableStringify(registry);
    const input = document.getElementById('portalSearch');
    if (input && prevSearch) {
      input.value = prevSearch;
      if (portalCtl.applyFilter) portalCtl.applyFilter();
    }
    initSidebarToggleAndResize();
    const mode = getSavedThemeMode();
    updateThemeButtons(resolveTheme(mode), mode);
    if (sidebarEl || portalEl) {
      document.dispatchEvent(new CustomEvent('konlab:shellrendered', { detail: { registry, initial: !!initial } }));
    }
  }

  // Synchronous fallback rendering is opt-in; other suites may wait for their own registry.
  function initRegistryShell() {
    const sidebarEl = document.querySelector('[data-t3-sidebar]');
    const portalEl = document.querySelector('[data-t3-portal]');
    if (!sidebarEl && !portalEl) return Promise.resolve();
    const host = sidebarEl || portalEl;
    const basePath = resolveBasePath(host);
    const initial = global.KONLAB_T3_INITIAL_REGISTRY;
    const fallbackOptIn = [sidebarEl, portalEl].filter(Boolean).some((el) => el.getAttribute('data-t3-preload-fallback') === 'true');
    if (initial) renderShell(initial, true);
    else if (fallbackOptIn) renderShell(global.KONLAB_T3_FALLBACK_REGISTRY || FALLBACK_REGISTRY, true);
    return loadAppsRegistry(basePath).then((registry) => {
      if (stableStringify(registry) !== _renderedRegistryKey) renderShell(registry, false);
    }).catch(() => {
      const fallback = global.KONLAB_T3_FALLBACK_REGISTRY || FALLBACK_REGISTRY;
      if (stableStringify(fallback) !== _renderedRegistryKey) renderShell(fallback, false);
    });
  }

  function boot() {
    initTheme();
    initSteppers();
    initPopoversAndDrawers();
    initHelpTooltips();
    restoreSavedSidebarWidth();
    initSettingsTriggers();
    const shellReady = initRegistryShell();
    initSidebarToggleAndResize();
    const mode = getSavedThemeMode();
    updateThemeButtons(resolveTheme(mode), mode);
    return shellReady;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  global.KonLabT3 = {
    VERSION: SUITE_VERSION,
    COPYRIGHT,
    applyTheme,
    setTheme,
    toggleTheme,
    cycleTheme,
    getSavedThemeMode,
    showToast,
    initSteppers,
    initWindowDropOverlay,
    openSettingsModal,
    setSidebarWidth,
    resetSidebarWidth,
    syncPopoverRightOffset,
    showHelpTooltip,
    hideHelpTooltip,
    loadAppsRegistry,
    getAppsRegistry: () => _registryCache,
    Cache,
    createLRUMap,
    formatBytes
  };
})(window);
