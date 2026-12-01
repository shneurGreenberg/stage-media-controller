import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const DOCS_DIR = path.resolve(import.meta.dirname, '..', 'docs');

test('docs/index.html and docs/stage.html are identical', () => {
  const indexHtml = fs.readFileSync(path.join(DOCS_DIR, 'index.html'), 'utf8');
  const stageHtml = fs.readFileSync(path.join(DOCS_DIR, 'stage.html'), 'utf8');
  assert.equal(indexHtml, stageHtml);
});

test('no CDN links or blocked PeerJS scripts exist in docs/*.html', () => {
  for (const name of ['index.html', 'stage.html', 'remote.html']) {
    const html = fs.readFileSync(path.join(DOCS_DIR, name), 'utf8');
    assert.equal(/<(script|link)[^>]+(?:src|href)="https?:\/\//i.test(html), false, `${name} contains CDN link`);
    assert.equal(html.includes('peerjs'), false, `${name} should not depend on blocked PeerJS`);
  }
});

test('no window.confirm() calls exist in docs/js (blocked on some mobile browsers)', () => {
  const jsDir = path.join(DOCS_DIR, 'js');
  for (const file of fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'))) {
    const src = fs
      .readFileSync(path.join(jsDir, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    assert.equal(/\b(?:window\.)?confirm\s*\(/.test(src), false, `${file} uses blocked confirm()`);
  }
});

test('all relative ES module imports in docs/js resolve to existing files', () => {
  const jsDir = path.join(DOCS_DIR, 'js');
  const importRe = /from\s+['"](\.[^'"]+)['"]/g;
  for (const file of fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(jsDir, file), 'utf8');
    let m;
    while ((m = importRe.exec(src))) {
      const target = path.resolve(jsDir, m[1]);
      assert.ok(fs.existsSync(target), `${file} imports missing module: ${m[1]}`);
    }
  }
});

test('all getElementById() references in remote-static.js exist in docs/remote.html', () => {
  const html = fs.readFileSync(path.join(DOCS_DIR, 'remote.html'), 'utf8');
  const js = fs.readFileSync(path.join(DOCS_DIR, 'js', 'remote-static.js'), 'utf8');
  const idRe = /getElementById\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  const missing = [];
  while ((m = idRe.exec(js))) {
    if (!html.includes(`id="${m[1]}"`)) missing.push(m[1]);
  }
  assert.deepEqual(missing, [], `Missing IDs in remote.html: ${missing.join(', ')}`);
});

test('all getElementById() references in stage-static.js exist in docs/index.html', () => {
  const html = fs.readFileSync(path.join(DOCS_DIR, 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(DOCS_DIR, 'js', 'stage-static.js'), 'utf8');
  const idRe = /getElementById\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  const missing = [];
  while ((m = idRe.exec(js))) {
    if (!html.includes(`id="${m[1]}"`)) missing.push(m[1]);
  }
  assert.deepEqual(missing, [], `Missing IDs in index.html: ${missing.join(', ')}`);
});

test('remote.html meets UI requirements: pinned dock with BG & BGM controls, no search/reorder/tabs, reset all & rename', () => {
  const html = fs.readFileSync(path.join(DOCS_DIR, 'remote.html'), 'utf8');
  assert.ok(html.includes('lang="he" dir="rtl"'));
  assert.equal(html.includes('class="category-tabs"'), false, 'No top category tabs');
  assert.equal(html.includes('id="searchInput"'), false, 'No search box');
  assert.equal(html.includes('id="reorderModeBtn"'), false, 'No reorder button');
  assert.equal(html.includes('drag-handle'), false, 'No drag dots');
  assert.ok(html.includes('class="sticky-dock"'), 'Sticky top dock present');
  assert.ok(html.includes('class="music-strip"'), 'Music strip integrated inside sticky top dock');
  assert.ok(html.includes('id="quickAddBgBtn"'), 'Quick Add Background button in top dock');
  assert.ok(html.includes('id="quickAddAudioBtn"'), 'Quick Add Background Music button in top dock');
  assert.ok(html.includes('id="bgAudioManagerView"'), 'Unified Background & Music manager present');
  assert.ok(html.includes('id="ytAudioForm"'), 'YouTube audio-only BGM form present');
  assert.equal(html.includes('data-upload-kind="audios"'), false, 'Audio not inside main list add picker');
  assert.equal(html.includes('data-upload-kind="backgrounds"'), false, 'Background not inside main list add picker');
  assert.ok(html.includes('id="renameFormView"'), 'Rename form present');
  assert.ok(html.includes('id="resetAllBtn"'), 'Reset All option present');
  assert.equal(html.includes('id="connShortText"'), false, 'No redundant status text beside Wi-Fi + session code');
  assert.ok(/<span id="connBadge"[^>]*>[\s\S]*?<span id="sessionBadge"/.test(html), 'Session code merged inside Wi-Fi connection pill');
});

test('remote.css disables text selection globally except inputs and pins top dock via viewport flex layout', () => {
  const css = fs.readFileSync(path.join(DOCS_DIR, 'remote.css'), 'utf8');
  assert.ok(css.includes('user-select: none'));
  assert.ok(css.includes('user-select: text'));
  assert.ok(css.includes('height: 100dvh;'));
  assert.ok(css.includes('flex: 0 0 auto;'));
});

test('stage-static.js enforces mutually exclusive visuals, BGM reverse fade-in, and YouTube audio-only BGM', () => {
  const js = fs.readFileSync(path.join(DOCS_DIR, 'js', 'stage-static.js'), 'utf8');
  assert.ok(js.includes('function stopAllVisuals('));
  assert.ok(js.includes("stopAllVisuals('visual')"));
  assert.ok(js.includes("stopAllVisuals('video')"));
  assert.ok(js.includes('stopAllVisuals(null)'));
  assert.ok(js.includes("case 'remote:reset-all':"));
  assert.ok(js.includes('function resumeDuckedBackgroundMusic('));
  assert.ok(js.includes("msg.action === 'play-youtube'"));
  assert.ok(js.includes('function replaceLinkFrame('));
  assert.ok(js.includes('function replaceBgYtFrame('));
});

test('drag-reorder.js prevents scroll-vs-drag collision with non-passive touchmove lock', () => {
  const js = fs.readFileSync(path.join(DOCS_DIR, 'js', 'drag-reorder.js'), 'utf8');
  assert.ok(js.includes("window.addEventListener('touchmove', onWindowTouchMove, { passive: false })"));
  assert.ok(js.includes('e.preventDefault()'));
});

test('every page has a data: favicon (no /favicon.ico 404) and the phone page itself cannot be pinch-zoomed', () => {
  for (const name of ['index.html', 'stage.html', 'remote.html']) {
    const html = fs.readFileSync(path.join(DOCS_DIR, name), 'utf8');
    assert.match(html, /<link rel="icon" href="data:/, `${name} needs an inline favicon`);
  }
  const remote = fs.readFileSync(path.join(DOCS_DIR, 'remote.html'), 'utf8');
  assert.match(remote, /maximum-scale=1(\.0)?/);
  assert.match(remote, /user-scalable=no/);
});

test('docs/js is marked as an ES module package (no Node MODULE_TYPELESS warning) and peerjs is gone', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(DOCS_DIR, 'js', 'package.json'), 'utf8'));
  assert.equal(pkg.type, 'module');
  assert.equal(fs.existsSync(path.join(DOCS_DIR, 'vendor', 'peerjs.min.js')), false);
  const root = JSON.parse(fs.readFileSync(path.join(DOCS_DIR, '..', 'package.json'), 'utf8'));
  assert.equal('peerjs' in (root.dependencies || {}), false);
  assert.ok(root.dependencies?.jszip || root.devDependencies?.jszip, 'jszip must be declared so npm test works');
});

test('QR/remote link carries the secret only in the URL fragment (never sent to a server)', () => {
  const src = fs.readFileSync(path.join(DOCS_DIR, 'js', 'stage-static.js'), 'utf8');
  assert.match(src, /remote\.html\?session=[^`]*#k=/);
  assert.equal(/[?&]k=\$\{/.test(src), false);
});
