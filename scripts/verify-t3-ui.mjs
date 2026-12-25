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

const htmlFiles = ['index.html', ...walk(path.join(root, 'n-in-1-pdf')).filter((f) => f.endsWith('.html')).map((f) => path.relative(root, f)), 'pdf-editor/index.html', 'tiff-annotator/index.html'];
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
  if (['n-in-1-pdf/index.html', 'n-in-1-pdf/a3-index.html', 'pdf-editor/index.html'].includes(rel) &&
      !text.includes('<html lang="ja" data-t3-drawer-collapse-below="960">')) fail(`${rel} missing 960px drawer contract`);
  if (rel === 'tiff-annotator/index.html' &&
      !text.includes('<html lang="ja" data-t3-drawer-collapse-below="720"')) fail(`${rel} missing 720px drawer contract`);
  if (['n-in-1-pdf/index.html', 'n-in-1-pdf/a3-index.html', 'n-in-1-pdf/guide.html', 'pdf-editor/index.html', 'tiff-annotator/index.html'].includes(rel)) {
    if (!text.includes('src="../shared/t3-boot.js')) fail(`${rel} missing shared t3-boot.js`);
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
    const resolvedRel = path.relative(root, path.resolve(root, path.dirname(rel), raw));
    pageScripts.push(resolvedRel);
    if (!htmlsByScript.has(resolvedRel)) htmlsByScript.set(resolvedRel, []);
    htmlsByScript.get(resolvedRel).push(rel);
  }
  scriptsByHtml.set(rel, pageScripts);
}
for (const issue of idIssues) fail(issue);
const jsFiles = walk(root).filter((f) => f.endsWith('.js') && !f.includes(`${path.sep}node_modules${path.sep}`) && !f.includes(`${path.sep}.git${path.sep}`));
const generatedByScript = new Map();
for (const file of jsFiles) {
  const relFile = path.relative(root, file);
  const text = fs.readFileSync(file, 'utf8');
  const gen = new Set();
  for (const match of text.matchAll(/\bid\s*=\s*['"]([A-Za-z0-9_-]+)['"]/g)) gen.add(match[1]);
  for (const match of text.matchAll(/\.id\s*=\s*['"]([A-Za-z0-9_-]+)['"]/g)) gen.add(match[1]);
  generatedByScript.set(relFile, gen);
}
for (const file of jsFiles) {
  const relFile = path.relative(root, file);
  const text = fs.readFileSync(file, 'utf8');
  const appVersionMatch = text.match(/APP_VERSION\s*=\s*['"]([^'"]+)['"]/);
  if (appVersionMatch && appVersionMatch[1] !== version) fail(`${relFile} APP_VERSION ${appVersionMatch[1]} != ${version}`);
  const headerVersionMatch = text.match(/^\/\*[^\n]*\bv(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/m);
  if (headerVersionMatch && headerVersionMatch[1] !== version) {
    fail(`${relFile} header version ${headerVersionMatch[1]} != ${version}`);
  }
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
for (const file of walk(root).filter((f) => f.endsWith('.css'))) {
  const relFile = path.relative(root, file);
  const text = fs.readFileSync(file, 'utf8');
  const headerVersionMatch = text.match(/^\/\*[^\n]*\bv(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/m);
  if (headerVersionMatch && headerVersionMatch[1] !== version) fail(`${relFile} header version ${headerVersionMatch[1]} != ${version}`);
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

if (failures.length) {
  console.error(`T3 contract verification failed (${failures.length}):`);
  for (const message of failures) console.error(`- ${message}`);
  process.exit(1);
}
console.log(`T3 contract verification PASS (${version}; ${htmlFiles.length} HTML files; 21 private classes)`);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? (entry.name === '.git' || entry.name === 'node_modules' ? [] : walk(file)) : [file];
  });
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
