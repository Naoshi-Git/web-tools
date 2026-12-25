// CANONICAL T3 DESIGN SYSTEM (SSOT: Naoshi-Git/web-tools) — one-way sync source for web-tools-private.
(function () {
  'use strict';
  var root = document.documentElement;
  try {
    var mode = localStorage.getItem('konlab-theme') || 'system';
    var theme = mode === 'light' || mode === 'dark' ? mode : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-theme-mode', mode);
  } catch (_) {}
  try {
    var width = parseInt(localStorage.getItem('t3-sidebar-width') || '', 10);
    if (width >= 192 && width <= 400) root.style.setProperty('--t3-sidebar-w', width + 'px');
  } catch (_) {}
  try {
    var rightW = parseInt(localStorage.getItem('t3-right-drawer-width') || '', 10);
    if (rightW >= 240 && rightW <= 440) root.style.setProperty('--t3-right-drawer-w', rightW + 'px');
  } catch (_) {}
  var cutoff = parseInt(root.getAttribute('data-t3-drawer-collapse-below') || '', 10);
  if (Number.isFinite(cutoff) && window.innerWidth <= cutoff) root.classList.add('t3-init-drawer-collapsed');
  var sbCutoff = parseInt(root.getAttribute('data-t3-sidebar-collapse-below') || '', 10);
  if (Number.isFinite(sbCutoff) && window.innerWidth <= sbCutoff && window.innerWidth > 860) root.classList.add('t3-init-sidebar-collapsed');
})();
