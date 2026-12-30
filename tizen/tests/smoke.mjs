#!/usr/bin/env node
/* Automated smoke checks for clouDStremio Samsung Tizen TV (6.5+) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tizenDir = path.resolve(__dirname, '..');

/* 1. Validate config.xml */
const xml = fs.readFileSync(path.join(tizenDir, 'config.xml'), 'utf8');
assert.match(xml, /package="CLDSTREMIO"/, 'Expected 10-char package ID CLDSTREMIO');
assert.match(xml, /required_version="6\.5"/, 'Expected Tizen 6.5 required_version');
assert.match(xml, /<tizen:profile name="tv-samsung"\s*\/>/, 'Expected tv-samsung profile');
assert.match(xml, /developer\.samsung\.com\/privilege\/avplay/, 'Expected AVPlay privilege');
assert.match(xml, /tizen\.org\/privilege\/tv\.inputdevice/, 'Expected tv.inputdevice privilege');
assert.match(xml, /<access origin="\*" subdomains="true"\s*\/>/, 'Expected wildcard access origin');

/* 2. Validate index.html references all JS/CSS files & uses classic scripts (no ES module CORS trap) */
const html = fs.readFileSync(path.join(tizenDir, 'index.html'), 'utf8');
assert.doesNotMatch(html, /type="module"/, 'Must not use ES modules (file:// CORS on Tizen TV)');
const scriptSrcs = [...html.matchAll(/<script\s+src="([^"]+)"/g)]
  .map((m) => m[1])
  .filter((src) => !src.startsWith('$WEBAPIS/'));
assert.ok(scriptSrcs.length >= 12, 'Expected ordered app scripts in index.html');
for (const src of scriptSrcs) {
  assert.ok(fs.existsSync(path.join(tizenDir, src)), `Missing script referenced by index.html: ${src}`);
}

/* 3. Syntax-check every JS file and load core modules into a VM sandbox */
const sandbox = {
  window: undefined,
  globalThis: undefined,
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  encodeURIComponent,
  Promise,
  Date,
  Math,
  Array,
  Object,
  JSON,
  String,
  Number,
  RegExp,
  Infinity,
  isFinite,
  parseInt,
  localStorage: {
    _m: {},
    getItem(k) { return this._m[k] || null; },
    setItem(k, v) { this._m[k] = String(v); }
  },
  navigator: { userAgent: 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5)' }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
const ctx = vm.createContext(sandbox);

function walkJs(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkJs(full));
    else if (ent.name.endsWith('.js')) out.push(full);
  }
  return out.sort();
}

const allJs = walkJs(path.join(tizenDir, 'js'));
for (const f of allJs) {
  const code = fs.readFileSync(f, 'utf8');
  /* Compile-check syntax */
  new vm.Script(code, { filename: f });
}

/* Execute core modules */
for (const rel of ['js/env.js', 'js/qr.js', 'js/store.js', 'js/stremio.js', 'js/cloudstream.js']) {
  const code = fs.readFileSync(path.join(tizenDir, rel), 'utf8');
  vm.runInContext(code, ctx, { filename: rel });
}

const CS = sandbox.CS;

/* 4. QR code generator sanity checks */
const qr = CS.qr.encodeMatrix('https://link.stremio.com/AB12');
assert.ok(qr && qr.size >= 21 && qr.size <= 41, 'QR matrix size valid');
assert.equal(qr.modules[0][0], 1, 'Top-left finder corner dark');
assert.equal(qr.modules[3][3], 1, 'Top-left finder center dark');
assert.equal(qr.modules[0][qr.size - 1], 1, 'Top-right finder corner dark');
assert.equal(qr.modules[qr.size - 1][0], 1, 'Bottom-left finder corner dark');
assert.equal(qr.modules[qr.size - 8][8], 1, 'Dark module set');
const svg = CS.qr.toSvg('https://link.stremio.com/AB12');
assert.ok(svg.startsWith('<svg') && svg.includes('<path d="M'), 'QR SVG rendered');

