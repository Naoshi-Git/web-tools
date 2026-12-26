/**
 * N-in-1 PDF Obsidian-Inspired Explorer Tree Renderer (v3.4.2)
 * - In N-up mode (slotsPerSheet >= 2): 3-level hierarchy (PDF > Sheet > Page)
 * - In 1-up mode (slotsPerSheet === 1): Flat 2-level hierarchy (PDF > Page)
 * - Supports cross-PDF page drag-and-drop with source-origin pills
 * - Supports multi-select (Ctrl/Cmd, Shift range, Ctrl/Cmd+A) and context menu batch actions
 */
(function (root) {
  'use strict';

  const ICONS = {
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
    grip: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>',
    pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><path d="M9 15h6"/><path d="M9 11h3"/></svg>',
    sheet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 12h18"/><path d="M12 3v18"/></svg>',
    page: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>',
    duplicate: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="13" height="13" x="9" y="9" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    rotate: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 4v6h-6M20 10a8 8 0 1 0 .4 5"/></svg>',
    blank: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 2.5" stroke-linecap="round" stroke-linejoin="round"><rect width="16" height="18" x="4" y="3" rx="2"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    plusBlank: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="16" height="18" x="4" y="3" rx="2" stroke-dasharray="3 2"/><path d="M12 9v6"/><path d="M9 12h6"/></svg>',
    expandA3: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" x2="14" y1="3" y2="10"/><line x1="3" x2="10" y1="21" y2="14"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>'
  };

  // Pre-parse SVG templates once to avoid repeated innerHTML parsing during tree rebuilds
  const ICON_TEMPLATES = new Map();
  if (typeof document !== 'undefined') {
    for (const [name, svg] of Object.entries(ICONS)) {
      const tpl = document.createElement('template');
      tpl.innerHTML = svg;
      ICON_TEMPLATES.set(name, tpl);
    }
  }

  function appendIcon(el, name) {
    const tpl = ICON_TEMPLATES.get(name);
    if (tpl) {
      el.appendChild(tpl.content.cloneNode(true));
    } else if (ICONS[name]) {
      el.innerHTML = ICONS[name];
    }
  }

  let dragPayload = null;
  let dragCollapseSnapshot = null;
  let dropTarget = null;
  let activeContextMenu = null;
  let activeContextCleanup = null;
  const containerCtxMap = new WeakMap();
  const boundContainers = new WeakSet();

  function closeContextMenu() {
    if (activeContextCleanup) {
      activeContextCleanup();
      activeContextCleanup = null;
    }
    if (activeContextMenu) {
      activeContextMenu.remove();
      activeContextMenu = null;
    }
  }

  function toUidSet(value) {
    if (value instanceof Set) return value;
    return new Set(value || []);
  }

  function syncSelectionClasses(container, selectedKey, selectedItemUids, selectionAnchorUid) {
    if (!container) return;
    const ctx = containerCtxMap.get(container);
    if (ctx) {
      ctx.selectedKey = selectedKey;
      ctx.selectedItemUids = selectedItemUids;
      if (selectionAnchorUid !== undefined) ctx.selectionAnchorUid = selectionAnchorUid;
    }
    const selectedSet = toUidSet(selectedItemUids);
    const isMulti = selectedSet.size >= 2;
    const rows = container.querySelectorAll('.n1-exp-row');
    for (const row of rows) {
      if (row.classList.contains('is-item')) {
        const uid = row.dataset.itemUid;
        const inSet = Boolean(uid && selectedSet.has(uid));
        row.classList.toggle('is-multi-selected', isMulti && inSet);
        row.classList.toggle('is-selected', !isMulti && (selectedKey === `item:${uid}` || inSet));
      } else if (row.classList.contains('is-sheet')) {
        row.classList.toggle('is-selected', selectedKey === `sheet:${row.dataset.docId}:${row.dataset.sheetIdx}`);
        row.classList.remove('is-multi-selected');
      } else if (row.classList.contains('is-doc')) {
        row.classList.toggle('is-selected', selectedKey === `doc:${row.dataset.docId}`);
        row.classList.remove('is-multi-selected');
      }
    }
  }

  function collectDescendantItemUids(rowEl) {
    const node = rowEl?.parentElement;
    if (!node) return [];
    const items = node.querySelectorAll('.n1-exp-row.is-item');
    const uids = [];
    for (const el of items) {
      if (el.dataset.itemUid) uids.push(el.dataset.itemUid);
    }
    return uids;
  }

  function collapseForDrag(container, payload) {
    if (!container || !payload) return;
    if (payload.kind === 'doc') {
      const snap = [];
      container.querySelectorAll('.n1-exp-row.is-doc').forEach((row) => {
        const node = row.parentElement;
        const children = node ? node.querySelector(':scope > .n1-exp-children') : null;
        const chev = row.querySelector(':scope > .n1-exp-chevron');
        const wasOpen = children ? !children.classList.contains('collapsed') : false;
        snap.push({ row, children, chev, wasOpen });
        if (children) children.classList.add('collapsed');
        if (chev) chev.classList.remove('is-open');
        row.setAttribute('aria-expanded', 'false');
      });
      dragCollapseSnapshot = snap;
    } else if (payload.kind === 'sheet') {
      const snap = [];
      container.querySelectorAll(`.n1-exp-row.is-sheet[data-doc-id="${payload.docId}"]`).forEach((row) => {
        const node = row.parentElement;
        const children = node ? node.querySelector(':scope > .n1-exp-children') : null;
        const chev = row.querySelector(':scope > .n1-exp-chevron');
        const wasOpen = children ? !children.classList.contains('collapsed') : false;
        snap.push({ row, children, chev, wasOpen });
        if (children) children.classList.add('collapsed');
        if (chev) chev.classList.remove('is-open');
        row.setAttribute('aria-expanded', 'false');
      });
      dragCollapseSnapshot = snap;
    }
  }

  function restoreDragCollapse() {
    if (!dragCollapseSnapshot) return;
    for (const entry of dragCollapseSnapshot) {
      if (entry.children) entry.children.classList.toggle('collapsed', !entry.wasOpen);
      if (entry.chev) entry.chev.classList.toggle('is-open', entry.wasOpen);
      if (entry.row) entry.row.setAttribute('aria-expanded', String(entry.wasOpen));
    }
    dragCollapseSnapshot = null;
  }

  function formatShortSourceName(name, maxLen = 11) {
    const base = String(name || '').replace(/\.pdf$/i, '').trim() || 'PDF';
    if (base.length <= maxLen) return base;
    return `${base.slice(0, maxLen - 1)}…`;
  }

  function createActionButton(iconName, title, className, onClick, disabled = false) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `n1-exp-act${className ? ` ${className}` : ''}`;
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.disabled = disabled;
    appendIcon(btn, iconName);
    btn.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  function clearDropHighlights(container) {
    container.querySelectorAll('.drop-before, .drop-after, .drop-into').forEach((el) => {
      el.classList.remove('drop-before', 'drop-after', 'drop-into');
    });
  }

  function attachDragHandlers(container, rowEl, payload, canAcceptDrop, onDropAction, getDropMode) {
    rowEl.draggable = true;

    rowEl.addEventListener('dragstart', (e) => {
      closeContextMenu();
      dragPayload = payload;
      dropTarget = null;
      rowEl.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      try {
        e.dataTransfer.setData('text/plain', JSON.stringify(payload));
      } catch (_) {
        // ignore
      }
      if (payload.kind === 'doc' || payload.kind === 'sheet') {
        requestAnimationFrame(() => {
          if (dragPayload === payload) collapseForDrag(container, payload);
        });
      }
    });

    rowEl.addEventListener('dragend', () => {
      dragPayload = null;
      dropTarget = null;
      rowEl.classList.remove('is-dragging');
      clearDropHighlights(container);
      restoreDragCollapse();
    });

    rowEl.addEventListener('dragover', (e) => {
      if (!dragPayload || !canAcceptDrop(dragPayload)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const mode = typeof getDropMode === 'function' ? getDropMode(dragPayload) : 'before-after';
      let position = 'into';
      if (mode !== 'into') {
        const rect = rowEl.getBoundingClientRect();
        position = (e.clientY - rect.top) < rect.height / 2 ? 'before' : 'after';
      }
      if (dropTarget?.row !== rowEl || dropTarget.position !== position) {
        clearDropHighlights(container);
        rowEl.classList.add(`drop-${position}`);
        dropTarget = { row: rowEl, position };
      }
    });

    rowEl.addEventListener('dragleave', (e) => {
      if (rowEl.contains(e.relatedTarget)) return;
      if (dropTarget?.row === rowEl) dropTarget = null;
      rowEl.classList.remove('drop-before', 'drop-after', 'drop-into');
    });

    rowEl.addEventListener('drop', (e) => {
      if (!dragPayload || dropTarget?.row !== rowEl) return;
      e.preventDefault();
      e.stopPropagation();
      const activePayload = dragPayload;
      const { position } = dropTarget;
      dragPayload = null;
      dropTarget = null;
      try {
        onDropAction(activePayload, position);
      } finally {
        clearDropHighlights(container);
        restoreDragCollapse();
      }
    });
  }

  function visibleTreeRows(container) {
    return Array.from(container.querySelectorAll('.n1-exp-row'))
      .filter((row) => !row.closest('.n1-exp-children.collapsed'));
  }

  function summarizeSelection(documents, selectedSet) {
    let totalCount = 0;
    let visibleCount = 0;
    let hiddenCount = 0;
    let pageCount = 0;
    let removableCount = 0;
    let singleLabel = '';
    const orderedUids = [];

    for (const doc of documents || []) {
      for (const item of doc.items || []) {
        if (!selectedSet.has(item.uid)) continue;
        totalCount++;
        orderedUids.push(item.uid);
        if (item.isHidden) hiddenCount++;
        else visibleCount++;
        if (item.type === 'page') pageCount++;
        if (item.type === 'blank' || item.isDuplicate === true) removableCount++;
        if (totalCount === 1) {
          singleLabel = item.type === 'blank' ? '空白頁' : `P.${item.pageIndex + 1}`;
        }
      }
    }
    return { totalCount, visibleCount, hiddenCount, pageCount, removableCount, singleLabel, orderedUids };
  }

  function openContextMenu(container, ctx, clientX, clientY, selectedSet) {
    const { documents, callbacks } = ctx;
    if (typeof callbacks?.onBatchAction !== 'function') return;
    const stats = summarizeSelection(documents, selectedSet);
    if (stats.totalCount === 0) return;
    const uids = new Set(stats.orderedUids);
    const run = (action) => () => callbacks.onBatchAction(action, uids);
    openMenu(container, clientX, clientY, stats.totalCount === 1 ? stats.singleLabel : `${stats.totalCount}件を選択中`, [
      stats.visibleCount > 0 && ['eyeOff', '除外（非表示）する', stats.visibleCount, run('hide'), 'is-danger'],
      stats.hiddenCount > 0 && ['eye', '戻す（表示する）', stats.hiddenCount, run('restore')],
      stats.pageCount > 0 && ['rotate', '90°回転', stats.pageCount, run('rotate')],
      stats.pageCount > 0 && ['duplicate', '複製', stats.pageCount, run('duplicate')],
      stats.removableCount > 0 && ['trash', '空白・複製を削除', stats.removableCount, run('remove'), 'is-danger'],
      null,
      ['up', '1つ前へ動かす', null, run('prev')],
      ['down', '1つ後ろへ動かす', null, run('next')],
      ['blank', '前に空白を入れる', null, run('blank')],
      null,
      [null, '選択を解除', null, () => callbacks.onSelectionChange?.(new Set(), null)]
    ]);
  }

  /** items: [icon, label, count, onSelect, className] の並び。null は区切り線、false は出さない */
  function openMenu(container, clientX, clientY, title, items) {
    closeContextMenu();
    const menu = document.createElement('div');
    menu.className = 'n1-exp-context-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', title || '操作');
    if (title) {
      const header = document.createElement('div');
      header.className = 'n1-ctx-header';
      header.textContent = title;
      menu.appendChild(header);
    }
    for (const entry of items) {
      if (entry === false) continue;
      if (entry === null) {
        const sep = document.createElement('div');
        sep.className = 'n1-ctx-sep';
        sep.setAttribute('role', 'separator');
        menu.appendChild(sep);
        continue;
      }
      const [iconName, label, count, onSelect, extraClass] = entry;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `n1-ctx-item${extraClass ? ` ${extraClass}` : ''}`;
      btn.setAttribute('role', 'menuitem');
      const left = document.createElement('span');
      left.className = 'n1-ctx-item-left';
      if (iconName) {
        const iconSpan = document.createElement('span');
        iconSpan.className = 'n1-ctx-icon';
        appendIcon(iconSpan, iconName);
        left.appendChild(iconSpan);
      }
      const textSpan = document.createElement('span');
      textSpan.textContent = label;
      left.appendChild(textSpan);
      btn.appendChild(left);
      if (count !== null && count !== undefined) {
        const badge = document.createElement('span');
        badge.className = 'n1-ctx-count';
        badge.textContent = String(count);
        btn.appendChild(badge);
      }
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeContextMenu();
        onSelect();
      });
      menu.appendChild(btn);
    }

    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    const pad = 8;
    menu.style.left = `${Math.max(pad, Math.min(clientX, window.innerWidth - rect.width - pad))}px`;
    menu.style.top = `${Math.max(pad, Math.min(clientY, window.innerHeight - rect.height - pad))}px`;

    const onPointerDown = (e) => { if (!menu.contains(e.target)) closeContextMenu(); };
    const onKeyDown = (e) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (e.key !== 'Escape' && !step) return;
      e.preventDefault();
      e.stopPropagation();
      if (!step) { closeContextMenu(); return; }
      const all = [...menu.querySelectorAll('.n1-ctx-item')], i = all.indexOf(document.activeElement);
      all[(i + step + all.length + (i < 0 && step < 0 ? 1 : 0)) % all.length].focus();
    };
    const onScrollOrResize = () => closeContextMenu();

    activeContextMenu = menu;
    activeContextCleanup = () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      container.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    container.addEventListener('scroll', onScrollOrResize, { passive: true, capture: true });
    window.addEventListener('resize', onScrollOrResize);
  }
  /** 紙面など、一覧の外から選択項目のメニューを開く */
  function openSelectionMenu(tree, view, clientX, clientY, selectedSet) {
    const ctx = containerCtxMap.get(tree);
    if (ctx) openContextMenu(view, ctx, clientX, clientY, selectedSet);
  }

  function handleTreeKey(event) {
    const container = event.currentTarget;
    const ctx = containerCtxMap.get(container);
    const targetEl = event.target;
    const isInput = targetEl && (targetEl.tagName === 'INPUT' || targetEl.tagName === 'TEXTAREA' || targetEl.isContentEditable);

    if (event.key === 'Escape') {
      if (activeContextMenu) {
        event.preventDefault();
        event.stopPropagation();
        closeContextMenu();
        return;
      }
      if (ctx?.selectedItemUids && ctx.selectedItemUids.size > 0 && typeof ctx.callbacks?.onSelectionChange === 'function') {
        event.preventDefault();
        event.stopPropagation();
        ctx.callbacks.onSelectionChange(new Set(), null);
        return;
      }
      return;
    }

    if ((event.ctrlKey || event.metaKey) && !event.altKey && !isInput && (event.key === 'a' || event.key === 'A')) {
      if (typeof ctx?.callbacks?.onSelectionChange === 'function') {
        const itemRows = visibleTreeRows(container).filter((r) => r.classList.contains('is-item') && r.dataset.itemUid);
        if (itemRows.length > 0) {
          event.preventDefault();
          const allUids = new Set(itemRows.map((r) => r.dataset.itemUid));
          ctx.callbacks.onSelectionChange(allUids, itemRows[0].dataset.itemUid);
        }
      }
      return;
    }

    if (!targetEl.matches || !targetEl.matches('.n1-exp-row') || event.altKey || event.ctrlKey || event.metaKey) return;
    const rows = visibleTreeRows(container);
    const index = rows.indexOf(targetEl);
    let target;
    switch (event.key) {
      case 'ArrowDown': target = rows[index + 1]; break;
      case 'ArrowUp': target = rows[index - 1]; break;
      case 'Home': target = rows[0]; break;
      case 'End': target = rows.at(-1); break;
      case 'ArrowRight':
        if (targetEl.getAttribute('aria-expanded') === 'false') targetEl.querySelector('.n1-exp-chevron')?.click();
        else target = targetEl.parentElement.querySelector(':scope > .n1-exp-children:not(.collapsed) .n1-exp-row');
        break;
      case 'ArrowLeft':
        if (targetEl.getAttribute('aria-expanded') === 'true') targetEl.querySelector('.n1-exp-chevron')?.click();
        else target = targetEl.parentElement.closest('.n1-exp-children')?.previousElementSibling;
        break;
      case 'Enter':
      case ' ': targetEl.click(); break;
      default: return;
    }
    event.preventDefault();
    target?.focus();
  }

  function bindContainerEvents(container) {
    if (boundContainers.has(container)) return;
    boundContainers.add(container);

    container.addEventListener('keydown', handleTreeKey);

    // Prevent browser text selection flash on Shift+click range selection
    container.addEventListener('mousedown', (e) => {
      if (e.shiftKey && e.target.closest('.n1-exp-row.is-item')) {
        e.preventDefault();
      }
    });

    container.addEventListener('contextmenu', (e) => {
      const ctx = containerCtxMap.get(container);
      if (!ctx || typeof ctx.callbacks?.onBatchAction !== 'function') return;
      const row = e.target.closest('.n1-exp-row');
      if (!row || !container.contains(row)) return;
      e.preventDefault();

      const currentSet = toUidSet(ctx.selectedItemUids);
      let nextSet = currentSet;
      let nextAnchor = ctx.selectionAnchorUid || null;

      if (row.classList.contains('is-item')) {
        const uid = row.dataset.itemUid;
        if (!uid) return;
        if (!currentSet.has(uid)) {
          nextSet = new Set([uid]);
          nextAnchor = uid;
          if (typeof ctx.callbacks.onSelectionChange === 'function') {
            ctx.callbacks.onSelectionChange(nextSet, nextAnchor);
          }
        }
      } else if (row.classList.contains('is-sheet') || row.classList.contains('is-doc')) {
        const uids = collectDescendantItemUids(row);
        if (uids.length === 0) return;
        if (!uids.some((u) => currentSet.has(u))) {
          nextSet = new Set(uids);
          nextAnchor = uids[0];
          if (typeof ctx.callbacks.onSelectionChange === 'function') {
            ctx.callbacks.onSelectionChange(nextSet, nextAnchor);
          }
        }
      } else {
        return;
      }

      const freshCtx = containerCtxMap.get(container) || ctx;
      openContextMenu(container, freshCtx, e.clientX, e.clientY, nextSet);
    });
  }

  function chooseDestination(container, destinations, onMove) {
    const dialog = document.createElement('dialog');
    dialog.className = 'n1-exp-move-dialog';
    const form = document.createElement('form');
    form.method = 'dialog';
    const label = document.createElement('label');
    label.textContent = '移動先のPDF';
    const select = document.createElement('select');
    select.className = 't3-select';
    for (const doc of destinations) select.add(new Option(doc.name, doc.id));
    label.append(select);
    const cancel = document.createElement('button');
    cancel.type = 'submit';
    cancel.value = 'cancel';
    cancel.className = 't3-btn t3-btn-sm';
    cancel.textContent = 'キャンセル';
    const move = document.createElement('button');
    move.type = 'submit';
    move.value = 'move';
    move.className = 't3-btn t3-btn-primary t3-btn-sm';
    move.textContent = '末尾へ移動';
    const actions = document.createElement('div');
    actions.append(cancel, move);
    form.append(label, actions);
    dialog.setAttribute('aria-label', '別のPDFにページを移動');
    dialog.append(form);
    dialog.addEventListener('close', () => {
      if (dialog.returnValue === 'move') onMove(select.value);
      dialog.remove();
    });
    container.closest('.n1-explorer-drawer').append(dialog);
    dialog.showModal();
    select.focus();
  }

  function createDownloadUrls() {
    const urls = new Map();
    function release(url) {
      clearTimeout(urls.get(url));
      URL.revokeObjectURL(url);
      urls.delete(url);
    }
    function clear() {
      for (const url of urls.keys()) release(url);
    }
    return {
      create(blob) {
        clear();
        const url = URL.createObjectURL(blob);
        urls.set(url, setTimeout(() => release(url), 30000));
        return url;
      },
      clear
    };
  }

  // A navigation can abort an IndexedDB write. Keep only pending layout metadata in this tab.
  function createWorkspaceJournal(cacheKey) {
    const key = `${cacheKey}:pending-workspace`;
    let lastWrite = 0;
    function read() {
      try {
        return JSON.parse(sessionStorage.getItem(key));
      } catch (_) {
        return null;
      }
    }
    return {
      write(workspaceState) {
        const savedAt = Math.max(Date.now(), lastWrite + 1);
        lastWrite = savedAt;
        try {
          sessionStorage.setItem(key, JSON.stringify({ savedAt, workspaceState }));
        } catch (_) {
          // IndexedDB still saves in environments that restrict sessionStorage.
        }
        return savedAt;
      },
      clear(savedAt) {
        try {
          if (savedAt === undefined || read()?.savedAt === savedAt) sessionStorage.removeItem(key);
        } catch (_) {}
      },
      newerThan(savedAt, entries) {
        const pending = read();
        const docs = pending?.workspaceState?.documents;
        if (!Array.isArray(docs) || pending.savedAt <= (savedAt || 0)) return null;
        const ids = new Set(entries.map((entry) => entry.id));
        const canRestore = docs.every((doc) => ids.has(doc.sourceId) &&
          doc.items.every((item) => item.blank || ids.has(item.sourceId)));
        return canRestore ? pending.workspaceState : null;
      }
    };
  }

  function applyPagePreview(Model, img, bitmap, autoRotate = false) {
    const cellW = Number(img.dataset.slotW);
    const cellH = Number(img.dataset.slotH);
    const auto = autoRotate ? Model.getA3AutoRotation(bitmap.width, bitmap.height, cellW, cellH) : 0;
    const rotation = Number(img.dataset.rotation) + auto;
    const fit = Model.getPageFit(bitmap.width, bitmap.height, cellW, cellH, 1, rotation);
    img.style.width = `${100 * bitmap.width * fit / cellW}%`;
    img.style.height = `${100 * bitmap.height * fit / cellH}%`;
    img.style.setProperty('--page-rotation', `${rotation}deg`);
    img.src = bitmap.url;
  }

  function renderExplorerTree(ctx) {
    const {
      Model,
      container,
      documents,
      computedByDocId,
      slotsPerSheet = 4,
      a3Mode = false,
      searchQuery,
      selectedKey,
      selectedItemUids,
      formatBytes,
      callbacks
    } = ctx;

    bindContainerEvents(container);
    containerCtxMap.set(container, ctx);

    const prevScrollTop = container.scrollTop;
    const prevScrollLeft = container.scrollLeft;
    const focusedRow = container.contains(document.activeElement)
      ? document.activeElement.closest('.n1-exp-row')
      : null;
    const focusedControl = focusedRow ? document.activeElement.getAttribute('aria-label') : null;

    if (documents.length === 0) {
      closeContextMenu();
      container.innerHTML = '<div class="n1-drawer-empty">PDFを読み込むとエクスプローラーに階層表示されます</div>';
      return;
    }

    const selectedSet = toUidSet(selectedItemUids);
    const isMulti = selectedSet.size >= 2;
    const hasMultiSelect = typeof callbacks?.onSelectionChange === 'function';
    const isFlat1Up = !a3Mode && Math.max(1, parseInt(slotsPerSheet, 10) || 1) === 1;
    const q = String(searchQuery || '').trim().toLowerCase();
    const frag = document.createDocumentFragment();
    let matchedAny = false;

    function toggleGroupSelection(rowEl) {
      const liveCtx = containerCtxMap.get(container) || ctx;
      const uids = collectDescendantItemUids(rowEl);
      if (uids.length === 0) return;
      const next = new Set(toUidSet(liveCtx.selectedItemUids));
      if (next.size === 0 && liveCtx.selectedKey?.startsWith('item:')) {
        next.add(liveCtx.selectedKey.slice(5));
      }
      const allSelected = uids.every((uid) => next.has(uid));
      if (allSelected) {
        for (const uid of uids) next.delete(uid);
      } else {
        for (const uid of uids) next.add(uid);
      }
      callbacks.onSelectionChange(next, uids[0]);
    }

    function buildItemRow(doc, entry, sheetIdxForSelect) {
      const it = entry.item;
      const itemRow = document.createElement('div');
      const rowClasses = ['n1-exp-row', 'is-item'];
      const inSet = selectedSet.has(it.uid);
      if (isMulti && inSet) rowClasses.push('is-multi-selected');
      else if (!isMulti && (selectedKey === `item:${it.uid}` || inSet)) rowClasses.push('is-selected');
      if (entry.isHidden || entry.isRangeExcluded) rowClasses.push('is-item-hidden');
      itemRow.className = rowClasses.join(' ');
      itemRow.setAttribute('role', 'treeitem');
      itemRow.tabIndex = 0;
      itemRow.dataset.nodeKind = 'item';
      itemRow.dataset.docId = doc.id;
      itemRow.dataset.itemUid = it.uid;

      const itemGrip = document.createElement('span');
      itemGrip.className = 'n1-exp-grip';
      appendIcon(itemGrip, 'grip');
      itemGrip.title = 'ドラッグしてページ順序・所属PDFを変更';

      const itemIcon = document.createElement('span');
      const itemLabel = document.createElement('span');
      itemLabel.className = 'n1-exp-label';

      const pills = [];

      if (entry.isHidden) {
        itemIcon.className = 'n1-exp-icon is-hidden';
        appendIcon(itemIcon, 'eyeOff');
        itemLabel.textContent = it.type === 'blank' ? '空白頁' : `P.${it.pageIndex + 1}`;
        const p = document.createElement('span');
        p.className = 'n1-exp-pill is-hidden';
        p.textContent = '除外';
        pills.push(p);
      } else if (it.type === 'blank') {
        itemIcon.className = 'n1-exp-icon is-blank';
        appendIcon(itemIcon, 'blank');
        itemLabel.textContent = '空白頁';
        const p = document.createElement('span');
        p.className = 'n1-exp-pill is-blank';
        p.textContent = '空白';
        pills.push(p);
      } else if (it.isDuplicate || entry.copyNumber > 1) {
        itemIcon.className = 'n1-exp-icon is-duplicate';
        appendIcon(itemIcon, 'duplicate');
        itemLabel.textContent = `P.${it.pageIndex + 1}`;
        const p = document.createElement('span');
        p.className = 'n1-exp-pill is-dup';
        p.textContent = entry.copyNumber > 1 ? `複製 [${entry.copyNumber}]` : '複製';
        pills.push(p);
      } else {
        itemIcon.className = 'n1-exp-icon is-page';
        appendIcon(itemIcon, 'page');
        itemLabel.textContent = `P.${it.pageIndex + 1}`;
      }

      if (entry.isRangeExcluded && !entry.isHidden) {
        const p = document.createElement('span');
        p.className = 'n1-exp-pill is-hidden';
        p.textContent = '範囲外';
        pills.push(p);
      }

      if (a3Mode && it.type === 'page' && it.isA3Full && !entry.isHidden && !entry.isRangeExcluded) {
        const p = document.createElement('span');
        p.className = 'n1-exp-pill is-a3full';
        p.textContent = 'A3全画面';
        pills.push(p);
      }

      if (entry.isForeign && it.sourceDocName) {
        const srcPill = document.createElement('span');
        srcPill.className = 'n1-exp-pill is-source';
        srcPill.textContent = formatShortSourceName(it.sourceDocName);
        srcPill.title = `元PDF: ${it.sourceDocName} (P.${it.pageIndex + 1})`;
        itemLabel.title = `${it.sourceDocName} — P.${it.pageIndex + 1}`;
        pills.push(srcPill);
      }

      if (it.rotation) {
        const rotationPill = document.createElement('span');
        rotationPill.className = 'n1-exp-pill is-rotation';
        rotationPill.textContent = `${it.rotation}°`;
        pills.push(rotationPill);
      }

      const itemActions = document.createElement('span');
      itemActions.className = 'n1-exp-actions';

      itemActions.appendChild(
        createActionButton('up', '上に移動', '', () => callbacks.onMoveItemOffset(doc, it.uid, -1), entry.itemIndex === 0)
      );
      itemActions.appendChild(
        createActionButton('down', '下に移動', '', () => callbacks.onMoveItemOffset(doc, it.uid, 1), entry.itemIndex === doc.items.length - 1)
      );

      if (it.type === 'page') {
        const rotateButton = createActionButton('rotate', '90°回転', '', () => callbacks.onRotateItem(doc, it.uid));
        rotateButton.dataset.action = 'rotate';
        itemActions.append(rotateButton);
        if (a3Mode && typeof callbacks.onToggleA3Full === 'function') {
          itemActions.appendChild(
            createActionButton(
              'expandA3',
              it.isA3Full ? 'A4 (2面) に戻す' : 'A3全画面に切替',
              it.isA3Full ? 'is-active' : '',
              () => callbacks.onToggleA3Full(doc, it.uid)
            )
          );
        }
        itemActions.appendChild(
          createActionButton('duplicate', 'このページを複製', '', () => callbacks.onDuplicateItem(doc, it.uid))
        );
        itemActions.appendChild(
          createActionButton('plusBlank', '前に空白頁を挿入', '', () => callbacks.onInsertBlank(doc, it.uid))
        );
        itemActions.appendChild(
          createActionButton(
            entry.isHidden ? 'eye' : 'eyeOff',
            entry.isHidden ? 'このページを復元 (表示)' : 'このページを除外 (非表示)',
            entry.isHidden ? '' : 'is-danger',
            () => callbacks.onToggleHideItem(doc, it.uid)
          )
        );
        if (it.isDuplicate) {
          itemActions.appendChild(
            createActionButton('trash', '複製ページを削除', 'is-danger', () => callbacks.onRemoveItem(doc, it.uid))
          );
        }
      } else if (it.type === 'blank') {
        itemActions.appendChild(
          createActionButton('trash', '空白頁を削除', 'is-danger', () => callbacks.onRemoveItem(doc, it.uid))
        );
      }
      if (documents.length > 1) {
        itemActions.append(createActionButton('pdf', '別のPDFに移動', '', () => {
          chooseDestination(container, documents.filter((target) => target.id !== doc.id),
            (targetId) => callbacks.onAppendItemToDoc(doc.id, it.uid, targetId));
        }));
      }

      itemRow.append(itemGrip, itemIcon, itemLabel, ...pills, itemActions);
      itemRow.addEventListener('click', (e) => {
        const liveCtx = containerCtxMap.get(container) || ctx;
        const isToggle = e.ctrlKey || e.metaKey;
        const isRange = e.shiftKey;

        if (hasMultiSelect && isRange) {
          e.preventDefault();
          const visibleItems = visibleTreeRows(container).filter((r) => r.classList.contains('is-item') && r.dataset.itemUid);
          const anchorUid = liveCtx.selectionAnchorUid
            || (liveCtx.selectedKey?.startsWith('item:') ? liveCtx.selectedKey.slice(5) : it.uid);
          const startIdx = visibleItems.findIndex((r) => r.dataset.itemUid === anchorUid);
          const endIdx = visibleItems.findIndex((r) => r.dataset.itemUid === it.uid);
          const next = isToggle ? new Set(toUidSet(liveCtx.selectedItemUids)) : new Set();
          if (startIdx === -1 || endIdx === -1) {
            next.add(it.uid);
          } else {
            const from = Math.min(startIdx, endIdx);
            const to = Math.max(startIdx, endIdx);
            for (let i = from; i <= to; i++) next.add(visibleItems[i].dataset.itemUid);
          }
          callbacks.onSelectionChange(next, anchorUid);
          return;
        }

        if (hasMultiSelect && isToggle) {
          const next = new Set(toUidSet(liveCtx.selectedItemUids));
          if (next.size === 0 && liveCtx.selectedKey?.startsWith('item:')) {
            next.add(liveCtx.selectedKey.slice(5));
          }
          if (next.has(it.uid)) next.delete(it.uid);
          else next.add(it.uid);
          callbacks.onSelectionChange(next, it.uid);
          return;
        }

        if (hasMultiSelect) {
          callbacks.onSelectionChange(new Set([it.uid]), it.uid);
        }
        const selector = (!entry.isHidden && !entry.isRangeExcluded)
          ? `[data-item-uid="${it.uid}"]`
          : `#sheet-${doc.id}-${sheetIdxForSelect}`;
        callbacks.onSelect(`item:${it.uid}`, selector);
      });

      attachDragHandlers(
        container,
        itemRow,
        { kind: 'item', docId: doc.id, uid: it.uid },
        (p) => p.kind === 'item' && p.uid !== it.uid,
        (p, pos) => {
          if (p.docId === doc.id) {
            callbacks.onMoveItem(doc, p.uid, it.uid, pos);
          } else if (typeof callbacks.onMoveItemAcrossDocs === 'function') {
            callbacks.onMoveItemAcrossDocs(p.docId, p.uid, doc.id, it.uid, pos);
          }
        }
      );

      return itemRow;
    }

    documents.forEach((doc, docIdx) => {
      const info = computedByDocId.get(doc.id);
      if (!info) return;

      const docMatchesQuery = !q || Model.matchesSearchQuery(doc.name, q);

      const visibleSheetDescriptors = [];
      info.sheets.forEach((sheet) => {
        const sheetLabel = `シート ${sheet.sheetIndexInDoc + 1}`;
        const rangeLabel = Model.formatPageRangeBadge(sheet.pageNums);
        const sheetMatches = docMatchesQuery || (!isFlat1Up && Model.matchesSearchQuery(`${sheetLabel} ${rangeLabel}`, q));

        const matchingEntries = sheet.items.filter((entry) => {
          if (sheetMatches) return true;
          const it = entry.item;
          const srcPart = entry.isForeign && it.sourceDocName ? ` ${it.sourceDocName}` : '';
          const label = it.type === 'blank'
            ? '空白頁 blank'
            : `P.${it.pageIndex + 1} ページ${it.pageIndex + 1}${srcPart}${entry.isHidden ? ' 除外 非表示' : ''}${it.isDuplicate || entry.copyNumber > 1 ? ' 複製' : ''}`;
          return Model.matchesSearchQuery(label, q);
        });

        if (matchingEntries.length > 0 || (sheetMatches && sheet.items.length === 0)) {
          visibleSheetDescriptors.push({ sheet, entries: matchingEntries });
        }
      });

      if (!docMatchesQuery && visibleSheetDescriptors.length === 0) {
        return;
      }
      matchedAny = true;

      const docNode = document.createElement('div');
      docNode.className = 'n1-exp-node';
      docNode.dataset.docId = doc.id;

      // Level 1: PDF Row
      const docRow = document.createElement('div');
      docRow.className = `n1-exp-row is-doc${selectedKey === `doc:${doc.id}` ? ' is-selected' : ''}`;
      docRow.setAttribute('role', 'treeitem');
      docRow.tabIndex = 0;
      docRow.setAttribute('aria-expanded', String(Boolean(doc.expanded || q)));
      docRow.dataset.nodeKind = 'doc';
      docRow.dataset.docId = doc.id;

      const docChevron = document.createElement('button');
      docChevron.type = 'button';
      docChevron.className = `n1-exp-chevron${(doc.expanded || q) ? ' is-open' : ''}`;
      docChevron.setAttribute('aria-label', 'PDFを展開/折りたたみ');
      appendIcon(docChevron, 'chevron');

      const docGrip = document.createElement('span');
      docGrip.className = 'n1-exp-grip';
      appendIcon(docGrip, 'grip');
      docGrip.title = 'ドラッグしてPDFの順序を変更';

      const docIcon = document.createElement('span');
      docIcon.className = 'n1-exp-icon is-pdf';
      appendIcon(docIcon, 'pdf');

      const docLabel = document.createElement('span');
      docLabel.className = 'n1-exp-label';
      docLabel.textContent = doc.name;
      docLabel.title = `${doc.name} (${doc.numPages}頁 / ${formatBytes(doc.size)})`;

      const docMeta = document.createElement('span');
      docMeta.className = 'n1-exp-meta hide-on-hover';
      const activeSheetCount = info.sheets.filter((s) => s.visibleItems.length > 0).length;
      docMeta.textContent = isFlat1Up
        ? `${info.activePageCount}頁`
        : `${info.activePageCount}頁·${activeSheetCount}枚`;

      const docActions = document.createElement('span');
      docActions.className = 'n1-exp-actions';
      docActions.appendChild(
        createActionButton('up', 'PDFを上に移動', '', () => callbacks.onMoveDoc(docIdx, docIdx - 1, 'before'), docIdx === 0)
      );
      docActions.appendChild(
        createActionButton('down', 'PDFを下に移動', '', () => callbacks.onMoveDoc(docIdx, docIdx + 1, 'after'), docIdx === documents.length - 1)
      );
      docActions.appendChild(
        createActionButton('trash', 'このPDFを削除', 'is-danger', () => callbacks.onRemoveDoc(doc.id))
      );

      docRow.append(docChevron, docGrip, docIcon, docLabel, docMeta, docActions);
      docRow.addEventListener('click', (e) => {
        if (hasMultiSelect && (e.ctrlKey || e.metaKey)) {
          toggleGroupSelection(docRow);
          return;
        }
        if (hasMultiSelect) {
          callbacks.onSelectionChange(new Set(), null);
        }
        callbacks.onSelect(`doc:${doc.id}`, `[data-doc-section="${doc.id}"], #sheet-${doc.id}-0`);
      });

      attachDragHandlers(
        container,
        docRow,
        { kind: 'doc', docId: doc.id },
        (p) => (p.kind === 'doc' && p.docId !== doc.id) || (p.kind === 'item' && p.docId !== doc.id),
        (p, pos) => {
          if (p.kind === 'doc') {
            const fromIdx = documents.findIndex((d) => d.id === p.docId);
            const toIdx = documents.findIndex((d) => d.id === doc.id);
            callbacks.onMoveDoc(fromIdx, toIdx, pos);
          } else if (p.kind === 'item' && typeof callbacks.onAppendItemToDoc === 'function') {
            callbacks.onAppendItemToDoc(p.docId, p.uid, doc.id);
          }
        },
        (p) => (p.kind === 'item' ? 'into' : 'before-after')
      );

      docNode.appendChild(docRow);

      // Level 2 Container: Pages directly (1-up) OR Sheets (N-up)
      const docChildren = document.createElement('div');
      docChildren.className = `n1-exp-children${(doc.expanded || q) ? '' : ' collapsed'}`;
      docChildren.setAttribute('role', 'group');

      docChevron.addEventListener('click', (e) => {
        e.stopPropagation();
        doc.expanded = !doc.expanded;
        if (q) {
          callbacks.onTreeChanged();
          return;
        }
        docChildren.classList.toggle('collapsed', !doc.expanded);
        docChevron.classList.toggle('is-open', doc.expanded);
        docRow.setAttribute('aria-expanded', String(doc.expanded));
      });

      if (isFlat1Up) {
        visibleSheetDescriptors.forEach(({ sheet, entries }) => {
          const sIdx = sheet.sheetIndexInDoc;
          entries.forEach((entry) => {
            docChildren.appendChild(buildItemRow(doc, entry, sIdx));
          });
        });
      } else {
        const totalSheetsInDoc = info.sheets.length;

        visibleSheetDescriptors.forEach(({ sheet, entries }) => {
          const sIdx = sheet.sheetIndexInDoc;
          const isSheetOpen = q ? true : doc.sheetExpanded[sIdx] !== false;

          const sheetNode = document.createElement('div');
          sheetNode.className = 'n1-exp-node';
          sheetNode.dataset.sheetIdx = String(sIdx);

          const sheetRow = document.createElement('div');
          sheetRow.className = `n1-exp-row is-sheet${selectedKey === `sheet:${doc.id}:${sIdx}` ? ' is-selected' : ''}`;
          sheetRow.setAttribute('role', 'treeitem');
          sheetRow.tabIndex = 0;
          sheetRow.setAttribute('aria-expanded', String(isSheetOpen));
          sheetRow.dataset.nodeKind = 'sheet';
          sheetRow.dataset.docId = doc.id;
          sheetRow.dataset.sheetIdx = String(sIdx);

          const sheetChevron = document.createElement('button');
          sheetChevron.type = 'button';
          sheetChevron.className = `n1-exp-chevron${isSheetOpen ? ' is-open' : ''}`;
          sheetChevron.setAttribute('aria-label', 'シートを展開/折りたたみ');
          appendIcon(sheetChevron, 'chevron');

          const sheetGrip = document.createElement('span');
          sheetGrip.className = 'n1-exp-grip';
          appendIcon(sheetGrip, 'grip');
          sheetGrip.title = 'ドラッグしてシートの順序を変更';

          const sheetIcon = document.createElement('span');
          sheetIcon.className = 'n1-exp-icon is-sheet';
          appendIcon(sheetIcon, 'sheet');

          const origNo = sheet.originalSheetNo || (sIdx + 1);
          const sheetLabel = document.createElement('span');
          sheetLabel.className = 'n1-exp-label';
          sheetLabel.textContent = `シート ${origNo}`;
          if (origNo !== sIdx + 1) {
            sheetLabel.title = `元のシート ${origNo}（現在の出力順 #${sIdx + 1}）`;
          }

          const hiddenInSheet = sheet.items.filter((e) => e.isHidden).length;
          const sheetMeta = document.createElement('span');
          sheetMeta.className = 'n1-exp-meta hide-on-hover';
          const baseRange = sheet.visibleItems.length > 0
            ? Model.formatPageRangeBadge(sheet.pageNums)
            : '全除外';
          sheetMeta.textContent = hiddenInSheet > 0 ? `${baseRange} · -${hiddenInSheet}` : baseRange;
          sheetMeta.title = hiddenInSheet > 0
            ? `表示 ${sheet.visibleItems.length}枠 / 除外 ${hiddenInSheet}頁`
            : `表示 ${sheet.visibleItems.length}枠`;

          const sheetActions = document.createElement('span');
          sheetActions.className = 'n1-exp-actions';
          sheetActions.appendChild(
            createActionButton('up', 'シートを上に移動', '', () => callbacks.onMoveSheet(doc, sIdx, sIdx - 1, 'before'), sIdx === 0)
          );
          sheetActions.appendChild(
            createActionButton('down', 'シートを下に移動', '', () => callbacks.onMoveSheet(doc, sIdx, sIdx + 1, 'after'), sIdx === totalSheetsInDoc - 1)
          );

          const sheetPills = [];
          if (a3Mode && sheet.isA3FullSheet) {
            const a3Pill = document.createElement('span');
            a3Pill.className = 'n1-exp-pill is-a3full';
            a3Pill.textContent = 'A3';
            a3Pill.title = 'A3全画面 (1面)';
            sheetPills.push(a3Pill);
          }
          if (origNo !== sIdx + 1) {
            const pill = document.createElement('span');
            pill.className = 'n1-exp-pill is-order';
            pill.textContent = `#${sIdx + 1}`;
            pill.title = `出力順 #${sIdx + 1}`;
            sheetPills.push(pill);
          }
          sheetRow.append(sheetChevron, sheetGrip, sheetIcon, sheetLabel, ...sheetPills, sheetMeta, sheetActions);
          sheetRow.addEventListener('click', (e) => {
            if (hasMultiSelect && (e.ctrlKey || e.metaKey)) {
              toggleGroupSelection(sheetRow);
              return;
            }
            if (hasMultiSelect) {
              callbacks.onSelectionChange(new Set(), null);
            }
            callbacks.onSelect(`sheet:${doc.id}:${sIdx}`, `#sheet-${doc.id}-${sIdx}`);
          });

          attachDragHandlers(
            container,
            sheetRow,
            { kind: 'sheet', docId: doc.id, sheetIdx: sIdx },
            (p) => p.kind === 'sheet' && p.docId === doc.id && p.sheetIdx !== sIdx,
            (p, pos) => callbacks.onMoveSheet(doc, p.sheetIdx, sIdx, pos)
          );

          sheetNode.appendChild(sheetRow);

          // Level 3 Container: Page / Blank / Hidden Items inside Sheet
          const sheetChildren = document.createElement('div');
          sheetChildren.className = `n1-exp-children${isSheetOpen ? '' : ' collapsed'}`;
          sheetChildren.setAttribute('role', 'group');

          sheetChevron.addEventListener('click', (e) => {
            e.stopPropagation();
            const nextOpen = !(doc.sheetExpanded[sIdx] !== false);
            doc.sheetExpanded[sIdx] = nextOpen;
            if (q) {
              callbacks.onTreeChanged();
              return;
            }
            sheetChildren.classList.toggle('collapsed', !nextOpen);
            sheetChevron.classList.toggle('is-open', nextOpen);
            sheetRow.setAttribute('aria-expanded', String(nextOpen));
          });

          entries.forEach((entry) => {
            sheetChildren.appendChild(buildItemRow(doc, entry, sIdx));
          });

          sheetNode.appendChild(sheetChildren);
          docChildren.appendChild(sheetNode);
        });
      }

      docNode.appendChild(docChildren);
      frag.appendChild(docNode);
    });

    if (!matchedAny) {
      container.innerHTML = '<div class="n1-drawer-empty">一致するファイルやページがありません</div>';
      return;
    }

    container.replaceChildren(frag);
    if (focusedRow) {
      const { nodeKind, docId, sheetIdx, itemUid } = focusedRow.dataset;
      const rows = visibleTreeRows(container);
      const row = rows.find((candidate) => itemUid
        ? candidate.dataset.itemUid === itemUid
        : candidate.dataset.docId === docId && candidate.dataset.nodeKind === nodeKind && candidate.dataset.sheetIdx === sheetIdx)
        || rows.find((candidate) => candidate.dataset.docId === docId)
        || rows[0];
      const control = focusedControl && row?.querySelector(`button[aria-label="${CSS.escape(focusedControl)}"]:not(:disabled)`);
      (control || row)?.focus({ preventScroll: true });
    }
    container.scrollTop = prevScrollTop;
    container.scrollLeft = prevScrollLeft;
  }

  root.N1ExplorerUI = {
    ICONS,
    createDownloadUrls,
    createWorkspaceJournal,
    applyPagePreview,
    formatShortSourceName,
    syncSelectionClasses,
    closeContextMenu,
    openMenu,
    openSelectionMenu,
    renderExplorerTree
  };
})(window);
