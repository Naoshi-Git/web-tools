/* PDF 注釈エディター 右クリックのメニュー v3.4.0 */
(() => {
  'use strict';

  const PE = window.PdfEditor, T = window.PdfText, Paint = window.PdfPaint;
  const { app, bus } = PE, { h } = PE.panel;
  let menu = null;

  function close() {
    if (!menu) return;
    menu.remove();
    menu = null;
  }
  function open({ x, y }) {
    close();
    const hit = PE.hit(x, y);
    // 選んでいない部品の上なら、それを選んでからメニューを出す
    if (hit && hit.obj && !(app.selPage === hit.page && app.sel.includes(hit.obj.id))) PE.select(hit.page, [hit.obj.id]);
    else if (!hit || !hit.obj) PE.select(-1, []);
    const objs = PE.selected(), one = objs.length === 1 ? objs[0] : null, paintable = objs.some((o) => Paint.can(o).alpha);
    const list = [
      one && T.canEdit(one) && ['文字を編集', 'Enter', PE.editSelectedText],
      one && T.canEdit(one) && '-',
      objs.length && ['コピー', 'Ctrl+C', () => document.execCommand('copy')],
      objs.length && ['切り取り', 'Ctrl+X', () => document.execCommand('cut')],
      ['貼り付け', 'Ctrl+V', PE.clipboard.paste, !PE.clipboard.has],
      objs.length && ['複製', 'Ctrl+D', PE.duplicateSelected],
      '-',
      one && paintable && ['書式をコピー', 'Ctrl+Alt+C', PE.copyFormat],
      paintable && app.format && ['書式を貼る', 'Ctrl+Alt+V', PE.pasteFormat],
      objs.length > 1 && ['まとめる', 'Ctrl+G', PE.groupSelected],
      one && one.leaves.length > 1 && ['ばらす', 'Ctrl+Shift+G', PE.ungroupSelected],
      objs.length && ['最前面へ', ']', () => PE.reorderSelected(true)],
      objs.length && ['最背面へ', '[', () => PE.reorderSelected(false)],
      '-',
      [objs.length ? '選んだところを大きく見る' : 'ページ全体を見る', objs.length ? 'Shift+2' : 'Shift+1', PE.focusSelection],
      objs.length && ['削除', 'Delete', PE.deleteSelected, false, 'pe-danger']
    ].filter(Boolean);
    menu = h('div', { class: 'pe-menu', role: 'menu', 'aria-label': '部品の操作' });
    let line = true;
    for (const it of list) {
      if (it === '-') { if (!line) menu.append(h('hr', {})); line = true; continue; }
      const [label, key, fn, off, cls] = it;
      const b = h('button', { type: 'button', role: 'menuitem', class: cls || '', onclick: () => { close(); fn(); } }, h('span', {}, label), h('kbd', {}, key));
      b.disabled = !!off;
      menu.append(b);
      line = false;
    }
    document.body.append(menu);
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
    const first = menu.querySelector('button:not(:disabled)');
    if (first) first.focus({ preventScroll: true });
  }
  bus.addEventListener('menu', ({ detail }) => open(detail));
  document.addEventListener('pointerdown', (e) => { if (menu && !menu.contains(e.target)) close(); }, true);
  document.addEventListener('wheel', (e) => { if (menu && !menu.contains(e.target)) close(); }, { capture: true, passive: true });
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  document.addEventListener('keydown', (e) => {
    if (!menu) return;
    e.stopPropagation();                                        // メニューを出している間は、紙面のキー操作を止める
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(); return; }
    const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const bs = [...menu.querySelectorAll('button:not(:disabled)')], k = bs.indexOf(document.activeElement);
    bs[(k + d + bs.length) % bs.length].focus();
  }, true);
})();
