/**
 * N-in-1 PDF Explorer & Sheet Grouping Data Model (v3.4.0)
 * Pure, framework-free state helpers shared by the browser UI and Node unit tests.
 *
 * Design invariant:
 * - Each loaded PDF owns a flat ordered `items` array (`page` or `blank`).
 * - Every `page` item tracks its origin (`sourceDocId`, `sourceDocName`) so pages
 *   can be moved or duplicated across PDFs while retaining their source identity.
 * - Hidden (`isHidden: true`) items stay in `items` at their original position.
 * - Sheets are derived views partitioning `items` contiguously into slices `[startIdx..endIdx]`:
 *   each sheet collects up to `slotsPerSheet` visible items, while any hidden/range-excluded
 *   items encountered within that span remain anchored inside that sheet.
 * - Reordering a sheet moves its entire `[startIdx..endIdx]` slice (including anchored hidden items).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.N1ExplorerModel = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  let uidCounter = 1;

  function nextUid(prefix = 'item') {
    uidCounter += 1;
    return `${prefix}_${Date.now().toString(36)}_${uidCounter.toString(36)}`;
  }

  function createDocument({ id, name, size = 0, numPages = 0, pdfDoc = null, buffer = null }) {
    const docId = id || nextUid('doc');
    const docName = String(name || 'document.pdf');
    const items = [];
    for (let i = 0; i < numPages; i++) {
      items.push({
        uid: nextUid('pg'),
        type: 'page',
        pageIndex: i,
        originalOrder: i,
        sourceDocId: docId,
        sourceDocName: docName,
        isHidden: false,
        isDuplicate: false,
        isA3Full: false,
        rotation: 0
      });
    }
    return {
      id: docId,
      name: docName,
      size,
      numPages,
      pdfDoc,
      buffer,
      items,
      expanded: true,
      sheetExpanded: {}, // sheetIndexInDoc -> boolean (defaults to true)
      _originSlots: null,
      _originSheetByUid: {}
    };
  }

  // Validate against the largest loaded PDF, then clip the accepted range per document.
  function parsePageRange(str, totalPages, { clip = false, collect = true } = {}) {
    const normalized = String(str || '')
      .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/[－ー―–—]/g, '-')
      .replace(/[、，]/g, ',')
      .trim();
    if (!normalized) return { allowed: null, error: '' };

    const allowed = new Set();
    let tokenCount = 0;
    for (const raw of normalized.split(',')) {
      const part = raw.trim();
      if (!part) continue;
      tokenCount++;
      const match = /^(\d+)(?:\s*-\s*(\d*))?$/.exec(part);
      if (!match) {
        return { allowed: null, error: /(?:^|-\s*)-\d/.test(part)
          ? 'ページ番号は1以上で指定してください。'
          : 'ページ範囲は半角または全角の数字、ハイフン、カンマで指定してください。' };
      }
      const start = Number(match[1]);
      const end = match[2] === undefined ? start : match[2] ? Number(match[2]) : null;
      if (start < 1 || end === 0) {
        return { allowed: null, error: 'ページ番号は1以上で指定してください。' };
      }
      if (end !== null && start > end) {
        return { allowed: null, error: '範囲の終了ページは開始ページ以上にしてください。' };
      }
      if (!Number.isSafeInteger(start) || (end !== null && !Number.isSafeInteger(end))) {
        return { allowed: null, error: 'ページ番号が大きすぎます。' };
      }
      if (!clip && totalPages > 0 && Math.max(start, end || start) > totalPages) {
        return { allowed: null, error: `ページ番号は読み込んだPDFの最大ページ数（${totalPages}）以内で指定してください。` };
      }
      if (collect) {
        const last = Math.min(end ?? totalPages, totalPages);
        for (let p = start; p <= last; p++) allowed.add(p - 1);
      }
    }
    if (tokenCount === 0) {
      return { allowed: null, error: 'ページ範囲は半角または全角の数字、ハイフン、カンマで指定してください。' };
    }
    return { allowed, error: '' };
  }

  function normalizeRotation(angle) {
    return ((angle % 360) + 360) % 360;
  }

  function rotateItem(doc, uid, delta) {
    if (!Array.isArray(doc?.items) || delta % 90 !== 0) return null;
    const item = doc.items.find((it) => it.uid === uid);
    if (!item || item.type !== 'page') return null;
    item.rotation = normalizeRotation((item.rotation || 0) + delta);
    return item;
  }

  function getPageFit(width, height, cellW, cellH, scale, rotation) {
    const quarterTurn = rotation % 180 !== 0;
    const fit = Math.min(cellW / (quarterTurn ? height : width), cellH / (quarterTurn ? width : height));
    return fit * scale;
  }

  function getA3AutoRotation(width, height, cellW, cellH) {
    if (width === height || cellW === cellH) return 0;
    return (width > height) !== (cellW > cellH) ? 90 : 0;
  }

  function getPdfPagePlacement(view, sourceRotation, manualRotation, cellW, cellH, scale, autoRotate) {
    const [left, bottom, right, top] = view;
    const width = right - left;
    const height = top - bottom;
    const sourceQuarterTurn = sourceRotation % 180 !== 0;
    // Use the source orientation to keep subsequent manual turns independent of the automatic turn.
    const auto = autoRotate
      ? getA3AutoRotation(sourceQuarterTurn ? height : width, sourceQuarterTurn ? width : height, cellW, cellH)
      : 0;
    const rotation = normalizeRotation(sourceRotation + manualRotation + auto);
    const fit = getPageFit(width, height, cellW, cellH, scale, rotation);
    const quarterTurn = rotation % 180 !== 0;
    // Crop the already fitted page at the cell edges, keeping both centers aligned.
    const cropW = Math.min(width, (quarterTurn ? cellH : cellW) / fit);
    const cropH = Math.min(height, (quarterTurn ? cellW : cellH) / fit);
    const cropX = left + (width - cropW) / 2;
    const cropY = bottom + (height - cropH) / 2;
    const drawW = cropW * fit;
    const drawH = cropH * fit;
    const x = (cellW - (quarterTurn ? drawH : drawW)) / 2;
    const y = (cellH - (quarterTurn ? drawW : drawH)) / 2;
    return {
      bounds: { left: cropX, bottom: cropY, right: cropX + cropW, top: cropY + cropH },
      width: drawW,
      height: drawH,
      x: x + (rotation >= 180 ? (quarterTurn ? drawH : drawW) : 0),
      y: y + (rotation === 90 || rotation === 180 ? (quarterTurn ? drawW : drawH) : 0),
      angle: -rotation
    };
  }

  function snapshotWorkspace(documents, pageRange) {
    return {
      pageRange,
      documents: documents.map((doc) => ({
        sourceId: doc.id,
        name: doc.name,
        pageRange,
        items: doc.items.map((item) => ({
          uid: item.uid,
          sourceId: item.sourceDocId || doc.id,
          pageNum: item.type === 'page' ? item.pageIndex + 1 : null,
          blank: item.type === 'blank',
          hidden: item.isHidden,
          a3Full: Boolean(item.isA3Full),
          rotation: item.rotation || 0,
          duplicate: item.isDuplicate
        }))
      }))
    };
  }

  function restoreWorkspace(workspace, sources) {
    if (!Array.isArray(workspace?.documents)) return Array.from(sources.values());
    return workspace.documents.flatMap((saved) => {
      const original = sources.get(saved.sourceId);
      if (!original || !Array.isArray(saved.items)) return [];
      const items = saved.items.flatMap((item) => {
        const source = sources.get(item.sourceId);
        if (!item.blank && (!source || !Number.isInteger(item.pageNum) || item.pageNum < 1 || item.pageNum > source.numPages)) return [];
        const rotation = [0, 90, 180, 270].includes(item.rotation) ? item.rotation : 0;
        return [{
          uid: item.uid || nextUid(item.blank ? 'blk' : 'pg'),
          type: item.blank ? 'blank' : 'page',
          pageIndex: item.blank ? undefined : item.pageNum - 1,
          originalOrder: item.blank ? undefined : item.pageNum - 1,
          sourceDocId: item.blank ? undefined : source.id,
          sourceDocName: item.blank ? undefined : source.name,
          isHidden: Boolean(item.hidden),
          isDuplicate: Boolean(item.duplicate),
          isA3Full: Boolean(item.a3Full),
          rotation
        }];
      });
      return [{ ...original, name: saved.name || original.name, items }];
    });
  }

  function formatPageRangeBadge(pageNums) {
    if (!pageNums || !pageNums.length) return '空白のみ';
    const min = Math.min(...pageNums);
    const max = Math.max(...pageNums);
    if (pageNums.length === 1) return `P.${pageNums[0]}`;
    let contiguous = true;
    for (let i = 1; i < pageNums.length; i++) {
      if (pageNums[i] !== pageNums[i - 1] + 1) {
        contiguous = false;
        break;
      }
    }
    if (contiguous) return `P.${pageNums[0]}–${pageNums[pageNums.length - 1]}`;
    return `P.${min}–${max} (${pageNums.length}頁)`;
  }

  function isForeignItem(doc, item) {
    return Boolean(item && item.type === 'page' && item.sourceDocId && item.sourceDocId !== doc.id);
  }

  function getPageIdentityKey(doc, item) {
    return `${item.sourceDocId || doc.id}:${item.pageIndex}`;
  }

  /**
   * Partition `doc.items` into sheets of `slotsPerSheet` visible slots.
   * Hidden / range-excluded items stay anchored inside the sheet where they appear.
   * Pages moved from another PDF (`sourceDocId !== doc.id`) are not range-excluded by the host's page range,
   * and duplicate numbering is tracked per `(sourceDocId, pageIndex)` pair.
   */
  function computeDocSheets(doc, slotsPerSheet, pageRangeStr = '', opts = {}) {
    const a3Mode = Boolean(opts && opts.a3Mode);
    const slots = a3Mode ? 2 : Math.max(1, parseInt(slotsPerSheet, 10) || 1);
    const originModeKey = a3Mode ? 'a3' : String(slots);
    const { allowed: allowedSet } = parsePageRange(pageRangeStr, doc.numPages, { clip: true });

    // Pre-compute visible occurrence counts per (sourceDocId, pageIndex) for duplicate numbering
    const visibleSeenCounts = new Map();
    const copyNumberByUid = new Map();
    const totalVisibleByKey = new Map();

    for (let i = 0; i < doc.items.length; i++) {
      const item = doc.items[i];
      if (item.type !== 'page' || item.isHidden) continue;
      const foreign = isForeignItem(doc, item);
      if (!allowedSet || foreign || allowedSet.has(item.pageIndex)) {
        const key = getPageIdentityKey(doc, item);
        const next = (visibleSeenCounts.get(key) || 0) + 1;
        visibleSeenCounts.set(key, next);
        copyNumberByUid.set(item.uid, next);
        totalVisibleByKey.set(key, next);
      }
    }

    const sheets = [];
    let current = null;
    let activeVisibleCount = 0;
    let activePageCount = 0;
    let hiddenCount = 0;
    let blankCount = 0;
    let a3FullCount = 0;

    for (let idx = 0; idx < doc.items.length; idx++) {
      const item = doc.items[idx];
      const foreign = isForeignItem(doc, item);
      const isRangeExcluded = item.type === 'page' && !foreign && allowedSet !== null && !allowedSet.has(item.pageIndex);
      const isHidden = Boolean(item.isHidden);
      const isVisible = !isHidden && !isRangeExcluded;
      const itemIsA3Full = a3Mode && isVisible && item.type === 'page' && Boolean(item.isA3Full);

      if (isHidden) hiddenCount++;
      if (isVisible) {
        activeVisibleCount++;
        if (item.type === 'page') {
          activePageCount++;
          if (itemIsA3Full) a3FullCount++;
        } else if (item.type === 'blank') {
          blankCount++;
        }
      }

      if (!current) {
        current = {
          docId: doc.id,
          sheetIndexInDoc: sheets.length,
          items: [],
          visibleItems: [],
          startIdx: idx,
          endIdx: idx,
          pageNums: [],
          isA3FullSheet: itemIsA3Full
        };
      } else if (
        isVisible &&
        (current.isA3FullSheet || (itemIsA3Full && current.visibleItems.length > 0) || current.visibleItems.length >= slots)
      ) {
        current.endIdx = idx - 1;
        sheets.push(current);
        current = {
          docId: doc.id,
          sheetIndexInDoc: sheets.length,
          items: [],
          visibleItems: [],
          startIdx: idx,
          endIdx: idx,
          pageNums: [],
          isA3FullSheet: itemIsA3Full
        };
      }

      const key = item.type === 'page' ? getPageIdentityKey(doc, item) : '';
      const copyNumber = copyNumberByUid.get(item.uid) || 1;
      const totalCopies = item.type === 'page' ? (totalVisibleByKey.get(key) || 0) : 0;
      const entry = {
        item,
        itemIndex: idx,
        isVisible,
        isHidden,
        isRangeExcluded,
        isForeign: foreign,
        copyNumber,
        hasMultipleCopies: totalCopies > 1
      };

      current.items.push(entry);
      current.endIdx = idx;
      if (isVisible) {
        if (itemIsA3Full) current.isA3FullSheet = true;
        current.visibleItems.push(entry);
        if (item.type === 'page') {
          current.pageNums.push(item.pageIndex + 1);
        }
      }
    }

    if (current && current.items.length > 0) {
      sheets.push(current);
    }

    // Track original sheet numbers per layout mode so reordering sheets visibly shows original Sheet No
    if (doc._originSlots !== originModeKey || !doc._originSheetByUid) {
      doc._originSlots = originModeKey;
      doc._originSheetByUid = {};
    }
    const originMap = doc._originSheetByUid;
    const usedNumbers = new Set();
    let nextFallbackNo = 1;
    for (const v of Object.values(originMap)) {
      if (Number.isFinite(v) && v >= nextFallbackNo) nextFallbackNo = v + 1;
    }
    for (let sIdx = 0; sIdx < sheets.length; sIdx++) {
      const sh = sheets[sIdx];
      let assignedNo = null;
      for (const e of sh.visibleItems) {
        const cand = originMap[e.item.uid];
        if (cand && !usedNumbers.has(cand)) {
          assignedNo = cand;
          break;
        }
      }
      if (!assignedNo) {
        for (const e of sh.items) {
          const cand = originMap[e.item.uid];
          if (cand && !usedNumbers.has(cand)) {
            assignedNo = cand;
            break;
          }
        }
      }
      if (!assignedNo) {
        while (usedNumbers.has(nextFallbackNo)) nextFallbackNo++;
        assignedNo = nextFallbackNo++;
      }
      usedNumbers.add(assignedNo);
      sh.originalSheetNo = assignedNo;
      for (const e of sh.items) {
        originMap[e.item.uid] = assignedNo;
      }
    }

    return {
      sheets,
      activeVisibleCount,
      activePageCount,
      hiddenCount,
      blankCount,
      a3FullCount,
      totalItems: doc.items.length
    };
  }

  function reorderDocuments(documents, fromIdx, toIdx, position = 'before') {
    if (!Array.isArray(documents)) return false;
    if (fromIdx < 0 || fromIdx >= documents.length) return false;
    if (toIdx < 0 || toIdx >= documents.length) return false;
    if (fromIdx === toIdx) return false;

    const [moved] = documents.splice(fromIdx, 1);
    let insertAt = toIdx > fromIdx ? toIdx - 1 : toIdx;
    if (position === 'after') insertAt += 1;
    insertAt = Math.max(0, Math.min(documents.length, insertAt));
    documents.splice(insertAt, 0, moved);
    return true;
  }

  /**
   * Reorder a whole sheet (including any hidden items anchored inside its slice)
   * within the same document.
   */
  function reorderSheetInDoc(doc, slotsPerSheet, pageRangeStr, fromSheetIdx, toSheetIdx, position = 'before', opts = {}) {
    if (!doc || !Array.isArray(doc.items)) return false;
    const { sheets } = computeDocSheets(doc, slotsPerSheet, pageRangeStr, opts);
    if (fromSheetIdx < 0 || fromSheetIdx >= sheets.length) return false;
    if (toSheetIdx < 0 || toSheetIdx >= sheets.length) return false;
    if (fromSheetIdx === toSheetIdx) return false;

    const slices = sheets.map((s) => doc.items.slice(s.startIdx, s.endIdx + 1));
    const [movedSlice] = slices.splice(fromSheetIdx, 1);
    let insertAt = toSheetIdx > fromSheetIdx ? toSheetIdx - 1 : toSheetIdx;
    if (position === 'after') insertAt += 1;
    insertAt = Math.max(0, Math.min(slices.length, insertAt));
    slices.splice(insertAt, 0, movedSlice);

    doc.items = slices.flat();
    return true;
  }

  /**
   * Move a single item (page, duplicate, blank, or hidden) before or after another item
   * within the same document.
   */
  function moveItemInDoc(doc, fromUid, toUid, position = 'before') {
    if (!doc || !Array.isArray(doc.items)) return false;
    const fromIdx = doc.items.findIndex((it) => it.uid === fromUid);
    const toIdx = doc.items.findIndex((it) => it.uid === toUid);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return false;

    const [moved] = doc.items.splice(fromIdx, 1);
    let insertAt = toIdx > fromIdx ? toIdx - 1 : toIdx;
    if (position === 'after') insertAt += 1;
    insertAt = Math.max(0, Math.min(doc.items.length, insertAt));
    doc.items.splice(insertAt, 0, moved);
    return true;
  }

  /**
   * Move a single item across documents (or within the same document if fromDocId === toDocId),
   * placing it before or after `toUid` in `toDoc`.
   */
  function moveItemAcrossDocs(documents, fromDocId, fromUid, toDocId, toUid, position = 'before') {
    if (!Array.isArray(documents)) return false;
    const fromDoc = documents.find((d) => d.id === fromDocId);
    const toDoc = documents.find((d) => d.id === toDocId);
    if (!fromDoc || !toDoc) return false;
    if (fromDoc.id === toDoc.id) {
      return moveItemInDoc(fromDoc, fromUid, toUid, position);
    }

    const fromIdx = fromDoc.items.findIndex((it) => it.uid === fromUid);
    const toIdx = toDoc.items.findIndex((it) => it.uid === toUid);
    if (fromIdx === -1 || toIdx === -1) return false;

    const [moved] = fromDoc.items.splice(fromIdx, 1);
    if (moved.type === 'page') {
      if (!moved.sourceDocId) moved.sourceDocId = fromDoc.id;
      if (!moved.sourceDocName) moved.sourceDocName = fromDoc.name;
    }

    let insertAt = position === 'after' ? toIdx + 1 : toIdx;
    insertAt = Math.max(0, Math.min(toDoc.items.length, insertAt));
    toDoc.items.splice(insertAt, 0, moved);
    return true;
  }

  /**
   * Move a single item from `fromDoc` to the end of `toDoc`.
   */
  function appendItemToDoc(documents, fromDocId, fromUid, toDocId) {
    if (!Array.isArray(documents)) return false;
    if (fromDocId === toDocId) return false;
    const fromDoc = documents.find((d) => d.id === fromDocId);
    const toDoc = documents.find((d) => d.id === toDocId);
    if (!fromDoc || !toDoc) return false;

    const fromIdx = fromDoc.items.findIndex((it) => it.uid === fromUid);
    if (fromIdx === -1) return false;

    const [moved] = fromDoc.items.splice(fromIdx, 1);
    if (moved.type === 'page') {
      if (!moved.sourceDocId) moved.sourceDocId = fromDoc.id;
      if (!moved.sourceDocName) moved.sourceDocName = fromDoc.name;
    }
    toDoc.items.push(moved);
    return true;
  }

  function moveItemByOffset(doc, uid, delta) {
    if (!doc || !Array.isArray(doc.items)) return false;
    const idx = doc.items.findIndex((it) => it.uid === uid);
    if (idx === -1) return false;
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= doc.items.length) return false;
    const [moved] = doc.items.splice(idx, 1);
    doc.items.splice(targetIdx, 0, moved);
    return true;
  }

  /**
   * Move several items at once, keeping their order, next to `toUid` in `toDocId` (or to its end when `toUid` is null).
   * Returns false when the result is the same order.
   */
  function moveItems(documents, uidSet, toDocId, toUid = null, position = 'before') {
    const targets = toUidSet(uidSet);
    const toDoc = Array.isArray(documents) && documents.find((d) => d.id === toDocId);
    if (!toDoc || targets.size === 0) return false;
    const order = () => documents.map((d) => d.items.map((it) => it.uid).join()).join('|');
    const before = order();
    let at = toUid === null ? toDoc.items.length : toDoc.items.findIndex((it) => it.uid === toUid);
    if (at === -1) return false;
    if (toUid !== null && position === 'after') at += 1;
    at -= toDoc.items.slice(0, at).filter((it) => targets.has(it.uid)).length;
    const moved = [];
    for (const doc of documents) {
      doc.items = doc.items.filter((item) => {
        if (!targets.has(item.uid)) return true;
        if (item.type === 'page') {
          if (!item.sourceDocId) item.sourceDocId = doc.id;
          if (!item.sourceDocName) item.sourceDocName = doc.name;
        }
        moved.push(item);
        return false;
      });
    }
    toDoc.items.splice(at, 0, ...moved);
    return order() !== before;
  }

  /** Move the given items one visible step backward (-1) or forward (+1) inside their own documents. `shown`: uids on the sheets. */
  function nudgeItems(documents, uidSet, delta, shown = null) {
    const targets = toUidSet(uidSet);
    let changed = false;
    for (const doc of documents) {
      const n = doc.items.length;
      for (let k = 0; k < n; k++) {
        const i = delta < 0 ? k : n - 1 - k;
        if (!targets.has(doc.items[i].uid)) continue;
        let j = i + delta;
        while (doc.items[j] && (shown ? !shown.has(doc.items[j].uid) : doc.items[j].isHidden) && !targets.has(doc.items[j].uid)) j += delta;
        if (!doc.items[j] || targets.has(doc.items[j].uid)) continue;
        const [item] = doc.items.splice(i, 1);
        doc.items.splice(j, 0, item);
        changed = true;
      }
    }
    return changed;
  }

  function toggleHideItem(doc, uid) {
    if (!doc || !Array.isArray(doc.items)) return null;
    const item = doc.items.find((it) => it.uid === uid);
    if (!item) return null;
    item.isHidden = !item.isHidden;
    return item;
  }

  function toggleA3FullItem(doc, uid) {
    if (!doc || !Array.isArray(doc.items)) return null;
    const item = doc.items.find((it) => it.uid === uid);
    if (!item || item.type !== 'page') return null;
    item.isA3Full = !item.isA3Full;
    return item;
  }

  function restoreAllHiddenInDoc(doc) {
    if (!doc || !Array.isArray(doc.items)) return 0;
    let count = 0;
    for (const item of doc.items) {
      if (item.isHidden) {
        item.isHidden = false;
        count++;
      }
    }
    return count;
  }

  function restoreAllHidden(documents) {
    let total = 0;
    for (const doc of documents) {
      total += restoreAllHiddenInDoc(doc);
    }
    return total;
  }

  function insertBlankBefore(doc, uid) {
    if (!doc || !Array.isArray(doc.items)) return null;
    const idx = doc.items.findIndex((it) => it.uid === uid);
    if (idx === -1) return null;
    const blank = {
      uid: nextUid('blk'),
      type: 'blank',
      isHidden: false,
      isDuplicate: false,
      rotation: 0
    };
    doc.items.splice(idx, 0, blank);
    return blank;
  }

  function duplicateItem(doc, uid) {
    if (!doc || !Array.isArray(doc.items)) return null;
    const idx = doc.items.findIndex((it) => it.uid === uid);
    if (idx === -1) return null;
    const src = doc.items[idx];
    if (src.type !== 'page') return null;
    const copy = {
      uid: nextUid('dup'),
      type: 'page',
      pageIndex: src.pageIndex,
      originalOrder: src.originalOrder,
      sourceDocId: src.sourceDocId || doc.id,
      sourceDocName: src.sourceDocName || doc.name,
      isHidden: false,
      isDuplicate: true,
      isA3Full: Boolean(src.isA3Full),
      rotation: src.rotation || 0
    };
    doc.items.splice(idx + 1, 0, copy);
    return copy;
  }

  function removeItem(doc, uid) {
    if (!doc || !Array.isArray(doc.items)) return null;
    const idx = doc.items.findIndex((it) => it.uid === uid);
    if (idx === -1) return null;
    const [removed] = doc.items.splice(idx, 1);
    return removed;
  }

  function toUidSet(uidSet) {
    return uidSet instanceof Set ? uidSet : new Set(uidSet || []);
  }

  function setItemsHidden(documents, uidSet, hidden) {
    const targets = toUidSet(uidSet);
    if (!Array.isArray(documents) || targets.size === 0) return 0;
    const nextHidden = Boolean(hidden);
    let count = 0;
    for (const doc of documents) {
      if (!doc || !Array.isArray(doc.items)) continue;
      for (const item of doc.items) {
        if (targets.has(item.uid) && Boolean(item.isHidden) !== nextHidden) {
          item.isHidden = nextHidden;
          count++;
        }
      }
    }
    return count;
  }

  function rotateItems(documents, uidSet, delta = 90) {
    const targets = toUidSet(uidSet);
    if (!Array.isArray(documents) || targets.size === 0 || delta % 90 !== 0) return 0;
    let count = 0;
    for (const doc of documents) {
      if (!doc || !Array.isArray(doc.items)) continue;
      for (const item of doc.items) {
        if (targets.has(item.uid) && item.type === 'page') {
          item.rotation = normalizeRotation((item.rotation || 0) + delta);
          count++;
        }
      }
    }
    return count;
  }

  function duplicateItems(documents, uidSet) {
    const targets = toUidSet(uidSet);
    const created = [];
    if (!Array.isArray(documents) || targets.size === 0) return created;
    for (const doc of documents) {
      if (!doc || !Array.isArray(doc.items)) continue;
      for (let i = doc.items.length - 1; i >= 0; i--) {
        const src = doc.items[i];
        if (!targets.has(src.uid) || src.type !== 'page') continue;
        const copy = {
          uid: nextUid('dup'),
          type: 'page',
          pageIndex: src.pageIndex,
          originalOrder: src.originalOrder,
          sourceDocId: src.sourceDocId || doc.id,
          sourceDocName: src.sourceDocName || doc.name,
          isHidden: false,
          isDuplicate: true,
          isA3Full: Boolean(src.isA3Full),
          rotation: src.rotation || 0
        };
        doc.items.splice(i + 1, 0, copy);
        created.push(copy);
      }
    }
    return created;
  }

  function removeRemovableItems(documents, uidSet) {
    const targets = toUidSet(uidSet);
    if (!Array.isArray(documents) || targets.size === 0) return 0;
    let count = 0;
    for (const doc of documents) {
      if (!doc || !Array.isArray(doc.items)) continue;
      for (let i = doc.items.length - 1; i >= 0; i--) {
        const item = doc.items[i];
        if (targets.has(item.uid) && (item.type === 'blank' || item.isDuplicate === true)) {
          doc.items.splice(i, 1);
          count++;
        }
      }
    }
    return count;
  }

  function matchesSearchQuery(text, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    return String(text || '').toLowerCase().includes(q);
  }

  return {
    nextUid,
    createDocument,
    parsePageRange,
    rotateItem,
    getPageFit,
    getA3AutoRotation,
    getPdfPagePlacement,
    snapshotWorkspace,
    restoreWorkspace,
    formatPageRangeBadge,
    computeDocSheets,
    reorderDocuments,
    reorderSheetInDoc,
    moveItemInDoc,
    moveItemAcrossDocs,
    appendItemToDoc,
    moveItemByOffset,
    moveItems,
    nudgeItems,
    toggleHideItem,
    toggleA3FullItem,
    restoreAllHiddenInDoc,
    restoreAllHidden,
    insertBlankBefore,
    duplicateItem,
    removeItem,
    setItemsHidden,
    rotateItems,
    duplicateItems,
    removeRemovableItems,
    matchesSearchQuery
  };
});
