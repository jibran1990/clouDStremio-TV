#!/usr/bin/env node
/* Zero-dependency .wgt packager for clouDStremio Samsung Tizen TV (6.5+) */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tizenDir = path.resolve(__dirname, '..');
const distDir = path.join(tizenDir, 'dist');

const configXml = fs.readFileSync(path.join(tizenDir, 'config.xml'), 'utf8');
const widgetTag = (configXml.match(/<widget[\s\S]*?>/) || [''])[0];
const verMatch = widgetTag.match(/\bversion="([^"]+)"/);
const pkgMatch = configXml.match(/\bpackage="([^"]+)"/);
const reqMatch = configXml.match(/\brequired_version="([^"]+)"/);

if (!verMatch || !pkgMatch || !reqMatch) {
  console.error('ERROR: config.xml missing version, package, or required_version');
  process.exit(1);
}

const version = verMatch[1];
const pkgId = pkgMatch[1];
if (!/^[A-Za-z0-9]{10}$/.test(pkgId)) {
  console.error(`ERROR: Tizen package id must be exactly 10 alphanumeric chars, got "${pkgId}"`);
  process.exit(1);
}

const requiredFiles = ['config.xml', 'index.html', 'icon.png', 'css/app.css', 'js/app.js'];
for (const rel of requiredFiles) {
  const full = path.join(tizenDir, rel);
  if (!fs.existsSync(full)) {
    console.error(`ERROR: Missing required file: ${rel}`);
    process.exit(1);
  }
}

fs.mkdirSync(distDir, { recursive: true });
const outWgt = path.join(distDir, `clouDStremio-Tizen-${version}.wgt`);
if (fs.existsSync(outWgt)) fs.unlinkSync(outWgt);

/* Package clean ZIP with config.xml at root (exclude dist/, scripts/, tests/, README.md) */
execFileSync('zip', ['-r', '-q', '-9', outWgt, 'config.xml', 'index.html', 'icon.png', 'css', 'js'], {
  cwd: tizenDir,
  stdio: 'inherit'
});

/* Optional Tizen CLI signing if profile configured */
const profile = process.env.TIZEN_PROFILE || '';
if (profile) {
  try {
    execFileSync('tizen', ['package', '-t', 'wgt', '-s', profile, '-o', distDir, '--', outWgt], {
      stdio: 'inherit'
    });
    console.log(`Signed .wgt with Tizen profile "${profile}"`);
  } catch (err) {
    console.warn(`WARN: tizen CLI signing failed; keeping unsigned package (${err.message})`);
  }
}

const stat = fs.statSync(outWgt);
console.log(`Built ${outWgt} (${(stat.size / 1024).toFixed(1)} KB) — package=${pkgId} required_version=${reqMatch[1]}`);
