import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LINKS,
  normalizeUrl,
  hostOf,
  classifyUrl,
  youtubeEmbedUrl,
  isFrameBlockedHost,
  applyLinksOp,
} from '../docs/js/links.js';

test('DEFAULT_LINKS is clean and universal (empty for any event)', () => {
  assert.deepEqual(DEFAULT_LINKS, []);
});

test('normalizeUrl validates and normalizes URLs safely', () => {
  assert.equal(normalizeUrl('youtube.com/watch?v=abc123'), 'https://youtube.com/watch?v=abc123');
  assert.equal(normalizeUrl('  https://example.org/a  '), 'https://example.org/a');
  assert.equal(normalizeUrl('http://localhost:3000/test'), 'http://localhost:3000/test');
  assert.equal(normalizeUrl(''), null);
  assert.equal(normalizeUrl('   '), null);
  assert.equal(normalizeUrl('javascript:alert(1)'), null);
  assert.equal(normalizeUrl('ftp://files.example.com/a'), null);
  assert.equal(normalizeUrl('not a valid url !!!'), null);
});

test('hostOf extracts hostname without www', () => {
  assert.equal(hostOf('https://www.youtube.com/watch?v=123'), 'youtube.com');
  assert.equal(hostOf('https://ru.chabad.org/library/1'), 'ru.chabad.org');
  assert.equal(hostOf('invalid'), '');
});

test('classifyUrl handles YouTube variants, start timestamps, Google Slides, direct video, and pages', () => {
  assert.deepEqual(classifyUrl('https://www.youtube.com/watch?v=akFkBs0EtjY&t=1m30s'), {
    kind: 'youtube',
    videoId: 'akFkBs0EtjY',
    start: 90,
  });
  assert.deepEqual(classifyUrl('https://youtu.be/U79w9oawHNU?t=529'), {
    kind: 'youtube',
    videoId: 'U79w9oawHNU',
    start: 529,
  });
  assert.deepEqual(classifyUrl('https://m.youtube.com/shorts/abcdef12345'), {
    kind: 'youtube',
    videoId: 'abcdef12345',
    start: 0,
  });
  assert.deepEqual(classifyUrl('https://www.youtube.com/live/liveId9876?start=45'), {
    kind: 'youtube',
    videoId: 'liveId9876',
    start: 45,
  });
  assert.deepEqual(classifyUrl('https://www.youtube.com/playlist?list=PL12345'), {
    kind: 'youtube',
    listId: 'PL12345',
    start: 0,
  });
  assert.deepEqual(classifyUrl('https://cdn.example.com/clip.MP4'), { kind: 'video' });
  assert.deepEqual(classifyUrl('https://cdn.example.com/clip.webm'), { kind: 'video' });
  assert.deepEqual(classifyUrl('https://ru.chabad.org/library/article'), { kind: 'page' });

  const slides = classifyUrl('https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrSt/edit#slide=id.p');
  assert.equal(slides.kind, 'slides');
  assert.ok(slides.embedUrl.includes('/presentation/d/1AbCdEfGhIjKlMnOpQrSt/embed'));
});

test('youtubeEmbedUrl builds clean embed URL with optional mute and start', () => {
  const url = youtubeEmbedUrl({ videoId: 'abc123', start: 65 }, { muted: true });
  assert.ok(url.startsWith('https://www.youtube.com/embed/abc123?'));
  assert.ok(url.includes('mute=1'));
  assert.ok(url.includes('start=65'));
  assert.ok(url.includes('enablejsapi=1'));
});

test('isFrameBlockedHost detects blocked domains and subdomains', () => {
  assert.equal(isFrameBlockedHost('https://ru.chabad.org/library/1'), true);
  assert.equal(isFrameBlockedHost('https://chabad.org'), true);
  assert.equal(isFrameBlockedHost('https://chabadpedia.co.il/wiki/test'), true);
  assert.equal(isFrameBlockedHost('https://www.youtube.com/watch?v=abc'), false);
});

test('applyLinksOp supports add, rename, update, remove, move, reorder, clear-all, and rejects bad ops', () => {
  const store = { v: 3, links: [], removed: [] };

  // Add valid links (prepended newest-first)
  assert.equal(applyLinksOp(store, { op: 'add', item: { url: 'example.com/1', title: 'ראשון' } }), true);
  assert.equal(applyLinksOp(store, { op: 'add', item: { url: 'example.com/2', title: 'שני' } }), true);
  assert.equal(store.links.length, 2);
  assert.equal(store.links[0].title, 'שני');
  const firstId = store.links[0].id;

  // Reject invalid URL
  assert.equal(applyLinksOp(store, { op: 'add', item: { url: 'javascript:evil()' } }), false);
  assert.equal(store.links.length, 2);

  // Rename display title only (preserves URL)
  assert.equal(applyLinksOp(store, { op: 'rename', id: firstId, title: 'שם חדש למנחה' }), true);
  assert.equal(store.links[0].title, 'שם חדש למנחה');
  assert.equal(store.links[0].url, 'https://example.com/2');
  assert.equal(applyLinksOp(store, { op: 'rename', id: firstId, title: '   ' }), false);

  // Move and reorder
  assert.equal(applyLinksOp(store, { op: 'move', id: firstId, delta: 1 }), true);
  assert.equal(store.links[1].id, firstId);
  const reversed = store.links.map((l) => l.id).reverse();
  assert.equal(applyLinksOp(store, { op: 'reorder', ids: reversed }), true);
  assert.deepEqual(store.links.map((l) => l.id), reversed);

  // Clear-all (Reset All)
  assert.equal(applyLinksOp(store, { op: 'clear-all' }), true);
  assert.equal(store.links.length, 0);

  // Unknown op
  assert.equal(applyLinksOp(store, { op: 'bogus' }), false);
});
