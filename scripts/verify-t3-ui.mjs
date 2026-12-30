#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const fail = (message) => failures.push(message);
const packageData = JSON.parse(read('package.json'));
const appsData = JSON.parse(read('shared/apps.json'));
const version = packageData.version;
const js = read('shared/t3-ui.js');
const css = read('shared/t3-ui.css');
const boot = read('shared/t3-boot.js');

if (appsData.suite.version !== version) fail(`shared/apps.json suite version ${appsData.suite.version} != package ${version}`);
for (const tool of packageData.tools || []) if (tool.version !== version) fail(`package tool ${tool.id} version ${tool.version} != ${version}`);
for (const app of appsData.apps || []) if (app.version !== version) fail(`apps.json app ${app.id} version ${app.version} != ${version}`);
if (!js.includes(`const SUITE_VERSION = '${version}'`)) fail(`shared/t3-ui.js SUITE_VERSION != ${version}`);
if (!css.includes(`v${version}`)) fail(`shared/t3-ui.css has no versioned imports for ${version}`);

const drawer960HtmlFiles = ['n-in-1-pdf/index.html', 'n-in-1-pdf/a3-index.html', 'pdf-editor/index.html'];
const drawer720HtmlFiles = ['tiff-annotator/index.html'];
const subAppHtmlFiles = ['n-in-1-pdf/index.html', 'n-in-1-pdf/a3-index.html', 'n-in-1-pdf/guide.html', 'pdf-editor/index.html', 'tiff-annotator/index.html', 'miniapps/index.html', 'miniapps/make10/index.html'];
const expectedHtmlFiles = ['index.html', ...subAppHtmlFiles];
const expectedHtmlSet = new Set(expectedHtmlFiles);

const htmlFiles = walk(root)
  .filter((f) => f.endsWith('.html'))
  .map((f) => toPosix(path.relative(root, f)))
  .sort();
