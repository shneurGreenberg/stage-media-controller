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

test('no CDN script/stylesheet links exist in docs/*.html (100% self-hosted)', () => {
  for (const name of ['index.html', 'stage.html', 'remote.html']) {
    const html = fs.readFileSync(path.join(DOCS_DIR, name), 'utf8');
    assert.equal(/<(script|link)[^>]+(?:src|href)="https?:\/\//i.test(html), false, `${name} contains CDN link`);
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

test('remote.html has RTL Hebrew layout and no always-visible category tab bar', () => {
  const html = fs.readFileSync(path.join(DOCS_DIR, 'remote.html'), 'utf8');
  assert.ok(html.includes('lang="he" dir="rtl"'));
  assert.equal(html.includes('class="category-tabs"'), false, 'Old always-visible category tabs should be removed');
  assert.ok(html.includes('id="openAddSheetBtn"'), 'Should have unified + Add Content button');
  assert.ok(html.includes('id="addPickerView"'), 'Should have upload category picker inside sheet');
});
