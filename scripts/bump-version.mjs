#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rawArgs = process.argv.slice(2);
let dryRun = false;
const positional = [];

for (const arg of rawArgs) {
  if (arg === '--dry-run') {
    dryRun = true;
  } else if (arg.startsWith('-')) {
    console.error(`Unknown option: ${arg}`);
    console.error('Usage: node scripts/bump-version.mjs [--dry-run] <version>');
    process.exit(2);
  } else {
    positional.push(arg);
  }
}

const version = positional[0];
if (positional.length !== 1 || !version || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error('Usage: node scripts/bump-version.mjs [--dry-run] <version>');
  process.exit(2);
}

const HEADER_VERSION_RE = /\bv\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\b/g;
const LOCAL_QUERY_VERSION_RE = /((?:['"`(\s])(?!https?:\/\/|\/\/)[^'"`()\s]+?\.(?:js|css|json)\?v=)\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/g;
const SUITE_VERSION_RE = /\b(SUITE_VERSION\s*=\s*['"])[^'"]+(['"])/g;
const APP_VERSION_RE = /\b(APP_VERSION\s*=\s*['"])[^'"]+(['"])/g;
const HTML_APP_VERSION_RE = /(data-app-version=")[^"]+(")/g;
const HTML_LOCAL_ASSET_RE = /((?:src|href)=["'])(?!https?:\/\/|\/\/)([^"']+\.(?:js|css|json))\?v=[0-9A-Za-z.-]+(["'])/g;

const changes = [];
let totalReplacements = 0;

function recordAndWrite(rel, before, after, details) {
  if (after === before) return;
  const count = details.reduce((sum, item) => sum + item.count, 0);
  totalReplacements += count;
  changes.push({ rel, details, count });
  if (!dryRun) {
    fs.writeFileSync(path.join(root, rel), after);
  }
}

function replaceCounted(text, regex, replacer) {
  let count = 0;
  const next = text.replace(regex, (...args) => {
    const original = args[0];
    const replaced = typeof replacer === 'function' ? replacer(...args) : original.replace(new RegExp(regex.source, regex.flags.replace('g', '')), replacer);
    if (replaced !== original) count++;
    return replaced;
  });
  return { text: next, count };
}

function replaceHeaderCommentVersions(text, targetVersion, maxHeaderLines = 15) {
  const spans = findHeaderCommentSpans(text, maxHeaderLines);
  if (spans.length === 0) return { text, count: 0 };
  let out = '';
  let cursor = 0;
  let count = 0;
  for (const span of spans) {
    out += text.slice(cursor, span.start);
    const segment = text.slice(span.start, span.end);
    const updated = segment.replace(HEADER_VERSION_RE, (match) => {
      const next = `v${targetVersion}`;
      if (next !== match) count++;
      return next;
    });
    out += updated;
    cursor = span.end;
  }
  out += text.slice(cursor);
  return { text: out, count };
}

// 1. package.json
{
  const rel = 'package.json';
  const before = fs.readFileSync(path.join(root, rel), 'utf8');
  const pkg = JSON.parse(before);
  const details = [];
  if (pkg.version !== version) {
    pkg.version = version;
    details.push({ label: 'version', count: 1 });
  }
  let toolCount = 0;
  for (const tool of pkg.tools || []) {
    if (tool.version !== version) {
      tool.version = version;
      toolCount++;
    }
  }
  if (toolCount > 0) details.push({ label: 'tools[].version', count: toolCount });
  const after = JSON.stringify(pkg, null, 2) + '\n';
  recordAndWrite(rel, before, after, details);
}

// 2. shared/apps.json
{
  const rel = 'shared/apps.json';
  const before = fs.readFileSync(path.join(root, rel), 'utf8');
  const apps = JSON.parse(before);
  const details = [];
  if (apps.suite && apps.suite.version !== version) {
    apps.suite.version = version;
    details.push({ label: 'suite.version', count: 1 });
  }
  let appCount = 0;
  for (const app of apps.apps || []) {
    if (app.version !== version) {
      app.version = version;
      appCount++;
    }
  }
  if (appCount > 0) details.push({ label: 'apps[].version', count: appCount });
  const after = JSON.stringify(apps, null, 2) + '\n';
  recordAndWrite(rel, before, after, details);
}

// 3. HTML files (auto-discovered via walk(root))
const htmlFiles = walk(root)
  .filter((file) => file.endsWith('.html'))
  .map((file) => toPosix(path.relative(root, file)))
  .sort();

for (const rel of htmlFiles) {
  const before = fs.readFileSync(path.join(root, rel), 'utf8');
  let text = before;
  const details = [];

  const dataAppVer = replaceCounted(text, HTML_APP_VERSION_RE, (_, p1, p2) => `${p1}${version}${p2}`);
  text = dataAppVer.text;
  if (dataAppVer.count > 0) details.push({ label: 'data-app-version', count: dataAppVer.count });

  // Only local assets are rewritten; absolute and protocol-relative CDN URLs keep their pinned upstream versions.
  const localAsset = replaceCounted(text, HTML_LOCAL_ASSET_RE, (_, p1, p2, p3) => `${p1}${p2}?v=${version}${p3}`);
  text = localAsset.text;
  if (localAsset.count > 0) details.push({ label: '?v=', count: localAsset.count });

  recordAndWrite(rel, before, text, details);
}

// 4. JS / CSS files (header comments + ?v= query params + APP_VERSION / SUITE_VERSION only)
const sourceFiles = walk(root)
  .map((file) => toPosix(path.relative(root, file)))
  .filter((rel) => /\.(?:js|css)$/.test(rel) && !rel.startsWith('scripts/'))
  .sort();

for (const rel of sourceFiles) {
  const before = fs.readFileSync(path.join(root, rel), 'utf8');
  let text = before;
  const details = [];

  const headerRes = replaceHeaderCommentVersions(text, version, 15);
  text = headerRes.text;
  if (headerRes.count > 0) details.push({ label: 'header', count: headerRes.count });

  const queryRes = replaceCounted(text, LOCAL_QUERY_VERSION_RE, (_, p1) => `${p1}${version}`);
  text = queryRes.text;
  if (queryRes.count > 0) details.push({ label: '?v=', count: queryRes.count });

  if (rel.endsWith('.js')) {
    const suiteRes = replaceCounted(text, SUITE_VERSION_RE, (_, p1, p2) => `${p1}${version}${p2}`);
    text = suiteRes.text;
    if (suiteRes.count > 0) details.push({ label: 'SUITE_VERSION', count: suiteRes.count });

    const appRes = replaceCounted(text, APP_VERSION_RE, (_, p1, p2) => `${p1}${version}${p2}`);
    text = appRes.text;
    if (appRes.count > 0) details.push({ label: 'APP_VERSION', count: appRes.count });
  }

  recordAndWrite(rel, before, text, details);
}

if (dryRun) {
  console.log(`[dry-run] Planned Web Tools version bump to ${version} (no files written):`);
  for (const entry of changes) {
    const summary = entry.details.map((d) => `${d.label} x${d.count}`).join(', ');
    console.log(`- ${entry.rel} (${summary})`);
  }
  console.log(`[dry-run] Summary: ${changes.length} files would be updated (${totalReplacements} replacements)`);
} else {
  console.log(`Updated Web Tools version to ${version} (${changes.length} files, ${totalReplacements} replacements)`);
}

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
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
