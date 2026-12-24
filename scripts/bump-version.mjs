#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error('Usage: node scripts/bump-version.mjs <version>');
  process.exit(2);
}

const packagePath = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
pkg.version = version;
for (const tool of pkg.tools || []) tool.version = version;
fs.writeFileSync(packagePath, JSON.stringify(pkg, null, 2) + '\n');

const appsPath = path.join(root, 'shared/apps.json');
const apps = JSON.parse(fs.readFileSync(appsPath, 'utf8'));
apps.suite.version = version;
for (const app of apps.apps || []) app.version = version;
fs.writeFileSync(appsPath, JSON.stringify(apps, null, 2) + '\n');

const htmlFiles = [
  'index.html',
  ...walk(path.join(root, 'n-in-1-pdf')).filter((file) => file.endsWith('.html')).map((file) => path.relative(root, file)),
  'pdf-editor/index.html',
  'tiff-annotator/index.html'
].filter((rel) => fs.existsSync(path.join(root, rel)));
for (const rel of htmlFiles) {
  const file = path.join(root, rel);
  let text = fs.readFileSync(file, 'utf8');
  text = text.replace(/(data-app-version=")[^"]+("|)/g, `$1${version}$2`);
  // Only local assets are rewritten; absolute and protocol-relative CDN URLs keep their pinned upstream versions.
  text = text.replace(/((?:src|href)=["'])(?!https?:\/\/|\/\/)([^"']+\.(?:js|css|json))\?v=[0-9A-Za-z.-]+(["'])/g, `$1$2?v=${version}$3`);
  fs.writeFileSync(file, text);
}

for (const rel of ['shared/t3-ui.js', 'shared/t3-ui.css', 'shared/t3-boot.js']) {
  const file = path.join(root, rel);
  let text = fs.readFileSync(file, 'utf8');
  text = text.replace(/\bv\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\b/g, `v${version}`)
    .replace(/((?:['"`(\s])(?!https?:\/\/|\/\/)[^'"`()\s]+?\.(?:js|css|json)\?v=)\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/g, `$1${version}`)
    .replace(/(SUITE_VERSION\s*=\s*')[^']+/, `$1${version}`);
  fs.writeFileSync(file, text);
}

const sourceDirs = ['n-in-1-pdf', 'pdf-editor', 'tiff-annotator', 'shared'];
for (const rel of sourceDirs.flatMap((dir) => walk(path.join(root, dir)))) {
  if (!/\.(?:js|css)$/.test(rel) || ['shared/t3-ui.js', 'shared/t3-ui.css', 'shared/t3-boot.js'].includes(path.relative(root, rel))) continue;
  let text = fs.readFileSync(rel, 'utf8');
  text = text.replace(/\bv\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\b/g, `v${version}`)
    .replace(/((?:['"`(\s])(?!https?:\/\/|\/\/)[^'"`()\s]+?\.(?:js|css|json)\?v=)\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/g, `$1${version}`)
    .replace(/(APP_VERSION\s*=\s*['"])[^'"]+/, `$1${version}`);
  fs.writeFileSync(rel, text);
}
console.log(`Updated Web Tools version to ${version}`);

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? (entry.name === '.git' || entry.name === 'node_modules' ? [] : walk(file)) : [file];
  });
}