/* 5. Stremio helper & stream ranker checks */
assert.equal(CS.stremio.normalizeAddonUrl('stremio://example.com'), 'https://example.com/manifest.json');
assert.equal(CS.stremio.normalizeAddonUrl('https://ayzaanflix.vercel.app'), 'https://ayzaanflix.vercel.app/manifest.json');
assert.equal(CS.stremio.normalizeAddonUrl('https://ayzaanflix.vercel.app/manifest.json'), 'https://ayzaanflix.vercel.app/manifest.json');

const s4k = { addonName: 'Test', url: 'https://cdn.example.com/movie.mkv', title: 'Movie 2160p HDR10+ ATMOS HEVC 18.4 GB', meta: CS.stremio.parseStreamMeta({ url: 'https://cdn.example.com/movie.mkv', title: 'Movie 2160p HDR10+ ATMOS HEVC 18.4 GB' }) };
const sMag = { addonName: 'P2P', infoHash: 'abc123', title: 'Movie 2160p REMUX', meta: CS.stremio.parseStreamMeta({ infoHash: 'abc123', title: 'Movie 2160p REMUX' }) };
const s720 = { addonName: 'Test', url: 'https://cdn.example.com/movie.m3u8', title: 'Movie 720p', meta: CS.stremio.parseStreamMeta({ url: 'https://cdn.example.com/movie.m3u8', title: 'Movie 720p' }) };
const sBad = CS.stremio.parseStreamMeta({ url: 'https:///broken.mkv', title: 'Broken' });

assert.equal(s4k.meta.quality, '4K');
assert.equal(s4k.meta.playable, true);
assert.equal(s4k.meta.size, '18.4 GB');
assert.ok(s4k.meta.tags.includes('HDR10+'));
assert.ok(s4k.meta.tags.includes('ATMOS'));
assert.equal(sMag.meta.playable, false);
assert.equal(s720.meta.isHls, true);
assert.equal(sBad.playable, false, 'Triple-slash hostless URL rejected');

const ranked = CS.stremio.rankStreams([sMag, s720, s4k]);
assert.equal(ranked[0].meta.quality, '4K', 'Direct 4K stream ranks first');
assert.equal(ranked[2].meta.isMagnet, true, 'Magnet stream ranks below direct playable streams');

/* 6. SRT/VTT parser check */
const cues = CS.stremio.parseSrt('1\n00:00:01,500 --> 00:00:04,250\n<i>Hello</i> world!\n\n2\n00:00:05,000 --> 00:00:08,000\nLine two');
assert.equal(cues.length, 2);
assert.equal(CS.stremio.findCue(cues, 2.0), 'Hello world!');
assert.equal(CS.stremio.findCue(cues, 4.5), '');
assert.equal(CS.stremio.findCue(cues, 6.0), 'Line two');

/* 7. Store & Continue Watching check */
CS.store.load();
CS.store.setProgress('tt1234567:1:2', 600, 3000, { id: 'tt1234567', type: 'series', name: 'Test Show', episodeTitle: 'S1E2' });
const cw = CS.store.getContinueWatching();
assert.equal(cw.length, 1);
assert.equal(cw[0].videoId, 'tt1234567:1:2');

/* 8. CloudStream helper checks */
assert.equal(CS.cloudstream.normBridgeUrl('192.168.1.50:11470/manifest.json'), 'http://192.168.1.50:11470');
assert.equal(CS.cloudstream.normRepoUrl('raw.githubusercontent.com/user/repo/main/repo.json'), 'https://raw.githubusercontent.com/user/repo/main/repo.json');
const plugins = CS.cloudstream.normalizePluginList([{ internalName: 'Demo', name: 'DemoProvider', url: 'https://example.com/Demo.cs3', version: 4, tvTypes: ['Movie'] }], 'https://example.com/repo.json', 'Example');
assert.equal(plugins.length, 1);
assert.equal(plugins[0].internalName, 'Demo');
assert.equal(plugins[0].version, 4);

console.log(`PASS: ${allJs.length} JS files syntax-checked, config.xml valid, QR/Stremio/CloudStream/SRT/Store checks passed.`);