const discoveredHtmlSet = new Set(htmlFiles);
for (const rel of expectedHtmlFiles) {
  if (!discoveredHtmlSet.has(rel)) fail(`Expected HTML file missing: ${rel}`);
}
for (const rel of htmlFiles) {
  if (!expectedHtmlSet.has(rel)) {
    fail(`Unregistered HTML file discovered by walk(root): ${rel} (register drawer/boot contract in scripts/verify-t3-ui.mjs)`);
  }
}
for (const rel of htmlFiles) {
  const text = read(rel);
  const appVersion = text.match(/data-app-version="([^"]+)"/);
  if (appVersion && appVersion[1] !== version) fail(`${rel} data-app-version ${appVersion[1]} != ${version}`);
  for (const match of text.matchAll(/(?:src|href)=["']([^"']+)["']/g)) {
    const asset = match[1];
    if (/^(?:https?:)?\/\//.test(asset) || !/\.(?:js|css|json)(?:\?|$)/.test(asset)) continue;
    if (!asset.includes('?v=')) continue;
    const found = new URL(asset, 'https://local.invalid/').searchParams.get('v');
    if (found !== version) fail(`${rel} local asset version ${found} != ${version}: ${asset}`);
  }
  for (const match of text.matchAll(/(?:src|href|data-t3-guide-href)=["']([^"']+)["']/g)) {
    const raw = match[1].trim();
    if (!raw || raw.startsWith('#') || /^(?:https?:|mailto:|tel:|data:|javascript:|\/\/)/i.test(raw)) continue;
    const clean = raw.split(/[?#]/)[0];
    if (!clean) continue;
    const resolved = path.resolve(root, path.dirname(rel), clean);
    if (!fs.existsSync(resolved)) fail(`${rel} broken local link: ${raw}`);
  }
  if (['n-in-1-pdf/index.html', 'n-in-1-pdf/a3-index.html'].includes(rel)) {
    if (!text.includes(`src="pdf-shared.js?v=${version}"`)) fail(`${rel} missing versioned pdf-shared.js`);
  }
  if (drawer960HtmlFiles.includes(rel) &&
      !text.includes('<html lang="ja" data-t3-drawer-collapse-below="960">')) fail(`${rel} missing 960px drawer contract`);
  if (drawer720HtmlFiles.includes(rel) &&
      !text.includes('<html lang="ja" data-t3-drawer-collapse-below="720"')) fail(`${rel} missing 720px drawer contract`);
  if (subAppHtmlFiles.includes(rel)) {
    const expectedBoot = toPosix(path.relative(path.dirname(rel), 'shared/t3-boot.js'));
    if (!text.includes(`src="${expectedBoot}`)) fail(`${rel} missing shared t3-boot.js (${expectedBoot})`);
    if (!/data-t3-sidebar[^>]*data-t3-preload-fallback="true"/.test(text)) fail(`${rel} sidebar missing preload fallback opt-in`);
  }
}

const idsByHtml = new Map();
const scriptsByHtml = new Map();
const htmlsByScript = new Map();
const idIssues = [];
const idRegex = /\bid\s*=\s*(["'])(.*?)\1/g;
for (const rel of htmlFiles) {
  const text = read(rel);
  const seen = new Set();
  for (const match of text.matchAll(idRegex)) {
    const id = match[2];
    if (seen.has(id)) idIssues.push(`${rel} duplicate id="${id}"`);
    seen.add(id);
  }
  idsByHtml.set(rel, seen);
  const pageScripts = [];
  for (const match of text.matchAll(/<script[^>]+src=["']([^"']+)["']/g)) {
    const raw = match[1].split(/[?#]/)[0];
    if (/^(?:https?:)?\/\//.test(raw)) continue;
    const resolvedRel = toPosix(path.relative(root, path.resolve(root, path.dirname(rel), raw)));
    pageScripts.push(resolvedRel);
    if (!htmlsByScript.has(resolvedRel)) htmlsByScript.set(resolvedRel, []);
    htmlsByScript.get(resolvedRel).push(rel);
  }
  scriptsByHtml.set(rel, pageScripts);
}
for (const issue of idIssues) fail(issue);
const jsFiles = walk(root)
  .filter((f) => f.endsWith('.js') && !f.includes(`${path.sep}node_modules${path.sep}`) && !f.includes(`${path.sep}.git${path.sep}`))
  .sort();
const jsEntries = jsFiles.map((file) => ({
  relFile: toPosix(path.relative(root, file)),
  text: fs.readFileSync(file, 'utf8')
}));
const syntaxCheckStart = performance.now();
for (const { relFile, text } of jsEntries) {
  try {
    new vm.Script(text, { filename: relFile });
  } catch (error) {
    fail(`${relFile} syntax error: ${error.message}`);
  }
}
const jsSyntaxElapsedMs = performance.now() - syntaxCheckStart;

const generatedByScript = new Map();
for (const { relFile, text } of jsEntries) {
  const gen = new Set();
  for (const match of text.matchAll(/\bid\s*=\s*['"]([A-Za-z0-9_-]+)['"]/g)) gen.add(match[1]);
  for (const match of text.matchAll(/\.id\s*=\s*['"]([A-Za-z0-9_-]+)['"]/g)) gen.add(match[1]);
  generatedByScript.set(relFile, gen);
}
for (const { relFile, text } of jsEntries) {
  const appVersionMatch = text.match(/APP_VERSION\s*=\s*['"]([^'"]+)['"]/);
  if (appVersionMatch && appVersionMatch[1] !== version) fail(`${relFile} APP_VERSION ${appVersionMatch[1]} != ${version}`);
  checkHeaderCommentVersions(relFile, text);
  checkLocalQueryVersions(relFile, text);
  const hostPages = htmlsByScript.get(relFile) || [];
  if (hostPages.length === 0) {
    fail(`${relFile} is not loaded by any HTML page`);
    continue;
  }
  const allowedIds = new Set(generatedByScript.get(relFile) || []);
  for (const page of hostPages) {
    for (const id of idsByHtml.get(page) || []) allowedIds.add(id);
    for (const sibling of scriptsByHtml.get(page) || []) {
      for (const id of generatedByScript.get(sibling) || []) allowedIds.add(id);
    }
  }
  for (const match of text.matchAll(/\.getElementById\(\s*(['"])([^'"]+)\1\s*\)/g)) {
    const id = match[2];
    if (!allowedIds.has(id)) fail(`${relFile} getElementById("${id}") has no HTML or generated id on pages [${hostPages.join(', ')}]`);
  }
}
for (const file of walk(root).filter((f) => f.endsWith('.css')).sort()) {
  const relFile = toPosix(path.relative(root, file));
  const text = fs.readFileSync(file, 'utf8');
  checkHeaderCommentVersions(relFile, text);
  checkLocalQueryVersions(relFile, text);
}

const layerNames = ['tokens', 'base', 'layout', 'components', 'app'];
const layerDecl = css.match(/@layer\s+([^;]+);/);
if (!layerDecl || layerNames.join(', ') !== layerDecl[1].split(',').map((x) => x.trim()).join(', ')) fail('shared/t3-ui.css must declare @layer tokens, base, layout, components, app in order');
for (const layer of layerNames.slice(0, 4)) if (!new RegExp(`@import[^;]+layer\\(${layer}\\)`).test(css)) fail(`shared/t3-ui.css does not import ${layer} layer`);
for (const rel of ['shared/css/tokens.css', 'shared/css/base.css', 'shared/css/layout.css', 'shared/css/components.css']) {
  if (!read(rel).includes('CANONICAL T3 DESIGN SYSTEM (SSOT: Naoshi-Git/web-tools)')) fail(`${rel} missing canonical banner`);
}
for (const rel of ['shared/t3-ui.css', 'shared/t3-ui.js', 'shared/t3-boot.js']) if (!read(rel).includes('CANONICAL T3 DESIGN SYSTEM (SSOT: Naoshi-Git/web-tools)')) fail(`${rel} missing canonical banner`);
if (!/\[hidden\]\s*\{[^}]*display:\s*none\s*!important/s.test(read('shared/css/base.css'))) fail('base.css must preserve [hidden] semantics');
if (!read('shared/css/layout.css').includes('html.t3-init-drawer-collapsed .t3-right-drawer')) fail('layout.css missing drawer first-paint collapse rule');
if (!/\.t3-topbar-left\s+\.t3-badge[\s\S]*?display:\s*none\s*!important/.test(read('shared/css/components.css'))) fail('components.css missing component-layer badge visibility override');

// v3.0.0 contract checks (tokens, a11y, transitions, scroll containment, skip links)
const tokensCss = read('shared/css/tokens.css');
const baseCss = read('shared/css/base.css');
const layoutCss = read('shared/css/layout.css');
const componentsCss = read('shared/css/components.css');
for (const tok of ['--t3-surface-raised', '--t3-surface-subtle', '--t3-danger-text', '--t3-info-text', '--t3-scrollbar-thumb', '--t3-ease', '--t3-duration-base']) {
  if (!tokensCss.includes(tok)) fail(`tokens.css missing v3 token ${tok}`);
}
if (!tokensCss.includes('prefers-contrast: more')) fail('tokens.css missing prefers-contrast: more support');
if (!baseCss.includes('forced-colors: active')) fail('base.css missing forced-colors: active support');
if (!baseCss.includes('.t3-no-transitions')) fail('base.css missing .t3-no-transitions class');
if (!layoutCss.includes('overscroll-behavior: contain') || !componentsCss.includes('overscroll-behavior: contain')) {
  fail('layout.css/components.css missing overscroll-behavior: contain');
}
if (!js.includes('t3-no-transitions')) fail('t3-ui.js missing .t3-no-transitions theme-switch guard');
if (!boot.includes('t3-right-drawer-width')) fail('t3-boot.js missing saved right-drawer width preload');
for (const rel of htmlFiles) {
  const text = read(rel);
  if (!text.includes('class="t3-skip-link" href="#t3-main-content"') || !text.includes('id="t3-main-content"')) {
    fail(`${rel} missing unified skip-link / #t3-main-content target`);
  }
}

const privateClasses = ['.t3-exp-toolbar','.t3-exp-search-wrap','.t3-exp-search-icon','.t3-exp-search-input','.t3-exp-search-clear','.t3-exp-toolbar-actions','.t3-exp-tree','.t3-exp-node','.t3-exp-row','.t3-exp-label','.t3-exp-caret','.t3-exp-icon','.t3-exp-meta','.t3-exp-children','.t3-exp-hover-path','.t3-section-title','.t3-panel-tab-count','.t3-badge-success','.t3-badge-warn','.t3-topbar-hide-md','.t3-exp-'];
const sharedCss = ['shared/css/tokens.css','shared/css/base.css','shared/css/layout.css','shared/css/components.css'].map(read).join('\n');
for (const cls of privateClasses) if (!sharedCss.includes(cls)) fail(`Private contract class missing from shared/css: ${cls}`);
if (/renderShell\(\s*_registryCache\s*\|\|\s*FALLBACK_REGISTRY/.test(js)) fail('FALLBACK_REGISTRY is still rendered unconditionally before opt-in');
if (!js.includes('data-t3-preload-fallback') || !js.includes('KONLAB_T3_INITIAL_REGISTRY')) fail('t3-ui.js missing opt-in initial registry behavior');
if (!js.includes("'konlab:shellrendered'")) fail('t3-ui.js missing konlab:shellrendered event');
const fallbackStart = js.indexOf('const FALLBACK_REGISTRY =');
if (fallbackStart < 0) fail('FALLBACK_REGISTRY definition not found');
else {
  const open = js.indexOf('{', fallbackStart);
  let depth = 0, quote = null, escaped = false, close = -1;
  for (let i = open; i < js.length; i++) {
    const c = js[i];
    if (quote) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { close = i + 1; break; }
  }
  try {
    const source = `const SUITE_VERSION=${JSON.stringify(version)}; const COPYRIGHT=${JSON.stringify(appsData.suite.copyright)}; const FALLBACK_REGISTRY=${js.slice(open, close)}; FALLBACK_REGISTRY;`;
    const fallback = vm.runInNewContext(source, {}, { timeout: 1000 });
    if (stable(fallback) !== stable(appsData)) fail('shared/apps.json does not match t3-ui.js FALLBACK_REGISTRY');
  } catch (error) { fail(`Could not parse FALLBACK_REGISTRY: ${error.message}`); }
}
if (boot.includes('FALLBACK_REGISTRY')) fail('t3-boot.js must remain a minimal head initializer');

// タブ・ホーム画面・リンクプレビューのアイコンは、すべて shared/icons の現行デザインを指す
if (fs.existsSync(path.join(root, 'favicon.png'))) fail('legacy favicon.png must not come back');
for (const rel of htmlFiles) {
  const text = read(rel);
  if (text.includes('favicon.png')) fail(`${rel} references legacy favicon.png`);
  const refs = {
    'svg icon': text.match(/<link rel="icon" type="image\/svg\+xml"[^>]* href="([^"]+)"/)?.[1],
    'png icon': text.match(/<link rel="icon" type="image\/png"[^>]* href="([^"]+)"/)?.[1],
    'apple-touch-icon': text.match(/<link rel="apple-touch-icon" href="([^"]+)"/)?.[1],
    'og:image': text.match(/<meta property="og:image" content="https:\/\/naoshi-git\.github\.io\/web-tools\/([^"]+)"/)?.[1]
  };
  for (const [kind, ref] of Object.entries(refs)) {
    if (!ref) { fail(`${rel} missing ${kind}`); continue; }
    const file = kind === 'og:image' ? path.join(root, ref) : path.resolve(root, path.dirname(rel), ref);
    if (!file.startsWith(path.join(root, 'shared/icons') + path.sep) || !fs.existsSync(file)) fail(`${rel} has invalid ${kind}: ${ref}`);
  }
}

console.log(`JS syntax check: ${jsEntries.length} Classic .js files (${jsSyntaxElapsedMs.toFixed(1)} ms)`);
if (failures.length) {
  console.error(`T3 contract verification failed (${failures.length}):`);
  for (const message of failures) console.error(`- ${message}`);
  process.exit(1);
}
console.log(`T3 contract verification PASS (${version}; ${htmlFiles.length} HTML files; ${jsEntries.length} JS files; 21 private classes)`);

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? (entry.name === '.git' || entry.name === 'node_modules' ? [] : walk(file)) : [file];
  });
}
function findHeaderCommentSpans(text, maxHeaderLines = 15) {
  const spans = [];
  let pos = 0;
  let line = 1;
  let inLeading = true;
  const countLines = (s) => {
    let n = 0;
    for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) n++;
    return n;
  };
  while (pos < text.length) {
    if (inLeading) {
      while (pos < text.length && /\s/.test(text[pos])) {
        if (text.charCodeAt(pos) === 10) line++;
        pos++;
      }
      if (pos >= text.length) break;
      if (text.startsWith('/*', pos)) {
        const close = text.indexOf('*/', pos + 2);
        if (close === -1) break;
        const end = close + 2;
        spans.push({ start: pos, end, line });
        line += countLines(text.slice(pos, end));
        pos = end;
        continue;
      }
      if (text.startsWith('//', pos)) {
        const nl = text.indexOf('\n', pos + 2);
        const end = nl === -1 ? text.length : nl;
        spans.push({ start: pos, end, line });
        pos = end;
        continue;
      }
      inLeading = false;
    }
    if (line > maxHeaderLines) break;
    let cur = pos;
    while (cur < text.length && (text[cur] === ' ' || text[cur] === '\t')) cur++;
    if (cur >= text.length) break;
    if (text[cur] === '\n' || text[cur] === '\r') {
      cur += text[cur] === '\r' && text[cur + 1] === '\n' ? 2 : 1;
      line++;
      pos = cur;
      continue;
    }
    if (text.startsWith('/*', cur)) {
      const close = text.indexOf('*/', cur + 2);
      if (close === -1) break;
      const end = close + 2;
      spans.push({ start: cur, end, line });
      line += countLines(text.slice(cur, end));
      pos = end;
      continue;
    }
    if (text.startsWith('//', cur)) {
      const nl = text.indexOf('\n', cur + 2);
      const end = nl === -1 ? text.length : nl;
      spans.push({ start: cur, end, line });
      pos = end;
      continue;
    }
    const nl = text.indexOf('\n', cur);
    if (nl === -1) break;
    pos = nl + 1;
    line++;
  }
  return spans;
}
function checkHeaderCommentVersions(filePath, text) {
  for (const span of findHeaderCommentSpans(text, 15)) {
    const comment = text.slice(span.start, span.end);
    for (const match of comment.matchAll(/\bv(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/g)) {
      if (match[1] !== version) {
        fail(`${filePath} header version ${match[1]} != ${version} (line ${span.line})`);
      }
    }
  }
}
function checkLocalQueryVersions(filePath, text) {
  for (const match of text.matchAll(/(['"`(\s])([^'"`()\s]+?)\?v=([^'"`)\s]+)/g)) {
    const assetRef = match[2];
    const foundVer = match[3];
    if (/^(?:https?:)?\/\//i.test(assetRef)) continue;
    if (!/\.(?:js|css|json)$/i.test(assetRef)) continue;
    if (foundVer !== version) fail(`${filePath} local asset version ${foundVer} != ${version}: ${assetRef}?v=${foundVer}`);
  }
}
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
